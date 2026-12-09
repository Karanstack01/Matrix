import { afterEach, describe, expect, it, vi } from "vitest";
import { registerUser } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { AnthropicAdapter } from "@matrix/model-gateway/adapters/anthropic";
import { GeminiAdapter } from "@matrix/model-gateway/adapters/gemini";
import { OpenAIAdapter } from "@matrix/model-gateway/adapters/openai";
import { OpenAICompatibleAdapter } from "@matrix/model-gateway/adapters/openai-compatible";
import { generateViaGateway, streamViaGateway } from "@matrix/model-gateway/gateway";
import { selectModelRoutes } from "@matrix/model-gateway/routing/router";
import type { ProviderId } from "@matrix/model-gateway/types";
import { runMatrixOrchestrator } from "@matrix/orchestrator/orchestrator";

describe("Multi-Provider Adapter Contract & Failover Tests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("translates OpenAI, Gemini, Anthropic, and Custom OpenAI-compatible contracts identically", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("openai.com")) {
          return new Response(
            JSON.stringify({
              id: "resp_oai",
              choices: [{ message: { content: "Hello from OpenAI" }, finish_reason: "stop" }],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("generativelanguage.googleapis.com")) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "Hello from Gemini" }] }, finishReason: "STOP" }],
              usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 6 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("anthropic.com")) {
          return new Response(
            JSON.stringify({
              id: "msg_ant",
              content: [{ type: "text", text: "Hello from Anthropic" }],
              stop_reason: "end_turn",
              usage: { input_tokens: 12, output_tokens: 7 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            id: "resp_custom",
            choices: [{ message: { content: "Hello from Custom Compatible" }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const openai = new OpenAIAdapter({ apiKey: "sk-test-1234" });
    const gemini = new GeminiAdapter({ apiKey: "AIza-test-1234" });
    const anthropic = new AnthropicAdapter({ apiKey: "sk-ant-test-1234" });
    const custom = new OpenAICompatibleAdapter({
      providerId: "custom_openai",
      apiKey: "custom-key",
      baseUrl: "https://llm.example.com/v1",
      defaultModel: "llama-custom",
    });

    const r1 = await openai.generate({ model: "gpt-4.1-mini", messages: [{ role: "user", content: "hi" }] });
    const r2 = await gemini.generate({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] });
    const r3 = await anthropic.generate({ model: "claude-sonnet-4-20250514", messages: [{ role: "user", content: "hi" }] });
    const r4 = await custom.generate({ model: "llama-custom", messages: [{ role: "user", content: "hi" }] });

    expect(r1.text).toBe("Hello from OpenAI");
    expect(r2.text).toBe("Hello from Gemini");
    expect(r3.text).toBe("Hello from Anthropic");
    expect(r4.text).toBe("Hello from Custom Compatible");
  });

  it("fails over cleanly from unavailable primary provider to healthy secondary provider", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("openai.com")) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Recovered on Gemini" }] }, finishReason: "STOP" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const res = await generateViaGateway(
      { messages: [{ role: "user", content: "test failover" }] },
      {
        requestId: "req_failover",
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        providersOverride: [
          {
            providerId: "openai",
            adapter: new OpenAIAdapter({ apiKey: "sk-1" }),
            defaultModel: "gpt-4.1-mini",
            enabled: true,
            allowFailover: true,
          },
          {
            providerId: "gemini",
            adapter: new GeminiAdapter({ apiKey: "AIza-2" }),
            defaultModel: "gemini-2.5-flash",
            enabled: true,
            allowFailover: true,
          },
        ],
      },
    );

    expect(res.failoverUsed).toBe(true);
    expect(res.route.providerId).toBe("gemini");
    expect(res.response.text).toBe("Recovered on Gemini");
  });

  it("cascades across 3 providers (404 -> 503 -> success) and tracks failedProviderIds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("anthropic.com")) {
          return new Response(
            JSON.stringify({ error: { message: "model: claude-missing not found" } }),
            { status: 404 },
          );
        }
        if (url.includes("openai.com")) {
          return new Response("Overloaded", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Recovered on 3rd provider Gemini" }] }, finishReason: "STOP" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const failedIds = new Set<ProviderId>();
    const failoverEvents: string[] = [];
    const res = await generateViaGateway(
      { messages: [{ role: "user", content: "test cascading failover" }] },
      {
        requestId: "req_cascade_3",
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        failedProviderIds: failedIds,
        onFailover: (info) => failoverEvents.push(`${info.failedProviderId}->${info.nextProviderId}`),
        providersOverride: [
          {
            providerId: "anthropic",
            adapter: new AnthropicAdapter({ apiKey: "sk-ant-1" }),
            defaultModel: "claude-sonnet-4-20250514",
            enabled: true,
            allowFailover: true,
            priority: 1,
          },
          {
            providerId: "openai",
            adapter: new OpenAIAdapter({ apiKey: "sk-oai-2" }),
            defaultModel: "gpt-4.1-mini",
            enabled: true,
            allowFailover: true,
            priority: 2,
          },
          {
            providerId: "gemini",
            adapter: new GeminiAdapter({ apiKey: "AIza-3" }),
            defaultModel: "gemini-2.5-flash",
            enabled: true,
            allowFailover: true,
            priority: 3,
          },
        ],
      },
    );

    expect(res.failoverUsed).toBe(true);
    expect(res.route.providerId).toBe("gemini");
    expect(res.response.text).toBe("Recovered on 3rd provider Gemini");
    expect(failoverEvents).toEqual(["anthropic->openai", "openai->gemini"]);
    expect(Array.from(failedIds)).toEqual(["anthropic", "openai"]);
  });

  it("fails over seamlessly on empty or errored SSE stream before tokens reach client", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("openai.com")) {
          // Simulates 200 OK SSE stream that emits zero text content
          return new Response("data: [DONE]\n\n", {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"Streamed from Gemini fallback"}]},"finishReason":"STOP"}]}\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }),
    );

    let collected = "";
    let finalProvider = "";
    for await (const chunk of streamViaGateway(
      { messages: [{ role: "user", content: "stream fallback test" }] },
      {
        requestId: "req_stream_failover",
        taskType: "general_assistance",
        requiredCapabilities: ["text"],
        providersOverride: [
          {
            providerId: "openai",
            adapter: new OpenAIAdapter({ apiKey: "sk-1" }),
            defaultModel: "gpt-4.1-mini",
            enabled: true,
            allowFailover: true,
            priority: 1,
          },
          {
            providerId: "gemini",
            adapter: new GeminiAdapter({ apiKey: "AIza-2" }),
            defaultModel: "gemini-2.5-flash",
            enabled: true,
            allowFailover: true,
            priority: 2,
          },
        ],
      },
    )) {
      if (chunk.type === "delta" && chunk.text) collected += chunk.text;
      if (chunk.type === "done" && chunk.route) finalProvider = chunk.route.providerId;
    }

    expect(collected).toBe("Streamed from Gemini fallback");
    expect(finalProvider).toBe("gemini");
  });

  it("orders healthy & higher-priority providers ahead of known-failing and skips disabled", () => {
    const gemini = new GeminiAdapter({ apiKey: "g" });
    const openai = new OpenAIAdapter({ apiKey: "o" });
    const anthropic = new AnthropicAdapter({ apiKey: "a" });

    const routed = selectModelRoutes(
      [
        {
          providerId: "anthropic",
          adapter: anthropic,
          defaultModel: "claude-sonnet-4-20250514",
          enabled: true,
          allowFailover: true,
          priority: 1,
          lastHealthStatus: "PROVIDER_UNAVAILABLE",
        },
        {
          providerId: "openai",
          adapter: openai,
          defaultModel: "gpt-4.1-mini",
          enabled: false, // paused by user
          allowFailover: true,
          priority: 2,
        },
        {
          providerId: "gemini",
          adapter: gemini,
          defaultModel: "gemini-2.5-flash",
          enabled: true,
          allowFailover: true,
          priority: 5,
          lastHealthStatus: "ok",
        },
      ],
      { taskType: "general_assistance", requiredCapabilities: ["text"] },
    );

    expect(routed.primary?.providerId).toBe("gemini");
    expect(routed.fallbacks.map((f) => f.providerId)).toEqual(["anthropic"]);
  });

  it("routes simple day-to-day prompts to Gemini and advanced/complex prompts to stronger models at equal priority", () => {
    const gemini = new GeminiAdapter({ apiKey: "g" });
    const openai = new OpenAIAdapter({ apiKey: "o" });
    const anthropic = new AnthropicAdapter({ apiKey: "a" });

    const pool = [
      {
        providerId: "openai" as const,
        adapter: openai,
        defaultModel: "gpt-4.1",
        enabled: true,
        allowFailover: true,
      },
      {
        providerId: "gemini" as const,
        adapter: gemini,
        defaultModel: "gemini-2.5-flash",
        enabled: true,
        allowFailover: true,
      },
      {
        providerId: "anthropic" as const,
        adapter: anthropic,
        defaultModel: "claude-sonnet-4-20250514",
        enabled: true,
        allowFailover: true,
      },
    ];

    const simpleRoute = selectModelRoutes(pool, {
      taskType: "general_assistance",
      complexity: "simple",
      requiredCapabilities: ["text"],
    });
    expect(simpleRoute.primary?.providerId).toBe("gemini");

    const advancedRoute = selectModelRoutes(pool, {
      taskType: "finance",
      complexity: "complex",
      requiredCapabilities: ["text", "tool_calling"],
    });
    expect(["anthropic", "openai"]).toContain(advancedRoute.primary?.providerId);
    expect(advancedRoute.fallbacks.some((f) => f.providerId === "gemini")).toBe(true);
  });

  it("returns friendly unavailability notice without raw API errors and saves actual problem to observability when all providers fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "secret-backend-invalid-key" } }), { status: 401 })),
    );

    const suffix = Date.now();
    const user = await registerUser({
      email: `obs_fail_${suffix}@matrix.test`,
      name: "Obs Failover User",
      password: "StrongPassword!2026",
    });
    const ctx: AuthContext = {
      userId: user.userId,
      tenantId: user.tenantId,
      email: `obs_fail_${suffix}@matrix.test`,
      name: "Obs Failover User",
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };

    const result = await runMatrixOrchestrator({
      auth: ctx,
      message: "Draft a 90-day cash flow analysis",
      providersOverride: [
        {
          providerId: "gemini",
          adapter: new GeminiAdapter({ apiKey: "AIza-fail-1" }),
          defaultModel: "gemini-2.5-flash",
          enabled: true,
          allowFailover: true,
        },
        {
          providerId: "openai",
          adapter: new OpenAIAdapter({ apiKey: "sk-fail-2" }),
          defaultModel: "gpt-4.1-mini",
          enabled: true,
          allowFailover: true,
        },
      ],
    });

    expect(result.content).toBe("MATRIX is currently unavailable. Please try again in 5–10 minutes.");
    expect(result.content).not.toContain("secret-backend-invalid-key");
    expect(result.content).not.toContain("401");

    const auditEntry = await getDb().auditLog.findFirst({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: "chat.provider_unavailable",
      },
      orderBy: { createdAt: "desc" },
    });
    expect(auditEntry).toBeTruthy();
    expect(auditEntry!.outcome).toBe("failure");
    expect(auditEntry!.detailJson).toContain("problemStatement");
  });

  it("preserves Gemini thoughtSignature across multi-round functionCall messages", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedBodies.push(parsed);
        if (capturedBodies.length === 1) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  finishReason: "STOP",
                  content: {
                    parts: [
                      {
                        thoughtSignature: "sig_gemini_round1_xyz",
                        functionCall: { name: "gmail_search", args: { query: "unread" } },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Done." }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const gem = new GeminiAdapter({ apiKey: "AIza-test-sig", defaultModel: "gemini-2.5-flash" });
    const round1 = await gem.generate({
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "Check unread mail" }],
    });
    expect(round1.toolCalls?.[0]?.thoughtSignature).toBe("sig_gemini_round1_xyz");

    const round2 = await gem.generate({
      model: "gemini-2.5-flash",
      messages: [
        { role: "user", content: "Check unread mail" },
        { role: "assistant", content: "", toolCalls: round1.toolCalls },
        { role: "tool", name: "gmail_search", content: JSON.stringify({ threads: [] }) },
      ],
    });
    expect(round2.text).toBe("Done.");

    const secondContents = capturedBodies[1]?.contents as Array<{
      role: string;
      parts: Array<{ functionCall?: { name: string }; thoughtSignature?: string }>;
    }>;
    const modelTurn = secondContents.find((c) => c.role === "model");
    expect(modelTurn?.parts[0]?.thoughtSignature).toBe("sig_gemini_round1_xyz");
  });
});
