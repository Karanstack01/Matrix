import crypto from "node:crypto";

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(sk-[a-zA-Z0-9_-]{12,})\b/g, "[REDACTED_API_KEY]"],
  [/\b(sk-ant-[a-zA-Z0-9_-]{12,})\b/g, "[REDACTED_ANTHROPIC_KEY]"],
  [/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_GOOGLE_KEY]"],
  [/\b(gsk_[a-zA-Z0-9]{16,})\b/g, "[REDACTED_GROQ_KEY]"],
  [/\b(ya29\.[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_OAUTH_TOKEN]"],
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED_TOKEN]"],
];

const SENSITIVE_KEY_REGEX =
  /(password|secret|token|apiKey|api_key|authorization|cookie|refresh|ciphertext|privateKey|credential)/i;

/**
 * Redacts API keys, bearer tokens, OAuth tokens, and sensitive fields before logging.
 */
export function redactString(input: string): string {
  let result = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_REGEX.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogContext {
  requestId?: string;
  userId?: string;
  tenantId?: string;
  component?: string;
  [key: string]: unknown;
}

export function createRequestId(): string {
  return `req_${crypto.randomBytes(8).toString("hex")}`;
}

export function logEvent(
  level: LogLevel,
  message: string,
  context: LogContext = {},
) {
  if (process.env.NODE_ENV === "test" && level !== "error") {
    return;
  }
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: redactString(message),
    ...(redactValue(context) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}
