import type { ProviderId } from "../types";
import { OpenAIAdapter } from "./openai";

const DEFAULT_BASE_URLS: Partial<Record<ProviderId, string>> = {
  groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
};

const DEFAULT_MODELS: Partial<Record<ProviderId, string>> = {
  groq: "llama-3.3-70b-versatile",
  mistral: "mistral-large-latest",
  deepseek: "deepseek-chat",
  custom_openai: "custom-model",
};

/**
 * OpenAI-compatible adapter.
 * Explicitly compatible ONLY with providers implementing OpenAI's /chat/completions contract.
 */
export class OpenAICompatibleAdapter extends OpenAIAdapter {
  constructor(config: {
    providerId: "custom_openai" | "groq" | "mistral" | "deepseek";
    apiKey: string;
    baseUrl?: string;
    defaultModel?: string;
  }) {
    const resolvedBaseUrl = config.baseUrl || DEFAULT_BASE_URLS[config.providerId];
    if (!resolvedBaseUrl) {
      throw new Error(
        `Base URL is required for OpenAI-compatible provider "${config.providerId}".`,
      );
    }
    super({
      providerId: config.providerId,
      apiKey: config.apiKey,
      baseUrl: resolvedBaseUrl,
      defaultModel: config.defaultModel || DEFAULT_MODELS[config.providerId],
    });
  }
}
