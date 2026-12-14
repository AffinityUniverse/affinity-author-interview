export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const notFound = () => new ApiError(404, "인터뷰를 찾을 수 없습니다. 전달받은 링크를 확인해주세요.", "NOT_FOUND");

export function conflict(): ApiError {
  return new ApiError(409, "다른 화면에서 인터뷰가 변경되었습니다. 현재 답변을 보관한 뒤 최신 내용을 확인해주세요.", "SAVE_CONFLICT");
}
