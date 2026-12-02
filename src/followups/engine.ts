import { z } from "zod";
import { loadPromptFile } from "../agents/prompt-loader";
import type { AuthContext } from "../database/client";
import { generateViaGateway } from "../model-gateway/gateway";
import type { ConfiguredProviderEntry } from "../model-gateway/routing/router";
import type { ProviderId } from "../model-gateway/types";
import { parseOrRepairJson } from "../quality/validator";

export const FollowupSuggestionSchema = z.object({
  label: z.string().min(3).max(90),
  query: z.string().min(8).max(400),
  category: z.enum([
    "implementation",
    "supporting_deliverable",
    "analysis",
    "optimisation",
    "automation",
    "research",
    "decision_support",
  ]),
  reason: z.string().min(5).max(240),
  relevance_score: z.number().min(0).max(100),
});

export const FollowupPayloadSchema = z.object({
  suggestions: z.array(FollowupSuggestionSchema),
});

export type FollowupItem = z.infer<typeof FollowupSuggestionSchema>;

const GENERIC_PHRASES = [
  "tell me more",
  "anything else",
  "ask another question",
  "learn more",
  "continue",
];

function normalizeForSimilarity(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenOverlapRatio(a: string, b: string): number {
  const setA = new Set(normalizeForSimilarity(a).split(" ").filter((w) => w.length > 2));
  const setB = new Set(normalizeForSimilarity(b).split(" ").filter((w) => w.length > 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  return intersection / Math.min(setA.size, setB.size);
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(normalizeForSimilarity(a).split(" ").filter((w) => w.length > 2));
  const setB = new Set(normalizeForSimilarity(b).split(" ").filter((w) => w.length > 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Deterministic filter & scorer enforcing Blueprint Section 17 quality rules:
 * - Threshold >= 65
 * - Max 3 distinct suggestions
 * - Deduplicates against previous suggestions & completed deliverables
 * - Rejects generic filler like "Tell me more"
 */
export function filterAndRankFollowups(params: {
  candidates: FollowupItem[];
  userQuery: string;
  previousSuggestions?: string[];
  completedDeliverables?: string[];
  minThreshold?: number;
}): FollowupItem[] {
  const minScore = params.minThreshold ?? 65;
  const seen: string[] = [
    ...(params.previousSuggestions ?? []),
    ...(params.completedDeliverables ?? []),
  ];

  const accepted: FollowupItem[] = [];

  for (const item of [...params.candidates].sort(
    (a, b) => b.relevance_score - a.relevance_score,
  )) {
    if (item.relevance_score < minScore) continue;

    const normLabel = normalizeForSimilarity(item.label);
    const normQuery = normalizeForSimilarity(item.query);

    if (GENERIC_PHRASES.some((g) => normLabel === g || normQuery === g)) {
      continue;
    }

    // Must not merely rephrase the original user request
    if (jaccardSimilarity(item.query, params.userQuery) > 0.75) {
      continue;
    }

    // Must not duplicate previously shown suggestions or completed deliverables
    const isDuplicate = seen.some(
      (prev) =>
        tokenOverlapRatio(item.label, prev) > 0.72 ||
        tokenOverlapRatio(item.query, prev) > 0.72,
    );
    if (isDuplicate) continue;

    accepted.push(item);
    seen.push(item.label, item.query);
    if (accepted.length >= 3) break;
  }

  return accepted;
}

export function deterministicDomainFollowups(params: {
  specialistAgent: string;
  userQuery: string;
  responseText: string;
}): FollowupItem[] {
  const q = params.userQuery.toLowerCase();

  if (/sop|standard operating procedure/i.test(q) && /hiring|recruit/i.test(q)) {
    return [
      {
        label: "Create manpower requisition form",
        query: "Create a structured manpower requisition form aligned with this hiring SOP",
        category: "supporting_deliverable",
        reason: "Provides the intake template required to trigger step 1 of the hiring SOP.",
        relevance_score: 92,
      },
      {
        label: "Build interview evaluation scorecard",
        query: "Build a standardized, role-based interview evaluation scorecard with scoring rubrics",
        category: "supporting_deliverable",
        reason: "Ensures consistent candidate assessment across interview panels.",
        relevance_score: 90,
      },
      {
        label: "Develop recruitment pipeline tracker",
        query: "Design a recruitment pipeline tracker schema with stage conversion and SLA metrics",
        category: "implementation",
        reason: "Enables monitoring time-to-fill and bottleneck stages.",
        relevance_score: 86,
      },
    ];
  }

  if (/sop|standard operating procedure/i.test(q)) {
    return [
      {
        label: "Create operational work order / execution checklist",
        query: `Create a step-by-step execution checklist based on this SOP for "${params.userQuery.slice(0, 80)}"`,
        category: "supporting_deliverable",
        reason: "Turns the SOP procedure into an actionable daily operator checklist.",
        relevance_score: 89,
      },
      {
        label: "Build stage-wise quality inspection register",
        query: "Build a stage-wise quality inspection register with pass/fail criteria and escalation triggers",
        category: "supporting_deliverable",
        reason: "Captures auditable quality compliance records.",
        relevance_score: 86,
      },
      {
        label: "Develop KPI tracking specification",
        query: "Define KPI formulas, targets, and review cadence for this operational process",
        category: "analysis",
        reason: "Measures process adherence and defect rates over time.",
        relevance_score: 83,
      },
    ];
  }

  if (params.specialistAgent === "finance") {
    return [
      {
        label: "Forecast 90-day rolling cash flow",
        query: "Build a 90-day rolling cash-flow forecast using these revenue and outflow baselines",
        category: "analysis",
        reason: "Translates static P&L margins into period-by-period liquidity visibility.",
        relevance_score: 90,
      },
      {
        label: "Run 10% revenue downside scenario",
        query: "Simulate a 10% revenue decline and 15-day receivable delay scenario on cash balance",
        category: "decision_support",
        reason: "Stress-tests liquidity buffers before committing working capital.",
        relevance_score: 88,
      },
    ];
  }

  if (params.specialistAgent === "email") {
    return [
      {
        label: "Draft replies to urgent unanswered threads",
        query: "Draft clear, concise replies (without sending) for the highest-urgency unanswered threads",
        category: "implementation",
        reason: "Prepares ready-to-review responses while keeping you in final control.",
        relevance_score: 89,
      },
      {
        label: "Build outstanding commitment register",
        query: "Extract all unresolved commitments, owners, and due dates into an action table",
        category: "supporting_deliverable",
        reason: "Prevents missed client or internal deadlines.",
        relevance_score: 86,
      },
    ];
  }

  if (params.specialistAgent === "procurement") {
    return [
      {
        label: "Draft supplier RFQ for missing terms",
        query: "Draft a formal supplier RFQ requesting missing grade, MOQ, freight, and validity terms",
        category: "implementation",
        reason: "Closes the missing quotation checklist so comparisons are binding.",
        relevance_score: 88,
      },
      {
        label: "Model rejection & credit term sensitivity",
        query: "Compare cash discount vs Net-60 payment terms across effective accepted-unit costs",
        category: "optimisation",
        reason: "Optimizes total procurement cost beyond headline unit price.",
        relevance_score: 84,
      },
    ];
  }

  return [];
}

export async function generateContextualFollowups(params: {
  userQuery: string;
  responseText: string;
  specialistAgent: string;
  availableTools: string[];
  previousSuggestions?: string[];
  completedDeliverables?: string[];
  auth?: AuthContext;
  requestId: string;
  providersOverride?: ConfiguredProviderEntry[];
  failedProviderIds?: Set<ProviderId>;
  useModel?: boolean;
}): Promise<FollowupItem[]> {
  if (params.userQuery.trim().split(/\s+/).length <= 3 && params.specialistAgent === "general") {
    // Simple greetings/trivial queries do not need forced follow-up clutter
    return [];
  }

  let candidates: FollowupItem[] = deterministicDomainFollowups({
    specialistAgent: params.specialistAgent,
    userQuery: params.userQuery,
    responseText: params.responseText,
  });

  if (params.useModel !== false && candidates.length === 0) {
    try {
      const prompt = loadPromptFile("followups/followup-engine.md");
      const gwRes = await generateViaGateway(
        {
          system: prompt.body,
          temperature: 0.2,
          responseFormat: "json",
          messages: [
            {
              role: "user",
              content: JSON.stringify({
                original_user_request: params.userQuery,
                latest_assistant_response: params.responseText.slice(0, 4000),
                previous_suggestions: params.previousSuggestions ?? [],
                completed_deliverables: params.completedDeliverables ?? [],
                available_tools: params.availableTools,
              }),
            },
          ],
        },
        {
          auth: params.auth,
          requestId: params.requestId,
          taskType: "followup_generation",
          requiredCapabilities: ["text", "json_mode"],
          providersOverride: params.providersOverride,
          failedProviderIds: params.failedProviderIds,
        },
      );

      const parsed = await parseOrRepairJson({
        rawText: gwRes.response.text || "",
        schema: FollowupPayloadSchema,
        fallbackValue: { suggestions: [] },
        auth: params.auth,
        requestId: params.requestId,
        providersOverride: params.providersOverride,
        allowModelRepair: false,
      });

      if (parsed.data.suggestions.length > 0) {
        candidates = parsed.data.suggestions;
      }
    } catch {
      // keep deterministic candidates safely
    }
  }

  return filterAndRankFollowups({
    candidates,
    userQuery: params.userQuery,
    previousSuggestions: params.previousSuggestions,
    completedDeliverables: params.completedDeliverables,
  });
}
