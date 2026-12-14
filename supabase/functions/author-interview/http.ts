import { MAX_PHOTO_BYTES } from "./templates.ts";
import { ApiError } from "./errors.ts";

export const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
};

export function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: PRIVATE_HEADERS });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) return json({ error: error.message, code: error.code }, error.status);
  // Never log bearer tokens, setup/OTP tokens, photo bytes or submitted answers.
  console.error("Author interview request failed", error instanceof Error ? error.name : "UnknownError");
  return json({ error: "요청을 처리하지 못했습니다. 입력한 내용은 유지한 채 잠시 후 다시 시도해주세요.", code: "SERVICE_UNAVAILABLE" }, 503);
}

export function corsHeaders(request: Request, allowedOrigins: string[]): Record<string, string> {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.includes(origin)) {
    throw new ApiError(403, "등록된 인터뷰 페이지에서 다시 시도해주세요.", "ORIGIN_REJECTED");
  }
  return {
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Expose-Headers": "content-disposition",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

export function withHeaders(response: Response, extra: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

export async function boundedBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get("content-length")) > limit) throw new ApiError(413, "전송할 내용의 크기가 너무 큽니다.", "BODY_TOO_LARGE");
  if (!request.body) throw new ApiError(400, "전송할 내용이 없습니다.", "EMPTY_BODY");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new ApiError(413, "전송할 내용의 크기가 너무 큽니다.", "BODY_TOO_LARGE"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

export async function readJson(request: Request, limit = 512 * 1024): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "올바른 형식으로 다시 시도해주세요.", "JSON_REQUIRED");
  }
  const bytes = await boundedBody(request, limit);
  let data: unknown;
  try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw new ApiError(400, "전송한 내용의 형식이 올바르지 않습니다.", "INVALID_JSON"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new ApiError(400, "전송한 내용의 형식이 올바르지 않습니다.", "INVALID_JSON");
  return data as Record<string, unknown>;
}

export async function readPhoto(request: Request): Promise<File> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) throw new ApiError(415, "사진 파일을 선택해주세요.", "MULTIPART_REQUIRED");
  const bytes = await boundedBody(request, MAX_PHOTO_BYTES + 64 * 1024);
  let form: FormData;
  try { form = await new Response(bytes, { headers: { "content-type": contentType } }).formData(); } catch { throw new ApiError(400, "사진을 읽을 수 없습니다. 파일을 다시 선택해주세요.", "INVALID_UPLOAD"); }
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) throw new ApiError(400, "사진은 한 번에 한 장씩 업로드해주세요.", "ONE_FILE_REQUIRED");
  return files[0];
}
