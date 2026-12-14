import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Interview, Photo } from "./types.ts";
import { getQuestions, MAX_PHOTO_BYTES, personalizeQuestions } from "./templates.ts";
import { ApiError, notFound } from "./errors.ts";
import { validateAnswers, validateMetadata, validateName, validatePhoto, validateRevision } from "./validation.ts";
import { PRIVATE_HEADERS } from "./http.ts";

export const PHOTO_BUCKET = "af-author-interview-photos";
export const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export interface AppConfig {
  allowed_admin_emails: string[];
  allowed_origins: string[];
  app_url: string;
}

type InternalPhoto = Omit<Photo, "url"> & { storageKey: string };
export type InternalInterview = Omit<Interview, "photos"> & { photos: InternalPhoto[] };
type Admin = { id: string; email: string; name: string };

export function makeToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function dbError(error: { code?: string; message?: string; details?: string }): never {
  if (/^PT[45][0-9]{2}$/.test(error.code ?? "")) {
    throw new ApiError(Number(error.code!.slice(2)), error.details || "요청을 확인해주세요.", error.message || "REQUEST_REJECTED");
  }
  throw new Error("Interview database request failed");
}

export class InterviewService {
  constructor(private readonly client: SupabaseClient, private readonly apiBase: string) {}

  async config(): Promise<AppConfig> {
    const { data, error } = await this.client.from("af_author_interview_config")
      .select("allowed_admin_emails,allowed_origins,app_url").eq("singleton", true).single();
    if (error || !data) throw new ApiError(503, "인터뷰 서비스의 초기 설정이 필요합니다.", "SETUP_REQUIRED");
    return data as AppConfig;
  }

  private async rpc<T>(name: string, values: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.client.rpc(name, values);
    if (error) dbError(error);
    return data as T;
  }

  private async identity(request: Request): Promise<User | null> {
    const authorization = request.headers.get("authorization");
    if (!authorization) return null;
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match) throw new ApiError(401, "로그인 상태를 확인해주세요.", "AUTH_REQUIRED");
    // Ask Auth for the actual current user. Decoded or user-editable metadata
    // is never used to authorize a request.
    const { data, error } = await this.client.auth.getUser(match[1]);
    if (error || !data.user) throw new ApiError(401, "로그인이 만료되었습니다. 다시 로그인해주세요.", "AUTH_REQUIRED");
    return data.user;
  }

  async admin(request: Request, config: AppConfig, required = true): Promise<Admin | null> {
    const user = await this.identity(request);
    if (!user) {
      if (required) throw new ApiError(401, "관리자 로그인이 필요합니다.", "AUTH_REQUIRED");
      return null;
    }
    const email = user.email?.trim().toLowerCase() ?? "";
    const allowed = config.allowed_admin_emails.map((value) => value.trim().toLowerCase());
    if (!user.email_confirmed_at || !email || !allowed.includes(email)) {
      throw new ApiError(403, "이 계정에는 관리자 권한이 없습니다. 등록된 관리자 계정으로 로그인해주세요.", "ADMIN_FORBIDDEN");
    }
    return { id: user.id, email, name: email };
  }

  async session(request: Request, config: AppConfig) {
    try {
      const user = await this.admin(request, config, false);
      return user ? { authenticated: true, user: { name: user.name, email: user.email } } : { authenticated: false };
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) return { authenticated: false, accessDenied: true };
      if (error instanceof ApiError && error.status === 401) return { authenticated: false };
      throw error;
    }
  }

  private checkToken(token: string): void { if (!TOKEN_PATTERN.test(token)) throw notFound(); }
  private checkId(id: string): void { if (!UUID_PATTERN.test(id)) throw notFound(); }

  async publicInterview(raw: InternalInterview): Promise<Interview> {
    if (!raw) throw notFound();
    const photos: Photo[] = await Promise.all(raw.photos.map(async ({ storageKey, ...photo }) => {
      if (raw.archived) {
        // Archived snapshots reach this method only through an authorized,
        // owner-scoped admin RPC. Img/a tags cannot attach an Auth bearer token.
        const { data, error } = await this.client.storage.from(PHOTO_BUCKET).createSignedUrl(storageKey, 300);
        if (error || !data) throw new Error("Private photo URL creation failed");
        return { ...photo, url: data.signedUrl };
      }
      return { ...photo, url: `${this.apiBase}/api/i/${raw.token}/photos/${photo.id}` };
    }));
    return { ...raw, questions: personalizeQuestions(raw.questions ?? getQuestions(raw.type), raw.bookTitle), photos };
  }

  async list(admin: Admin, includeArchived: boolean): Promise<Interview[]> {
    const result = await this.rpc<InternalInterview[]>("af_author_interview_list", { p_owner: admin.id, p_email: admin.email, p_include_archived: includeArchived });
    return Promise.all(result.map((item) => this.publicInterview(item)));
  }

  async create(admin: Admin, input: Record<string, unknown>): Promise<Interview> {
    const data = validateMetadata(input);
    const raw = await this.rpc<InternalInterview>("af_author_interview_create", {
      p_owner: admin.id, p_email: admin.email, p_id: crypto.randomUUID(), p_token: makeToken(),
      p_author_name: data.authorName, p_book_title: data.bookTitle, p_type: data.type, p_questions: getQuestions(data.type),
    });
    return this.publicInterview(raw);
  }

  async getOwned(admin: Admin, id: string): Promise<Interview> {
    this.checkId(id);
    return this.publicInterview(await this.rpc("af_author_interview_get_owned", { p_owner: admin.id, p_email: admin.email, p_id: id }));
  }

  async updateOwned(admin: Admin, id: string, input: Record<string, unknown>): Promise<Interview> {
    this.checkId(id);
    if (Object.hasOwn(input, "authorName")) validateName(input.authorName, "작가명", 80);
    if (Object.hasOwn(input, "bookTitle")) validateName(input.bookTitle, "저서명", 200);
    return this.publicInterview(await this.rpc("af_author_interview_update_owned", { p_owner: admin.id, p_email: admin.email, p_id: id, p_patch: input }));
  }

  private async readRaw(token: string): Promise<InternalInterview> {
    this.checkToken(token);
    return this.rpc("af_author_interview_read", { p_token: token });
  }

  async read(token: string): Promise<Interview> { return this.publicInterview(await this.readRaw(token)); }

  async save(token: string, input: Record<string, unknown>, submit = false): Promise<Interview> {
    const raw = await this.readRaw(token);
    const revision = validateRevision(input.revision);
    const answers = validateAnswers(input.answers, raw.questions ?? getQuestions(raw.type), submit);
    return this.publicInterview(await this.rpc("af_author_interview_save", { p_token: token, p_answers: answers, p_revision: revision, p_submit: submit }));
  }

  private async cleanupUnreferenced(photoId: string, storageKey: string): Promise<void> {
    // If a response is lost after commit, the metadata row is authoritative.
    // Do not remove an object unless we have confirmed its row does not exist.
    const { data, error } = await this.client.from("af_author_interview_photos").select("id").eq("id", photoId).maybeSingle();
    if (!error && !data) await this.client.storage.from(PHOTO_BUCKET).remove([storageKey]);
  }

  async addPhoto(token: string, file: File): Promise<Interview> {
    const interview = await this.readRaw(token);
    if (interview.status === "submitted") throw new ApiError(409, "이미 제출한 인터뷰입니다.", "INTERVIEW_SUBMITTED");
    if (interview.photos.length >= 2) throw new ApiError(422, "사진은 최대 2장까지 첨부할 수 있습니다.", "PHOTO_LIMIT");
    const { bytes, name, mime } = await validatePhoto(file);
    const photoId = crypto.randomUUID();
    const extension = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
    const storageKey = `${interview.id}/${photoId}.${extension}`;
    const { error } = await this.client.storage.from(PHOTO_BUCKET).upload(storageKey, bytes, { contentType: mime, upsert: false, cacheControl: "0" });
    if (error) throw new Error("Photo upload failed");
    try {
      const updated = await this.rpc<InternalInterview>("af_author_interview_add_photo", {
        p_token: token, p_photo_id: photoId, p_storage_key: storageKey,
        p_name: name, p_mime: mime, p_size: bytes.byteLength,
      });
      return await this.publicInterview(updated);
    } catch (error) {
      await this.cleanupUnreferenced(photoId, storageKey).catch(() => {});
      throw error;
    }
  }

  async removePhoto(token: string, photoId: string): Promise<Interview> {
    this.checkToken(token); this.checkId(photoId);
    const result = await this.rpc<{ interview: InternalInterview; storageKey: string }>("af_author_interview_remove_photo", { p_token: token, p_photo_id: photoId });
    // Metadata removal immediately revokes access. Storage cleanup is retriable.
    await this.client.storage.from(PHOTO_BUCKET).remove([result.storageKey]).catch(() => {});
    return this.publicInterview(result.interview);
  }

  async photo(token: string, photoId: string, download: boolean, admin?: Admin | null): Promise<Response> {
    this.checkToken(token); this.checkId(photoId);
    const item = await this.rpc<{ storageKey: string; name: string; mime: string; size: number }>("af_author_interview_photo", {
      p_token: token, p_photo_id: photoId, p_owner: admin?.id ?? null, p_email: admin?.email ?? null,
    });
    const { data, error } = await this.client.storage.from(PHOTO_BUCKET).download(item.storageKey);
    if (error || !data) throw new ApiError(404, "사진을 찾을 수 없습니다.", "PHOTO_NOT_FOUND");
    const encoded = encodeURIComponent(item.name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    return new Response(data, { headers: {
      ...PRIVATE_HEADERS, "Content-Type": item.mime, "Content-Length": String(item.size),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="author-photo.${item.mime === "image/jpeg" ? "jpg" : item.mime.split("/")[1]}"; filename*=UTF-8''${encoded}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  }

  private async ensureBucket(): Promise<void> {
    const existing = await this.client.storage.getBucket(PHOTO_BUCKET);
    if (existing.data) {
      if (existing.data.public) throw new Error("Interview bucket must be private");
      return;
    }
    if (existing.error && !["404", "400"].includes(String((existing.error as { statusCode?: string }).statusCode))) {
      throw new Error("Photo bucket could not be verified");
    }
    const created = await this.client.storage.createBucket(PHOTO_BUCKET, {
      public: false, fileSizeLimit: MAX_PHOTO_BYTES, allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    if (created.error) {
      const check = await this.client.storage.getBucket(PHOTO_BUCKET);
      if (check.error || !check.data || check.data.public) throw new Error("Photo bucket provisioning failed");
    }
  }

  async setup(input: Record<string, unknown>): Promise<{ setupUrl: string; email: string; mode: "invite" | "magiclink" }> {
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const setupToken = typeof input.setupToken === "string" ? input.setupToken : "";
    const mode = input.mode;
    if (!email || !TOKEN_PATTERN.test(setupToken) || (mode !== "invite" && mode !== "magiclink")) {
      throw new ApiError(422, "초기 설정 요청을 확인해주세요.", "INVALID_SETUP");
    }
    const config = await this.rpc<{ email: string; appUrl: string }>("af_author_interview_claim_setup", { p_token_hash: await sha256(setupToken), p_email: email });
    await this.ensureBucket();
    const { data, error } = await this.client.auth.admin.generateLink({ type: mode, email: config.email });
    if (error || !data.properties?.hashed_token) {
      throw new ApiError(503, "계정 설정 링크를 만들지 못했습니다. 기존 계정은 magiclink 방식으로 새 초기 설정 요청을 발급해주세요.", "SETUP_LINK_FAILED");
    }
    const link = new URL(config.appUrl);
    link.hash = `/auth?${new URLSearchParams({ token_hash: data.properties.hashed_token, type: mode }).toString()}`;
    // generateLink prepares a link; it does not send an email or set a password.
    return { setupUrl: link.toString(), email: config.email, mode };
  }
}
