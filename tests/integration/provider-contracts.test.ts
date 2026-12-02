import { afterEach, describe, expect, it, vi } from "vitest";
import { AnthropicAdapter } from "@matrix/model-gateway/adapters/anthropic";
import { GeminiAdapter } from "@matrix/model-gateway/adapters/gemini";
import { OpenAIAdapter } from "@matrix/model-gateway/adapters/openai";
import { OpenAICompatibleAdapter } from "@matrix/model-gateway/adapters/openai-compatible";
import { generateViaGateway, streamViaGateway } from "@matrix/model-gateway/gateway";
import { selectModelRoutes } from "@matrix/model-gateway/routing/router";
import type { ProviderId } from "@matrix/model-gateway/types";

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
});
