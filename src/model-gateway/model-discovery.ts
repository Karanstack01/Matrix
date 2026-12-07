import { KNOWN_MODELS } from "./capability-registry";
import { buildAdapterFromCredentials } from "./gateway";
import { fetchWithResilience } from "./routing/resilience";
import type { AdapterHealthCheck, ModelDescriptor, ProviderId } from "./types";

const PROVIDER_PREFERENCE_ORDER: Partial<Record<ProviderId, string[]>> = {
  groq: [
    "llama-3.3-70b-versatile",
    "meta-llama/llama-4-maverick-17b-128e-instruct",
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "openai/gpt-oss-120b",
    "qwen/qwen3-32b",
    "llama-3.1-8b-instant",
    "openai/gpt-oss-20b",
  ],
  gemini: [
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-2.0-flash",
    "gemini-2.5-flash-lite",
    "gemini-1.5-pro",
    "gemini-1.5-flash",
  ],
  openai: [
    "gpt-4.1-mini",
    "gpt-4.1",
    "gpt-4o-mini",
    "gpt-4o",
    "o4-mini",
    "gpt-4.1-nano",
  ],
  anthropic: [
    "claude-sonnet-4-20250514",
    "claude-3-7-sonnet-20250219",
    "claude-3-5-sonnet-20241022",
    "claude-3-5-haiku-20241022",
  ],
  deepseek: ["deepseek-chat", "deepseek-reasoner"],
  mistral: ["mistral-large-latest", "mistral-medium-latest", "mistral-small-latest"],
};

const DEFAULT_BASE_URLS: Partial<Record<ProviderId, string>> = {
  openai: "https://api.openai.com/v1",
  groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  anthropic: "https://api.anthropic.com/v1",
};

function scoreModelRank(providerId: ProviderId, model: ModelDescriptor): number {
  const id = model.id;
  const prefs = PROVIDER_PREFERENCE_ORDER[providerId] ?? [];
  const exactIdx = prefs.indexOf(id);
  if (exactIdx !== -1) return exactIdx;

  // Prefer non-experimental general text/tool models ahead of preview/legacy/audio variants
  let score = 100;
  if (!model.capabilities.includes("text")) score += 500;
  if (/embed|whisper|tts|guard|moderation|imagen|veo|dall-e/i.test(id)) score += 600;
  if (/preview|exp|experimental|001|002/i.test(id)) score += 30;
  if (/70b|32b|large|pro|sonnet|gpt-4\.1|gpt-4o|deepseek-chat/i.test(id)) score -= 20;
  if (/8b|mini|flash|haiku|small/i.test(id)) score -= 10;
  return score;
}

export function sortProviderModelsForSelection(
  providerId: ProviderId,
  models: ModelDescriptor[],
): ModelDescriptor[] {
  const seen = new Set<string>();
  const deduped = models.filter((m) => {
    if (!m.id || seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  return [...deduped].sort((a, b) => {
    const sa = scoreModelRank(providerId, a);
    const sb = scoreModelRank(providerId, b);
    if (sa !== sb) return sa - sb;
    return a.id.localeCompare(b.id);
  });
}

export interface DiscoveredModelsResult {
  ok: boolean;
  source: "live_api" | "catalog_fallback";
  models: ModelDescriptor[];
  recommendedModelId: string;
  error?: string;
}

/**
 * Fetches live available models directly from the provider's /models endpoint
 * (supporting OpenAI, Groq, Gemini, Anthropic, Mistral, DeepSeek, Custom OpenAI)
 * and ranks the best default model automatically.
 */
export async function discoverProviderModels(params: {
  providerId: ProviderId;
  apiKey?: string;
  baseUrl?: string;
}): Promise<DiscoveredModelsResult> {
  const fallbackList = sortProviderModelsForSelection(
    params.providerId,
    KNOWN_MODELS[params.providerId] ?? [],
  );
  const fallbackRecommended = fallbackList[0]?.id ?? "gpt-4.1-mini";

  if (!params.apiKey?.trim()) {
    return {
      ok: true,
      source: "catalog_fallback",
      models: fallbackList,
      recommendedModelId: fallbackRecommended,
    };
  }

  const baseUrl = (params.baseUrl?.trim() || DEFAULT_BASE_URLS[params.providerId] || "").replace(
    /\/+$/,
    "",
  );
  if (!baseUrl) {
    return {
      ok: false,
      source: "catalog_fallback",
      models: fallbackList,
      recommendedModelId: fallbackRecommended,
      error: `Base URL is required to inspect models for "${params.providerId}".`,
    };
  }

  try {
    // Verify the live /models endpoint directly so invalid API keys surface honest errors
    let endpointUrl = `${baseUrl}/models`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (params.providerId === "gemini") {
      endpointUrl = `${baseUrl}/models?key=${encodeURIComponent(params.apiKey.trim())}`;
    } else if (params.providerId === "anthropic") {
      headers["x-api-key"] = params.apiKey.trim();
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers.Authorization = `Bearer ${params.apiKey.trim()}`;
    }

    await fetchWithResilience(
      endpointUrl,
      { method: "GET", headers },
      params.providerId,
      { maxRetries: 0, timeoutMs: 9000 },
    );

    const adapter = buildAdapterFromCredentials({
      providerId: params.providerId,
      apiKey: params.apiKey.trim(),
      baseUrl: params.baseUrl?.trim() || undefined,
    });
    const rawModels = await adapter.listModels();
    const sorted = sortProviderModelsForSelection(params.providerId, rawModels).filter((m) =>
      m.capabilities.includes("text"),
    );

    if (sorted.length === 0) {
      return {
        ok: true,
        source: "catalog_fallback",
        models: fallbackList,
        recommendedModelId: fallbackRecommended,
      };
    }

    return {
      ok: true,
      source: "live_api",
      models: sorted,
      recommendedModelId: sorted[0]!.id,
    };
  } catch (err) {
    return {
      ok: false,
      source: "catalog_fallback",
      models: fallbackList,
      recommendedModelId: fallbackRecommended,
      error: err instanceof Error ? err.message : "Failed to fetch live models from provider API.",
    };
  }
}

/**
 * Automatically selects and tests the best working model for an API key when
 * no explicit valid model is known ("auto" / blank / deprecated default).
 */
export async function resolveAndVerifyBestModel(params: {
  providerId: ProviderId;
  apiKey: string;
  baseUrl?: string;
  requestedModel?: string;
  autoVerifyCandidates?: boolean;
}): Promise<{
  selectedModelId: string;
  discovered: DiscoveredModelsResult;
  health?: AdapterHealthCheck;
  autoSelected: boolean;
}> {
  const discovered = await discoverProviderModels({
    providerId: params.providerId,
    apiKey: params.apiKey,
    baseUrl: params.baseUrl,
  });

  const requested = params.requestedModel?.trim();
  const isAutoRequested = !requested || requested.toLowerCase() === "auto";
  const candidateIds: string[] = [];

  if (!isAutoRequested && requested) {
    const listedMatch = discovered.models.some((m) => m.id === requested);
    if (listedMatch || !discovered.ok) {
      candidateIds.push(requested);
    }
  }

  for (const m of discovered.models) {
    if (!candidateIds.includes(m.id)) candidateIds.push(m.id);
    if (candidateIds.length >= 4) break;
  }

  if (candidateIds.length === 0) {
    candidateIds.push(discovered.recommendedModelId);
  }

  if (!params.autoVerifyCandidates && !isAutoRequested) {
    return {
      selectedModelId: candidateIds[0]!,
      discovered,
      autoSelected: false,
    };
  }

  // Verify up to 3 top candidates until one passes live inference healthCheck
  let lastHealth: AdapterHealthCheck | undefined;
  for (const modelId of candidateIds.slice(0, 3)) {
    const adapter = buildAdapterFromCredentials({
      providerId: params.providerId,
      apiKey: params.apiKey,
      baseUrl: params.baseUrl?.trim() || undefined,
      defaultModel: modelId,
    });
    const health = await adapter.healthCheck();
    lastHealth = health;
    if (health.ok) {
      return {
        selectedModelId: modelId,
        discovered,
        health,
        autoSelected: isAutoRequested || modelId !== requested,
      };
    }
    // Auth errors fail all candidates immediately; no point probing more models
    if (health.errorCode === "INVALID_API_KEY") {
      break;
    }
  }

  return {
    selectedModelId: candidateIds[0]!,
    discovered,
    health: lastHealth,
    autoSelected: isAutoRequested || candidateIds[0] !== requested,
  };
}
