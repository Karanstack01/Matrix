import { z } from "zod";
import { decryptSecret, encryptSecret, maskSecret } from "../../config/crypto";
import { getEnv } from "../../config/env";
import { getDb, type AuthContext } from "../../database/client";
import { recordAuditLog } from "../../observability/audit";
import { MatrixError } from "../../shared/errors";

export type ConfigSource = "workspace" | "env" | "fallback" | "unconfigured";

export interface ResolvedGoogleOAuthClient {
  configured: boolean;
  source: ConfigSource;
  clientId?: string;
  clientSecret?: string;
  clientIdHint?: string | null;
  redirectUri: string;
}

export interface ResolvedWebSearchConfig {
  configured: boolean;
  disabled?: boolean;
  source: ConfigSource;
  provider: "tavily" | "serper" | "brave";
  apiKey?: string;
  baseUrl?: string;
  keyHint?: string | null;
}

export interface ResolvedMapsConfig {
  configured: boolean;
  disabled?: boolean;
  source: ConfigSource;
  provider: "nominatim" | "google" | "mapbox";
  apiKey?: string;
  keyHint?: string | null;
}

export const SaveGoogleOAuthClientSchema = z.object({
  service: z.literal("google_oauth_app"),
  clientId: z.string().min(10).max(300).optional(),
  clientSecret: z.string().min(8).max(300).optional(),
  redirectUri: z.string().url().max(400).optional(),
});

export const SaveWebSearchConfigSchema = z.object({
  service: z.literal("web_search"),
  provider: z.enum(["tavily", "serper", "brave"]).default("tavily"),
  apiKey: z.string().min(8).max(300).optional(),
  baseUrl: z.string().url().max(400).optional().or(z.literal("")),
});

export const SaveMapsConfigSchema = z.object({
  service: z.literal("maps"),
  provider: z.enum(["nominatim", "google", "mapbox"]).default("nominatim"),
  apiKey: z.string().min(8).max(300).optional(),
});

export const SaveIntegrationConfigSchema = z.discriminatedUnion("service", [
  SaveGoogleOAuthClientSchema,
  SaveWebSearchConfigSchema,
  SaveMapsConfigSchema,
]);

type ScopedIdentity = Pick<AuthContext, "tenantId" | "userId">;

async function getDecryptedWorkspaceSecret(
  ctx: ScopedIdentity,
  secretName: string,
): Promise<{ value: string; keyHint: string } | null> {
  const row = await getDb().encryptedSecret.findFirst({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      modelProviderId: null,
      secretName,
    },
    orderBy: { updatedAt: "desc" },
  });
  if (!row) return null;
  try {
    const value = decryptSecret({
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
    });
    return { value, keyHint: row.keyHint };
  } catch {
    return null;
  }
}

async function upsertWorkspaceSecret(
  ctx: ScopedIdentity,
  secretName: string,
  plaintext: string,
): Promise<string> {
  const prisma = getDb();
  const enc = encryptSecret(plaintext);
  const hint = maskSecret(plaintext);

  await prisma.encryptedSecret.deleteMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      modelProviderId: null,
      secretName,
    },
  });

  await prisma.encryptedSecret.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      modelProviderId: null,
      secretName,
      keyHint: hint,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      authTag: enc.authTag,
    },
  });
  return hint;
}

function parseMeta(raw?: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export async function resolveGoogleOAuthClient(
  ctx?: ScopedIdentity,
): Promise<ResolvedGoogleOAuthClient> {
  const env = getEnv(process.env.NODE_ENV === "test");

  // Prefer centralized backend environment OAuth credentials so SaaS clients never manually manage OAuth keys
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    return {
      configured: true,
      source: "env",
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      clientIdHint: maskSecret(env.GOOGLE_CLIENT_ID),
      redirectUri: env.GOOGLE_REDIRECT_URI,
    };
  }

  if (ctx) {
    const [wsId, wsSecret, integration] = await Promise.all([
      getDecryptedWorkspaceSecret(ctx, "google_oauth_client_id"),
      getDecryptedWorkspaceSecret(ctx, "google_oauth_client_secret"),
      getDb().integration.findUnique({
        where: {
          tenantId_userId_provider: {
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            provider: "google_oauth_app",
          },
        },
      }),
    ]);
    const meta = parseMeta(integration?.metadataJson);
    const redirectUri =
      meta.redirectUri || env.GOOGLE_REDIRECT_URI;

    if (wsId && wsSecret) {
      return {
        configured: true,
        source: "workspace",
        clientId: wsId.value,
        clientSecret: wsSecret.value,
        clientIdHint: wsId.keyHint,
        redirectUri,
      };
    }
  }

  return {
    configured: false,
    source: "unconfigured",
    redirectUri: env.GOOGLE_REDIRECT_URI,
  };
}

export async function resolveWebSearchConfig(
  ctx?: ScopedIdentity,
): Promise<ResolvedWebSearchConfig> {
  const env = getEnv(process.env.NODE_ENV === "test");

  if (ctx) {
    const [wsKey, integration] = await Promise.all([
      getDecryptedWorkspaceSecret(ctx, "web_search_api_key"),
      getDb().integration.findUnique({
        where: {
          tenantId_userId_provider: {
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            provider: "web_search",
          },
        },
      }),
    ]);
    const meta = parseMeta(integration?.metadataJson);
    const p = (meta.provider || env.WEB_SEARCH_PROVIDER || "tavily").toLowerCase();
    const provider = p === "serper" || p === "brave" ? p : "tavily";

    if (integration?.status === "disabled") {
      return {
        configured: false,
        disabled: true,
        source: wsKey ? "workspace" : env.WEB_SEARCH_API_KEY ? "env" : "unconfigured",
        provider,
        baseUrl: meta.baseUrl || env.WEB_SEARCH_BASE_URL || undefined,
        keyHint: wsKey?.keyHint ?? (env.WEB_SEARCH_API_KEY ? maskSecret(env.WEB_SEARCH_API_KEY) : null),
      };
    }

    if (wsKey) {
      return {
        configured: true,
        source: "workspace",
        provider,
        apiKey: wsKey.value,
        baseUrl: meta.baseUrl || env.WEB_SEARCH_BASE_URL || undefined,
        keyHint: wsKey.keyHint,
      };
    }
  }

  if (env.WEB_SEARCH_API_KEY) {
    const p = (env.WEB_SEARCH_PROVIDER || "tavily").toLowerCase();
    const provider =
      p === "serper" || p === "brave" ? p : "tavily";
    return {
      configured: true,
      source: "env",
      provider,
      apiKey: env.WEB_SEARCH_API_KEY,
      baseUrl: env.WEB_SEARCH_BASE_URL || undefined,
      keyHint: maskSecret(env.WEB_SEARCH_API_KEY),
    };
  }

  return {
    configured: false,
    source: "unconfigured",
    provider: "tavily",
  };
}

export async function resolveMapsConfig(
  ctx?: ScopedIdentity,
): Promise<ResolvedMapsConfig> {
  const env = getEnv(process.env.NODE_ENV === "test");

  if (ctx) {
    const [wsKey, integration] = await Promise.all([
      getDecryptedWorkspaceSecret(ctx, "maps_api_key"),
      getDb().integration.findUnique({
        where: {
          tenantId_userId_provider: {
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            provider: "maps",
          },
        },
      }),
    ]);
    const meta = parseMeta(integration?.metadataJson);
    const selectedProvider = (
      meta.provider ||
      env.MAPS_PROVIDER ||
      "nominatim"
    ).toLowerCase();
    const provider =
      selectedProvider === "google" || selectedProvider === "mapbox"
        ? selectedProvider
        : "nominatim";

    if (integration && integration.status === "disabled") {
      return {
        configured: false,
        disabled: true,
        source: wsKey ? "workspace" : "fallback",
        provider,
        keyHint: wsKey?.keyHint ?? null,
      };
    }

    if (integration && integration.status === "connected") {
      return {
        configured: provider === "nominatim" ? true : Boolean(wsKey || env.MAPS_API_KEY),
        source: wsKey ? "workspace" : provider === "nominatim" ? "workspace" : "unconfigured",
        provider,
        apiKey: wsKey?.value ?? env.MAPS_API_KEY,
        keyHint: wsKey?.keyHint ?? (env.MAPS_API_KEY ? maskSecret(env.MAPS_API_KEY) : null),
      };
    }
  }

  const envProvider = (env.MAPS_PROVIDER || "nominatim").toLowerCase();
  const provider =
    envProvider === "google" || envProvider === "mapbox" ? envProvider : "nominatim";

  if (env.MAPS_API_KEY) {
    return {
      configured: true,
      source: "env",
      provider,
      apiKey: env.MAPS_API_KEY,
      keyHint: maskSecret(env.MAPS_API_KEY),
    };
  }

  return {
    configured: true,
    source: "fallback",
    provider: "nominatim",
  };
}

export async function saveWorkspaceIntegrationConfig(
  ctx: AuthContext,
  requestId: string,
  input: z.infer<typeof SaveIntegrationConfigSchema>,
) {
  const prisma = getDb();

  if (input.service === "google_oauth_app") {
    const existing = await prisma.integration.findUnique({
      where: {
        tenantId_userId_provider: {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          provider: "google_oauth_app",
        },
      },
    });
    const prevMeta = parseMeta(existing?.metadataJson);
    const nextMeta = {
      redirectUri:
        input.redirectUri?.trim() ||
        prevMeta.redirectUri ||
        getEnv().GOOGLE_REDIRECT_URI,
    };

    if (input.clientId) {
      await upsertWorkspaceSecret(ctx, "google_oauth_client_id", input.clientId.trim());
    }
    if (input.clientSecret) {
      await upsertWorkspaceSecret(ctx, "google_oauth_client_secret", input.clientSecret.trim());
    }

    const resolved = await resolveGoogleOAuthClient(ctx);
    await prisma.integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          provider: "google_oauth_app",
        },
      },
      create: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: "google_oauth_app",
        status: resolved.configured ? "connected" : "disconnected",
        scopes: "oauth_client_credentials",
        metadataJson: JSON.stringify(nextMeta),
        lastSyncedAt: new Date(),
      },
      update: {
        status: resolved.configured ? "connected" : "disconnected",
        metadataJson: JSON.stringify(nextMeta),
        lastSyncedAt: new Date(),
      },
    });

    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "integration.config.saved",
      resource: "integration:google_oauth_app",
      outcome: "success",
      detail: {
        configured: resolved.configured,
        redirectUri: nextMeta.redirectUri,
      },
    });

    return {
      configured: resolved.configured,
      source: resolved.source,
      clientIdHint: resolved.clientIdHint ?? null,
      redirectUri: resolved.redirectUri,
    };
  }

  if (input.service === "web_search") {
    if (input.apiKey) {
      await upsertWorkspaceSecret(ctx, "web_search_api_key", input.apiKey.trim());
    }
    const existingKey = await getDecryptedWorkspaceSecret(ctx, "web_search_api_key");
    if (!existingKey && !getEnv().WEB_SEARCH_API_KEY) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Please enter a valid Web Search API key.",
      });
    }

    const meta = {
      provider: input.provider,
      baseUrl: input.baseUrl?.trim() || "",
    };

    await prisma.integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          provider: "web_search",
        },
      },
      create: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: "web_search",
        status: "connected",
        scopes: "web_search:read",
        metadataJson: JSON.stringify(meta),
        lastSyncedAt: new Date(),
      },
      update: {
        status: "connected",
        metadataJson: JSON.stringify(meta),
        lastSyncedAt: new Date(),
      },
    });

    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "integration.config.saved",
      resource: "integration:web_search",
      outcome: "success",
      detail: { provider: input.provider },
    });

    return resolveWebSearchConfig(ctx);
  }

  // Maps configuration
  if (input.provider !== "nominatim") {
    const existingKey = await getDecryptedWorkspaceSecret(ctx, "maps_api_key");
    if (!input.apiKey && !existingKey && !getEnv().MAPS_API_KEY) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: `An API key is required for the "${input.provider}" Maps provider.`,
      });
    }
  }
  if (input.apiKey) {
    await upsertWorkspaceSecret(ctx, "maps_api_key", input.apiKey.trim());
  }

  await prisma.integration.upsert({
    where: {
      tenantId_userId_provider: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: "maps",
      },
    },
    create: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      provider: "maps",
      status: "connected",
      scopes: "maps:geocode",
      metadataJson: JSON.stringify({ provider: input.provider }),
      lastSyncedAt: new Date(),
    },
    update: {
      status: "connected",
      metadataJson: JSON.stringify({ provider: input.provider }),
      lastSyncedAt: new Date(),
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "integration.config.saved",
    resource: "integration:maps",
    outcome: "success",
    detail: { provider: input.provider },
  });

  return resolveMapsConfig(ctx);
}

export async function clearWorkspaceIntegrationConfig(
  ctx: AuthContext,
  requestId: string,
  service: "google_oauth_app" | "web_search" | "maps",
) {
  const prisma = getDb();
  const secretMap: Record<typeof service, string[]> = {
    google_oauth_app: ["google_oauth_client_id", "google_oauth_client_secret"],
    web_search: ["web_search_api_key"],
    maps: ["maps_api_key"],
  };

  await prisma.encryptedSecret.deleteMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      modelProviderId: null,
      secretName: { in: secretMap[service] },
    },
  });

  await prisma.integration.deleteMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      provider: service,
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "integration.config.cleared",
    resource: `integration:${service}`,
    outcome: "success",
  });

  return { cleared: true, service };
}

export async function toggleWorkspaceIntegrationConfig(
  ctx: AuthContext,
  requestId: string,
  service: "web_search" | "maps",
  enabled: boolean,
) {
  const prisma = getDb();
  const existing = await prisma.integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: service,
      },
    },
  });

  await prisma.integration.upsert({
    where: {
      tenantId_userId_provider: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: service,
      },
    },
    create: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      provider: service,
      status: enabled ? "connected" : "disabled",
      scopes: service === "web_search" ? "web_search:read" : "maps:geocode",
      metadataJson: JSON.stringify({
        provider: service === "web_search" ? "tavily" : "nominatim",
      }),
      lastSyncedAt: new Date(),
    },
    update: {
      status: enabled ? "connected" : "disabled",
      lastSyncedAt: new Date(),
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: enabled ? "integration.config.enabled" : "integration.config.disabled",
    resource: `integration:${service}`,
    outcome: "success",
    detail: { hadPreviousRecord: Boolean(existing), enabled },
  });

  return { service, enabled };
}
