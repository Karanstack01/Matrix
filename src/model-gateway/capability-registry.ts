import type { ModelCapability, ModelDescriptor, ProviderId } from "./types";

export const KNOWN_MODELS: Record<ProviderId, ModelDescriptor[]> = {
  openai: [
    {
      id: "gpt-4.1",
      providerId: "openai",
      displayName: "OpenAI GPT-4.1",
      capabilities: ["text", "vision", "tool_calling", "json_mode", "streaming"],
      contextWindow: 1000000,
      inputCostPerMillionUsd: 2.0,
      outputCostPerMillionUsd: 8.0,
    },
    {
      id: "gpt-4.1-mini",
      providerId: "openai",
      displayName: "OpenAI GPT-4.1 Mini",
      capabilities: ["text", "vision", "tool_calling", "json_mode", "streaming"],
      contextWindow: 1000000,
      inputCostPerMillionUsd: 0.4,
      outputCostPerMillionUsd: 1.6,
    },
    {
      id: "o4-mini",
      providerId: "openai",
      displayName: "OpenAI o4-mini (Reasoning)",
      capabilities: ["text", "vision", "tool_calling", "json_mode", "streaming"],
      contextWindow: 200000,
      inputCostPerMillionUsd: 1.1,
      outputCostPerMillionUsd: 4.4,
    },
    {
      id: "text-embedding-3-small",
      providerId: "openai",
      displayName: "OpenAI Text Embedding 3 Small",
      capabilities: ["embeddings"],
      contextWindow: 8191,
      inputCostPerMillionUsd: 0.02,
      outputCostPerMillionUsd: 0,
    },
  ],
  gemini: [
    {
      id: "gemini-2.5-pro",
      providerId: "gemini",
      displayName: "Google Gemini 2.5 Pro",
      capabilities: ["text", "vision", "tool_calling", "json_mode", "streaming", "audio_input"],
      contextWindow: 1048576,
      inputCostPerMillionUsd: 1.25,
      outputCostPerMillionUsd: 10.0,
    },
    {
      id: "gemini-2.5-flash",
      providerId: "gemini",
      displayName: "Google Gemini 2.5 Flash",
      capabilities: ["text", "vision", "tool_calling", "json_mode", "streaming", "audio_input"],
      contextWindow: 1048576,
      inputCostPerMillionUsd: 0.15,
      outputCostPerMillionUsd: 0.6,
    },
    {
      id: "text-embedding-004",
      providerId: "gemini",
      displayName: "Google Text Embedding 004",
      capabilities: ["embeddings"],
      contextWindow: 2048,
    },
  ],
  anthropic: [
    {
      id: "claude-sonnet-4-20250514",
      providerId: "anthropic",
      displayName: "Anthropic Claude Sonnet 4",
      capabilities: ["text", "vision", "tool_calling", "streaming"],
      contextWindow: 200000,
      inputCostPerMillionUsd: 3.0,
      outputCostPerMillionUsd: 15.0,
    },
    {
      id: "claude-3-5-haiku-20241022",
      providerId: "anthropic",
      displayName: "Anthropic Claude 3.5 Haiku",
      capabilities: ["text", "vision", "tool_calling", "streaming"],
      contextWindow: 200000,
      inputCostPerMillionUsd: 0.8,
      outputCostPerMillionUsd: 4.0,
    },
  ],
  custom_openai: [
    {
      id: "custom-model",
      providerId: "custom_openai",
      displayName: "Custom OpenAI-Compatible Model",
      capabilities: ["text", "tool_calling", "json_mode", "streaming"],
      contextWindow: 128000,
    },
  ],
  groq: [
    {
      id: "llama-3.3-70b-versatile",
      providerId: "groq",
      displayName: "Groq Llama 3.3 70B",
      capabilities: ["text", "tool_calling", "json_mode", "streaming"],
      contextWindow: 128000,
    },
  ],
  mistral: [
    {
      id: "mistral-large-latest",
      providerId: "mistral",
      displayName: "Mistral Large",
      capabilities: ["text", "tool_calling", "json_mode", "streaming"],
      contextWindow: 128000,
    },
  ],
  deepseek: [
    {
      id: "deepseek-chat",
      providerId: "deepseek",
      displayName: "DeepSeek Chat",
      capabilities: ["text", "tool_calling", "json_mode", "streaming"],
      contextWindow: 64000,
    },
  ],
  mock: [
    {
      id: "matrix-local-mock",
      providerId: "mock",
      displayName: "MATRIX Simulated Local Adapter (Test/Demo Only)",
      capabilities: ["text", "tool_calling", "json_mode", "streaming"],
      contextWindow: 128000,
      simulated: true,
    },
  ],
};

export function findModelDescriptor(
  providerId: ProviderId,
  modelId: string,
): ModelDescriptor | undefined {
  const list = KNOWN_MODELS[providerId] ?? [];
  const exact = list.find((m) => m.id === modelId);
  if (exact) return exact;

  const isEmbedding = /embed/i.test(modelId);
  return {
    id: modelId,
    providerId,
    displayName: `${providerId}/${modelId}`,
    capabilities: isEmbedding
      ? ["embeddings"]
      : ["text", "tool_calling", "streaming"],
    contextWindow: 32000,
  };
}

export function modelSupportsCapabilities(
  model: ModelDescriptor,
  required: ModelCapability[],
): { ok: boolean; missing: ModelCapability[] } {
  const missing = required.filter((cap) => !model.capabilities.includes(cap));
  return { ok: missing.length === 0, missing };
}

export function estimateCostUsd(
  descriptor: ModelDescriptor | undefined,
  inputTokens = 0,
  outputTokens = 0,
): number {
  if (!descriptor) return 0;
  const inCost = ((descriptor.inputCostPerMillionUsd ?? 0) * inputTokens) / 1_000_000;
  const outCost = ((descriptor.outputCostPerMillionUsd ?? 0) * outputTokens) / 1_000_000;
  return Number((inCost + outCost).toFixed(6));
}
