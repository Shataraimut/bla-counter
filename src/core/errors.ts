export type ErrorCode =
  | "OUT_OF_SCOPE"
  | "BUDGET_EXCEEDED"
  | "UNSUPPORTED_FORMAT"
  | "MALFORMED_INPUT"
  | "SANDBOX_UNAVAILABLE"
  | "INVALID_CURSOR"
  | "TEST_NOT_APPROVED"
  | "TARGET_CHANGED";

export class BlcError extends Error {
  readonly code: ErrorCode;
  readonly detail: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "BlcError";
    this.code = code;
    this.detail = detail;
  }
}

export function asBlcError(err: unknown): BlcError {
  if (err instanceof BlcError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new BlcError("MALFORMED_INPUT", message.slice(0, 300));
}

export function isBlcError(err: unknown): err is BlcError {
  return err instanceof BlcError;
}
