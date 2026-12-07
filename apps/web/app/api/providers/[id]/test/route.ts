import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { decryptSecret } from "@matrix/config/crypto";
import { getEnv } from "@matrix/config/env";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import {
  buildAdapterFromCredentials,
  getProviderUsageSummaries,
} from "@matrix/model-gateway/gateway";
import {
  discoverProviderModels,
  resolveAndVerifyBestModel,
} from "@matrix/model-gateway/model-discovery";
import { resetCircuitBreaker } from "@matrix/model-gateway/routing/resilience";
import type { ProviderId } from "@matrix/model-gateway/types";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";

function resolveEnvApiKey(providerId: string): string | undefined {
  const env = getEnv();
  const envMap: Record<string, string | undefined> = {
    openai: env.OPENAI_API_KEY,
    gemini: env.GOOGLE_GEMINI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
    custom_openai: env.CUSTOM_LLM_API_KEY,
    groq: env.GROQ_API_KEY,
    mistral: env.MISTRAL_API_KEY,
    deepseek: env.DEEPSEEK_API_KEY,
  };
  return envMap[providerId];
}

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing provider id." });

  const prisma = getDb();
  const provider = await prisma.modelProvider.findUnique({
    where: { id },
    include: { secrets: { take: 1, orderBy: { updatedAt: "desc" } } },
  });
  const owned = assertTenantOwnership(provider, auth, "Model provider");

  const secret = owned.secrets[0];
  let apiKey: string | undefined;
  let keySource: "saved" | "env_fallback" = "saved";

  if (secret) {
    apiKey = decryptSecret({
      ciphertext: secret.ciphertext,
      iv: secret.iv,
      authTag: secret.authTag,
    });
    keySource = "saved";
  } else {
    apiKey = resolveEnvApiKey(owned.providerId);
    keySource = "env_fallback";
  }

  if (!apiKey) {
    throw new MatrixError({
      code: "INVALID_API_KEY",
      message: "No encrypted API key saved for this provider.",
    });
  }

  const providerId = owned.providerId as ProviderId;
  const adapter = buildAdapterFromCredentials({
    providerId,
    apiKey,
    baseUrl: owned.baseUrl ?? undefined,
    defaultModel: owned.defaultModel,
  });

  const [initialHealth, discovered] = await Promise.all([
    adapter.healthCheck(),
    discoverProviderModels({
      providerId,
      apiKey,
      baseUrl: owned.baseUrl ?? undefined,
    }),
  ]);

  let health = initialHealth;
  let activeModel = owned.defaultModel;
  let autoUpdatedModel: string | undefined;

  // If current defaultModel failed with a non-auth error (e.g. model deprecated/missing) and live /models succeeded,
  // automatically heal onto the best verified working model returned by the API!
  if (
    !initialHealth.ok &&
    initialHealth.errorCode !== "INVALID_API_KEY" &&
    discovered.ok &&
    discovered.source === "live_api" &&
    discovered.models.length > 0 &&
    !discovered.models.some((m) => m.id === owned.defaultModel)
  ) {
    const healed = await resolveAndVerifyBestModel({
      providerId,
      apiKey,
      baseUrl: owned.baseUrl ?? undefined,
      autoVerifyCandidates: true,
    });
    if (healed.health?.ok) {
      health = {
        ...healed.health,
        message: `Auto-selected verified model "${healed.selectedModelId}" (replaced unavailable "${owned.defaultModel}")`,
      };
      activeModel = healed.selectedModelId;
      autoUpdatedModel = healed.selectedModelId;
    }
  }

  const scopeKey = `${auth.tenantId}:${auth.userId}`;
  if (health.ok) {
    resetCircuitBreaker(owned.providerId, scopeKey);
  }

  await prisma.modelProvider.update({
    where: { id: owned.id },
    data: {
      ...(autoUpdatedModel ? { defaultModel: autoUpdatedModel } : {}),
      lastHealthStatus: health.ok ? "ok" : health.errorCode || "error",
      lastHealthMessage: health.message || (health.ok ? "Connection verified" : "Failed"),
      lastCheckedAt: new Date(),
    },
  });

  const usageMap = await getProviderUsageSummaries(auth, [owned.providerId]);
  const usage = usageMap[owned.providerId] ?? null;

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "provider.tested",
    resource: `provider:${owned.providerId}`,
    outcome: health.ok ? "success" : "failure",
    detail: {
      keySource,
      modelTested: health.modelTested ?? activeModel,
      autoUpdatedModel,
      discoveredCount: discovered.models.length,
      latencyMs: health.latencyMs,
      errorCode: health.errorCode,
      keyValid: health.keyValid,
      inferenceOk: health.inferenceOk,
    },
  });

  return NextResponse.json({
    health: {
      ...health,
      keySource,
      autoUpdatedModel,
    },
    usage,
    discoveredModels: discovered.models,
    recommendedModelId: discovered.recommendedModelId,
    discoverySource: discovered.source,
  });
});
