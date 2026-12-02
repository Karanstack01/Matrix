import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getConfiguredCapabilitiesSummary } from "@matrix/config/env";
import { getDb } from "@matrix/database/client";
import { GOOGLE_OAUTH_SCOPE_CATALOG } from "@matrix/tools/gmail/oauth";
import {
  resolveGoogleOAuthClient,
  resolveMapsConfig,
  resolveWebSearchConfig,
} from "@matrix/tools/integrations/config";
import { TOOL_REGISTRY } from "@matrix/tools/registry/registry";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const prisma = getDb();

  const [integrations, permissions, googleClient, webSearchCfg, mapsCfg] =
    await Promise.all([
      prisma.integration.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        select: {
          id: true,
          provider: true,
          accountEmail: true,
          scopes: true,
          status: true,
          lastSyncedAt: true,
        },
      }),
      prisma.toolPermission.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
      }),
      resolveGoogleOAuthClient(auth),
      resolveWebSearchConfig(auth),
      resolveMapsConfig(auth),
    ]);

  const permMap = new Map(permissions.map((p) => [p.toolName, p.policy]));
  const envCaps = getConfiguredCapabilitiesSummary();

  const toolPermissions = Array.from(TOOL_REGISTRY.values()).map((t) => {
    const isWriteLocked = t.risk === "write" || t.risk === "destructive";
    const defaultPolicy = isWriteLocked ? "ask" : "allow";
    const storedPolicy = permMap.get(t.name);
    const effectivePolicy =
      isWriteLocked && storedPolicy === "allow"
        ? "ask"
        : storedPolicy ?? defaultPolicy;

    return {
      toolName: t.name,
      description: t.description,
      risk: t.risk,
      requiredScopes: t.requiredScopes,
      policy: effectivePolicy,
      writeLocked: isWriteLocked,
    };
  });

  return NextResponse.json({
    integrations: integrations.filter((i) => i.provider === "google"),
    environmentConfigured: {
      googleOAuth: googleClient.configured,
      webSearch: webSearchCfg.configured,
      maps: mapsCfg.configured,
      weather: envCaps.integrations.weather,
    },
    connectors: {
      googleOAuthClient: {
        configured: googleClient.configured,
        source: googleClient.source,
        clientIdHint: googleClient.clientIdHint ?? null,
        redirectUri: googleClient.redirectUri,
      },
      webSearch: {
        configured: webSearchCfg.configured,
        disabled: Boolean(webSearchCfg.disabled),
        source: webSearchCfg.source,
        provider: webSearchCfg.provider,
        keyHint: webSearchCfg.keyHint ?? null,
        baseUrl: webSearchCfg.baseUrl ?? null,
      },
      maps: {
        configured: mapsCfg.configured,
        disabled: Boolean(mapsCfg.disabled),
        source: mapsCfg.source,
        provider: mapsCfg.provider,
        keyHint: mapsCfg.keyHint ?? null,
      },
      weather: {
        configured: envCaps.integrations.weather,
        provider: "open-meteo",
      },
    },
    googleScopeCatalog: GOOGLE_OAUTH_SCOPE_CATALOG,
    toolPermissions,
  });
});
