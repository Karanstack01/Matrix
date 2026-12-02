export type MatrixErrorCode =
  | "PROVIDER_UNAVAILABLE"
  | "INVALID_API_KEY"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "OAUTH_EXPIRED"
  | "MISSING_SCOPE"
  | "TOOL_PERMISSION_DENIED"
  | "INVALID_FILE"
  | "DATABASE_UNAVAILABLE"
  | "OUTPUT_SCHEMA_INVALID"
  | "CAPABILITY_UNSUPPORTED"
  | "CONTEXT_EXCEEDED"
  | "APPROVAL_REQUIRED"
  | "POLICY_BLOCKED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

export interface MatrixErrorOptions {
  code: MatrixErrorCode;
  message: string;
  statusCode?: number;
  retryable?: boolean;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class MatrixError extends Error {
  readonly code: MatrixErrorCode;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly details?: Record<string, unknown>;

  constructor(options: MatrixErrorOptions) {
    super(options.message, { cause: options.cause });
    this.name = "MatrixError";
    this.code = options.code;
    this.statusCode = options.statusCode ?? defaultStatusForCode(options.code);
    this.retryable = options.retryable ?? false;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.details = options.details;
  }

  toPublicJSON(requestId?: string) {
    return {
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
        ...(this.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: this.retryAfterSeconds }
          : {}),
        ...(this.details ? { details: this.details } : {}),
        ...(requestId ? { requestId } : {}),
      },
    };
  }
}

function defaultStatusForCode(code: MatrixErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
    case "INVALID_API_KEY":
    case "OAUTH_EXPIRED":
      return 401;
    case "FORBIDDEN":
    case "MISSING_SCOPE":
    case "TOOL_PERMISSION_DENIED":
    case "POLICY_BLOCKED":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "VALIDATION_ERROR":
    case "INVALID_FILE":
    case "CAPABILITY_UNSUPPORTED":
    case "CONTEXT_EXCEEDED":
      return 400;
    case "APPROVAL_REQUIRED":
      return 409;
    case "RATE_LIMITED":
      return 429;
    case "TIMEOUT":
      return 504;
    case "PROVIDER_UNAVAILABLE":
    case "DATABASE_UNAVAILABLE":
      return 503;
    case "OUTPUT_SCHEMA_INVALID":
    case "INTERNAL_ERROR":
    default:
      return 500;
  }
}

export function toMatrixError(err: unknown): MatrixError {
  if (err instanceof MatrixError) return err;
  if (err instanceof Error) {
    return new MatrixError({
      code: "INTERNAL_ERROR",
      message: "An unexpected internal error occurred.",
      cause: err,
    });
  }
  return new MatrixError({
    code: "INTERNAL_ERROR",
    message: "An unexpected internal error occurred.",
  });
}
