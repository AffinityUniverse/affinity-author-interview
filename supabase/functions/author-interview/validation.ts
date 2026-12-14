import type { InterviewType, Question } from "./types.ts";
import { MAX_ANSWER_LENGTH, MAX_PHOTO_BYTES } from "./templates.ts";
import { ApiError } from "./errors.ts";

export function validateMetadata(value: Record<string, unknown>): {
  authorName: string; bookTitle: string; type: InterviewType;
} {
  const authorName = validateName(value.authorName, "작가명", 80);
  const bookTitle = validateName(value.bookTitle, "저서명", 200);
  const type = value.type;
  if (type !== "child" && type !== "adult") {
    throw new ApiError(422, "어린이 또는 성인 인터뷰 유형을 선택해주세요.", "INVALID_TYPE");
  }
  return { authorName, bookTitle, type };
}

export function validateName(value: unknown, label: string, limit: number): string {
  if (typeof value !== "string") throw new ApiError(422, `${label}을 입력해주세요.`, "INVALID_METADATA");
  const text = value.trim();
  if (!text || text.length > limit || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new ApiError(422, `${label}은 1~${limit}자로 입력해주세요.`, "INVALID_METADATA");
  }
  return text;
}

export function validateRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new ApiError(422, "저장 상태를 확인할 수 없습니다. 페이지를 다시 확인해주세요.", "INVALID_REVISION");
  }
  return value;
}

export function validateAnswers(
  value: unknown,
  questions: Question[],
  requireComplete: boolean,
): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(422, "답변 형식을 확인해주세요.", "INVALID_ANSWERS");
  }
  const candidate = value as Record<string, unknown>;
  const expected = new Set(questions.map((question) => question.id));
  if (Object.keys(candidate).some((key) => !expected.has(key))) {
    throw new ApiError(422, "이 인터뷰의 질문에 해당하는 답변만 저장할 수 있습니다.", "UNKNOWN_QUESTION");
  }
  const answers: Record<string, string> = {};
  for (const [index, question] of questions.entries()) {
    if (!Object.hasOwn(candidate, question.id) || typeof candidate[question.id] !== "string") {
      throw new ApiError(422, "모든 질문 항목을 포함해 다시 저장해주세요.", "MISSING_QUESTION");
    }
    const text = candidate[question.id] as string;
    if (text.length > MAX_ANSWER_LENGTH || text.includes("\u0000")) {
      throw new ApiError(422, `${index + 1}번 답변은 ${MAX_ANSWER_LENGTH.toLocaleString("ko-KR")}자 이내로 입력해주세요.`, "ANSWER_TOO_LONG");
    }
    if (requireComplete && !text.trim()) {
      throw new ApiError(422, `${index + 1}번 질문의 답변을 입력해주세요.`, "ANSWER_REQUIRED");
    }
    // Preserve the author's whitespace. Trimming is only used to test completeness.
    answers[question.id] = text;
  }
  return answers;
}

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";

export function detectPhotoMime(bytes: Uint8Array): PhotoMime | null {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
      && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(16) > 0 && view.getUint32(20) > 0) return "image/png";
  }
  if (bytes.length >= 20) {
    const text = new TextDecoder("ascii").decode(bytes.subarray(0, 16));
    if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP" && ["VP8 ", "VP8L", "VP8X"].includes(text.slice(12, 16))) {
      return "image/webp";
    }
  }
  return null;
}

export function safePhotoName(name: string, mime: PhotoMime): string {
  const extensions: Record<PhotoMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  let stem = name.split(/[\\/]/).pop()?.replace(/\.[^.]*$/, "") ?? "작가사진";
  stem = stem.normalize("NFC").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 100);
  return `${stem || "작가사진"}.${extensions[mime]}`;
}

export async function validatePhoto(file: File): Promise<{
  bytes: Uint8Array; mime: PhotoMime; name: string;
}> {
  if (file.size < 1 || file.size > MAX_PHOTO_BYTES) {
    throw new ApiError(413, "사진은 한 장당 10MB 이하로 업로드해주세요.", "PHOTO_TOO_LARGE");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectPhotoMime(bytes);
  if (!mime) throw new ApiError(415, "JPG, PNG, WEBP 사진만 업로드할 수 있습니다.", "INVALID_PHOTO_TYPE");
  const declared = file.type.toLowerCase() === "image/jpg" ? "image/jpeg" : file.type.toLowerCase();
  if (declared && declared !== mime && declared !== "application/octet-stream") {
    throw new ApiError(415, "사진 형식을 확인할 수 없습니다. JPG, PNG, WEBP 파일로 다시 선택해주세요.", "PHOTO_TYPE_MISMATCH");
  }
  return { bytes, mime, name: safePhotoName(file.name, mime) };
}
