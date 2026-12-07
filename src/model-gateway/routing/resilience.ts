import { MatrixError } from "../../shared/errors";

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  idempotent?: boolean;
  signal?: AbortSignal;
  /** Skip multi-second sleeps on long 429 Retry-After so cross-provider failover triggers immediately. */
  fastFailover?: boolean;
  /** Optional tenant/user scoping key for circuit breaker isolation (falls back to providerId). */
  circuitScopeKey?: string;
}

export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt?: number;
  cooldownRemainingMs: number;
  lastFailureMessage?: string;
}

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_WINDOW_MS = 60_000;
const CIRCUIT_COOLDOWN_MS = 25_000;

interface CircuitRecord {
  failures: number[];
  openedAt?: number;
  lastFailureMessage?: string;
}

const circuitStore = new Map<string, CircuitRecord>();

export function getCircuitKey(providerId: string, scopeKey?: string): string {
  return scopeKey ? `${scopeKey}:${providerId}` : providerId;
}

export function getProviderCircuitSnapshot(
  providerId: string,
  scopeKey?: string,
  now = Date.now(),
): CircuitSnapshot {
  const rec = circuitStore.get(getCircuitKey(providerId, scopeKey));
  if (!rec) {
    return { state: "closed", consecutiveFailures: 0, cooldownRemainingMs: 0 };
  }
  const activeFailures = rec.failures.filter((ts) => now - ts <= CIRCUIT_WINDOW_MS);
  if (rec.openedAt) {
    const elapsed = now - rec.openedAt;
    if (elapsed < CIRCUIT_COOLDOWN_MS) {
      return {
        state: "open",
        consecutiveFailures: activeFailures.length,
        openedAt: rec.openedAt,
        cooldownRemainingMs: CIRCUIT_COOLDOWN_MS - elapsed,
        lastFailureMessage: rec.lastFailureMessage,
      };
    }
    return {
      state: "half_open",
      consecutiveFailures: activeFailures.length,
      openedAt: rec.openedAt,
      cooldownRemainingMs: 0,
      lastFailureMessage: rec.lastFailureMessage,
    };
  }
  return {
    state: "closed",
    consecutiveFailures: activeFailures.length,
    cooldownRemainingMs: 0,
    lastFailureMessage: rec.lastFailureMessage,
  };
}

export function isCircuitOpen(providerId: string, scopeKey?: string): boolean {
  return getProviderCircuitSnapshot(providerId, scopeKey).state === "open";
}

export function recordCircuitSuccess(providerId: string, scopeKey?: string): void {
  circuitStore.delete(getCircuitKey(providerId, scopeKey));
}

export function recordCircuitFailure(
  providerId: string,
  err: unknown,
  scopeKey?: string,
  now = Date.now(),
): void {
  if (providerId === "mock") return;
  if (err instanceof MatrixError && err.code === "TIMEOUT" && err.message.includes("cancelled")) {
    return;
  }
  const key = getCircuitKey(providerId, scopeKey);
  const existing = circuitStore.get(key) ?? { failures: [] };
  const recent = existing.failures.filter((ts) => now - ts <= CIRCUIT_WINDOW_MS);
  recent.push(now);
  const msg = err instanceof Error ? err.message.slice(0, 180) : "Provider failure";

  // Auth failures or >=3 consecutive transient failures open the circuit briefly so healthy fallbacks run first
  const shouldOpen =
    (err instanceof MatrixError && err.code === "INVALID_API_KEY") ||
    recent.length >= CIRCUIT_FAILURE_THRESHOLD;

  circuitStore.set(key, {
    failures: recent,
    openedAt: shouldOpen ? now : existing.openedAt,
    lastFailureMessage: msg,
  });
}

export function resetCircuitBreaker(providerId?: string, scopeKey?: string): void {
  if (!providerId) {
    circuitStore.clear();
    return;
  }
  circuitStore.delete(getCircuitKey(providerId, scopeKey));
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
  if (status >= 500 || status === 408 || status === 409 || status === 425) {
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

      if (options.fastFailover && matrixErr.retryAfterSeconds && matrixErr.retryAfterSeconds > 3) {
        throw matrixErr;
      }

      lastError = matrixErr;
      const cap = matrixErr.retryAfterSeconds
        ? Math.min(matrixErr.retryAfterSeconds * 1000, maxDelayMs)
        : Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
      // Full-jitter backoff avoids synchronized retry bursts while keeping failover responsive
      const delayMs = matrixErr.retryAfterSeconds
        ? cap
        : Math.max(80, Math.round(cap * (0.5 + Math.random() * 0.5)));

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
