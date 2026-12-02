import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { decryptSecret, encryptSecret, maskSecret } from "@matrix/config/crypto";
import { getConfiguredCapabilitiesSummary, getEnv } from "@matrix/config/env";
import { getDb } from "@matrix/database/client";
import { KNOWN_MODELS } from "@matrix/model-gateway/capability-registry";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";

const UpsertProviderSchema = z.object({
  providerId: z.enum([
    "openai",
    "gemini",
    "anthropic",
    "custom_openai",
    "groq",
    "mistral",
    "deepseek",
  ]),
  displayName: z.string().min(2).max(80),
  apiKey: z.string().min(6).max(300).optional(),
  baseUrl: z.string().url().optional().or(z.literal("")),
  defaultModel: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  allowFailover: z.boolean().default(true),
  priority: z.number().int().min(1).max(999).optional(),
  taskRouting: z.record(z.string(), z.string()).optional(),
});

function parsePriority(parametersJson?: string | null): number {
  if (!parametersJson) return 100;
  try {
    const parsed = JSON.parse(parametersJson) as { priority?: unknown };
    if (typeof parsed.priority === "number" && Number.isFinite(parsed.priority)) {
      return parsed.priority;
    }
  } catch {
    // ignore malformed JSON
  }
  return 100;
}

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const saved = await getDb().modelProvider.findMany({
    where: { tenantId: auth.tenantId, userId: auth.userId },
    include: {
      secrets: {
        select: {
          id: true,
          keyHint: true,
          ciphertext: true,
          iv: true,
          authTag: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 1,
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  const envSummary = getConfiguredCapabilitiesSummary();
  const envConfiguredMap: Record<string, boolean> = {
    openai: envSummary.providers.openai,
    gemini: envSummary.providers.gemini,
    anthropic: envSummary.providers.anthropic,
    custom_openai: envSummary.providers.customOpenAI,
    groq: envSummary.providers.groq,
    mistral: envSummary.providers.mistral,
    deepseek: envSummary.providers.deepseek,
  };

  const providers = saved
    .map((p) => {
      const sec = p.secrets[0];
      let keyStatus: "saved" | "decrypt_error" | "env_fallback" | "missing" =
        "missing";
      if (sec) {
        try {
          decryptSecret({
            ciphertext: sec.ciphertext,
            iv: sec.iv,
            authTag: sec.authTag,
          });
          keyStatus = "saved";
        } catch {
          keyStatus = "decrypt_error";
        }
      } else if (envConfiguredMap[p.providerId]) {
        keyStatus = "env_fallback";
      }

      return {
        id: p.id,
        providerId: p.providerId,
        displayName: p.displayName,
        baseUrl: p.baseUrl,
        defaultModel: p.defaultModel,
        enabled: p.enabled,
        allowFailover: p.allowFailover,
        priority: parsePriority(p.parametersJson),
        keyHint: sec?.keyHint ?? null,
        keyStatus,
        lastHealthStatus: p.lastHealthStatus,
        lastHealthMessage: p.lastHealthMessage,
        lastCheckedAt: p.lastCheckedAt,
        capabilities: KNOWN_MODELS[p.providerId as keyof typeof KNOWN_MODELS] ?? [],
        taskRouting: p.taskRoutingJson ? JSON.parse(p.taskRoutingJson) : {},
      };
    })
    .sort((a, b) => a.priority - b.priority);

  return NextResponse.json({
    providers,
    environmentConfigured: envSummary.providers,
  });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, UpsertProviderSchema);
  const prisma = getDb();

  const existingProvider = await prisma.modelProvider.findUnique({
    where: {
      tenantId_userId_providerId: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        providerId: body.providerId,
      },
    },
    include: { secrets: { select: { id: true }, take: 1 } },
  });

  const env = getEnv();
  const envKeyMap: Record<string, string | undefined> = {
    openai: env.OPENAI_API_KEY,
    gemini: env.GOOGLE_GEMINI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
    custom_openai: env.CUSTOM_LLM_API_KEY,
    groq: env.GROQ_API_KEY,
    mistral: env.MISTRAL_API_KEY,
    deepseek: env.DEEPSEEK_API_KEY,
  };
  const hasSavedSecret = Boolean(existingProvider?.secrets.length);
  const hasEnvKey = Boolean(envKeyMap[body.providerId]);

  if (!body.apiKey && !hasSavedSecret && !hasEnvKey) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `API key is required when configuring "${body.displayName}" for the first time.`,
    });
  }

  let existingParams: Record<string, unknown> = {};
  if (existingProvider?.parametersJson) {
    try {
      existingParams = JSON.parse(existingProvider.parametersJson) as Record<
        string,
        unknown
      >;
    } catch {
      existingParams = {};
    }
  }
  const existingCount = await prisma.modelProvider.count({
    where: { tenantId: auth.tenantId, userId: auth.userId },
  });
  const nextPriority =
    body.priority ??
    (typeof existingParams.priority === "number"
      ? existingParams.priority
      : (existingCount + 1) * 10);
  const mergedParamsJson = JSON.stringify({
    ...existingParams,
    priority: nextPriority,
  });

  const shouldResetHealth = Boolean(
    body.apiKey ||
      (existingProvider &&
        (existingProvider.defaultModel !== body.defaultModel ||
          (existingProvider.baseUrl || null) !== (body.baseUrl || null))),
  );

  const provider = await prisma.modelProvider.upsert({
    where: {
      tenantId_userId_providerId: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        providerId: body.providerId,
      },
    },
    create: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      providerId: body.providerId,
      displayName: body.displayName,
      baseUrl: body.baseUrl || null,
      defaultModel: body.defaultModel,
      enabled: body.enabled,
      allowFailover: body.allowFailover,
      parametersJson: mergedParamsJson,
      taskRoutingJson: body.taskRouting ? JSON.stringify(body.taskRouting) : null,
    },
    update: {
      displayName: body.displayName,
      baseUrl: body.baseUrl || null,
      defaultModel: body.defaultModel,
      enabled: body.enabled,
      allowFailover: body.allowFailover,
      parametersJson: mergedParamsJson,
      taskRoutingJson: body.taskRouting ? JSON.stringify(body.taskRouting) : undefined,
      ...(shouldResetHealth
        ? { lastHealthStatus: null, lastHealthMessage: null, lastCheckedAt: null }
        : {}),
    },
  });

  if (body.apiKey) {
    const enc = encryptSecret(body.apiKey);
    const hint = maskSecret(body.apiKey);
    await prisma.encryptedSecret.deleteMany({
      where: { modelProviderId: provider.id },
    });
    await prisma.encryptedSecret.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        modelProviderId: provider.id,
        secretName: `${body.providerId}_api_key`,
        keyHint: hint,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
      },
    });
  }

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "provider.upserted",
    resource: `provider:${provider.providerId}`,
    outcome: "success",
    detail: {
      hasApiKeyUpdate: Boolean(body.apiKey),
      enabled: body.enabled,
      priority: nextPriority,
    },
  });

  return NextResponse.json({
    provider: {
      id: provider.id,
      providerId: provider.providerId,
      displayName: provider.displayName,
      defaultModel: provider.defaultModel,
      enabled: provider.enabled,
      allowFailover: provider.allowFailover,
      priority: nextPriority,
      keyHint: body.apiKey ? maskSecret(body.apiKey) : undefined,
    },
  });
});
