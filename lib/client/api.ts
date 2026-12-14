import { getSupabase, supabaseUrl } from "./auth";

const apiBase = (import.meta.env.VITE_INTERVIEW_API_URL || (supabaseUrl ? `${supabaseUrl}/functions/v1/author-interview` : "")).trim().replace(/\/+$/, "").replace(/\/api$/, "");
export const isApiConfigured = Boolean(apiBase);

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); this.name = "ApiError"; }
}

export function apiUrl(path: string): string {
  if (!/^\/api(?:\/|\?|$)/.test(path)) throw new ApiError("요청 주소를 확인할 수 없습니다.", 400, "INVALID_API_PATH");
  if (!apiBase) throw new ApiError("페이지 연결 설정이 완료되지 않았습니다. 운영 담당자에게 문의해주세요.", 503, "NOT_CONFIGURED");
  return `${apiBase}${path}`;
}

/** The server validates administrator JWTs. Author requests carry only their dedicated link token. */
export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const url = apiUrl(path);
  const adminRequest = /^\/api\/(?:session(?:\?|$)|interviews(?:\/|\?|$))/.test(path);
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (typeof options.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.delete("Authorization");
  if (adminRequest) {
    const auth = getSupabase();
    if (!auth) throw new ApiError("관리자 로그인 연결 설정이 필요합니다. 운영 담당자에게 문의해주세요.", 503, "NOT_CONFIGURED");
    const { data, error } = await auth.auth.getSession();
    if (error) throw new ApiError("로그인 상태를 확인할 수 없습니다. 다시 로그인해주세요.", 401, "AUTH_REQUIRED");
    if (data.session?.access_token) headers.set("Authorization", `Bearer ${data.session.access_token}`);
    else if (!path.startsWith("/api/session")) throw new ApiError("관리자 로그인이 필요합니다.", 401, "AUTH_REQUIRED");
  }
  let response: Response;
  try {
    response = await fetch(url, { ...options, headers, cache: "no-store", credentials: "omit" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("연결이 원활하지 않아 결과를 확인하지 못했습니다. 인터넷 연결을 확인한 후 다시 시도해주세요.", 0, "NETWORK_ERROR");
  }
  const parsed: unknown = await response.json().catch(() => null);
  const data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  if (!response.ok || !data) {
    throw new ApiError(
      typeof data?.error === "string" ? data.error : response.status === 401 || response.status === 403
        ? "접속 권한을 확인할 수 없습니다. 로그인 계정이나 전달받은 링크를 확인해주세요."
        : "서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.",
      response.status, typeof data?.code === "string" ? data.code : undefined,
    );
  }
  return data as T;
}
