import { z } from "zod";

export const FLOW_NODE_TYPES = [
  "trigger_form",
  "trigger_webhook",
  "trigger_manual",
  "trigger_schedule",
  "action_google_sheet",
  "ai_agent",
  "logic_condition",
  "logic_delay",
  "action_email",
  "action_whatsapp",
  "action_document",
  "action_http",
  "note",
] as const;

export type FlowNodeType = (typeof FLOW_NODE_TYPES)[number];

export const FlowFormFieldSchema = z.object({
  key: z.string().min(1).max(60),
  label: z.string().min(1).max(100),
  type: z.enum(["text", "email", "tel", "number", "textarea", "select"]).default("text"),
  required: z.boolean().default(true),
  placeholder: z.string().max(160).optional(),
  options: z.array(z.string().max(80)).max(25).optional(),
});

export type FlowFormField = z.infer<typeof FlowFormFieldSchema>;

export const FlowSheetColumnMapSchema = z.object({
  header: z.string().min(1).max(80),
  valueTemplate: z.string().max(400),
});

export const FlowAiOutputFieldSchema = z.object({
  key: z.string().min(1).max(60),
  description: z.string().max(240).default(""),
});

export const FLOW_CONDITION_OPERATORS = [
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "starts_with",
  "not_empty",
  "is_empty",
  "greater_than",
  "less_than",
  "regex",
] as const;

export type FlowConditionOperator = (typeof FLOW_CONDITION_OPERATORS)[number];

export const FlowConditionRuleSchema = z.object({
  id: z.string().min(1).max(60),
  fieldPath: z.string().max(160),
  operator: z.enum(FLOW_CONDITION_OPERATORS).default("not_empty"),
  compareValue: z.string().max(300).optional(),
});

export type FlowConditionRule = z.infer<typeof FlowConditionRuleSchema>;

export const FlowNodeConfigSchema = z.object({
  // Form trigger
  formTitle: z.string().max(140).optional(),
  formDescription: z.string().max(500).optional(),
  submitLabel: z.string().max(60).optional(),
  fields: z.array(FlowFormFieldSchema).max(30).optional(),

  // Manual / Webhook sample
  samplePayload: z.record(z.string(), z.unknown()).optional(),

  // Scheduled Cron trigger
  cronExpression: z.string().max(80).optional(),
  scheduleTimezone: z.string().max(80).optional(),
  scheduleEnabled: z.boolean().optional(),

  // Google Sheet node
  sheetMode: z.enum(["matrix_sheet", "google_sheets", "both"]).optional(),
  sheetOperation: z.enum(["append_row", "read_rows"]).optional(),
  spreadsheetId: z.string().max(260).optional(),
  sheetName: z.string().max(80).optional(),
  range: z.string().max(80).optional(),
  columns: z.array(FlowSheetColumnMapSchema).max(30).optional(),
  includeTimestamp: z.boolean().optional(),

  // MATRIX AI Agent node
  agentId: z.string().max(60).optional(),
  modelPreference: z.string().max(80).optional(),
  systemInstruction: z.string().max(2500).optional(),
  promptTemplate: z.string().max(5000).optional(),
  outputFields: z.array(FlowAiOutputFieldSchema).max(16).optional(),
  temperature: z.number().min(0).max(1.5).optional(),

  // Logic / Condition ("Depends on") node
  fieldPath: z.string().max(160).optional(),
  operator: z.enum(FLOW_CONDITION_OPERATORS).optional(),
  compareValue: z.string().max(300).optional(),
  conditions: z.array(FlowConditionRuleSchema).max(20).optional(),
  logicCombinator: z.enum(["all", "any"]).optional(),
  trueLabel: z.string().max(40).optional(),
  falseLabel: z.string().max(40).optional(),
  continueBothBranches: z.boolean().optional(),

  // Delay / Timer node
  durationMs: z.number().int().min(0).max(300000).optional(),
  timerLabel: z.string().max(80).optional(),

  // Email / Gmail node
  deliveryMode: z.enum(["approval_queue", "gmail_draft", "auto_send"]).optional(),
  allowUnattendedSend: z.boolean().optional(),
  toTemplate: z.string().max(400).optional(),
  subjectTemplate: z.string().max(400).optional(),
  bodyTemplate: z.string().max(10000).optional(),

  // WhatsApp Web Linked Device node (Perisclaw Architecture)
  waMode: z.enum(["text", "document"]).optional(),
  waDeliveryMode: z.enum(["approval_queue", "auto_send"]).optional(),
  waAllowUnattendedSend: z.boolean().optional(),
  waRecipientTemplate: z.string().max(200).optional(),
  waTextTemplate: z.string().max(4000).optional(),
  waFileUrlTemplate: z.string().max(1000).optional(),
  waFilenameTemplate: z.string().max(160).optional(),

  // Document node
  docType: z.string().max(80).optional(),
  docOutputFormat: z.enum(["pdf", "docx", "md", "html"]).optional(),
  docGenerationMode: z
    .enum(["structured_template", "ai_generate", "custom_markdown"])
    .optional(),
  titleTemplate: z.string().max(200).optional(),
  objectiveTemplate: z.string().max(2000).optional(),
  contentTemplate: z.string().max(12000).optional(),
  saveToFiles: z.boolean().optional(),
  saveToGoogleDrive: z.boolean().optional(),

  // HTTP Request node
  httpUrl: z.string().max(1000).optional(),
  httpMethod: z.enum(["GET", "POST", "PUT"]).optional(),
  httpHeadersJson: z.string().max(2000).optional(),
  httpBodyTemplate: z.string().max(8000).optional(),

  // Note / Metadata
  noteText: z.string().max(2000).optional(),
  collapsed: z.boolean().optional(),
});

export type FlowNodeConfig = z.infer<typeof FlowNodeConfigSchema>;

export const FlowNodeSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(FLOW_NODE_TYPES),
  label: z.string().min(1).max(120),
  subtitle: z.string().max(140).optional(),
  position: z.object({
    x: z.number().min(-5000).max(10000),
    y: z.number().min(-5000).max(10000),
  }),
  config: FlowNodeConfigSchema.default({}),
});

export type FlowNode = z.infer<typeof FlowNodeSchema>;

export const FlowEdgeSchema = z.object({
  id: z.string().min(1).max(100),
  source: z.string().min(1).max(80),
  sourceHandle: z.string().max(40).default("default"),
  target: z.string().min(1).max(80),
  targetHandle: z.string().max(40).default("default"),
  label: z.string().max(60).optional(),
});

export type FlowEdge = z.infer<typeof FlowEdgeSchema>;

export const FlowViewportSchema = z.object({
  zoom: z.number().min(0.4).max(1.8).default(1),
  panX: z.number().default(0),
  panY: z.number().default(0),
  edgeStyle: z.enum(["step", "bezier"]).default("step"),
  viewMode: z.enum(["standard", "compact"]).default("standard"),
});

export type FlowViewport = z.infer<typeof FlowViewportSchema>;

export const CreateFlowSchema = z.object({
  name: z.string().min(1).max(140).default("Untitled Automation Flow"),
  description: z.string().max(500).optional(),
  templateId: z.string().max(80).optional(),
  nodes: z.array(FlowNodeSchema).max(80).optional(),
  edges: z.array(FlowEdgeSchema).max(160).optional(),
  viewport: FlowViewportSchema.optional(),
  status: z.enum(["draft", "active", "paused"]).optional(),
});

export const UpdateFlowSchema = z.object({
  name: z.string().min(1).max(140).optional(),
  description: z.string().max(500).nullable().optional(),
  status: z.enum(["draft", "active", "paused"]).optional(),
  formSlug: z
    .string()
    .regex(/^[a-z0-9-]+$/, "Form slug may only contain lowercase letters, numbers, and hyphens")
    .min(3)
    .max(80)
    .nullable()
    .optional(),
  nodes: z.array(FlowNodeSchema).max(80).optional(),
  edges: z.array(FlowEdgeSchema).max(160).optional(),
  viewport: FlowViewportSchema.optional(),
});

export const RunFlowSchema = z.object({
  triggerType: z.enum(["manual", "form", "webhook", "schedule"]).default("manual"),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export const GenerateFlowSchema = z.object({
  prompt: z.string().min(4).max(2000),
});

export interface FlowStepTrace {
  nodeId: string;
  nodeType: FlowNodeType;
  label: string;
  status: "completed" | "waiting_approval" | "skipped" | "failed";
  durationMs: number;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  error?: string;
}

export interface FlowExecutionContext {
  trigger: Record<string, unknown>;
  ai: Record<string, unknown>;
  sheet: Record<string, unknown>;
  doc: Record<string, unknown>;
  steps: Record<string, Record<string, unknown>>;
}

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function resolveContextPath(
  context: Record<string, unknown>,
  rawPath: string,
): unknown {
  const pathParts = rawPath
    .trim()
    .split(".")
    .map((p) => p.trim())
    .filter(Boolean);
  if (pathParts.length === 0) return undefined;

  let current: unknown = context;
  for (const part of pathParts) {
    if (BLOCKED_KEYS.has(part)) return undefined;
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
      continue;
    }
    if (typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, part)) return undefined;
      current = record[part];
      continue;
    }
    return undefined;
  }
  return current;
}

export function formatInterpolatedValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return "";
  }
}

export function interpolateTemplate(
  template: string,
  context: FlowExecutionContext | Record<string, unknown>,
): string {
  if (!template || !template.includes("{{")) return template;
  const ctxObj = context as unknown as Record<string, unknown>;
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
    const val = resolveContextPath(ctxObj, expr);
    if (val === undefined) {
      // Fallback: if path omits trigger., inspect trigger directly
      const triggerObj = ctxObj.trigger as Record<string, unknown> | undefined;
      if (triggerObj && !expr.includes(".")) {
        const directTrigger = resolveContextPath(triggerObj, expr);
        if (directTrigger !== undefined) {
          return formatInterpolatedValue(directTrigger);
        }
      }
      return "";
    }
    return formatInterpolatedValue(val);
  });
}

export interface ConditionEvaluationDetail {
  id: string;
  fieldPath: string;
  operator: FlowConditionOperator;
  compareValue: string;
  actualValue: unknown;
  passed: boolean;
}

export function evaluateConditionRule(
  context: FlowExecutionContext | Record<string, unknown>,
  params: {
    fieldPath?: string;
    operator?: FlowNodeConfig["operator"];
    compareValue?: string;
  },
): { passed: boolean; actualValue: unknown } {
  const path = params.fieldPath?.trim() || "";
  const op = params.operator ?? "not_empty";
  const expected = params.compareValue ?? "";

  const ctxObj = context as unknown as Record<string, unknown>;
  let actualValue = path ? resolveContextPath(ctxObj, path) : undefined;
  if (actualValue === undefined && path && ctxObj.trigger) {
    actualValue = resolveContextPath(ctxObj.trigger as Record<string, unknown>, path);
  }

  const strActual = formatInterpolatedValue(actualValue).trim();
  const strExpected = expected.trim();

  switch (op) {
    case "equals":
      return { passed: strActual.toLowerCase() === strExpected.toLowerCase(), actualValue };
    case "not_equals":
      return { passed: strActual.toLowerCase() !== strExpected.toLowerCase(), actualValue };
    case "contains":
      return { passed: strActual.toLowerCase().includes(strExpected.toLowerCase()), actualValue };
    case "not_contains":
      return { passed: !strActual.toLowerCase().includes(strExpected.toLowerCase()), actualValue };
    case "starts_with":
      return { passed: strActual.toLowerCase().startsWith(strExpected.toLowerCase()), actualValue };
    case "is_empty":
      return { passed: strActual.length === 0, actualValue };
    case "regex": {
      if (!strExpected || strExpected.length > 200) {
        return { passed: false, actualValue };
      }
      try {
        const re = new RegExp(strExpected, "i");
        return { passed: re.test(strActual), actualValue };
      } catch {
        return { passed: false, actualValue };
      }
    }
    case "greater_than": {
      const a = Number(actualValue);
      const b = Number(expected);
      return { passed: Number.isFinite(a) && Number.isFinite(b) && a > b, actualValue };
    }
    case "less_than": {
      const a = Number(actualValue);
      const b = Number(expected);
      return { passed: Number.isFinite(a) && Number.isFinite(b) && a < b, actualValue };
    }
    case "not_empty":
    default:
      return { passed: strActual.length > 0, actualValue };
  }
}

export function evaluateConditionSet(
  context: FlowExecutionContext | Record<string, unknown>,
  config: FlowNodeConfig,
): {
  passed: boolean;
  combinator: "all" | "any";
  evaluations: ConditionEvaluationDetail[];
  actualValue: unknown;
} {
  const combinator = config.logicCombinator ?? "all";
  const rules: FlowConditionRule[] =
    config.conditions && config.conditions.length > 0
      ? config.conditions
      : [
          {
            id: "rule_1",
            fieldPath: config.fieldPath ?? "",
            operator: config.operator ?? "not_empty",
            compareValue: config.compareValue ?? "",
          },
        ];

  const evaluations: ConditionEvaluationDetail[] = rules.map((r, idx) => {
    const res = evaluateConditionRule(context, r);
    return {
      id: r.id || `rule_${idx + 1}`,
      fieldPath: r.fieldPath,
      operator: r.operator ?? "not_empty",
      compareValue: r.compareValue ?? "",
      actualValue: res.actualValue ?? null,
      passed: res.passed,
    };
  });

  const passed =
    combinator === "any"
      ? evaluations.some((e) => e.passed)
      : evaluations.every((e) => e.passed);

  return {
    passed,
    combinator,
    evaluations,
    actualValue: evaluations[0]?.actualValue ?? null,
  };
}

export function extractFlowFormConfig(nodes: FlowNode[]): FlowNode | undefined {
  return nodes.find((n) => n.type === "trigger_form");
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9-]{3,80}$/.test(value);
}
