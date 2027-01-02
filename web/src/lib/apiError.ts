/** Errors the list, search and detail APIs answer with: always { error, code }, so callers can tell "try later" from "fix the request". */
export type ErrorCode = "bad_request" | "not_found" | "timeout" | "unavailable";

const STATUS: Record<ErrorCode, number> = { bad_request: 400, not_found: 404, timeout: 504, unavailable: 503 };

export class ApiError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message: string) { super(message); this.code = code; }
}

/** Turns a failed database call into an ApiError. The database's own text stays in `cause`, for the server log only. */
export function dbError(e: { code?: string; message: string }): ApiError {
  const err = e.code === "57014" // statement timeout
    ? new ApiError("timeout", "작품을 찾는 데 시간이 너무 오래 걸렸어요. 잠시 후 다시 시도해 주세요.")
    : new ApiError("unavailable", "작품을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
  err.cause = e;
  return err;
}

export function errorResponse(e: unknown): Response {
  const err = e instanceof ApiError ? e : dbError(e as Error);
  if (STATUS[err.code] >= 500) console.error(err, err.cause);
  return Response.json({ error: err.message, code: err.code }, { status: STATUS[err.code], headers: { "Cache-Control": "no-store" } });
}
