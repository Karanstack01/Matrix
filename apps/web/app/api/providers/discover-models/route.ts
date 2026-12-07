import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { decryptSecret } from "@matrix/config/crypto";
import { getEnv } from "@matrix/config/env";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { discoverProviderModels } from "@matrix/model-gateway/model-discovery";
import type { ProviderId } from "@matrix/model-gateway/types";

const DiscoverModelsSchema = z.object({
  providerId: z.enum([
    "openai",
    "gemini",
    "anthropic",
    "custom_openai",
    "groq",
    "mistral",
    "deepseek",
  ]),
  apiKey: z.string().max(300).optional(),
  providerRecordId: z.string().min(1).optional(),
  baseUrl: z.string().url().optional().or(z.literal("")),
});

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

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, DiscoverModelsSchema);
  const prisma = getDb();

  let resolvedKey = body.apiKey?.trim() || "";
  let resolvedBaseUrl = body.baseUrl?.trim() || "";

  if (!resolvedKey && body.providerRecordId) {
    const rec = await prisma.modelProvider.findUnique({
      where: { id: body.providerRecordId },
      include: { secrets: { take: 1, orderBy: { updatedAt: "desc" } } },
    });
    const owned = assertTenantOwnership(rec, auth, "Model provider");
    if (!resolvedBaseUrl && owned.baseUrl) resolvedBaseUrl = owned.baseUrl;
    const sec = owned.secrets[0];
    if (sec) {
      resolvedKey = decryptSecret({
        ciphertext: sec.ciphertext,
        iv: sec.iv,
        authTag: sec.authTag,
      });
    }
  } else if (!resolvedKey) {
    const rec = await prisma.modelProvider.findUnique({
      where: {
        tenantId_userId_providerId: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          providerId: body.providerId,
        },
      },
      include: { secrets: { take: 1, orderBy: { updatedAt: "desc" } } },
    });
    if (rec && !resolvedBaseUrl && rec.baseUrl) resolvedBaseUrl = rec.baseUrl;
    const sec = rec?.secrets[0];
    if (sec) {
      try {
        resolvedKey = decryptSecret({
          ciphertext: sec.ciphertext,
          iv: sec.iv,
          authTag: sec.authTag,
        });
      } catch {
        resolvedKey = "";
      }
    }
  }

  if (!resolvedKey) {
    resolvedKey = resolveEnvApiKey(body.providerId) || "";
  }

  const result = await discoverProviderModels({
    providerId: body.providerId as ProviderId,
    apiKey: resolvedKey || undefined,
    baseUrl: resolvedBaseUrl || undefined,
  });

  return NextResponse.json(result);
});
