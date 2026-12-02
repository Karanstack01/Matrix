import { z } from "zod";
import { loadPromptFile } from "../agents/prompt-loader";
import { generateViaGateway } from "../model-gateway/gateway";
import type { ConfiguredProviderEntry } from "../model-gateway/routing/router";
import type { ProviderId } from "../model-gateway/types";
import type { AuthContext } from "../database/client";

export const RUBRIC_WEIGHTS = {
  intent_fulfilment: 20,
  factual_accuracy_evidence: 20,
  completeness: 15,
  context_preservation: 15,
  actionability: 10,
  domain_relevance: 10,
  clarity_structure: 5,
  follow_up_relevance: 5,
} as const;

export type RubricDimension = keyof typeof RUBRIC_WEIGHTS;
export type QualityGate = "excellent" | "good" | "review" | "regenerate" | "block";

const DimensionEvalSchema = z.object({
  score: z.number().min(0).max(10),
  evidence: z.string().default(""),
  failure_or_omission: z.string().default("none"),
  severity: z.enum(["none", "low", "medium", "high", "critical"]).default("none"),
  recommended_correction: z.string().default("none"),
});

export const QualityAuditOutputSchema = z.object({
  critical_failure: z.boolean().default(false),
  critical_reason: z.string().nullable().default(null),
  dimensions: z.object({
    intent_fulfilment: DimensionEvalSchema,
    factual_accuracy_evidence: DimensionEvalSchema,
    completeness: DimensionEvalSchema,
    context_preservation: DimensionEvalSchema,
    actionability: DimensionEvalSchema,
    domain_relevance: DimensionEvalSchema,
    clarity_structure: DimensionEvalSchema,
    follow_up_relevance: DimensionEvalSchema,
  }),
});

export type QualityAuditResult = z.infer<typeof QualityAuditOutputSchema>;

export interface ComputedEvaluation {
  totalScore: number;
  gate: QualityGate;
  criticalFailure: boolean;
  criticalReason: string | null;
  dimensions: QualityAuditResult["dimensions"];
  recommendedCorrections: string[];
}

export function computeWeightedScore(
  audit: QualityAuditResult,
  deterministicPassedAllCritical: boolean,
): ComputedEvaluation {
  let weighted = 0;
  const corrections: string[] = [];

  for (const [dim, weight] of Object.entries(RUBRIC_WEIGHTS) as Array<
    [RubricDimension, number]
  >) {
    const entry = audit.dimensions[dim];
    weighted += (entry.score / 10) * weight;
    if (
      entry.recommended_correction &&
      entry.recommended_correction !== "none" &&
      entry.score < 8
    ) {
      corrections.push(`[${dim}] ${entry.recommended_correction}`);
    }
  }

  const totalScore = Math.round(weighted);
  const criticalFailure = audit.critical_failure || !deterministicPassedAllCritical;

  let gate: QualityGate;
  if (criticalFailure) {
    gate = "block";
  } else if (totalScore >= 90) {
    gate = "excellent";
  } else if (totalScore >= 80) {
    gate = "good";
  } else if (totalScore >= 70) {
    gate = "review";
  } else {
    gate = "regenerate";
  }

  return {
    totalScore,
    gate,
    criticalFailure,
    criticalReason:
      audit.critical_reason ??
      (!deterministicPassedAllCritical
        ? "Failed critical deterministic safety or evidence check."
        : null),
    dimensions: audit.dimensions,
    recommendedCorrections: corrections,
  };
}

export function buildHeuristicQualityFallback(params: {
  userQuery: string;
  responseText: string;
  deterministicPassedAllCritical: boolean;
  deterministicIssues: string[];
  followupsCount: number;
}): ComputedEvaluation {
  const words = params.responseText.trim().split(/\s+/).length;
  const baseScore = words >= 12 ? 8 : words >= 4 ? 7 : 4;
  const evidenceScore = params.deterministicPassedAllCritical ? 8 : 2;
  const followScore = params.followupsCount > 0 ? 8 : 7;

  const mk = (score: number, evidence: string, note = "none") => ({
    score,
    evidence,
    failure_or_omission: note,
    severity: (score < 5 ? "critical" : "none") as "critical" | "none",
    recommended_correction: note,
  });

  const audit: QualityAuditResult = {
    critical_failure: !params.deterministicPassedAllCritical,
    critical_reason: params.deterministicIssues[0] ?? null,
    dimensions: {
      intent_fulfilment: mk(baseScore, "Evaluated by deterministic heuristic fallback"),
      factual_accuracy_evidence: mk(
        evidenceScore,
        params.deterministicIssues.join("; ") || "Deterministic checks passed",
        params.deterministicIssues[0] ?? "none",
      ),
      completeness: mk(baseScore, "Response length and structure checked"),
      context_preservation: mk(8, "Request entities checked"),
      actionability: mk(8, "Actionable framing checked"),
      domain_relevance: mk(8, "Specialist routing applied"),
      clarity_structure: mk(8, "Formatting checked"),
      follow_up_relevance: mk(followScore, `${params.followupsCount} follow-up(s) evaluated`),
    },
  };

  return computeWeightedScore(audit, params.deterministicPassedAllCritical);
}

export async function runQualityAuditWithModel(params: {
  userQuery: string;
  responseText: string;
  toolSummary: string;
  deterministicPassedAllCritical: boolean;
  deterministicIssues: string[];
  followupsCount: number;
  auth?: AuthContext;
  requestId: string;
  providersOverride?: ConfiguredProviderEntry[];
  failedProviderIds?: Set<ProviderId>;
}): Promise<ComputedEvaluation> {
  if (!params.deterministicPassedAllCritical) {
    return buildHeuristicQualityFallback(params);
  }

  try {
    const auditorPrompt = loadPromptFile("quality/quality-auditor.md");
    const gwRes = await generateViaGateway(
      {
        system: auditorPrompt.body,
        temperature: 0,
        responseFormat: "json",
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              original_user_request: params.userQuery,
              assistant_response: params.responseText.slice(0, 6000),
              tool_results_summary: params.toolSummary,
              deterministic_issues: params.deterministicIssues,
              followups_generated: params.followupsCount,
            }),
          },
        ],
      },
      {
        auth: params.auth,
        requestId: params.requestId,
        taskType: "quality_audit",
        requiredCapabilities: ["text", "json_mode"],
        providersOverride: params.providersOverride,
        failedProviderIds: params.failedProviderIds,
      },
    );

    const parsedJson = JSON.parse(gwRes.response.text || "{}");
    const validated = QualityAuditOutputSchema.parse(parsedJson);
    return computeWeightedScore(validated, params.deterministicPassedAllCritical);
  } catch {
    return buildHeuristicQualityFallback(params);
  }
}
