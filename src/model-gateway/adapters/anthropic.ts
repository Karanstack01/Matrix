import { findModelDescriptor, KNOWN_MODELS } from "../capability-registry";
import { fetchWithResilience } from "../routing/resilience";
import type {
  AdapterHealthCheck,
  ModelAdapter,
  ModelDescriptor,
  ModelRequest,
  ModelResponse,
  ModelStreamChunk,
  ModelToolCall,
} from "../types";

export interface AnthropicAdapterConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export class AnthropicAdapter implements ModelAdapter {
  readonly providerId = "anthropic" as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;

  constructor(config: AnthropicAdapterConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl || "https://api.anthropic.com/v1").replace(
      /\/+$/,
      "",
    );
    this.defaultModel = config.defaultModel || "claude-sonnet-4-20250514";
  }

  async listModels(): Promise<ModelDescriptor[]> {
    try {
      const res = await fetchWithResilience(
        `${this.baseUrl}/models`,
        {
          method: "GET",
          headers: {
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
          },
        },
        this.providerId,
        { maxRetries: 0, timeoutMs: 9000 },
      );
      const data = (await res.json()) as {
        data?: Array<{ id: string; display_name?: string }>;
      };
      const items = (data.data ?? []).filter((m) => Boolean(m?.id));
      if (items.length === 0) return KNOWN_MODELS.anthropic;
      return items.map((m) => {
        const known = KNOWN_MODELS.anthropic.find((k) => k.id === m.id);
        if (known) return known;
        const base = findModelDescriptor("anthropic", m.id)!;
        return {
          ...base,
          displayName: m.display_name || m.id,
        };
      });
    } catch {
      return KNOWN_MODELS.anthropic;
    }
  }

  private buildBody(request: ModelRequest, stream = false): Record<string, unknown> {
    const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

    for (const m of request.messages) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        const block = {
          type: "tool_result",
          tool_use_id: m.toolCallId ?? "tool_call",
          content:
            typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        };
        const prev = messages[messages.length - 1];
        if (prev && prev.role === "user" && Array.isArray(prev.content)) {
          prev.content.push(block);
        } else {
          messages.push({ role: "user", content: [block] });
        }
      } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        const blocks: Array<Record<string, unknown>> = [];
        const text =
          typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
        if (text.trim()) {
          blocks.push({ type: "text", text });
        }
        for (const tc of m.toolCalls) {
          blocks.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input:
              typeof tc.arguments === "object" && tc.arguments !== null
                ? tc.arguments
                : {},
          });
        }
        messages.push({ role: "assistant", content: blocks });
      } else {
        messages.push({
          role: m.role === "assistant" ? "assistant" : "user",
          content:
            typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        });
      }
    }

    const body: Record<string, unknown> = {
      model: request.model || this.defaultModel,
      max_tokens: request.maxOutputTokens ?? 2048,
      temperature: request.temperature ?? 0.3,
      messages,
      stream,
    };

    const sys =
      request.responseFormat === "json"
        ? `${request.system ?? ""}\n\nRespond with strictly valid JSON only.`.trim()
        : request.system;
    if (sys) {
      body.system = sys;
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parametersSchema,
      }));
    }

    return body;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const res = await fetchWithResilience(
      `${this.baseUrl}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(this.buildBody(request, false)),
      },
      this.providerId,
      { idempotent: request.idempotent ?? true, fastFailover: true, signal: request.signal },
    );

    const data = (await res.json()) as {
      id?: string;
      model?: string;
      stop_reason?: string;
      content?: Array<
        | { type: "text"; text: string }
        | { type: "tool_use"; id: string; name: string; input: unknown }
      >;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const blocks = data.content ?? [];
    const text = blocks
      .filter((b): b is { type: "text"; text: string } => b.type === "text")
      .map((b) => b.text)
      .join("");

    const toolCalls: ModelToolCall[] = blocks
      .filter(
        (b): b is { type: "tool_use"; id: string; name: string; input: unknown } =>
          b.type === "tool_use",
      )
      .map((b) => ({
        id: b.id,
        name: b.name,
        arguments: b.input,
      }));

    return {
      text: text || undefined,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        inputTokens: data.usage?.input_tokens,
        outputTokens: data.usage?.output_tokens,
      },
      finishReason: data.stop_reason,
      rawProviderMetadata: { id: data.id, model: data.model },
    };
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const res = await fetchWithResilience(
      `${this.baseUrl}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(this.buildBody(request, true)),
      },
      this.providerId,
      { idempotent: request.idempotent ?? true, fastFailover: true, signal: request.signal },
    );

    if (!res.body) {
      const full = await this.generate(request);
      if (full.text) yield { type: "delta", text: full.text };
      yield { type: "done", response: full };
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let stopReason: string | undefined;

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(value, { stream: true });
      }
      const lines = buffer.split("\n");
      buffer = done ? "" : (lines.pop() ?? "");

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const jsonPart = line.slice(5).trim();
        if (!jsonPart) continue;
        let streamErrMsg: string | null = null;
        try {
          const evt = JSON.parse(jsonPart) as {
            type?: string;
            error?: { message?: string; type?: string };
            delta?: { text?: string; stop_reason?: string };
            message?: { usage?: { input_tokens?: number } };
            usage?: { output_tokens?: number };
          };
          if (evt.type === "error" || evt.error?.message) {
            streamErrMsg =
              evt.error?.message || "Anthropic stream returned an inline error event.";
          }
          if (evt.type === "message_start" && evt.message?.usage) {
            inputTokens = evt.message.usage.input_tokens;
          }
          if (evt.type === "content_block_delta" && evt.delta?.text) {
            fullText += evt.delta.text;
            yield { type: "delta", text: evt.delta.text };
          }
          if (evt.type === "message_delta") {
            if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
            if (evt.usage?.output_tokens) outputTokens = evt.usage.output_tokens;
          }
        } catch {
          // skip partial event
        }
        if (streamErrMsg) {
          throw new Error(streamErrMsg);
        }
      }
      if (done) break;
    }

    yield {
      type: "done",
      response: {
        text: fullText,
        finishReason: stopReason,
        usage: { inputTokens, outputTokens },
      },
    };
  }

  async healthCheck(): Promise<AdapterHealthCheck> {
    const start = Date.now();
    try {
      const res = await fetchWithResilience(
        `${this.baseUrl}/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: this.defaultModel,
            max_tokens: 1,
            messages: [{ role: "user", content: "ping" }],
          }),
        },
        this.providerId,
        { maxRetries: 0, timeoutMs: 12000 },
      );
      const data = (await res.json().catch(() => ({}))) as {
        model?: string;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const remReq = res.headers.get("anthropic-ratelimit-requests-remaining") ?? undefined;
      const remTok = res.headers.get("anthropic-ratelimit-tokens-remaining") ?? undefined;
      const rstReq = res.headers.get("anthropic-ratelimit-requests-reset") ?? undefined;
      return {
        ok: res.ok,
        latencyMs: Date.now() - start,
        modelTested: data.model || this.defaultModel,
        keyValid: true,
        inferenceOk: true,
        ...(remReq || remTok || rstReq
          ? {
              rateLimit: {
                remainingRequests: remReq,
                remainingTokens: remTok,
                resetRequests: rstReq,
              },
            }
          : {}),
        ...(data.usage
          ? {
              sampleUsage: {
                inputTokens: data.usage.input_tokens,
                outputTokens: data.usage.output_tokens,
              },
            }
          : {}),
        message: `Verified key & live inference on ${data.model || this.defaultModel}`,
      };
    } catch (err) {
      const errCode =
        err instanceof Error && "code" in err
          ? String((err as { code: unknown }).code)
          : "PROVIDER_UNAVAILABLE";
      return {
        ok: false,
        latencyMs: Date.now() - start,
        modelTested: this.defaultModel,
        keyValid: errCode !== "INVALID_API_KEY",
        inferenceOk: false,
        errorCode: errCode,
        message: err instanceof Error ? err.message : "Health check failed",
      };
    }
  }
}
