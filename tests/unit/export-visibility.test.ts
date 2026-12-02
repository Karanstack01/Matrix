import { describe, expect, it } from "vitest";
import { shouldShowExportOptions } from "@/lib/export-visibility";

describe("Intelligent Export Visibility", () => {
  it("hides export buttons for casual greetings, short Q&A, and system notices", () => {
    expect(
      shouldShowExportOptions({
        userPrompt: "hello",
        assistantContent:
          "Hello! How can I assist you today? Whether you need help with operations, writing, analysis, or business planning, just let me know.",
        agentId: "general",
      }),
    ).toBe(false);

    expect(
      shouldShowExportOptions({
        userPrompt: "find cafes near me",
        assistantContent:
          "Which city, neighborhood, or postal code should I search around? You can type an area or grant browser location access.",
        agentId: "research",
      }),
    ).toBe(false);

    expect(
      shouldShowExportOptions({
        userPrompt: "hi",
        assistantContent:
          "### MATRIX Configuration Notice\nYour request was classified for General.\nConfigure at least one AI provider API key.",
      }),
    ).toBe(false);
  });

  it("shows export buttons automatically for structured tables, SOPs, and multi-heading reports", () => {
    expect(
      shouldShowExportOptions({
        userPrompt: "Explain gross margin and net margin",
        assistantContent: [
          "# Margin Comparison",
          "",
          "| Metric | Formula | Target |",
          "| :--- | :--- | :--- |",
          "| Gross Margin | (Rev - COGS) / Rev | 55% |",
        ].join("\n"),
        agentId: "finance",
      }),
    ).toBe(true);

    expect(
      shouldShowExportOptions({
        userPrompt: "Summarize Q4 plan",
        assistantContent: [
          "## Executive Summary",
          "Q4 expansion focuses on textile quality and on-time dispatch.",
          "",
          "## Action Plan",
          "- Audit weaving defects weekly",
          "- Enforce 24h supplier escalation",
        ].join("\n"),
      }),
    ).toBe(true);
  });

  it("shows export buttons whenever the user explicitly asks to export or generate a deliverable", () => {
    expect(
      shouldShowExportOptions({
        userPrompt: "Can you export this summary as pdf for management?",
        assistantContent:
          "Here is the condensed two-paragraph project readiness summary ready for executive review, covering milestone completion, open procurement blockers, and budget variance across all three active plants.",
      }),
    ).toBe(true);
  });
});
