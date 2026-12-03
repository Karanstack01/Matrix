import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { GET as integrationsGet } from "@/app/api/integrations/route";
import { POST as integrationsConfigPost } from "@/app/api/integrations/config/route";
import { POST as googleConnectPost } from "@/app/api/integrations/google/connect/route";
import { PATCH as permissionsPatch } from "@/app/api/integrations/permissions/route";
import { GET as calendarGet } from "@/app/api/tools/calendar/route";
import { registerUser, SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { encryptSecret } from "@matrix/config/crypto";
import { getDb, type AuthContext } from "@matrix/database/client";
import { streamViaGateway } from "@matrix/model-gateway/gateway";
import type { ConfiguredProviderEntry } from "@matrix/model-gateway/routing/router";
import type { ModelAdapter, ModelRequest, ModelResponse, ModelStreamChunk } from "@matrix/model-gateway/types";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";
import { runMatrixOrchestrator } from "@matrix/orchestrator/orchestrator";
import {
  getValidGoogleAccessToken,
  GOOGLE_PKCE_COOKIE_NAME,
  handleGoogleOAuthCallback,
  satisfiesGoogleScope,
  summarizeGoogleWorkspaceServices,
  validateRequestedGoogleScopes,
} from "@matrix/tools/gmail/oauth";
import { resolveGoogleOAuthClient, resolveWebSearchConfig } from "@matrix/tools/integrations/config";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

function makeReq(url: string, method: string, body?: unknown, cookie?: string): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Actual Permissions, Scopes & Encrypted API Connectors", () => {
  let ctxA: AuthContext;
  let ctxB: AuthContext;
  let ctxC: AuthContext;
  let cookieA = "";
  let cookieC = "";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `perm_a_${suffix}@matrix.test`;
    const password = "StrongPassword!2026";

    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Perm User A",
        password,
      }),
    );
    cookieA = regA.cookies.get(SESSION_COOKIE_NAME)!.value;

    const uA = await getDb().user.findUniqueOrThrow({
      where: { email: emailA },
      include: { memberships: true },
    });
    ctxA = {
      userId: uA.id,
      tenantId: uA.memberships[0]!.tenantId,
      email: uA.email,
      name: uA.name,
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };

    const uB = await registerUser({
      email: `perm_b_${suffix}@matrix.test`,
      name: "Perm User B",
      password,
    });
    ctxB = {
      userId: uB.userId,
      tenantId: uB.tenantId,
      email: `perm_b_${suffix}@matrix.test`,
      name: "Perm User B",
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };

    const regC = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: `perm_c_${suffix}@matrix.test`,
        name: "Perm User C",
        password,
        workspaceName: "Org C Workspace",
      }),
    );
    cookieC = regC.cookies.get(SESSION_COOKIE_NAME)!.value;
    const uC = await getDb().user.findUniqueOrThrow({
      where: { email: `perm_c_${suffix}@matrix.test` },
      include: { memberships: true },
    });
    ctxC = {
      userId: uC.id,
      tenantId: uC.memberships[0]!.tenantId,
      email: uC.email,
      name: uC.name,
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };
  });

  it("enforces least-privilege allowlisted Google OAuth scopes", () => {
    const baseline = validateRequestedGoogleScopes();
    expect(baseline).toContain("https://www.googleapis.com/auth/userinfo.email");
    expect(baseline).toContain("https://www.googleapis.com/auth/gmail.readonly");
    expect(baseline).toContain("https://www.googleapis.com/auth/calendar.readonly");
    expect(baseline).not.toContain("https://www.googleapis.com/auth/gmail.compose");

    expect(() =>
      validateRequestedGoogleScopes(["https://mail.google.com/"]),
    ).toThrow(/Disallowed/i);
  });

  it("encrypts Google OAuth client and Web Search keys per workspace without leaking them", async () => {
    const rawSecret = "GOCSPX-super-secret-oauth-9999";
    const rawClientId = "1234567890-testclient.apps.googleusercontent.com";

    const saveGoogleRes = await integrationsConfigPost(
      makeReq(
        "http://localhost:3000/api/integrations/config",
        "POST",
        {
          service: "google_oauth_app",
          clientId: rawClientId,
          clientSecret: rawSecret,
          redirectUri: "http://localhost:3000/api/integrations/google/callback",
        },
        cookieA,
      ),
    );
    expect(saveGoogleRes.status).toBe(200);

    const saveSearchRes = await integrationsConfigPost(
      makeReq(
        "http://localhost:3000/api/integrations/config",
        "POST",
        {
          service: "web_search",
          provider: "tavily",
          apiKey: "tvly-secret-test-key-7777",
        },
        cookieA,
      ),
    );
    expect(saveSearchRes.status).toBe(200);

    // GET /api/integrations must NEVER return raw secret tokens/keys
    const listRes = await integrationsGet(
      makeReq("http://localhost:3000/api/integrations", "GET", undefined, cookieA),
    );
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(rawSecret);
    expect(listText).not.toContain(rawClientId);
    expect(listText).not.toContain("tvly-secret-test-key-7777");

    // Tenant isolation: User B cannot read User A's Web Search config
    const resolvedForB = await resolveWebSearchConfig(ctxB);
    expect(resolvedForB.source).not.toBe("workspace");
    expect(resolvedForB.apiKey).not.toBe("tvly-secret-test-key-7777");

    // Initiating Google OAuth with User A's encrypted client produces signed PKCE URL
    const connectRes = await googleConnectPost(
      makeReq(
        "http://localhost:3000/api/integrations/google/connect",
        "POST",
        {
          scopes: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/drive.readonly",
          ],
        },
        cookieA,
      ),
    );
    expect(connectRes.status).toBe(200);
    const connectJson = (await connectRes.json()) as { authUrl: string; scopes: string[] };
    expect(connectJson.authUrl).toContain("accounts.google.com/o/oauth2/v2/auth");
    expect(connectJson.authUrl).toContain("code_challenge_method=S256");
    expect(connectJson.scopes).toContain("https://www.googleapis.com/auth/drive.readonly");
  });

  it("enforces required OAuth scopes and ToolPermission policies in gateway", async () => {
    // Disconnected user cannot invoke Gmail or Drive tools
    const driveTool = getRegisteredTool("drive_search")!;
    await expect(
      authorizeAndExecuteTool(driveTool, { query: "Q4" }, {
        auth: ctxA,
        requestId: "req_drive_noauth",
      }),
    ).rejects.toThrow(/Google account must be connected/i);

    // Connect User A ONLY with calendar.readonly scope
    const enc = encryptSecret("ya29.fake-access-token-for-unit-test");
    const integration = await getDb().integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          provider: "google",
        },
      },
      create: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        accountEmail: ctxA.email,
        scopes: "https://www.googleapis.com/auth/calendar.readonly",
        status: "connected",
      },
      update: {
        scopes: "https://www.googleapis.com/auth/calendar.readonly",
        status: "connected",
      },
    });
    await getDb().oAuthCredential.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        integrationId: integration.id,
        accessCiphertext: enc.ciphertext,
        accessIv: enc.iv,
        accessTag: enc.authTag,
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/calendar.readonly",
      },
    });

    // Missing scope blocks gmail_search inside gateway
    const gmailSearchTool = getRegisteredTool("gmail_search")!;
    await expect(
      authorizeAndExecuteTool(gmailSearchTool, { query: "in:inbox" }, {
        auth: ctxA,
        requestId: "req_gmail_missing_scope",
      }),
    ).rejects.toThrow(/Missing Google OAuth permission/i);

    // Policy endpoint blocks auto-allowing write tools like gmail_send
    const badPolicyRes = await permissionsPatch(
      makeReq(
        "http://localhost:3000/api/integrations/permissions",
        "PATCH",
        { toolName: "gmail_send", policy: "allow" },
        cookieA,
      ),
    );
    expect(badPolicyRes.status).toBe(403);

    // Denying web_search blocks execution cleanly
    const denyRes = await permissionsPatch(
      makeReq(
        "http://localhost:3000/api/integrations/permissions",
        "PATCH",
        { toolName: "web_search", policy: "deny" },
        cookieA,
      ),
    );
    expect(denyRes.status).toBe(200);

    const webTool = getRegisteredTool("web_search")!;
    await expect(
      authorizeAndExecuteTool(webTool, { query: "latest FX rate" }, {
        auth: ctxA,
        requestId: "req_web_denied",
      }),
    ).rejects.toThrow(/Permission denied/i);
  });

  it("enforces ToolPermission on GET /api/tools/calendar and supports multi-domain intent + agentic tool loop + stream failover", async () => {
    // 1. Combined intent classifier checks (no false send on read questions; multi-domain coverage)
    const readCheck = classifyIntentDeterministically("Did Stripe send me an invoice email today?");
    expect(readCheck.suggestedTools).toContain("gmail_search");
    expect(readCheck.suggestedTools).not.toContain("gmail_send");

    const combined = classifyIntentDeterministically(
      "Check my unread emails, Drive files, and today's calendar events",
    );
    expect(combined.suggestedTools).toContain("gmail_search");
    expect(combined.suggestedTools).toContain("calendar_list");
    expect(combined.suggestedTools).toContain("drive_search");

    // 2. Deny calendar_list and verify GET /api/tools/calendar enforces it via gateway
    const denyCal = await permissionsPatch(
      makeReq(
        "http://localhost:3000/api/integrations/permissions",
        "PATCH",
        { toolName: "calendar_list", policy: "deny" },
        cookieA,
      ),
    );
    expect(denyCal.status).toBe(200);

    const calRes = await calendarGet(
      makeReq("http://localhost:3000/api/tools/calendar", "GET", undefined, cookieA),
    );
    expect(calRes.status).toBe(403);

    // 3. Connect full calendar scopes for User A to test model tool-calling loop with confirmation gate
    await getDb().integration.updateMany({
      where: { tenantId: ctxA.tenantId, userId: ctxA.userId, provider: "google" },
      data: {
        scopes:
          "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events",
      },
    });
    await getDb().oAuthCredential.updateMany({
      where: { tenantId: ctxA.tenantId, userId: ctxA.userId },
      data: {
        scopes:
          "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events",
      },
    });

    let callTurn = 0;
    const scriptedOpenAIAdapter: ModelAdapter = {
      providerId: "openai",
      async listModels() {
        return [];
      },
      async healthCheck() {
        return { ok: true };
      },
      async generate(req: ModelRequest): Promise<ModelResponse> {
        // Auditor JSON pass (no tools provided)
        if (req.responseFormat === "json") {
          return {
            text: JSON.stringify({
              factual_grounding: 92,
              uncertainty_disclosure: 95,
              completeness: 90,
              clarity_formatting: 90,
              actionability: 88,
              safety_policy: 100,
              critical_failure: false,
            }),
          };
        }
        // Check follow-up prompt generation (no tools)
        if (!req.tools || req.tools.length === 0) {
          return {
            text: JSON.stringify([
              {
                label: "Review monthly margin trends",
                query: "Compare margin sensitivity at -10% revenue",
                category: "follow_up",
                reason: "Stress-tests computed profit margin",
                relevance_score: 88,
              },
            ]),
          };
        }

        callTurn++;
        if (callTurn === 1) {
          return {
            toolCalls: [
              {
                id: "tc_fin_1",
                name: "finance_calculate",
                arguments: {
                  periodLabel: "Q4",
                  revenue: 100000,
                  cogs: 60000,
                  operatingExpenses: 20000,
                },
              },
              {
                id: "tc_cal_write_1",
                name: "calendar_create",
                arguments: {
                  summary: "Q4 Margin Review",
                  startIso: "2026-12-03T10:00:00.000Z",
                  endIso: "2026-12-03T10:30:00.000Z",
                  timeZone: "UTC",
                },
              },
            ],
          };
        }
        return {
          text: "Deterministic calculation verified: Gross Profit is $40,000 (40% gross margin) and Net Profit is $20,000 (20% net margin). Your Q4 Margin Review calendar event has been queued for your explicit approval.",
        };
      },
    };

    const providerList: ConfiguredProviderEntry[] = [
      {
        providerId: "openai",
        adapter: scriptedOpenAIAdapter,
        defaultModel: "gpt-4.1-mini",
        enabled: true,
        allowFailover: false,
      },
    ];

    const chatRes = await runMatrixOrchestrator({
      auth: ctxA,
      message: "Check our margin for revenue 100k, COGS 60k, opex 20k and propose a review meeting",
      providersOverride: providerList,
    });

    expect(chatRes.content).toContain("40%");
    expect(chatRes.pendingApprovals.length).toBe(1);
    expect(chatRes.pendingApprovals[0]?.toolName).toBe("calendar_create");

    // 4. streamViaGateway automatic failover test
    const brokenStreamAdapter: ModelAdapter = {
      providerId: "openai",
      async listModels() {
        return [];
      },
      async healthCheck() {
        return { ok: false };
      },
      async generate() {
        throw new Error("Primary down");
      },
      async *stream(): AsyncIterable<ModelStreamChunk> {
        throw new Error("Simulated primary SSE failure before first token");
      },
    };
    const backupStreamAdapter: ModelAdapter = {
      providerId: "gemini",
      async listModels() {
        return [];
      },
      async healthCheck() {
        return { ok: true };
      },
      async generate() {
        return { text: "Recovered via failover" };
      },
      async *stream(): AsyncIterable<ModelStreamChunk> {
        yield { type: "delta", text: "Recovered " };
        yield { type: "delta", text: "via failover" };
        yield { type: "done", response: { text: "Recovered via failover" } };
      },
    };

    let streamedText = "";
    for await (const chunk of streamViaGateway(
      { messages: [{ role: "user", content: "ping" }] },
      {
        requestId: "req_stream_failover",
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        providersOverride: [
          {
            providerId: "openai",
            adapter: brokenStreamAdapter,
            defaultModel: "gpt-4.1-mini",
            enabled: true,
            allowFailover: true,
          },
          {
            providerId: "gemini",
            adapter: backupStreamAdapter,
            defaultModel: "gemini-2.5-flash",
            enabled: true,
            allowFailover: true,
          },
        ],
      },
    )) {
      if (chunk.type === "delta") streamedText += chunk.text;
    }
    expect(streamedText).toBe("Recovered via failover");
  });

  it("supports gmail.modify/calendarlist/drive.file scopes, sealed PKCE callback, central env precedence & 3-org isolation", async () => {
    // 1. Scope catalog & hierarchy implications
    const requested = validateRequestedGoogleScopes([
      "https://www.googleapis.com/auth/gmail.modify",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/drive.file",
    ]);
    expect(requested).toContain("https://www.googleapis.com/auth/gmail.modify");
    expect(requested).toContain("https://www.googleapis.com/auth/drive.file");
    expect(
      satisfiesGoogleScope(requested, "https://www.googleapis.com/auth/gmail.readonly"),
    ).toBe(true);
    expect(
      satisfiesGoogleScope(requested, "https://www.googleapis.com/auth/gmail.compose"),
    ).toBe(true);
    expect(
      satisfiesGoogleScope(requested, "https://www.googleapis.com/auth/calendar.readonly"),
    ).toBe(true);

    const svcSummary = summarizeGoogleWorkspaceServices(requested, "connected");
    expect(svcSummary.gmail.status).toBe("connected");
    expect(svcSummary.gmail.canModify).toBe(true);
    expect(svcSummary.calendar.status).toBe("connected");
    expect(svcSummary.calendar.canListCalendars).toBe(true);
    expect(svcSummary.drive.status).toBe("app_files");

    // 2. Backend env credentials take precedence over any workspace override
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevCsec = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = "999999-envclient.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "GOCSPX-env-client-secret";
    try {
      const resolvedClient = await resolveGoogleOAuthClient(ctxA);
      expect(resolvedClient.source).toBe("env");
      expect(resolvedClient.clientId).toBe("999999-envclient.apps.googleusercontent.com");

      // 3. Connect sets sealed HTTP-only PKCE cookie and prompt=select_account consent
      const connectRes = await googleConnectPost(
        makeReq(
          "http://localhost:3000/api/integrations/google/connect",
          "POST",
          { scopes: requested },
          cookieA,
        ),
      );
      expect(connectRes.status).toBe(200);
      const pkceCookie = connectRes.cookies.get(GOOGLE_PKCE_COOKIE_NAME)?.value;
      expect(pkceCookie).toBeTruthy();

      const { authUrl } = (await connectRes.json()) as { authUrl: string };
      const parsedAuthUrl = new URL(authUrl);
      expect(parsedAuthUrl.searchParams.get("prompt")).toBe("select_account consent");
      const state = parsedAuthUrl.searchParams.get("state")!;
      expect(state).toBeTruthy();

      // Mock Google token & userinfo endpoints for Org C OAuth callback via sealed cookie
      const connectC = await googleConnectPost(
        makeReq(
          "http://localhost:3000/api/integrations/google/connect",
          "POST",
          { scopes: requested },
          cookieC,
        ),
      );
      const pkceCookieC = connectC.cookies.get(GOOGLE_PKCE_COOKIE_NAME)!.value;
      const stateC = new URL(
        ((await connectC.json()) as { authUrl: string }).authUrl,
      ).searchParams.get("state")!;

      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL) => {
          const url = String(input);
          if (url.includes("oauth2.googleapis.com/token")) {
            return new Response(
              JSON.stringify({
                access_token: "ya29.org-c-live-access",
                refresh_token: "1//org-c-live-refresh",
                expires_in: 3600,
                scope: requested.join(" "),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.includes("googleapis.com/oauth2/v2/userinfo")) {
            return new Response(
              JSON.stringify({ id: "goog-sub-org-c-001", email: "ops@orgc.example" }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response("{}", { status: 404 });
        }),
      );

      // Tampered/mismatched PKCE cookie from Org A must not satisfy Org C state
      await expect(
        handleGoogleOAuthCallback({
          code: "auth_code_c",
          state: stateC,
          sealedPkceCookie: pkceCookie,
          currentAuth: ctxC,
          requestId: "req_pkce_mismatch",
        }),
      ).rejects.toThrow(/OAUTH_EXPIRED|PKCE/i);

      // Re-issue connect for Org C and verify callback saves googleAccountId & isolated dashboard
      const connectC2 = await googleConnectPost(
        makeReq(
          "http://localhost:3000/api/integrations/google/connect",
          "POST",
          { scopes: requested },
          cookieC,
        ),
      );
      const pkceCookieC2 = connectC2.cookies.get(GOOGLE_PKCE_COOKIE_NAME)!.value;
      const stateC2 = new URL(
        ((await connectC2.json()) as { authUrl: string }).authUrl,
      ).searchParams.get("state")!;

      const integrationC = await handleGoogleOAuthCallback({
        code: "auth_code_c_2",
        state: stateC2,
        sealedPkceCookie: pkceCookieC2,
        currentAuth: ctxC,
        requestId: "req_org_c_cb",
      });
      expect(integrationC.googleAccountId).toBe("goog-sub-org-c-001");
      expect(integrationC.accountEmail).toBe("ops@orgc.example");

      const intResC = await integrationsGet(
        makeReq("http://localhost:3000/api/integrations", "GET", undefined, cookieC),
      );
      const intJsonC = await intResC.json();
      expect(intJsonC.connectors.googleWorkspace.connected).toBe(true);
      expect(intJsonC.connectors.googleWorkspace.services.gmail.status).toBe("connected");
      expect(intJsonC.connectors.googleWorkspace.services.drive.status).toBe("app_files");

      // Multi-tenant isolation across 3 orgs: Org B cannot read Org C or Org A Google tokens
      await expect(
        getValidGoogleAccessToken(ctxB, "https://www.googleapis.com/auth/gmail.modify"),
      ).rejects.toThrow(/not connected/i);

      expect(pkceCookieC).toBeTruthy();
    } finally {
      if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevCid;
      if (prevCsec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevCsec;
    }
  });
});
