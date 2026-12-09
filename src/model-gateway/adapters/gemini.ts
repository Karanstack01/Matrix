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

export function sanitizeGeminiSchemaNode(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { type: "string" };
  }
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (typeof src.type === "string") {
    out.type = src.type;
  }
  if (typeof src.description === "string") {
    out.description = src.description;
  }
  if (Array.isArray(src.enum)) {
    out.enum = src.enum.map((v) => String(v));
  }

  if (out.type === "array") {
    out.items = src.items ? sanitizeGeminiSchemaNode(src.items) : { type: "string" };
  } else if (out.type === "object") {
    const rawProps =
      src.properties && typeof src.properties === "object" && !Array.isArray(src.properties)
        ? (src.properties as Record<string, unknown>)
        : {};
    const cleanProps: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawProps)) {
      cleanProps[k] = sanitizeGeminiSchemaNode(v);
    }
    // Gemini OpenAPI schema rejects OBJECT nodes with empty/missing properties
    if (Object.keys(cleanProps).length === 0) {
      cleanProps.value = { type: "string" };
    }
    out.properties = cleanProps;
    if (Array.isArray(src.required)) {
      const validReq = src.required.filter(
        (r): r is string => typeof r === "string" && r in cleanProps,
      );
      if (validReq.length > 0) out.required = validReq;
    }
  }

  return out;
}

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
    try {
      const res = await fetchWithResilience(
        `${this.baseUrl}/models?key=${encodeURIComponent(this.apiKey)}`,
        { method: "GET" },
        this.providerId,
        { maxRetries: 0, timeoutMs: 9000 },
      );
      const data = (await res.json()) as {
        models?: Array<{
          name: string;
          displayName?: string;
          inputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
      const items = (data.models ?? []).filter((m) => {
        const methods = m.supportedGenerationMethods ?? [];
        const shortId = m.name.replace(/^models\//, "");
        return (
          methods.includes("generateContent") &&
          !/embed|imagen|veo|aqa|tts|robotics|nano-banana/i.test(shortId)
        );
      });
      if (items.length === 0) return KNOWN_MODELS.gemini;

      return items.map((m) => {
        const id = m.name.replace(/^models\//, "");
        const known = KNOWN_MODELS.gemini.find((k) => k.id === id);
        if (known) return known;
        const base = findModelDescriptor("gemini", id)!;
        return {
          ...base,
          displayName: m.displayName || id,
          ...(typeof m.inputTokenLimit === "number" ? { contextWindow: m.inputTokenLimit } : {}),
        };
      });
    } catch {
      return KNOWN_MODELS.gemini;
    }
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
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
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
              ...(hasProps ? { parameters: sanitizeGeminiSchemaNode(t.parametersSchema) } : {}),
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
      { idempotent: request.idempotent ?? true, fastFailover: true, signal: request.signal },
    );

    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            text?: string;
            thoughtSignature?: string;
            thought_signature?: string;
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
      .map((p, idx) => {
        const sig = p.thoughtSignature ?? p.thought_signature;
        return {
          id: `gemini_tc_${idx}_${Date.now()}`,
          name: p.functionCall!.name,
          arguments: p.functionCall!.args,
          ...(sig ? { thoughtSignature: sig } : {}),
        };
      });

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
    let finishReason: string | undefined;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;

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
      if (done) break;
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
      const [genRes, modelsRes] = await Promise.allSettled([
        fetchWithResilience(
          `${this.baseUrl}/models/${encodeURIComponent(this.defaultModel)}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: "ping" }] }],
              generationConfig: { maxOutputTokens: 2, temperature: 0 },
            }),
          },
          this.providerId,
          { maxRetries: 0, timeoutMs: 12000 },
        ),
        fetchWithResilience(
          `${this.baseUrl}/models?key=${encodeURIComponent(this.apiKey)}`,
          { method: "GET" },
          this.providerId,
          { maxRetries: 0, timeoutMs: 8000 },
        ),
      ]);

      let availableModelsCount: number | undefined;
      if (modelsRes.status === "fulfilled" && modelsRes.value.ok) {
        try {
          const mJson = (await modelsRes.value.json()) as { models?: unknown[] };
          if (Array.isArray(mJson.models)) availableModelsCount = mJson.models.length;
        } catch {
          // ignore
        }
      }

      if (genRes.status === "rejected") {
        throw genRes.reason;
      }

      const data = (await genRes.value.json().catch(() => ({}))) as {
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };

      return {
        ok: true,
        latencyMs: Date.now() - start,
        modelTested: this.defaultModel,
        keyValid: true,
        inferenceOk: true,
        availableModelsCount,
        ...(data.usageMetadata
          ? {
              sampleUsage: {
                inputTokens: data.usageMetadata.promptTokenCount,
                outputTokens: data.usageMetadata.candidatesTokenCount,
              },
            }
          : {}),
        message: `Verified API key & live generation on ${this.defaultModel}`,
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
