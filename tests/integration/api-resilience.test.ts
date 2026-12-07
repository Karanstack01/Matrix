import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { GET as modelsGet } from "@/app/api/models/route";
import { POST as discoverModelsPost } from "@/app/api/providers/discover-models/route";
import { POST as providersPost, GET as providersGet } from "@/app/api/providers/route";
import { POST as providerTestPost } from "@/app/api/providers/[id]/test/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { GeminiAdapter } from "@matrix/model-gateway/adapters/gemini";
import { OpenAIAdapter } from "@matrix/model-gateway/adapters/openai";
import { generateViaGateway } from "@matrix/model-gateway/gateway";
import {
  isCircuitOpen,
  recordCircuitFailure,
  resetCircuitBreaker,
} from "@matrix/model-gateway/routing/resilience";
import { selectModelRoutes } from "@matrix/model-gateway/routing/router";
import type { ModelAdapter } from "@matrix/model-gateway/types";
import { MatrixError } from "@matrix/shared/errors";
import { TOOL_REGISTRY } from "@matrix/tools/registry/registry";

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

describe("API Connectivity, Circuit Breaker, Failover & Test Connection Usage Verification", () => {
  let auth: AuthContext;
  let cookie = "";

  beforeAll(async () => {
    const email = `api_resilience_${Date.now()}@matrix.test`;
    const reg = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email,
        name: "API Resilience Tester",
        password: "StrongPassword!2026",
      }),
    );
    cookie = reg.cookies.get(SESSION_COOKIE_NAME)!.value;
    const u = await getDb().user.findUniqueOrThrow({
      where: { email },
      include: { memberships: true },
    });
    auth = {
      userId: u.id,
      tenantId: u.memberships[0]!.tenantId,
      email: u.email,
      name: u.name,
      role: "owner",
      language: "en",
      memoryEnabled: true,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetCircuitBreaker();
  });

  it("opens provider circuit after 3 transient failures and routes primary traffic to healthy backup immediately", () => {
    const scope = `${auth.tenantId}:${auth.userId}`;
    resetCircuitBreaker("openai", scope);

    const err = new MatrixError({ code: "PROVIDER_UNAVAILABLE", message: "503 transient" });
    recordCircuitFailure("openai", err, scope);
    recordCircuitFailure("openai", err, scope);
    expect(isCircuitOpen("openai", scope)).toBe(false);

    recordCircuitFailure("openai", err, scope);
    expect(isCircuitOpen("openai", scope)).toBe(true);

    const dummyAdapter: ModelAdapter = {
      providerId: "openai",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true, latencyMs: 1 }),
      generate: async () => ({ text: "ok" }),
    };

    const route = selectModelRoutes(
      [
        {
          providerId: "openai",
          adapter: dummyAdapter,
          defaultModel: "gpt-4.1-mini",
          enabled: true,
          allowFailover: true,
          priority: 10,
        },
        {
          providerId: "gemini",
          adapter: { ...dummyAdapter, providerId: "gemini" },
          defaultModel: "gemini-2.5-flash",
          enabled: true,
          allowFailover: true,
          priority: 20,
        },
      ],
      {
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        circuitScopeKey: scope,
      },
    );

    expect(route.primary?.providerId).toBe("gemini");
    expect(route.fallbacks.some((f) => f.providerId === "openai")).toBe(true);
  });

  it("fails over cleanly on empty completion response and long 429 Retry-After without stalling", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("openai.com")) {
          return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
            status: 429,
            headers: { "retry-after": "30" },
          });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Fast failover Gemini reply" }] }, finishReason: "STOP" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const start = Date.now();
    const res = await generateViaGateway(
      { messages: [{ role: "user", content: "ping" }] },
      {
        requestId: "req_fast_429",
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        providersOverride: [
          {
            providerId: "openai",
            adapter: new OpenAIAdapter({ apiKey: "sk-test" }),
            defaultModel: "gpt-4.1-mini",
            enabled: true,
            allowFailover: true,
            priority: 10,
          },
          {
            providerId: "gemini",
            adapter: new GeminiAdapter({ apiKey: "AIza-test" }),
            defaultModel: "gemini-2.5-flash",
            enabled: true,
            allowFailover: true,
            priority: 20,
          },
        ],
      },
    );
    expect(Date.now() - start).toBeLessThan(2500);
    expect(res.failoverUsed).toBe(true);
    expect(res.route.providerId).toBe("gemini");
    expect(res.response.text).toBe("Fast failover Gemini reply");

    // Empty completion on primary also fails over transparently
    const emptyPrimary: ModelAdapter = {
      providerId: "openai",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true }),
      generate: async () => ({ text: "   " }),
    };
    const okSecondary: ModelAdapter = {
      providerId: "gemini",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true }),
      generate: async () => ({ text: "Recovered non-empty output" }),
    };

    const resEmpty = await generateViaGateway(
      { messages: [{ role: "user", content: "hello" }] },
      {
        requestId: "req_empty_rescue",
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        providersOverride: [
          {
            providerId: "openai",
            adapter: emptyPrimary,
            defaultModel: "gpt-4.1-mini",
            enabled: true,
            allowFailover: true,
            priority: 10,
          },
          {
            providerId: "gemini",
            adapter: okSecondary,
            defaultModel: "gemini-2.5-flash",
            enabled: true,
            allowFailover: true,
            priority: 20,
          },
        ],
      },
    );
    expect(resEmpty.failoverUsed).toBe(true);
    expect(resEmpty.response.text).toBe("Recovered non-empty output");
  });

  it("rescues single-provider setups onto fallback model on 404/429 model errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) as { model?: string } : {};
        if (body.model === "gpt-4.1") {
          return new Response(
            JSON.stringify({ error: { message: "Model gpt-4.1 temporarily overloaded" } }),
            { status: 429, headers: { "retry-after": "20" } },
          );
        }
        return new Response(
          JSON.stringify({
            id: "resp_rescue",
            choices: [{ message: { content: "Rescued on gpt-4.1-mini" }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const res = await generateViaGateway(
      { messages: [{ role: "user", content: "urgent answer" }] },
      {
        requestId: "req_same_provider_rescue",
        taskType: "coding",
        requiredCapabilities: ["text"],
        providersOverride: [
          {
            providerId: "openai",
            adapter: new OpenAIAdapter({ apiKey: "sk-single", defaultModel: "gpt-4.1" }),
            defaultModel: "gpt-4.1",
            enabled: true,
            allowFailover: false,
          },
        ],
      },
    );

    expect(res.failoverUsed).toBe(true);
    expect(res.route.modelId).toBe("gpt-4.1-mini");
    expect(res.response.text).toBe("Rescued on gpt-4.1-mini");
  });

  it("POST /api/providers/[id]/test verifies live key, inference, quota headers, and returns persisted usage metrics", async () => {
    const saveRes = await providersPost(
      makeReq(
        "http://localhost:3000/api/providers",
        "POST",
        {
          providerId: "openai",
          displayName: "OpenAI Production",
          apiKey: "sk-live-diagnostic-123456",
          defaultModel: "gpt-4.1-mini",
          enabled: true,
          allowFailover: true,
        },
        cookie,
      ),
    );
    expect(saveRes.status).toBe(200);
    const savedJson = (await saveRes.json()) as { provider: { id: string } };
    const provId = savedJson.provider.id;

    await getDb().modelUsage.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        requestId: "req_usage_seed",
        providerId: "openai",
        modelId: "gpt-4.1-mini",
        taskType: "general_assistance",
        inputTokens: 120,
        outputTokens: 60,
        latencyMs: 320,
        estimatedCostUsd: 0.000144,
        status: "success",
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith("/models")) {
          return new Response(JSON.stringify({ data: [{ id: "gpt-4.1-mini" }, { id: "gpt-4.1" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            model: "gpt-4.1-mini",
            choices: [{ message: { content: "pong" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 4, completion_tokens: 1 },
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "x-ratelimit-remaining-requests": "499",
              "x-ratelimit-remaining-tokens": "99990",
            },
          },
        );
      }),
    );

    const testRes = await providerTestPost(
      makeReq(`http://localhost:3000/api/providers/${provId}/test`, "POST", {}, cookie),
      { params: Promise.resolve({ id: provId }) },
    );
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as {
      health: {
        ok: boolean;
        keyValid: boolean;
        inferenceOk: boolean;
        availableModelsCount: number;
        rateLimit?: { remainingRequests?: string };
        sampleUsage?: { inputTokens?: number };
      };
      usage: {
        requests: number;
        successRatePct: number;
        inputTokens: number;
        outputTokens: number;
        circuitState: string;
      };
    };

    expect(testJson.health.ok).toBe(true);
    expect(testJson.health.keyValid).toBe(true);
    expect(testJson.health.inferenceOk).toBe(true);
    expect(testJson.health.availableModelsCount).toBe(2);
    expect(testJson.health.rateLimit?.remainingRequests).toBe("499");
    expect(testJson.health.sampleUsage?.inputTokens).toBe(4);
    expect(testJson.usage.requests).toBe(1);
    expect(testJson.usage.successRatePct).toBe(100);
    expect(testJson.usage.inputTokens).toBe(120);
    expect(testJson.usage.outputTokens).toBe(60);
    expect(testJson.usage.circuitState).toBe("closed");

    // GET /api/providers also returns usageSummary cleanly
    const listRes = await providersGet(
      makeReq("http://localhost:3000/api/providers", "GET", undefined, cookie),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      providers: Array<{ id: string; usageSummary?: { requests: number } }>;
    };
    expect(listJson.providers.find((p) => p.id === provId)?.usageSummary?.requests).toBe(1);

    // Invalid API key reports keyValid: false, inferenceOk: false cleanly
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "Incorrect API key provided" } }), { status: 401 })),
    );
    const badRes = await providerTestPost(
      makeReq(`http://localhost:3000/api/providers/${provId}/test`, "POST", {}, cookie),
      { params: Promise.resolve({ id: provId }) },
    );
    expect(badRes.status).toBe(200);
    const badJson = (await badRes.json()) as {
      health: { ok: boolean; keyValid: boolean; inferenceOk: boolean; errorCode: string };
    };
    expect(badJson.health.ok).toBe(false);
    expect(badJson.health.keyValid).toBe(false);
    expect(badJson.health.inferenceOk).toBe(false);
    expect(badJson.health.errorCode).toBe("INVALID_API_KEY");
  });

  it("ensures all registered TOOL_REGISTRY schemas serialize into valid Gemini functionDeclarations (arrays have items, objects have properties)", async () => {
    let capturedBody: {
      tools?: Array<{
        functionDeclarations?: Array<{ name: string; parameters?: Record<string, unknown> }>;
      }>;
    } | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "All tools valid" }] }, finishReason: "STOP" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const gem = new GeminiAdapter({ apiKey: "AIza-schema-test" });
    const allTools = Array.from(TOOL_REGISTRY.values()).map((t) => ({
      name: t.name,
      description: t.description,
      parametersSchema: t.jsonParametersSchema,
    }));

    const out = await gem.generate({
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "hi" }],
      tools: allTools,
    });
    expect(out.text).toBe("All tools valid");

    const decls = capturedBody!.tools?.[0]?.functionDeclarations ?? [];
    expect(decls.length).toBe(allTools.length);

    const assertValidGeminiSchema = (node: unknown, pathLabel: string) => {
      if (!node || typeof node !== "object") return;
      const obj = node as Record<string, unknown>;
      if (obj.type === "array") {
        expect(obj.items, `${pathLabel}.items missing`).toBeTruthy();
        assertValidGeminiSchema(obj.items, `${pathLabel}.items`);
      }
      if (obj.type === "object") {
        const props = obj.properties as Record<string, unknown> | undefined;
        expect(props && Object.keys(props).length > 0, `${pathLabel}.properties empty`).toBe(true);
        for (const [k, v] of Object.entries(props ?? {})) {
          assertValidGeminiSchema(v, `${pathLabel}.properties[${k}]`);
        }
      }
    };

    for (const d of decls) {
      if (d.parameters) {
        assertValidGeminiSchema(d.parameters, d.name);
      }
    }
  });

  it("discovers live Groq /models dynamically, filters non-chat models, auto-selects verified best model on save, and exposes it in GET /api/models", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models") && (!init?.method || init.method === "GET")) {
          expect(url).toBe("https://api.groq.com/openai/v1/models");
          return new Response(
            JSON.stringify({
              data: [
                { id: "whisper-large-v3", object: "model", active: true },
                { id: "meta-llama/llama-guard-4-12b", object: "model", active: true },
                { id: "inactive-old-model", object: "model", active: false },
                { id: "qwen/qwen3-32b", object: "model", active: true, context_window: 131072 },
                {
                  id: "llama-3.3-70b-versatile",
                  object: "model",
                  active: true,
                  context_window: 131072,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/chat/completions")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
              model: body.model,
              usage: { prompt_tokens: 3, completion_tokens: 1 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const discRes = await discoverModelsPost(
      makeReq(
        "http://localhost:3000/api/providers/discover-models",
        "POST",
        { providerId: "groq", apiKey: "gsk-live-test-key" },
        cookie,
      ),
    );
    expect(discRes.status).toBe(200);
    const discJson = (await discRes.json()) as {
      ok: boolean;
      source: string;
      recommendedModelId: string;
      models: Array<{ id: string }>;
    };
    expect(discJson.ok).toBe(true);
    expect(discJson.source).toBe("live_api");
    expect(discJson.models.map((m) => m.id)).not.toContain("whisper-large-v3");
    expect(discJson.models.map((m) => m.id)).not.toContain("meta-llama/llama-guard-4-12b");
    expect(discJson.models.map((m) => m.id)).not.toContain("inactive-old-model");
    expect(discJson.recommendedModelId).toBe("llama-3.3-70b-versatile");

    // Save Groq with defaultModel: "auto" (like a user who does not know model IDs)
    const saveRes = await providersPost(
      makeReq(
        "http://localhost:3000/api/providers",
        "POST",
        {
          providerId: "groq",
          displayName: "Groq Auto",
          apiKey: "gsk-live-test-key",
          defaultModel: "auto",
          enabled: true,
          allowFailover: true,
          priority: 5,
        },
        cookie,
      ),
    );
    expect(saveRes.status).toBe(200);
    const saveJson = (await saveRes.json()) as {
      provider: {
        defaultModel: string;
        autoSelectedModel: boolean;
        lastHealthStatus: string;
      };
    };
    expect(saveJson.provider.defaultModel).toBe("llama-3.3-70b-versatile");
    expect(saveJson.provider.autoSelectedModel).toBe(true);
    expect(saveJson.provider.lastHealthStatus).toBe("ok");

    const catalogRes = await modelsGet(
      makeReq("http://localhost:3000/api/models", "GET", undefined, cookie),
    );
    expect(catalogRes.status).toBe(200);
    const catalogJson = (await catalogRes.json()) as {
      models: Array<{ providerId: string; id: string }>;
    };
    expect(
      catalogJson.models.some(
        (m) => m.providerId === "groq" && m.id === "llama-3.3-70b-versatile",
      ),
    ).toBe(true);
  });

  it("auto-heals an outdated/deprecated defaultModel during POST /api/providers/[id]/test using live /models discovery", async () => {
    // Save Gemini with an outdated/non-existent model ID explicitly
    const saveRes = await providersPost(
      makeReq(
        "http://localhost:3000/api/providers",
        "POST",
        {
          providerId: "gemini",
          displayName: "Gemini Stale Model",
          apiKey: "AIza-autoheal-test",
          defaultModel: "gemini-1.0-deprecated",
          enabled: true,
          allowFailover: true,
          priority: 6,
        },
        cookie,
      ),
    );
    expect(saveRes.status).toBe(200);
    const provId = ((await saveRes.json()) as { provider: { id: string } }).provider.id;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/models?key=") || (url.endsWith("/models") && !url.includes(":generateContent"))) {
          return new Response(
            JSON.stringify({
              models: [
                {
                  name: "models/text-embedding-004",
                  supportedGenerationMethods: ["embedContent"],
                },
                {
                  name: "models/gemini-2.5-flash",
                  displayName: "Gemini 2.5 Flash",
                  supportedGenerationMethods: ["generateContent"],
                  inputTokenLimit: 1048576,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("gemini-1.0-deprecated:generateContent")) {
          return new Response(
            JSON.stringify({ error: { message: "models/gemini-1.0-deprecated is not found" } }),
            { status: 404, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("gemini-2.5-flash:generateContent")) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }],
              usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const testRes = await providerTestPost(
      makeReq(`http://localhost:3000/api/providers/${provId}/test`, "POST", {}, cookie),
      { params: Promise.resolve({ id: provId }) },
    );
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as {
      health: {
        ok: boolean;
        modelTested: string;
        autoUpdatedModel?: string;
        availableModelsCount?: number;
      };
      recommendedModelId?: string;
      discoverySource?: string;
    };
    expect(testJson.health.ok).toBe(true);
    expect(testJson.health.autoUpdatedModel).toBe("gemini-2.5-flash");
    expect(testJson.health.modelTested).toBe("gemini-2.5-flash");
    expect(testJson.discoverySource).toBe("live_api");
    expect(testJson.recommendedModelId).toBe("gemini-2.5-flash");

    // Verify DB record was auto-updated cleanly via GET /api/providers
    const verifyRes = await providersGet(
      makeReq("http://localhost:3000/api/providers", "GET", undefined, cookie),
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      providers: Array<{ id: string; defaultModel: string; lastHealthStatus: string | null }>;
    };
    const updatedRow = verifyJson.providers.find((p) => p.id === provId);
    expect(updatedRow?.defaultModel).toBe("gemini-2.5-flash");
    expect(updatedRow?.lastHealthStatus).toBe("ok");
  });
});
