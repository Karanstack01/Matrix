import type { z } from "zod";
import { loadPromptFile } from "../agents/prompt-loader";
import { generateViaGateway } from "../model-gateway/gateway";
import type { ConfiguredProviderEntry } from "../model-gateway/routing/router";
import type { AuthContext } from "../database/client";

export function extractJsonCandidate(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return trimmed.slice(firstBracket, lastBracket + 1);
  }

  return trimmed;
}

export async function parseOrRepairJson<T>(params: {
  rawText: string;
  schema: z.ZodType<T>;
  fallbackValue: T;
  auth?: AuthContext;
  requestId: string;
  providersOverride?: ConfiguredProviderEntry[];
  allowModelRepair?: boolean;
}): Promise<{ data: T; repaired: boolean; usedFallback: boolean }> {
  // 1. Direct parse + deterministic markdown fence extraction
  const candidate = extractJsonCandidate(params.rawText);
  try {
    const parsed = JSON.parse(candidate);
    const validated = params.schema.safeParse(parsed);
    if (validated.success) {
      return { data: validated.data, repaired: false, usedFallback: false };
    }
  } catch {
    // proceed to bounded repair
  }

  // 2. Single bounded JSON repair attempt via gateway when enabled
  if (params.allowModelRepair) {
    try {
      const repairPrompt = loadPromptFile("quality/json-repair.md");
      const repairedRes = await generateViaGateway(
        {
          system: repairPrompt.body,
          temperature: 0,
          responseFormat: "json",
          messages: [{ role: "user", content: params.rawText.slice(0, 6000) }],
        },
        {
          auth: params.auth,
          requestId: params.requestId,
          taskType: "json_repair",
          requiredCapabilities: ["text", "json_mode"],
          providersOverride: params.providersOverride,
        },
      );
      const secondCandidate = extractJsonCandidate(repairedRes.response.text || "");
      const parsed2 = JSON.parse(secondCandidate);
      const validated2 = params.schema.safeParse(parsed2);
      if (validated2.success) {
        return { data: validated2.data, repaired: true, usedFallback: false };
      }
    } catch {
      // fall back safely below
    }
  }

  // 3. Deterministic safe fallback
  return { data: params.fallbackValue, repaired: false, usedFallback: true };
}
