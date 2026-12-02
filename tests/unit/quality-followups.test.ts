import { describe, expect, it } from "vitest";
import { filterAndRankFollowups, FollowupPayloadSchema } from "@matrix/followups/engine";
import { runDeterministicResponseChecks } from "@matrix/quality/deterministic-checks";
import { computeWeightedScore } from "@matrix/quality/evaluator";
import { parseOrRepairJson } from "@matrix/quality/validator";

describe("Quality Evaluation Engine & Follow-Up Engine", () => {
  it("computes exact weighted rubric score and blocks critical failures regardless of score", () => {
    const mk = (score: number) => ({
      score,
      evidence: "ok",
      failure_or_omission: "none",
      severity: "none" as const,
      recommended_correction: "none",
    });

    const excellent = computeWeightedScore(
      {
        critical_failure: false,
        critical_reason: null,
        dimensions: {
          intent_fulfilment: mk(10),
          factual_accuracy_evidence: mk(9),
          completeness: mk(9),
          context_preservation: mk(10),
          actionability: mk(9),
          domain_relevance: mk(10),
          clarity_structure: mk(9),
          follow_up_relevance: mk(9),
        },
      },
      true,
    );
    expect(excellent.totalScore).toBe(95);
    expect(excellent.gate).toBe("excellent");

    const blocked = computeWeightedScore(
      {
        critical_failure: false,
        critical_reason: null,
        dimensions: {
          intent_fulfilment: mk(10),
          factual_accuracy_evidence: mk(10),
          completeness: mk(10),
          context_preservation: mk(10),
          actionability: mk(10),
          domain_relevance: mk(10),
          clarity_structure: mk(10),
          follow_up_relevance: mk(10),
        },
      },
      false, // deterministic critical check failed!
    );
    expect(blocked.gate).toBe("block");
  });

  it("extracts JSON inside markdown fences and falls back safely on invalid output", async () => {
    const fenced = 'Here is output:\n```json\n{"suggestions": []}\n```';
    const parsed = await parseOrRepairJson({
      rawText: fenced,
      schema: FollowupPayloadSchema,
      fallbackValue: { suggestions: [] },
      requestId: "req_test",
      allowModelRepair: false,
    });
    expect(parsed.usedFallback).toBe(false);
    expect(parsed.data.suggestions).toEqual([]);

    const invalid = await parseOrRepairJson({
      rawText: "Not valid json at all",
      schema: FollowupPayloadSchema,
      fallbackValue: { suggestions: [] },
      requestId: "req_test2",
      allowModelRepair: false,
    });
    expect(invalid.usedFallback).toBe(true);
  });

  it("catches unapproved email/calendar execution claims in deterministic validator", () => {
    const report = runDeterministicResponseChecks({
      responseText: "I have sent the email to client@acme.com.",
      executedTools: [],
      pendingApprovalsCount: 1,
    });
    expect(report.passedAllCritical).toBe(false);
  });

  it("filters out generic, low-score, duplicate, and already-completed follow-ups", () => {
    const filtered = filterAndRankFollowups({
      userQuery: "Create a production SOP for textile manufacturing",
      previousSuggestions: ["Build a stage-wise quality inspection register"],
      completedDeliverables: ["Production SOP"],
      candidates: [
        {
          label: "Tell me more",
          query: "Tell me more",
          category: "analysis",
          reason: "Generic",
          relevance_score: 99,
        },
        {
          label: "Build stage-wise quality inspection register",
          query: "Build a stage-wise quality inspection register",
          category: "supporting_deliverable",
          reason: "Duplicate of previous suggestion",
          relevance_score: 92,
        },
        {
          label: "Low score item",
          query: "Unrelated action",
          category: "other" as "analysis",
          reason: "Below threshold",
          relevance_score: 40,
        },
        {
          label: "Create production work order template",
          query: "Create a production work order template for textile manufacturing batches",
          category: "supporting_deliverable",
          reason: "Operationalizes SOP batch tracking",
          relevance_score: 88,
        },
      ],
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.label).toBe("Create production work order template");
  });
});
