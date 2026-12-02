import { KNOWN_MODELS } from "../capability-registry";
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

export interface GeminiAdapterConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export class GeminiAdapter implements ModelAdapter {
  readonly providerId = "gemini" as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;

  constructor(config: GeminiAdapterConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = (
      config.baseUrl || "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");
    this.defaultModel = config.defaultModel || "gemini-2.5-flash";
  }

  async listModels(): Promise<ModelDescriptor[]> {
    return KNOWN_MODELS.gemini;
  }

  private buildBody(request: ModelRequest): Record<string, unknown> {
    const contents = request.messages
      .filter((m) => m.role !== "system")
      .map((m) => {
        const text =
          typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
        if (m.role === "tool") {
          return {
            role: "user",
            parts: [
              {
                functionResponse: {
                  name: m.name || "tool_result",
                  response: { result: text },
                },
              },
            ],
          };
        }
        if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
          const parts: Array<Record<string, unknown>> = [];
          if (text.trim()) parts.push({ text });
          for (const tc of m.toolCalls) {
            parts.push({
              functionCall: {
                name: tc.name,
                args:
                  typeof tc.arguments === "object" && tc.arguments !== null
                    ? tc.arguments
                    : {},
              },
            });
          }
          return { role: "model", parts };
        }
        return {
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text }],
        };
      });

    const systemInstruction = request.system
      ? { parts: [{ text: request.system }] }
      : undefined;

    const generationConfig: Record<string, unknown> = {
      temperature: request.temperature ?? 0.3,
    };
    if (request.maxOutputTokens) {
      generationConfig.maxOutputTokens = request.maxOutputTokens;
    }
    if (request.responseFormat === "json") {
      generationConfig.responseMimeType = "application/json";
    }

    const body: Record<string, unknown> = {
      contents,
      generationConfig,
    };

    if (systemInstruction) {
      body.systemInstruction = systemInstruction;
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((t) => {
            const schema = t.parametersSchema as { properties?: Record<string, unknown> } | undefined;
            const hasProps = Boolean(schema?.properties && Object.keys(schema.properties).length > 0);
            return {
              name: t.name,
              description: t.description,
              ...(hasProps ? { parameters: t.parametersSchema } : {}),
            };
          }),
        },
      ];
    }

    return body;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const model = request.model || this.defaultModel;
    const url = `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await fetchWithResilience(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.buildBody(request)),
      },
      this.providerId,
      { idempotent: request.idempotent ?? true, signal: request.signal },
    );

    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args: unknown };
          }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    };

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const text = parts
      .map((p) => p.text)
      .filter((t): t is string => Boolean(t))
      .join("");

    const toolCalls: ModelToolCall[] = parts
      .filter((p) => p.functionCall)
      .map((p, idx) => ({
        id: `gemini_tc_${idx}_${Date.now()}`,
        name: p.functionCall!.name,
        arguments: p.functionCall!.args,
      }));

    return {
      text: text || undefined,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount,
        outputTokens: data.usageMetadata?.candidatesTokenCount,
      },
      finishReason: candidate?.finishReason,
      rawProviderMetadata: { model },
    };
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const model = request.model || this.defaultModel;
    const url = `${this.baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(this.apiKey)}`;

    const res = await fetchWithResilience(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.buildBody(request)),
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
        if (!jsonPart || jsonPart === "[DONE]") continue;
        let streamErrMsg: string | null = null;
        try {
          const parsed = JSON.parse(jsonPart) as {
            error?: { message?: string; code?: number };
            candidates?: Array<{
              finishReason?: string;
              content?: { parts?: Array<{ text?: string }> };
            }>;
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
            };
          };
          if (parsed.error?.message) {
            streamErrMsg = parsed.error.message;
          }
          const chunkText =
            parsed.candidates?.[0]?.content?.parts
              ?.map((p) => p.text ?? "")
              .join("") ?? "";
          if (chunkText) {
            fullText += chunkText;
            yield { type: "delta", text: chunkText };
          }
          if (parsed.candidates?.[0]?.finishReason) {
            finishReason = parsed.candidates[0].finishReason;
          }
          if (parsed.usageMetadata) {
            inputTokens = parsed.usageMetadata.promptTokenCount;
            outputTokens = parsed.usageMetadata.candidatesTokenCount;
          }
        } catch {
          // ignore non-JSON SSE lines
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
        `${this.baseUrl}/models?key=${encodeURIComponent(this.apiKey)}`,
        { method: "GET" },
        this.providerId,
        { maxRetries: 0, timeoutMs: 10000 },
      );
      return { ok: res.ok, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        errorCode:
          err instanceof Error && "code" in err
            ? String((err as { code: unknown }).code)
            : "PROVIDER_UNAVAILABLE",
        message: err instanceof Error ? err.message : "Health check failed",
      };
    }
  }
}
