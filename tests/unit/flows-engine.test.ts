import { describe, expect, it } from "vitest";
import { FLOW_TEMPLATES } from "../../src/flows/templates";
import {
  evaluateConditionRule,
  evaluateConditionSet,
  FlowEdgeSchema,
  FlowNodeSchema,
  interpolateTemplate,
} from "../../src/flows/types";
import { extractSpreadsheetId } from "../../src/tools/sheets/client";

describe("MATRIX Flow Engine Units", () => {
  it("interpolates nested context paths safely while blocking prototype keys", () => {
    const ctx = {
      trigger: {
        name: "Riya Verma",
        email: "riya@acme.test",
        company: "Acme Corp",
      },
      ai: {
        personalizedSubject: "Welcome to Acme Corp",
        personalizedBody: "Hi Riya, thank you for reaching out!",
      },
      sheet: { rowCount: 4 },
      steps: {
        node_1: { score: 92 },
      },
    };

    expect(
      interpolateTemplate("Hello {{trigger.name}} ({{email}}) — {{ai.personalizedSubject}}", ctx),
    ).toBe("Hello Riya Verma (riya@acme.test) — Welcome to Acme Corp");

    expect(interpolateTemplate("Step score: {{steps.node_1.score}} | Sheet: {{sheet.rowCount}}", ctx)).toBe(
      "Step score: 92 | Sheet: 4",
    );

    // Must ignore prototype chain lookups safely
    expect(interpolateTemplate("Bad: {{trigger.__proto__}} {{constructor.name}}", ctx)).toBe("Bad:  ");
  });

  it("evaluates condition rules deterministically across operators", () => {
    const ctx = {
      trigger: { email: "ops@factory.in", budget: 25000 },
      ai: { severity: "urgent escalation", summary: "ok" },
      sheet: {},
      steps: {},
    };

    expect(evaluateConditionRule(ctx, { fieldPath: "trigger.email", operator: "not_empty" }).passed).toBe(true);
    expect(evaluateConditionRule(ctx, { fieldPath: "ai.severity", operator: "contains", compareValue: "URGENT" }).passed).toBe(true);
    expect(evaluateConditionRule(ctx, { fieldPath: "trigger.budget", operator: "greater_than", compareValue: "10000" }).passed).toBe(true);
    expect(evaluateConditionRule(ctx, { fieldPath: "trigger.budget", operator: "less_than", compareValue: "10000" }).passed).toBe(false);
    expect(evaluateConditionRule(ctx, { fieldPath: "ai.summary", operator: "equals", compareValue: "OK" }).passed).toBe(true);
    expect(evaluateConditionRule(ctx, { fieldPath: "trigger.email", operator: "starts_with", compareValue: "ops@" }).passed).toBe(true);
    expect(evaluateConditionRule(ctx, { fieldPath: "trigger.missing", operator: "is_empty" }).passed).toBe(true);

    const allCheck = evaluateConditionSet(ctx, {
      logicCombinator: "all",
      conditions: [
        { id: "c1", fieldPath: "trigger.email", operator: "contains", compareValue: "@factory.in" },
        { id: "c2", fieldPath: "trigger.budget", operator: "greater_than", compareValue: "50000" },
      ],
    });
    expect(allCheck.passed).toBe(false);

    const anyCheck = evaluateConditionSet(ctx, {
      logicCombinator: "any",
      conditions: [
        { id: "c1", fieldPath: "trigger.email", operator: "contains", compareValue: "@factory.in" },
        { id: "c2", fieldPath: "trigger.budget", operator: "greater_than", compareValue: "50000" },
      ],
    });
    expect(anyCheck.passed).toBe(true);
  });

  it("validates built-in n8n flow blueprints against strict node and edge schemas", () => {
    expect(FLOW_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    for (const tpl of FLOW_TEMPLATES) {
      expect(tpl.nodes.length).toBeGreaterThanOrEqual(3);
      for (const n of tpl.nodes) {
        expect(() => FlowNodeSchema.parse(n)).not.toThrow();
      }
      for (const e of tpl.edges) {
        expect(() => FlowEdgeSchema.parse(e)).not.toThrow();
      }
    }
  });

  it("extracts Google Spreadsheet IDs cleanly from docs URLs and raw IDs", () => {
    expect(
      extractSpreadsheetId("https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0"),
    ).toBe("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms");

    expect(extractSpreadsheetId("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms")).toBe(
      "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
    );

    expect(() => extractSpreadsheetId("bad")).toThrow();
  });
});
