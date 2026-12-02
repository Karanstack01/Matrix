import crypto from "node:crypto";
import { decryptSecret, encryptSecret, generatePkcePair } from "../../config/crypto";
import { getEnv } from "../../config/env";
import { getDb, type AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { recordAuditLog } from "../../observability/audit";
import { MatrixError } from "../../shared/errors";
import { resolveGoogleOAuthClient } from "../integrations/config";

export interface GoogleOAuthScopeDefinition {
  scope: string;
  id: string;
  label: string;
  service: "identity" | "gmail" | "calendar" | "drive";
  accessLevel: "read" | "draft" | "write";
  description: string;
  recommendedBaseline: boolean;
}

export const GOOGLE_OAUTH_SCOPE_CATALOG: readonly GoogleOAuthScopeDefinition[] = [
  {
    scope: "https://www.googleapis.com/auth/userinfo.email",
    id: "userinfo_email",
    label: "Account Identity (Email)",
    service: "identity",
    accessLevel: "read",
    description: "Read the signed-in Google email address to label your connection.",
    recommendedBaseline: true,
  },
  {
    scope: "https://www.googleapis.com/auth/gmail.readonly",
    id: "gmail_readonly",
    label: "Gmail Read-Only",
    service: "gmail",
    accessLevel: "read",
    description: "Search inbox threads and inspect authorized messages (quarantined as untrusted data).",
    recommendedBaseline: true,
  },
  {
    scope: "https://www.googleapis.com/auth/gmail.compose",
    id: "gmail_compose",
    label: "Gmail Drafts & Send",
    service: "gmail",
    accessLevel: "write",
    description: "Create unsent Gmail drafts and send confirmation-approved emails.",
    recommendedBaseline: false,
  },
  {
    scope: "https://www.googleapis.com/auth/calendar.readonly",
    id: "calendar_readonly",
    label: "Google Calendar Read-Only",
    service: "calendar",
    accessLevel: "read",
    description: "List upcoming events, detect overlaps, and compute open focus slots.",
    recommendedBaseline: true,
  },
  {
    scope: "https://www.googleapis.com/auth/calendar.events",
    id: "calendar_events",
    label: "Google Calendar Events Write",
    service: "calendar",
    accessLevel: "write",
    description: "Create/update primary calendar events only after explicit user approval.",
    recommendedBaseline: false,
  },
  {
    scope: "https://www.googleapis.com/auth/drive.readonly",
    id: "drive_readonly",
    label: "Google Drive Read-Only",
    service: "drive",
    accessLevel: "read",
    description: "Search and list authorized Google Drive documents read-only.",
    recommendedBaseline: false,
  },
] as const;

const ALLOWED_GOOGLE_SCOPES = new Set(GOOGLE_OAUTH_SCOPE_CATALOG.map((s) => s.scope));

const DEFAULT_GOOGLE_SCOPES = GOOGLE_OAUTH_SCOPE_CATALOG.filter(
  (s) => s.recommendedBaseline,
).map((s) => s.scope);

// In-memory short-lived PKCE verifier store keyed by signed state nonce
const pkceStore = new Map<string, { codeVerifier: string; expiresAt: number }>();

export function buildSignedOAuthState(payload: {
  userId: string;
  tenantId: string;
  nonce: string;
  expiresAt: number;
}): string {
  const secret = getEnv().resolvedAuthSecret;
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySignedOAuthState(state: string): {
  userId: string;
  tenantId: string;
  nonce: string;
  expiresAt: number;
} {
  const dot = state.indexOf(".");
  if (dot <= 0) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Invalid OAuth state parameter.",
    });
  }
  const encoded = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  const expected = crypto
    .createHmac("sha256", getEnv().resolvedAuthSecret)
    .update(encoded)
    .digest("base64url");

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new MatrixError({
      code: "UNAUTHORIZED",
      message: "OAuth state signature verification failed.",
    });
  }

  const parsed = JSON.parse(
    Buffer.from(encoded, "base64url").toString("utf8"),
  ) as {
    userId: string;
    tenantId: string;
    nonce: string;
    expiresAt: number;
  };

  if (Date.now() > parsed.expiresAt) {
    throw new MatrixError({
      code: "OAUTH_EXPIRED",
      message: "OAuth state expired. Please initiate connection again.",
    });
  }
  return parsed;
}

export function getConfiguredGoogleScopes(): string[] {
  const env = getEnv();
  if (env.GOOGLE_OAUTH_SCOPES) {
    const raw = env.GOOGLE_OAUTH_SCOPES.split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => ALLOWED_GOOGLE_SCOPES.has(s));
    if (raw.length > 0) return Array.from(new Set(raw));
  }
  return [...DEFAULT_GOOGLE_SCOPES];
}

export function validateRequestedGoogleScopes(requestedScopes?: string[]): string[] {
  if (!requestedScopes || requestedScopes.length === 0) {
    return getConfiguredGoogleScopes();
  }

  const deduped = Array.from(
    new Set(requestedScopes.map((s) => s.trim()).filter(Boolean)),
  );
  if (deduped.length === 0) {
    return getConfiguredGoogleScopes();
  }

  const disallowed = deduped.filter((s) => !ALLOWED_GOOGLE_SCOPES.has(s));
  if (disallowed.length > 0) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Disallowed or unrecognized Google OAuth scope(s): ${disallowed.join(", ")}. MATRIX enforces least-privilege allowlisted scopes.`,
      details: { disallowed },
    });
  }

  if (!deduped.includes("https://www.googleapis.com/auth/userinfo.email")) {
    deduped.unshift("https://www.googleapis.com/auth/userinfo.email");
  }

  return deduped;
}

export async function initiateGoogleOAuth(
  ctx: AuthContext,
  requestedScopes?: string[],
  options?: { includeGrantedScopes?: boolean },
): Promise<{ authUrl: string; state: string; scopes: string[] }> {
  const oauthClient = await resolveGoogleOAuthClient(ctx);
  if (!oauthClient.configured || !oauthClient.clientId || !oauthClient.clientSecret) {
    throw new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message:
        "Google OAuth credentials are not configured. Save your Google Cloud OAuth Client ID & Secret under Integrations or set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env.",
      statusCode: 503,
    });
  }

  const scopes = validateRequestedGoogleScopes(requestedScopes);

  const nonce = crypto.randomBytes(16).toString("hex");
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const expiresAt = Date.now() + 10 * 60 * 1000;

  pkceStore.set(nonce, { codeVerifier, expiresAt });

  const state = buildSignedOAuthState({
    userId: ctx.userId,
    tenantId: ctx.tenantId,
    nonce,
    expiresAt,
  });

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", oauthClient.clientId);
  url.searchParams.set("redirect_uri", oauthClient.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set(
    "include_granted_scopes",
    options?.includeGrantedScopes === false ? "false" : "true",
  );
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);

  return { authUrl: url.toString(), state, scopes };
}

export async function handleGoogleOAuthCallback(params: {
  code: string;
  state: string;
  currentAuth?: AuthContext | null;
  requestId: string;
}) {
  const verifiedState = verifySignedOAuthState(params.state);
  if (
    params.currentAuth &&
    (params.currentAuth.userId !== verifiedState.userId ||
      params.currentAuth.tenantId !== verifiedState.tenantId)
  ) {
    throw new MatrixError({
      code: "FORBIDDEN",
      message: "OAuth callback user mismatch.",
    });
  }

  const oauthClient = await resolveGoogleOAuthClient({
    userId: verifiedState.userId,
    tenantId: verifiedState.tenantId,
  });
  if (!oauthClient.configured || !oauthClient.clientId || !oauthClient.clientSecret) {
    throw new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message: "Google OAuth client credentials are not configured.",
    });
  }

  const pkceEntry = pkceStore.get(verifiedState.nonce);
  pkceStore.delete(verifiedState.nonce);

  const tokenBody = new URLSearchParams({
    code: params.code,
    client_id: oauthClient.clientId,
    client_secret: oauthClient.clientSecret,
    redirect_uri: oauthClient.redirectUri,
    grant_type: "authorization_code",
  });
  if (pkceEntry) {
    tokenBody.set("code_verifier", pkceEntry.codeVerifier);
  }

  const res = await fetchWithResilience(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody.toString(),
    },
    "google_oauth",
    { maxRetries: 0, timeoutMs: 15000 },
  );

  const tokenData = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  const scopes = tokenData.scope || getConfiguredGoogleScopes().join(" ");
  const expiresAt = tokenData.expires_in
    ? new Date(Date.now() + tokenData.expires_in * 1000)
    : null;

  // Fetch verified account email if authorized
  let accountEmail: string | undefined;
  try {
    const profileRes = await fetch(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      },
    );
    if (profileRes.ok) {
      const profile = (await profileRes.json()) as { email?: string };
      accountEmail = profile.email;
    }
  } catch {
    // non-fatal if userinfo scope wasn't granted
  }

  const prisma = getDb();
  const integration = await prisma.integration.upsert({
    where: {
      tenantId_userId_provider: {
        tenantId: verifiedState.tenantId,
        userId: verifiedState.userId,
        provider: "google",
      },
    },
    create: {
      tenantId: verifiedState.tenantId,
      userId: verifiedState.userId,
      provider: "google",
      accountEmail: accountEmail ?? null,
      scopes,
      status: "connected",
      lastSyncedAt: new Date(),
    },
    update: {
      accountEmail: accountEmail ?? null,
      scopes,
      status: "connected",
      lastSyncedAt: new Date(),
    },
  });

  // Preserve existing refresh token if Google omits refresh_token on incremental re-consent
  const existingCred = await prisma.oAuthCredential.findFirst({
    where: { integrationId: integration.id },
    orderBy: { updatedAt: "desc" },
  });

  const encAccess = encryptSecret(tokenData.access_token);
  const encRefresh = tokenData.refresh_token
    ? encryptSecret(tokenData.refresh_token)
    : existingCred?.refreshCiphertext &&
        existingCred.refreshIv &&
        existingCred.refreshTag
      ? {
          ciphertext: existingCred.refreshCiphertext,
          iv: existingCred.refreshIv,
          authTag: existingCred.refreshTag,
        }
      : null;

  await prisma.oAuthCredential.deleteMany({
    where: { integrationId: integration.id },
  });

  await prisma.oAuthCredential.create({
    data: {
      tenantId: verifiedState.tenantId,
      userId: verifiedState.userId,
      integrationId: integration.id,
      accessCiphertext: encAccess.ciphertext,
      accessIv: encAccess.iv,
      accessTag: encAccess.authTag,
      refreshCiphertext: encRefresh?.ciphertext ?? null,
      refreshIv: encRefresh?.iv ?? null,
      refreshTag: encRefresh?.authTag ?? null,
      expiresAt,
      scopes,
    },
  });

  await recordAuditLog({
    tenantId: verifiedState.tenantId,
    userId: verifiedState.userId,
    requestId: params.requestId,
    action: "integration.google.connected",
    resource: `integration:${integration.id}`,
    outcome: "success",
    detail: { scopes },
  });

  return integration;
}

export async function getValidGoogleAccessToken(
  ctx: AuthContext,
  requiredScope?: string,
): Promise<{ accessToken: string; scopes: string[] }> {
  const prisma = getDb();
  const integration = await prisma.integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: "google",
      },
    },
    include: { oauthCredentials: { take: 1, orderBy: { updatedAt: "desc" } } },
  });

  if (!integration || integration.status !== "connected") {
    throw new MatrixError({
      code: "OAUTH_EXPIRED",
      message:
        "Google account is not connected. Connect Google OAuth under Integrations and grant required scopes.",
    });
  }

  const cred = integration.oauthCredentials[0];
  if (!cred) {
    throw new MatrixError({
      code: "OAUTH_EXPIRED",
      message: "No OAuth credential stored for Google integration.",
    });
  }

  const grantedScopes = cred.scopes.split(/\s+/).filter(Boolean);
  if (requiredScope && !grantedScopes.includes(requiredScope)) {
    throw new MatrixError({
      code: "MISSING_SCOPE",
      message: `Missing Google OAuth permission "${requiredScope}". Enable this permission and update Google OAuth under Integrations.`,
    });
  }

  const isExpiringSoon =
    cred.expiresAt && cred.expiresAt.getTime() <= Date.now() + 60 * 1000;

  if (!isExpiringSoon) {
    const accessToken = decryptSecret({
      ciphertext: cred.accessCiphertext,
      iv: cred.accessIv,
      authTag: cred.accessTag,
    });
    return { accessToken, scopes: grantedScopes };
  }

  // Refresh expired token using encrypted refresh token
  if (!cred.refreshCiphertext || !cred.refreshIv || !cred.refreshTag) {
    await prisma.integration.update({
      where: { id: integration.id },
      data: { status: "expired" },
    });
    throw new MatrixError({
      code: "OAUTH_EXPIRED",
      message: "Google OAuth token expired and no refresh token is available. Reconnect Google.",
    });
  }

  const oauthClient = await resolveGoogleOAuthClient(ctx);
  if (!oauthClient.configured || !oauthClient.clientId || !oauthClient.clientSecret) {
    throw new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message: "Google OAuth client credentials missing on server.",
    });
  }

  const refreshToken = decryptSecret({
    ciphertext: cred.refreshCiphertext,
    iv: cred.refreshIv,
    authTag: cred.refreshTag,
  });

  try {
    const res = await fetchWithResilience(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: oauthClient.clientId,
          client_secret: oauthClient.clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }).toString(),
      },
      "google_oauth_refresh",
      { maxRetries: 1, timeoutMs: 12000 },
    );

    const refreshed = (await res.json()) as {
      access_token: string;
      expires_in?: number;
      scope?: string;
    };

    const nextScopes = refreshed.scope || cred.scopes;
    const encAccess = encryptSecret(refreshed.access_token);
    await prisma.oAuthCredential.update({
      where: { id: cred.id },
      data: {
        accessCiphertext: encAccess.ciphertext,
        accessIv: encAccess.iv,
        accessTag: encAccess.authTag,
        scopes: nextScopes,
        expiresAt: refreshed.expires_in
          ? new Date(Date.now() + refreshed.expires_in * 1000)
          : null,
      },
    });
    if (refreshed.scope && refreshed.scope !== integration.scopes) {
      await prisma.integration.update({
        where: { id: integration.id },
        data: { scopes: refreshed.scope, lastSyncedAt: new Date() },
      });
    }

    return {
      accessToken: refreshed.access_token,
      scopes: nextScopes.split(/\s+/).filter(Boolean),
    };
  } catch {
    await prisma.integration.update({
      where: { id: integration.id },
      data: { status: "expired" },
    });
    throw new MatrixError({
      code: "OAUTH_EXPIRED",
      message: "Google OAuth refresh failed or consent was revoked. Please reconnect Google.",
    });
  }
}

export async function verifyGooglePermissions(
  ctx: AuthContext,
  requestId: string,
): Promise<{
  connected: boolean;
  verifiedWithGoogle: boolean;
  grantedScopes: string[];
  expiresInSeconds?: number;
  email?: string;
  message: string;
}> {
  const prisma = getDb();
  const integration = await prisma.integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: "google",
      },
    },
  });

  if (!integration || integration.status !== "connected") {
    return {
      connected: false,
      verifiedWithGoogle: false,
      grantedScopes: [],
      message: "Google account is not currently connected.",
    };
  }

  let accessToken: string;
  try {
    const tokenRes = await getValidGoogleAccessToken(ctx);
    accessToken = tokenRes.accessToken;
  } catch (err) {
    return {
      connected: false,
      verifiedWithGoogle: false,
      grantedScopes: [],
      message: err instanceof Error ? err.message : "OAuth credential expired.",
    };
  }

  try {
    const infoRes = await fetchWithResilience(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      { method: "GET" },
      "google_tokeninfo",
      { maxRetries: 0, timeoutMs: 10000 },
    );

    const data = (await infoRes.json()) as {
      scope?: string;
      expires_in?: string;
      email?: string;
    };

    const liveScopes = (data.scope || "")
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const scopeStr = liveScopes.join(" ");

    await prisma.integration.update({
      where: { id: integration.id },
      data: {
        scopes: scopeStr,
        accountEmail: data.email || integration.accountEmail,
        status: "connected",
        lastSyncedAt: new Date(),
      },
    });
    await prisma.oAuthCredential.updateMany({
      where: { integrationId: integration.id },
      data: { scopes: scopeStr },
    });

    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "integration.google.permissions_verified",
      resource: `integration:${integration.id}`,
      outcome: "success",
      detail: { grantedScopes: liveScopes },
    });

    return {
      connected: true,
      verifiedWithGoogle: true,
      grantedScopes: liveScopes,
      expiresInSeconds: data.expires_in ? Number(data.expires_in) : undefined,
      email: data.email || integration.accountEmail || undefined,
      message: `Verified live with Google (${liveScopes.length} granted scopes).`,
    };
  } catch {
    await prisma.integration.update({
      where: { id: integration.id },
      data: { status: "expired" },
    });
    return {
      connected: false,
      verifiedWithGoogle: false,
      grantedScopes: [],
      message:
        "Google rejected or revoked the active token during live permission inspection. Please reconnect Google.",
    };
  }
}

export async function disconnectGoogleIntegration(
  ctx: AuthContext,
  requestId: string,
) {
  const prisma = getDb();
  const integration = await prisma.integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        provider: "google",
      },
    },
    include: { oauthCredentials: true },
  });

  if (!integration) {
    return { disconnected: true };
  }

  for (const cred of integration.oauthCredentials) {
    try {
      const token = decryptSecret({
        ciphertext: cred.accessCiphertext,
        iv: cred.accessIv,
        authTag: cred.accessTag,
      });
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
        method: "POST",
      }).catch(() => undefined);
    } catch {
      // continue local cleanup even if Google revoke fails
    }
  }

  await prisma.oAuthCredential.deleteMany({
    where: { integrationId: integration.id },
  });

  await prisma.integration.update({
    where: { id: integration.id },
    data: { status: "disconnected", scopes: "", accountEmail: null },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "integration.google.disconnected",
    resource: `integration:${integration.id}`,
    outcome: "success",
  });

  return { disconnected: true };
}
