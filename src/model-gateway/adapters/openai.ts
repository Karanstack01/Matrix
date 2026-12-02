import { KNOWN_MODELS } from "../capability-registry";
import { fetchWithResilience } from "../routing/resilience";
import type {
  AdapterHealthCheck,
  ModelAdapter,
  ModelDescriptor,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ModelStreamChunk,
  ModelToolCall,
  ProviderId,
} from "../types";

export interface OpenAIAdapterConfig {
  providerId?: ProviderId;
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
  extraHeaders?: Record<string, string>;
}

function formatOpenAIMessages(system: string | undefined, messages: ModelMessage[]) {
  const formatted: Array<Record<string, unknown>> = [];
  if (system) {
    formatted.push({ role: "system", content: system });
  }
  for (const m of messages) {
    if (m.role === "tool") {
      formatted.push({
        role: "tool",
        tool_call_id: m.toolCallId ?? "tool_call",
        content:
          typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      });
    } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      formatted.push({
        role: "assistant",
        content:
          typeof m.content === "string" && m.content.length > 0 ? m.content : null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments:
              typeof tc.arguments === "string"
                ? tc.arguments
                : JSON.stringify(tc.arguments ?? {}),
          },
        })),
      });
    } else {
      formatted.push({
        role: m.role,
        content:
          typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      });
    }
  }
  return formatted;
}

export class OpenAIAdapter implements ModelAdapter {
  readonly providerId: ProviderId;
  protected readonly apiKey: string;
  protected readonly baseUrl: string;
  protected readonly defaultModel: string;
  protected readonly extraHeaders: Record<string, string>;

  constructor(config: OpenAIAdapterConfig) {
    this.providerId = config.providerId ?? "openai";
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
    this.defaultModel = config.defaultModel || "gpt-4.1-mini";
    this.extraHeaders = config.extraHeaders ?? {};
  }

  async listModels(): Promise<ModelDescriptor[]> {
    return KNOWN_MODELS[this.providerId] ?? KNOWN_MODELS.openai;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const model = request.model || this.defaultModel;
    const payload: Record<string, unknown> = {
      model,
      messages: formatOpenAIMessages(request.system, request.messages),
      temperature: request.temperature ?? 0.3,
    };

    if (request.maxOutputTokens) {
      payload.max_tokens = request.maxOutputTokens;
    }
    if (request.responseFormat === "json") {
      payload.response_format = { type: "json_object" };
    }
    if (request.tools && request.tools.length > 0) {
      payload.tools = request.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parametersSchema,
        },
      }));
    }

    const res = await fetchWithResilience(
      `${this.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
          ...this.extraHeaders,
        },
        body: JSON.stringify(payload),
      },
      this.providerId,
      { idempotent: request.idempotent ?? true, signal: request.signal },
    );

    const data = (await res.json()) as {
      choices?: Array<{
        finish_reason?: string;
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      id?: string;
      model?: string;
    };

    const choice = data.choices?.[0];
    const toolCalls: ModelToolCall[] | undefined = choice?.message?.tool_calls?.map(
      (tc) => {
        let parsedArgs: unknown = tc.function.arguments;
        try {
          parsedArgs = JSON.parse(tc.function.arguments);
        } catch {
          // keep raw string when malformed so deterministic validator catches it
        }
        return {
          id: tc.id,
          name: tc.function.name,
          arguments: parsedArgs,
        };
      },
    );

    return {
      text: choice?.message?.content ?? undefined,
      toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        inputTokens: data.usage?.prompt_tokens,
        outputTokens: data.usage?.completion_tokens,
      },
      finishReason: choice?.finish_reason,
      rawProviderMetadata: {
        responseId: data.id,
        model: data.model,
      },
    };
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const model = request.model || this.defaultModel;
    const payload: Record<string, unknown> = {
      model,
      messages: formatOpenAIMessages(request.system, request.messages),
      temperature: request.temperature ?? 0.3,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (request.maxOutputTokens) payload.max_tokens = request.maxOutputTokens;
    if (request.responseFormat === "json") {
      payload.response_format = { type: "json_object" };
    }

    const res = await fetchWithResilience(
      `${this.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
          ...this.extraHeaders,
        },
        body: JSON.stringify(payload),
      },
      this.providerId,
      { idempotent: request.idempotent ?? true, signal: request.signal },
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
    let finishReason: string | undefined;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const jsonPart = line.slice(5).trim();
        if (jsonPart === "[DONE]") continue;
        let streamErrMsg: string | null = null;
        try {
          const parsed = JSON.parse(jsonPart) as {
            error?: { message?: string };
            choices?: Array<{
              delta?: { content?: string };
              finish_reason?: string | null;
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          if (parsed.error?.message) {
            streamErrMsg = parsed.error.message;
          }
          const deltaText = parsed.choices?.[0]?.delta?.content;
          if (deltaText) {
            fullText += deltaText;
            yield { type: "delta", text: deltaText };
          }
          if (parsed.choices?.[0]?.finish_reason) {
            finishReason = parsed.choices[0].finish_reason ?? undefined;
          }
          if (parsed.usage) {
            inputTokens = parsed.usage.prompt_tokens;
            outputTokens = parsed.usage.completion_tokens;
          }
        } catch {
          // ignore partial SSE comment/keepalive lines
        }
        if (streamErrMsg) {
          throw new Error(streamErrMsg);
        }
      }
    }

    yield {
      type: "done",
      response: {
        text: fullText,
        finishReason,
        usage: { inputTokens, outputTokens },
      },
    };
  }

  async healthCheck(): Promise<AdapterHealthCheck> {
    const start = Date.now();
    try {
      const res = await fetchWithResilience(
        `${this.baseUrl}/models`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            ...this.extraHeaders,
          },
        },
        this.providerId,
        { maxRetries: 0, timeoutMs: 10000 },
      );
      return {
        ok: res.ok,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        errorCode: err instanceof Error && "code" in err ? String((err as { code: unknown }).code) : "PROVIDER_UNAVAILABLE",
        message: err instanceof Error ? err.message : "Health check failed",
      };
    }
  }
}
