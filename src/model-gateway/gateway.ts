import { decryptSecret } from "../config/crypto";
import { getEnv } from "../config/env";
import { getDb, type AuthContext } from "../database/client";
import { recordAuditLog, recordModelUsage } from "../observability/audit";
import { logEvent, redactString } from "../observability/logger";
import { MatrixError } from "../shared/errors";
import { AnthropicAdapter } from "./adapters/anthropic";
import { GeminiAdapter } from "./adapters/gemini";
import { MockModelAdapter } from "./adapters/mock";
import { OpenAIAdapter } from "./adapters/openai";
import { OpenAICompatibleAdapter } from "./adapters/openai-compatible";
import { estimateCostUsd, findModelDescriptor, modelSupportsCapabilities } from "./capability-registry";
import {
  getProviderCircuitSnapshot,
  recordCircuitFailure,
  recordCircuitSuccess,
  type CircuitState,
} from "./routing/resilience";
import {
  selectModelRoutes,
  type ConfiguredProviderEntry,
  type RouteCandidate,
} from "./routing/router";
import type {
  ModelAdapter,
  ModelCapability,
  ModelRequest,
  ModelResponse,
  ModelStreamChunk,
  ProviderId,
} from "./types";

export function buildAdapterFromCredentials(params: {
  providerId: ProviderId;
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}): ModelAdapter {
  switch (params.providerId) {
    case "openai":
      return new OpenAIAdapter({
        apiKey: params.apiKey,
        baseUrl: params.baseUrl,
        defaultModel: params.defaultModel,
      });
    case "gemini":
      return new GeminiAdapter({
        apiKey: params.apiKey,
        baseUrl: params.baseUrl,
        defaultModel: params.defaultModel,
      });
    case "anthropic":
      return new AnthropicAdapter({
        apiKey: params.apiKey,
        baseUrl: params.baseUrl,
        defaultModel: params.defaultModel,
      });
    case "custom_openai":
    case "groq":
    case "mistral":
    case "deepseek":
      return new OpenAICompatibleAdapter({
        providerId: params.providerId,
        apiKey: params.apiKey,
        baseUrl: params.baseUrl,
        defaultModel: params.defaultModel,
      });
    case "mock":
      return new MockModelAdapter();
  }
}

export async function resolveConfiguredProvidersForUser(
  ctx?: Pick<AuthContext, "userId" | "tenantId">,
): Promise<ConfiguredProviderEntry[]> {
  const env = getEnv();
  const entries = new Map<ProviderId, ConfiguredProviderEntry>();

  // 1. Load environment-configured server providers (never exposed to frontend)
  if (env.OPENAI_API_KEY) {
    const model = env.OPENAI_DEFAULT_MODEL || "gpt-4.1-mini";
    entries.set("openai", {
      providerId: "openai",
      adapter: buildAdapterFromCredentials({
        providerId: "openai",
        apiKey: env.OPENAI_API_KEY,
        baseUrl: env.OPENAI_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }
  if (env.GOOGLE_GEMINI_API_KEY) {
    const model = env.GEMINI_DEFAULT_MODEL || "gemini-2.5-flash";
    entries.set("gemini", {
      providerId: "gemini",
      adapter: buildAdapterFromCredentials({
        providerId: "gemini",
        apiKey: env.GOOGLE_GEMINI_API_KEY,
        baseUrl: env.GEMINI_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }
  if (env.ANTHROPIC_API_KEY) {
    const model = env.ANTHROPIC_DEFAULT_MODEL || "claude-sonnet-4-20250514";
    entries.set("anthropic", {
      providerId: "anthropic",
      adapter: buildAdapterFromCredentials({
        providerId: "anthropic",
        apiKey: env.ANTHROPIC_API_KEY,
        baseUrl: env.ANTHROPIC_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }
  if (env.CUSTOM_LLM_API_KEY && env.CUSTOM_LLM_BASE_URL) {
    const model = env.CUSTOM_LLM_DEFAULT_MODEL || "custom-model";
    entries.set("custom_openai", {
      providerId: "custom_openai",
      adapter: buildAdapterFromCredentials({
        providerId: "custom_openai",
        apiKey: env.CUSTOM_LLM_API_KEY,
        baseUrl: env.CUSTOM_LLM_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }
  if (env.GROQ_API_KEY) {
    const model = env.GROQ_DEFAULT_MODEL || "llama-3.3-70b-versatile";
    entries.set("groq", {
      providerId: "groq",
      adapter: buildAdapterFromCredentials({
        providerId: "groq",
        apiKey: env.GROQ_API_KEY,
        baseUrl: env.GROQ_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }
  if (env.MISTRAL_API_KEY) {
    const model = env.MISTRAL_DEFAULT_MODEL || "mistral-large-latest";
    entries.set("mistral", {
      providerId: "mistral",
      adapter: buildAdapterFromCredentials({
        providerId: "mistral",
        apiKey: env.MISTRAL_API_KEY,
        baseUrl: env.MISTRAL_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }
  if (env.DEEPSEEK_API_KEY) {
    const model = env.DEEPSEEK_DEFAULT_MODEL || "deepseek-chat";
    entries.set("deepseek", {
      providerId: "deepseek",
      adapter: buildAdapterFromCredentials({
        providerId: "deepseek",
        apiKey: env.DEEPSEEK_API_KEY,
        baseUrl: env.DEEPSEEK_BASE_URL,
        defaultModel: model,
      }),
      defaultModel: model,
      enabled: true,
      allowFailover: true,
    });
  }

  // 2. Overlay user/tenant saved provider configurations & encrypted DB secrets
  if (ctx) {
    const savedProviders = await getDb().modelProvider.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId },
      include: { secrets: { take: 5, orderBy: { updatedAt: "desc" } } },
    });

    const envKeyMap: Partial<Record<ProviderId, string | undefined>> = {
      openai: env.OPENAI_API_KEY,
      gemini: env.GOOGLE_GEMINI_API_KEY,
      anthropic: env.ANTHROPIC_API_KEY,
      custom_openai: env.CUSTOM_LLM_API_KEY,
      groq: env.GROQ_API_KEY,
      mistral: env.MISTRAL_API_KEY,
      deepseek: env.DEEPSEEK_API_KEY,
    };

    for (const sp of savedProviders) {
      const pid = sp.providerId as ProviderId;
      if (pid === "mock") continue;

      const candidateKeys: string[] = [];
      for (const sec of sp.secrets) {
        try {
          const decrypted = decryptSecret({
            ciphertext: sec.ciphertext,
            iv: sec.iv,
            authTag: sec.authTag,
          });
          if (decrypted && !candidateKeys.includes(decrypted)) {
            candidateKeys.push(decrypted);
          }
        } catch (err) {
          logEvent("error", "Failed to decrypt provider key", {
            providerId: pid,
            error: err instanceof Error ? err.message : "unknown",
          });
        }
      }

      const envBackupKey = envKeyMap[pid];
      if (envBackupKey && !candidateKeys.includes(envBackupKey)) {
        candidateKeys.push(envBackupKey);
      }

      if (candidateKeys.length === 0) continue;

      const buildWithFailoverKeys = (): ModelAdapter => {
        const keyAdapters = candidateKeys.map((k) =>
          buildAdapterFromCredentials({
            providerId: pid,
            apiKey: k,
            baseUrl: sp.baseUrl ?? undefined,
            defaultModel: sp.defaultModel,
          }),
        );
        if (keyAdapters.length === 1) return keyAdapters[0]!;
        return {
          providerId: pid,
          async generate(req) {
            let lastErr: unknown;
            for (const ad of keyAdapters) {
              try {
                return await ad.generate(req);
              } catch (err) {
                lastErr = err;
                if (req.signal?.aborted) throw err;
              }
            }
            throw lastErr;
          },
          async *stream(req) {
            let lastErr: unknown;
            for (const ad of keyAdapters) {
              let yielded = false;
              let gotText = false;
              try {
                if (!ad.stream) {
                  const full = await ad.generate(req);
                  if (full.text?.trim()) {
                    yielded = true;
                    gotText = true;
                    yield { type: "delta", text: full.text };
                  }
                  if (gotText) {
                    yield { type: "done", response: full };
                    return;
                  }
                  continue;
                }
                for await (const chunk of ad.stream(req)) {
                  if (chunk.type === "delta" && chunk.text) {
                    yielded = true;
                    gotText = true;
                  } else if (chunk.type === "done" && chunk.response.text?.trim()) {
                    gotText = true;
                  }
                  yield chunk;
                }
                if (gotText) return;
              } catch (err) {
                lastErr = err;
                if (yielded || req.signal?.aborted) throw err;
              }
            }
            if (lastErr) throw lastErr;
          },
          listModels() {
            return keyAdapters[0]!.listModels();
          },
          async healthCheck() {
            for (const ad of keyAdapters) {
              const hc = await ad.healthCheck();
              if (hc.ok) return hc;
            }
            return keyAdapters[0]!.healthCheck();
          },
        };
      };

      let taskRouting: Partial<Record<string, string>> | undefined;
      if (sp.taskRoutingJson) {
        try {
          taskRouting = JSON.parse(sp.taskRoutingJson) as Partial<
            Record<string, string>
          >;
        } catch {
          // ignore malformed routing JSON
        }
      }

      let priority = 100;
      if (sp.parametersJson) {
        try {
          const parsedParams = JSON.parse(sp.parametersJson) as { priority?: unknown };
          if (typeof parsedParams.priority === "number" && Number.isFinite(parsedParams.priority)) {
            priority = parsedParams.priority;
          }
        } catch {
          // ignore malformed parameters JSON
        }
      }

      entries.set(pid, {
        providerId: pid,
        adapter: buildWithFailoverKeys(),
        defaultModel: sp.defaultModel,
        enabled: sp.enabled,
        allowFailover: sp.allowFailover,
        priority,
        lastHealthStatus: sp.lastHealthStatus,
        taskRouting,
      });
    }
  }

  // 3. Explicit mock adapter ONLY when MATRIX_ALLOW_MOCK_PROVIDER=true
  if (env.MATRIX_ALLOW_MOCK_PROVIDER) {
    entries.set("mock", {
      providerId: "mock",
      adapter: new MockModelAdapter(),
      defaultModel: "matrix-local-mock",
      enabled: true,
      allowFailover: false,
      priority: 999,
    });
  }

  return Array.from(entries.values()).sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );
}

async function recordPassiveProviderFailure(
  ctx: GatewayExecutionContext,
  providerId: ProviderId,
  err: unknown,
): Promise<void> {
  if (!ctx.auth || providerId === "mock") return;
  if (err instanceof MatrixError && err.code === "TIMEOUT" && err.message.includes("cancelled")) {
    return;
  }
  const errCode =
    err instanceof MatrixError ? err.code : "PROVIDER_UNAVAILABLE";
  const safeMsg = redactString(
    err instanceof Error ? err.message : "Provider call failed",
  ).slice(0, 260);
  if (!ctx.providersOverride) {
    try {
      await getDb().modelProvider.updateMany({
        where: {
          tenantId: ctx.auth.tenantId,
          userId: ctx.auth.userId,
          providerId,
        },
        data: {
          lastHealthStatus: errCode,
          lastHealthMessage: safeMsg,
          lastCheckedAt: new Date(),
        },
      });
    } catch {
      // Non-blocking passive status update
    }
  }
  await recordAuditLog({
    tenantId: ctx.auth.tenantId,
    userId: ctx.auth.userId,
    requestId: ctx.requestId,
    action: "model.provider.error",
    resource: `provider:${providerId}`,
    outcome: "failure",
    detail: {
      providerId,
      errorCode: errCode,
      problemStatement: safeMsg,
      taskType: ctx.taskType,
    },
  });
}

async function recordPassiveProviderSuccess(
  ctx: GatewayExecutionContext,
  providerId: ProviderId,
): Promise<void> {
  if (!ctx.auth || ctx.providersOverride || providerId === "mock") return;
  try {
    await getDb().modelProvider.updateMany({
      where: {
        tenantId: ctx.auth.tenantId,
        userId: ctx.auth.userId,
        providerId,
        NOT: { lastHealthStatus: "ok" },
      },
      data: {
        lastHealthStatus: "ok",
        lastHealthMessage: null,
        lastCheckedAt: new Date(),
      },
    });
  } catch {
    // Non-blocking recovery health reset
  }
}

export interface GatewayExecutionContext {
  auth?: AuthContext;
  requestId: string;
  taskType: string;
  complexity?: "simple" | "moderate" | "complex";
  requiredCapabilities: ModelCapability[];
  preferredProviderId?: ProviderId;
  preferredModelId?: string;
  allowFailover?: boolean;
  providersOverride?: ConfiguredProviderEntry[];
  failedProviderIds?: Set<ProviderId>;
  onFailover?: (info: {
    failedProviderId: ProviderId;
    nextProviderId: ProviderId;
    nextModelId: string;
    error: string;
  }) => void;
}

export interface GatewayResponse {
  response: ModelResponse;
  route: RouteCandidate;
  failoverUsed: boolean;
  latencyMs: number;
}

const SAME_PROVIDER_FALLBACK_MODEL: Partial<Record<ProviderId, Record<string, string>>> = {
  openai: {
    "gpt-4.1": "gpt-4.1-mini",
    "o4-mini": "gpt-4.1-mini",
  },
  gemini: {
    "gemini-2.5-pro": "gemini-2.5-flash",
  },
  anthropic: {
    "claude-opus-4-20250514": "claude-sonnet-4-20250514",
  },
};

interface RescueRouteCandidate extends RouteCandidate {
  forceModelOverride?: string;
}

function buildSameProviderFallbackCandidate(
  primary: RouteCandidate,
  requestedModel: string | undefined,
  requiredCapabilities: ModelCapability[],
): RescueRouteCandidate | null {
  const activeModel = requestedModel || primary.modelId;
  const fallbackModelId = SAME_PROVIDER_FALLBACK_MODEL[primary.providerId]?.[activeModel];
  if (!fallbackModelId || fallbackModelId === activeModel) return null;
  const descriptor = findModelDescriptor(primary.providerId, fallbackModelId);
  if (!descriptor) return null;
  if (!modelSupportsCapabilities(descriptor, requiredCapabilities).ok) return null;
  return {
    ...primary,
    modelId: fallbackModelId,
    descriptor,
    forceModelOverride: fallbackModelId,
    reason: `Same-provider fallback model (${activeModel} -> ${fallbackModelId})`,
  };
}

export interface ProviderUsageSummary {
  providerId: string;
  requests: number;
  successCount: number;
  failoverCount: number;
  errorCount: number;
  successRatePct: number;
  avgLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  last24hRequests: number;
  lastUsedAt: string | null;
  lastErrorCode: string | null;
  circuitState: CircuitState;
  circuitFailures: number;
}

export async function getProviderUsageSummaries(
  ctx: Pick<AuthContext, "tenantId" | "userId">,
  providerIds: string[],
): Promise<Record<string, ProviderUsageSummary>> {
  const prisma = getDb();
  const scopeKey = `${ctx.tenantId}:${ctx.userId}`;
  const cutoff24h = Date.now() - 24 * 3600 * 1000;
  const rows = await prisma.modelUsage.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(providerIds.length > 0 ? { providerId: { in: providerIds } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  const accMap = new Map<
    string,
    {
      requests: number;
      successCount: number;
      failoverCount: number;
      errorCount: number;
      totalLatency: number;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      last24hRequests: number;
      lastUsedAt: string | null;
      lastErrorCode: string | null;
    }
  >();

  for (const r of rows) {
    const cur = accMap.get(r.providerId) ?? {
      requests: 0,
      successCount: 0,
      failoverCount: 0,
      errorCount: 0,
      totalLatency: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      last24hRequests: 0,
      lastUsedAt: null,
      lastErrorCode: null,
    };
    cur.requests += 1;
    if (r.status === "error") {
      cur.errorCount += 1;
      if (!cur.lastErrorCode && r.errorCode) cur.lastErrorCode = r.errorCode;
    } else if (r.status === "failover") {
      cur.failoverCount += 1;
    } else {
      cur.successCount += 1;
    }
    cur.totalLatency += r.latencyMs;
    cur.inputTokens += r.inputTokens;
    cur.outputTokens += r.outputTokens;
    cur.estimatedCostUsd += r.estimatedCostUsd;
    if (r.createdAt.getTime() >= cutoff24h) cur.last24hRequests += 1;
    if (!cur.lastUsedAt) cur.lastUsedAt = r.createdAt.toISOString();
    accMap.set(r.providerId, cur);
  }

  const out: Record<string, ProviderUsageSummary> = {};
  for (const pid of providerIds) {
    const s = accMap.get(pid);
    const circuit = getProviderCircuitSnapshot(pid, scopeKey);
    const reqs = s?.requests ?? 0;
    const okReqs = (s?.successCount ?? 0) + (s?.failoverCount ?? 0);
    out[pid] = {
      providerId: pid,
      requests: reqs,
      successCount: s?.successCount ?? 0,
      failoverCount: s?.failoverCount ?? 0,
      errorCount: s?.errorCount ?? 0,
      successRatePct: reqs > 0 ? Math.round((okReqs / reqs) * 100) : 100,
      avgLatencyMs: reqs > 0 ? Math.round((s?.totalLatency ?? 0) / reqs) : 0,
      inputTokens: s?.inputTokens ?? 0,
      outputTokens: s?.outputTokens ?? 0,
      estimatedCostUsd: Number((s?.estimatedCostUsd ?? 0).toFixed(6)),
      last24hRequests: s?.last24hRequests ?? 0,
      lastUsedAt: s?.lastUsedAt ?? null,
      lastErrorCode: s?.lastErrorCode ?? null,
      circuitState: circuit.state,
      circuitFailures: circuit.consecutiveFailures,
    };
  }
  return out;
}

export async function generateViaGateway(
  request: Omit<ModelRequest, "model"> & { model?: string },
  ctx: GatewayExecutionContext,
): Promise<GatewayResponse> {
  const providers =
    ctx.providersOverride ?? (await resolveConfiguredProvidersForUser(ctx.auth));
  const circuitScope =
    !ctx.providersOverride && ctx.auth ? `${ctx.auth.tenantId}:${ctx.auth.userId}` : undefined;

  if (providers.length === 0) {
    throw new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message:
        "No AI model provider credentials are configured. Add an OpenAI, Gemini, Anthropic, or Custom OpenAI-compatible key in Settings -> Providers (or enable MATRIX_ALLOW_MOCK_PROVIDER=true for local simulation).",
      statusCode: 503,
    });
  }

  const routing = selectModelRoutes(providers, {
    taskType: ctx.taskType,
    complexity: ctx.complexity,
    requiredCapabilities: ctx.requiredCapabilities,
    preferredProviderId: ctx.preferredProviderId,
    preferredModelId: ctx.preferredModelId,
    allowCrossProviderFailover: ctx.allowFailover ?? true,
    excludeProviderIds: ctx.failedProviderIds,
    circuitScopeKey: circuitScope,
  });

  if (!routing.primary) {
    throw new MatrixError({
      code: "CAPABILITY_UNSUPPORTED",
      message: `No enabled provider satisfies required capabilities [${ctx.requiredCapabilities.join(", ")}].`,
      details: { rejected: routing.rejectedReasons },
    });
  }

  const attempts: RescueRouteCandidate[] = [routing.primary, ...routing.fallbacks];
  const rescueCandidate = buildSameProviderFallbackCandidate(
    routing.primary,
    request.model,
    ctx.requiredCapabilities,
  );
  if (rescueCandidate) {
    attempts.push(rescueCandidate);
  }
  let lastErr: unknown;
  let lastFailedId: ProviderId | null = null;
  let lastFailedMsg = "";

  for (let i = 0; i < attempts.length; i++) {
    const candidate = attempts[i]!;
    const resolvedModelId = candidate.forceModelOverride || request.model || candidate.modelId;
    if (i > 0 && lastFailedId) {
      ctx.onFailover?.({
        failedProviderId: lastFailedId,
        nextProviderId: candidate.providerId,
        nextModelId: resolvedModelId,
        error: lastFailedMsg,
      });
    }
    const start = Date.now();
    try {
      const response = await candidate.adapter.generate({
        ...request,
        model: resolvedModelId,
      });
      if (!response.text?.trim() && (!response.toolCalls || response.toolCalls.length === 0)) {
        throw new MatrixError({
          code: "PROVIDER_UNAVAILABLE",
          message: `Provider "${candidate.providerId}" (${resolvedModelId}) returned an empty completion.`,
          retryable: true,
        });
      }
      const latencyMs = Date.now() - start;

      if (!ctx.providersOverride) {
        recordCircuitSuccess(candidate.providerId, circuitScope);
      }

      if (ctx.auth) {
        await recordPassiveProviderSuccess(ctx, candidate.providerId);
        await recordModelUsage({
          tenantId: ctx.auth.tenantId,
          userId: ctx.auth.userId,
          requestId: ctx.requestId,
          providerId: candidate.providerId,
          modelId: resolvedModelId,
          taskType: ctx.taskType,
          inputTokens: response.usage?.inputTokens,
          outputTokens: response.usage?.outputTokens,
          latencyMs,
          estimatedCostUsd: estimateCostUsd(
            candidate.descriptor,
            response.usage?.inputTokens,
            response.usage?.outputTokens,
          ),
          status: i > 0 ? "failover" : "success",
        });
      }

      return {
        response,
        route: { ...candidate, modelId: resolvedModelId },
        failoverUsed: i > 0,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      lastErr = err;
      lastFailedId = candidate.providerId;
      lastFailedMsg = err instanceof Error ? err.message : "Provider error";
      ctx.failedProviderIds?.add(candidate.providerId);
      const errCode =
        err instanceof MatrixError ? err.code : "PROVIDER_UNAVAILABLE";

      if (!ctx.providersOverride) {
        recordCircuitFailure(candidate.providerId, err, circuitScope);
      }

      if (ctx.auth) {
        await recordModelUsage({
          tenantId: ctx.auth.tenantId,
          userId: ctx.auth.userId,
          requestId: ctx.requestId,
          providerId: candidate.providerId,
          modelId: resolvedModelId,
          taskType: ctx.taskType,
          latencyMs,
          status: "error",
          errorCode: errCode,
        });
        await recordPassiveProviderFailure(ctx, candidate.providerId, err);
      }

      // Do not failover blindly on non-idempotent calls or caller cancellation
      if (request.idempotent === false || request.signal?.aborted) {
        throw err;
      }
      logEvent("warn", "Model route failed; evaluating failover", {
        requestId: ctx.requestId,
        providerId: candidate.providerId,
        modelId: resolvedModelId,
        errorCode: errCode,
      });
    }
  }

  throw lastErr;
}

export async function* streamViaGateway(
  request: Omit<ModelRequest, "model"> & { model?: string },
  ctx: GatewayExecutionContext,
): AsyncIterable<ModelStreamChunk & { route?: RouteCandidate }> {
  const providers =
    ctx.providersOverride ?? (await resolveConfiguredProvidersForUser(ctx.auth));

  if (providers.length === 0) {
    throw new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message:
        "No AI model provider credentials are configured. Add an API key in Settings -> Providers or enable MATRIX_ALLOW_MOCK_PROVIDER=true for local simulation.",
      statusCode: 503,
    });
  }

  const circuitScope =
    !ctx.providersOverride && ctx.auth ? `${ctx.auth.tenantId}:${ctx.auth.userId}` : undefined;

  const routing = selectModelRoutes(providers, {
    taskType: ctx.taskType,
    complexity: ctx.complexity,
    requiredCapabilities: ctx.requiredCapabilities,
    preferredProviderId: ctx.preferredProviderId,
    preferredModelId: ctx.preferredModelId,
    allowCrossProviderFailover: ctx.allowFailover ?? true,
    excludeProviderIds: ctx.failedProviderIds,
    circuitScopeKey: circuitScope,
  });

  if (!routing.primary) {
    throw new MatrixError({
      code: "CAPABILITY_UNSUPPORTED",
      message: `No enabled provider supports [${ctx.requiredCapabilities.join(", ")}].`,
      details: { rejected: routing.rejectedReasons },
    });
  }

  const attempts: RescueRouteCandidate[] = [routing.primary, ...routing.fallbacks];
  const rescueCandidate = buildSameProviderFallbackCandidate(
    routing.primary,
    request.model,
    ctx.requiredCapabilities,
  );
  if (rescueCandidate) {
    attempts.push(rescueCandidate);
  }
  let lastErr: unknown;
  let lastFailedId: ProviderId | null = null;
  let lastFailedMsg = "";

  for (let i = 0; i < attempts.length; i++) {
    const candidate = attempts[i]!;
    const modelId = candidate.forceModelOverride || request.model || candidate.modelId;
    if (i > 0 && lastFailedId) {
      ctx.onFailover?.({
        failedProviderId: lastFailedId,
        nextProviderId: candidate.providerId,
        nextModelId: modelId,
        error: lastFailedMsg,
      });
    }
    const start = Date.now();
    let yieldedDelta = false;

    try {
      if (!candidate.adapter.stream) {
        const full = await candidate.adapter.generate({ ...request, model: modelId });
        if (!full.text?.trim()) {
          throw new MatrixError({
            code: "PROVIDER_UNAVAILABLE",
            message: `Provider "${candidate.providerId}" (${modelId}) returned an empty completion.`,
            retryable: true,
          });
        }
        yieldedDelta = true;
        yield { type: "delta", text: full.text, route: { ...candidate, modelId } };
        if (!ctx.providersOverride) {
          recordCircuitSuccess(candidate.providerId, circuitScope);
        }
        if (ctx.auth) {
          await recordPassiveProviderSuccess(ctx, candidate.providerId);
          await recordModelUsage({
            tenantId: ctx.auth.tenantId,
            userId: ctx.auth.userId,
            requestId: ctx.requestId,
            providerId: candidate.providerId,
            modelId,
            taskType: ctx.taskType,
            inputTokens: full.usage?.inputTokens,
            outputTokens: full.usage?.outputTokens,
            latencyMs: Date.now() - start,
            estimatedCostUsd: estimateCostUsd(
              candidate.descriptor,
              full.usage?.inputTokens,
              full.usage?.outputTokens,
            ),
            status: i > 0 ? "failover" : "success",
          });
        }
        yield { type: "done", response: full, route: { ...candidate, modelId } };
        return;
      }

      let finalResponse: ModelResponse = { text: "" };
      for await (const chunk of candidate.adapter.stream({ ...request, model: modelId })) {
        if (chunk.type === "delta" && chunk.text) {
          yieldedDelta = true;
          yield { ...chunk, route: { ...candidate, modelId } };
        } else if (chunk.type === "done") {
          finalResponse = chunk.response;
        }
      }

      if (!yieldedDelta && !finalResponse.text?.trim()) {
        throw new MatrixError({
          code: "PROVIDER_UNAVAILABLE",
          message: `Provider "${candidate.providerId}" completed without streaming any output.`,
          retryable: true,
        });
      }

      if (!yieldedDelta && finalResponse.text?.trim()) {
        yieldedDelta = true;
        yield { type: "delta", text: finalResponse.text, route: { ...candidate, modelId } };
      }

      const latencyMs = Date.now() - start;
      if (!ctx.providersOverride) {
        recordCircuitSuccess(candidate.providerId, circuitScope);
      }
      if (ctx.auth) {
        await recordPassiveProviderSuccess(ctx, candidate.providerId);
        await recordModelUsage({
          tenantId: ctx.auth.tenantId,
          userId: ctx.auth.userId,
          requestId: ctx.requestId,
          providerId: candidate.providerId,
          modelId,
          taskType: ctx.taskType,
          inputTokens: finalResponse.usage?.inputTokens,
          outputTokens: finalResponse.usage?.outputTokens,
          latencyMs,
          estimatedCostUsd: estimateCostUsd(
            candidate.descriptor,
            finalResponse.usage?.inputTokens,
            finalResponse.usage?.outputTokens,
          ),
          status: i > 0 ? "failover" : "success",
        });
      }
      yield { type: "done", response: finalResponse, route: { ...candidate, modelId } };
      return;
    } catch (err) {
      lastErr = err;
      lastFailedId = candidate.providerId;
      lastFailedMsg = err instanceof Error ? err.message : "Provider error";
      ctx.failedProviderIds?.add(candidate.providerId);
      if (!ctx.providersOverride) {
        recordCircuitFailure(candidate.providerId, err, circuitScope);
      }
      if (ctx.auth) {
        await recordModelUsage({
          tenantId: ctx.auth.tenantId,
          userId: ctx.auth.userId,
          requestId: ctx.requestId,
          providerId: candidate.providerId,
          modelId,
          taskType: ctx.taskType,
          latencyMs: Date.now() - start,
          status: "error",
          errorCode: err instanceof MatrixError ? err.code : "PROVIDER_UNAVAILABLE",
        });
        await recordPassiveProviderFailure(ctx, candidate.providerId, err);
      }
      // Cannot transparently failover mid-stream once tokens have already been yielded to client
      if (yieldedDelta || request.idempotent === false || request.signal?.aborted) {
        throw err;
      }
      logEvent("warn", "Stream route failed before first token; failing over", {
        requestId: ctx.requestId,
        providerId: candidate.providerId,
        modelId,
      });
    }
  }

  throw lastErr;
}
