import { MatrixError } from "../../shared/errors";

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  idempotent?: boolean;
  signal?: AbortSignal;
}

export function parseRetryAfterHeader(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.min(seconds, 60);
  }
  const parsedDate = Date.parse(headerValue);
  if (!Number.isNaN(parsedDate)) {
    const diff = Math.ceil((parsedDate - Date.now()) / 1000);
    return diff > 0 ? Math.min(diff, 60) : 1;
  }
  return undefined;
}

function extractProviderErrorDetail(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown; type?: unknown } | string;
      message?: unknown;
    };
    const msg =
      typeof parsed.error === "string"
        ? parsed.error
        : typeof parsed.error?.message === "string"
          ? parsed.error.message
          : typeof parsed.message === "string"
            ? parsed.message
            : "";
    if (msg) {
      return msg.replace(/(?:sk-|AIza|key=)[A-Za-z0-9._-]+/gi, "[REDACTED]").slice(0, 140);
    }
  } catch {
    // Plain-text body fallback below
  }
  return trimmed.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 120);
}

export function normalizeHttpProviderError(
  providerId: string,
  status: number,
  bodyText: string,
  retryAfterHeader: string | null = null,
): MatrixError {
  const snippet = bodyText.slice(0, 240);
  const detail = extractProviderErrorDetail(bodyText);
  const suffix = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403) {
    return new MatrixError({
      code: "INVALID_API_KEY",
      message: `Provider "${providerId}" rejected authentication credentials (HTTP ${status})${suffix}`,
      statusCode: 401,
      retryable: false,
      details: { providerId, status },
    });
  }
  if (status === 429) {
    const retryAfterSeconds = parseRetryAfterHeader(retryAfterHeader) ?? 5;
    return new MatrixError({
      code: "RATE_LIMITED",
      message: `Provider "${providerId}" rate limit reached. Retry after ${retryAfterSeconds}s.${suffix}`,
      statusCode: 429,
      retryable: true,
      retryAfterSeconds,
      details: { providerId, status },
    });
  }
  if (status === 400 && /context|token|length/i.test(snippet)) {
    return new MatrixError({
      code: "CONTEXT_EXCEEDED",
      message: `Request exceeded context limit on provider "${providerId}"${suffix}`,
      statusCode: 400,
      retryable: false,
      details: { providerId, status },
    });
  }
  if (status >= 500 || status === 408) {
    return new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message: `Provider "${providerId}" returned transient server error (HTTP ${status})${suffix}`,
      statusCode: 503,
      retryable: true,
      details: { providerId, status },
    });
  }
  return new MatrixError({
    code: "PROVIDER_UNAVAILABLE",
    message: `Provider "${providerId}" request failed (HTTP ${status})${suffix}`,
    statusCode: 502,
    retryable: false,
    details: { providerId, status },
  });
}

export async function fetchWithResilience(
  url: string,
  init: RequestInit,
  providerId: string,
  options: RetryOptions = {},
): Promise<Response> {
  const maxRetries = options.idempotent === false ? 0 : (options.maxRetries ?? 2);
  const baseDelayMs = options.baseDelayMs ?? 350;
  const maxDelayMs = options.maxDelayMs ?? 5000;
  const timeoutMs = options.timeoutMs ?? 45000;

  let lastError: MatrixError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new MatrixError({
        code: "TIMEOUT",
        message: "Request aborted by caller.",
        retryable: false,
      });
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    try {
      const response = await fetch(url, {
        ...init,
        signal: combinedSignal,
      });

      if (response.ok) {
        return response;
      }

      const bodyText = await response.text().catch(() => "");
      const matrixErr = normalizeHttpProviderError(
        providerId,
        response.status,
        bodyText,
        response.headers.get("retry-after"),
      );

      if (!matrixErr.retryable || attempt >= maxRetries) {
        throw matrixErr;
      }

      lastError = matrixErr;
      const delayMs = matrixErr.retryAfterSeconds
        ? Math.min(matrixErr.retryAfterSeconds * 1000, maxDelayMs)
        : Math.min(baseDelayMs * 2 ** attempt + Math.random() * 150, maxDelayMs);

      await sleep(delayMs, options.signal);
    } catch (err) {
      if (err instanceof MatrixError) {
        if (!err.retryable || attempt >= maxRetries) throw err;
        lastError = err;
      } else if (err instanceof DOMException && err.name === "TimeoutError") {
        lastError = new MatrixError({
          code: "TIMEOUT",
          message: `Provider "${providerId}" timed out after ${timeoutMs}ms.`,
          retryable: true,
          cause: err,
        });
        if (attempt >= maxRetries) throw lastError;
      } else if (err instanceof DOMException && err.name === "AbortError") {
        throw new MatrixError({
          code: "TIMEOUT",
          message: "Generation cancelled.",
          retryable: false,
          cause: err,
        });
      } else {
        lastError = new MatrixError({
          code: "PROVIDER_UNAVAILABLE",
          message: `Network error calling provider "${providerId}".`,
          retryable: true,
          cause: err,
        });
        if (attempt >= maxRetries) throw lastError;
      }

      const delayMs = Math.min(baseDelayMs * 2 ** attempt + Math.random() * 150, maxDelayMs);
      await sleep(delayMs, options.signal);
    }
  }

  throw (
    lastError ??
    new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message: `Provider "${providerId}" failed after retries.`,
    })
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
