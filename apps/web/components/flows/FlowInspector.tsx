"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Link2,
  MessageCircle,
  Plus,
  Table2,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import {
  FLOW_CONDITION_OPERATORS,
  type FlowConditionRule,
  type FlowEdge,
  type FlowFormField,
  type FlowNode,
  type FlowNodeType,
  type FlowStepTrace,
} from "@matrix/flows/types";

interface AgentOption {
  id: string;
  name: string;
}

interface ModelOption {
  providerId: string;
  modelId: string;
  label: string;
}

interface FlowInspectorProps {
  node: FlowNode;
  flowId: string;
  formSlug: string | null;
  agents: AgentOption[];
  models: ModelOption[];
  allNodes: FlowNode[];
  edges: FlowEdge[];
  upstreamNodes: FlowNode[];
  trace?: FlowStepTrace;
  onUpdateNode: (nextNode: FlowNode) => void;
  onEdgesChange: (edges: FlowEdge[]) => void;
  onCreateConnectedStep?: (
    sourceNodeId: string,
    sourceHandle: string,
    targetType: FlowNodeType,
  ) => void;
  onCreateConditionBranches?: (
    conditionNodeId: string,
    opts: {
      trueType?: FlowNodeType;
      falseType?: FlowNodeType;
      continueType?: FlowNodeType;
      mergeBoth?: boolean;
    },
  ) => void;
  onClose: () => void;
}

const BRANCH_STEP_OPTIONS: Array<{ type: FlowNodeType; label: string }> = [
  { type: "action_document", label: "Document (PDF/DOCX)" },
  { type: "action_whatsapp", label: "WhatsApp Message" },
  { type: "action_email", label: "Message / Email" },
  { type: "action_google_sheet", label: "Google Sheet" },
  { type: "ai_agent", label: "MATRIX AI" },
  { type: "action_http", label: "HTTP Request" },
  { type: "logic_delay", label: "Delay / Timer" },
];

export function FlowInspector({
  node,
  formSlug,
  agents,
  models,
  allNodes,
  edges,
  upstreamNodes,
  trace,
  onUpdateNode,
  onEdgesChange,
  onCreateConnectedStep,
  onCreateConditionBranches,
  onClose,
}: FlowInspectorProps) {
  const [creatingSheet, setCreatingSheet] = useState(false);
  const [sheetCreateMsg, setSheetCreateMsg] = useState<string | null>(null);
  const [copiedFormUrl, setCopiedFormUrl] = useState(false);
  const [trueBranchType, setTrueBranchType] = useState<FlowNodeType>("action_document");
  const [falseBranchType, setFalseBranchType] = useState<FlowNodeType>("action_email");
  const [mergeContinueType, setMergeContinueType] = useState<FlowNodeType>("action_email");
  const [connectTargetId, setConnectTargetId] = useState<string>("");
  const [newNextStepType, setNewNextStepType] = useState<FlowNodeType>("action_email");

  const updateConfig = (patch: Partial<FlowNode["config"]>) => {
    onUpdateNode({
      ...node,
      config: { ...node.config, ...patch },
    });
  };

  // Discover dynamic {{token}} pills from upstream form/sheet/ai nodes
  const availableVariables: string[] = [];
  for (const up of upstreamNodes) {
    if (up.type === "trigger_form") {
      for (const f of up.config.fields ?? []) {
        availableVariables.push(`{{trigger.${f.key}}}`);
      }
    }
    if (up.type === "trigger_webhook" || up.type === "trigger_manual") {
      for (const k of Object.keys(up.config.samplePayload ?? {})) {
        availableVariables.push(`{{trigger.${k}}}`);
      }
    }
    if (up.type === "action_google_sheet") {
      availableVariables.push("{{sheet.rowCount}}", "{{sheet.rowsJson}}");
    }
    if (up.type === "action_document") {
      availableVariables.push(
        "{{doc.publicDownloadUrl}}",
        "{{doc.filename}}",
        "{{doc.title}}",
      );
    }
    if (up.type === "ai_agent") {
      for (const f of up.config.outputFields ?? []) {
        availableVariables.push(`{{ai.${f.key}}}`);
      }
      availableVariables.push("{{ai.text}}");
    }
  }
  const uniqueVars = Array.from(new Set(availableVariables));

  const appendVarToField = (
    fieldName:
      | "promptTemplate"
      | "bodyTemplate"
      | "subjectTemplate"
      | "toTemplate"
      | "objectiveTemplate"
      | "contentTemplate"
      | "titleTemplate"
      | "waRecipientTemplate"
      | "waTextTemplate"
      | "waFileUrlTemplate",
    token: string,
  ) => {
    const current = String(node.config[fieldName] ?? "");
    const spacer = current && !current.endsWith(" ") && !current.endsWith("\n") ? " " : "";
    updateConfig({ [fieldName]: `${current}${spacer}${token}` });
  };

  const outgoingFromNode = edges.filter((e) => e.source === node.id);
  const incomingToNode = edges.filter((e) => e.target === node.id);
  const connectableTargets = allNodes.filter(
    (n) =>
      n.id !== node.id &&
      n.type !== "note" &&
      !outgoingFromNode.some((e) => e.target === n.id),
  );
  const conditionRules: FlowConditionRule[] =
    node.config.conditions && node.config.conditions.length > 0
      ? node.config.conditions
      : [
          {
            id: "cond_1",
            fieldPath: node.config.fieldPath ?? "trigger.email",
            operator: node.config.operator ?? "not_empty",
            compareValue: node.config.compareValue ?? "",
          },
        ];

  const syncConditionRules = (nextRules: FlowConditionRule[]) => {
    const first = nextRules[0];
    updateConfig({
      conditions: nextRules,
      fieldPath: first?.fieldPath ?? "",
      operator: first?.operator ?? "not_empty",
      compareValue: first?.compareValue ?? "",
    });
  };

  const upstreamConditionPaths: string[] = [];
  for (const v of uniqueVars) {
    upstreamConditionPaths.push(v.replace(/^\{\{|\}\}$/g, ""));
  }

  const handleCreateGoogleSheet = async () => {
    setCreatingSheet(true);
    setSheetCreateMsg(null);
    try {
      const formNode = upstreamNodes.find((n) => n.type === "trigger_form");
      const defaultHeaders =
        formNode?.config.fields?.map((f) => f.label) ?? ["Name", "Email", "SubmittedAt"];
      const colsHeaders = (node.config.columns ?? []).map((c) => c.header).filter(Boolean);
      const res = await fetch("/api/flows/sheets/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${node.label || "MATRIX Flow"} Sheet`,
          sheetName: node.config.sheetName || "Responses",
          headers: colsHeaders.length > 0 ? colsHeaders : defaultHeaders,
        }),
      });
      const d = (await res.json()) as {
        spreadsheetId?: string;
        spreadsheetUrl?: string;
        sheetName?: string;
        error?: { message?: string };
      };
      if (!res.ok || !d.spreadsheetId) {
        setSheetCreateMsg(
          d.error?.message ||
            "Authorize Google Sheets in Integrations first to create a live Google Sheet.",
        );
        return;
      }
      updateConfig({
        spreadsheetId: d.spreadsheetId,
        sheetName: d.sheetName || node.config.sheetName || "Responses",
        range: `${d.sheetName || "Responses"}!A:Z`,
        sheetMode: "both",
      });
      setSheetCreateMsg(`Created Google Sheet (${d.spreadsheetId})!`);
    } finally {
      setCreatingSheet(false);
    }
  };

  const publicFormPath = formSlug ? `/forms/${formSlug}` : null;

  return (
    <aside className="flex h-full w-full flex-col border-l border-[#243227] bg-[#0e150f] sm:w-96">
      <div className="flex items-center justify-between border-b border-[#243227] px-4 py-3">
        <div className="min-w-0">
          <div className="font-mono-label text-[10px] tracking-widest text-[#c6f879] uppercase">
            Step Inspector · {node.type.replace("_", " ")}
          </div>
          <div className="truncate text-sm font-bold text-white">{node.label}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-[#8ea592] hover:bg-[#162018] hover:text-white"
          title="Close inspector"
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {/* Shared Name & Subtitle */}
        <div className="space-y-2.5">
          <label className="block">
            <span className="font-semibold text-[#9eb6a0]">Step Title</span>
            <input
              value={node.label}
              onChange={(e) => onUpdateNode({ ...node, label: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white outline-none focus:border-[#c6f879]"
            />
          </label>
          <label className="block">
            <span className="font-semibold text-[#9eb6a0]">Subtitle</span>
            <input
              value={node.subtitle ?? ""}
              onChange={(e) => onUpdateNode({ ...node, subtitle: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white outline-none focus:border-[#c6f879]"
            />
          </label>
        </div>

        {/* FORM TRIGGER CONFIG */}
        {node.type === "trigger_form" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            {publicFormPath && (
              <div className="rounded-lg border border-[#324635] bg-[#101812] p-2.5">
                <div className="font-mono-label text-[9px] text-[#c6f879]">
                  LIVE HOSTED FORM URL
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="truncate text-[11px] text-[#dce7da]">{publicFormPath}</code>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const full =
                          typeof window !== "undefined"
                            ? `${window.location.origin}${publicFormPath}`
                            : publicFormPath;
                        navigator.clipboard.writeText(full).catch(() => undefined);
                        setCopiedFormUrl(true);
                        setTimeout(() => setCopiedFormUrl(false), 1800);
                      }}
                      className="rounded border border-[#2c3d2f] bg-[#162018] px-2 py-1 text-[10px] font-bold text-[#c6f879]"
                    >
                      {copiedFormUrl ? "Copied" : <Copy size={11} />}
                    </button>
                    <a
                      href={publicFormPath}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded border border-[#2c3d2f] bg-[#162018] px-2 py-1 text-[10px] text-[#dce7da]"
                      title="Open form in new tab"
                    >
                      <ExternalLink size={11} />
                    </a>
                  </div>
                </div>
              </div>
            )}

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Form Title</span>
              <input
                value={node.config.formTitle ?? ""}
                onChange={(e) => updateConfig({ formTitle: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Form Description</span>
              <textarea
                rows={2}
                value={node.config.formDescription ?? ""}
                onChange={(e) => updateConfig({ formDescription: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>

            <div className="flex items-center justify-between">
              <span className="font-bold text-white">Form Fields</span>
              <button
                type="button"
                onClick={() => {
                  const fields = node.config.fields ?? [];
                  const idx = fields.length + 1;
                  updateConfig({
                    fields: [
                      ...fields,
                      {
                        key: `field_${idx}`,
                        label: `Question ${idx}`,
                        type: "text",
                        required: false,
                        placeholder: "",
                      },
                    ],
                  });
                }}
                className="inline-flex items-center gap-1 rounded border border-[#324635] bg-[#141f16] px-2 py-1 text-[10px] font-bold text-[#c6f879]"
              >
                <Plus size={11} /> Add Field
              </button>
            </div>

            <div className="space-y-2">
              {(node.config.fields ?? []).map((field, idx) => (
                <div
                  key={idx}
                  className="space-y-1.5 rounded-lg border border-[#263629] bg-[#101812] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      value={field.label}
                      onChange={(e) => {
                        const next = [...(node.config.fields ?? [])];
                        next[idx] = { ...field, label: e.target.value };
                        updateConfig({ fields: next });
                      }}
                      placeholder="Label"
                      className="h-7 flex-1 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = (node.config.fields ?? []).filter((_, i) => i !== idx);
                        updateConfig({ fields: next });
                      }}
                      className="text-[#8ea592] hover:text-rose-400"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={field.key}
                      onChange={(e) => {
                        const next = [...(node.config.fields ?? [])];
                        next[idx] = {
                          ...field,
                          key: e.target.value.replace(/[^a-zA-Z0-9_]/g, "_"),
                        };
                        updateConfig({ fields: next });
                      }}
                      placeholder="key"
                      className="font-mono-label h-7 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[10px] text-[#c6f879]"
                    />
                    <select
                      value={field.type}
                      onChange={(e) => {
                        const next = [...(node.config.fields ?? [])];
                        next[idx] = { ...field, type: e.target.value as FlowFormField["type"] };
                        updateConfig({ fields: next });
                      }}
                      className="h-7 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-1.5 text-[11px] text-white"
                    >
                      <option value="text">Text</option>
                      <option value="email">Email</option>
                      <option value="tel">Phone</option>
                      <option value="number">Number</option>
                      <option value="textarea">Long Text</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SCHEDULED CRON CONFIG */}
        {node.type === "trigger_schedule" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-white">
              <input
                type="checkbox"
                checked={node.config.scheduleEnabled ?? true}
                onChange={(e) => updateConfig({ scheduleEnabled: e.target.checked })}
                className="accent-[#c6f879]"
              />
              Enable Scheduled Execution (requires Flow status = Active)
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Preset Cadence</span>
              <select
                value={node.config.cronExpression ?? "0 9 * * *"}
                onChange={(e) => updateConfig({ cronExpression: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
              >
                <option value="*/15 * * * *">Every 15 Minutes (*/15 * * * *)</option>
                <option value="0 * * * *">Hourly (0 * * * *)</option>
                <option value="0 9 * * *">Daily at 09:00 (0 9 * * *)</option>
                <option value="0 9 * * 1">Weekly Monday 09:00 (0 9 * * 1)</option>
              </select>
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">
                Custom 5-Field Cron (min &gt;= 5m interval)
              </span>
              <input
                value={node.config.cronExpression ?? "0 9 * * *"}
                onChange={(e) => updateConfig({ cronExpression: e.target.value })}
                placeholder="0 9 * * *"
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 font-mono text-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Schedule Timezone (IANA)</span>
              <input
                value={node.config.scheduleTimezone ?? "Asia/Kolkata"}
                onChange={(e) => updateConfig({ scheduleTimezone: e.target.value })}
                placeholder="Asia/Kolkata"
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
          </div>
        )}

        {/* GOOGLE SHEET CONFIG */}
        {node.type === "action_google_sheet" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Action</span>
                <select
                  value={node.config.sheetOperation ?? "append_row"}
                  onChange={(e) =>
                    updateConfig({
                      sheetOperation: e.target.value as "append_row" | "read_rows",
                    })
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                >
                  <option value="append_row">Append Row</option>
                  <option value="read_rows">Read Rows</option>
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Destination</span>
                <select
                  value={node.config.sheetMode ?? "both"}
                  onChange={(e) =>
                    updateConfig({
                      sheetMode: e.target.value as "matrix_sheet" | "google_sheets" | "both",
                    })
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                >
                  <option value="both">Google + MATRIX Sheet</option>
                  <option value="matrix_sheet">MATRIX Sheet Only</option>
                  <option value="google_sheets">Google Sheets API Only</option>
                </select>
              </label>
            </div>

            <div className="rounded-lg border border-[#263629] bg-[#101812] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white">Google Spreadsheet Link / ID</span>
                <button
                  type="button"
                  onClick={handleCreateGoogleSheet}
                  disabled={creatingSheet}
                  className="inline-flex items-center gap-1 rounded border border-[#3d5642] bg-[#1c291e] px-2 py-1 text-[10px] font-bold text-[#c6f879]"
                >
                  <Table2 size={11} />
                  {creatingSheet ? "Creating..." : "+ New Google Sheet"}
                </button>
              </div>
              <input
                value={node.config.spreadsheetId ?? ""}
                onChange={(e) => updateConfig({ spreadsheetId: e.target.value })}
                placeholder="Paste docs.google.com/spreadsheets/d/... or ID (optional for MATRIX Sheet)"
                className="h-8 w-full rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
              />
              {sheetCreateMsg && (
                <p className="text-[10px] text-[#c6f879]">{sheetCreateMsg}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Sheet Tab Name</span>
                <input
                  value={node.config.sheetName ?? "Responses"}
                  onChange={(e) => updateConfig({ sheetName: e.target.value })}
                  className="mt-1 h-8 w-full rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Range</span>
                <input
                  value={node.config.range ?? "Responses!A:Z"}
                  onChange={(e) => updateConfig({ range: e.target.value })}
                  className="mt-1 h-8 w-full rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                />
              </label>
            </div>

            {node.config.sheetOperation !== "read_rows" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">Column Mapping</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateConfig({
                        columns: [
                          ...(node.config.columns ?? []),
                          { header: "Column", valueTemplate: "{{trigger.name}}" },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#324635] bg-[#141f16] px-2 py-1 text-[10px] font-bold text-[#c6f879]"
                  >
                    <Plus size={11} /> Add Column
                  </button>
                </div>
                {(node.config.columns ?? []).map((col, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_1.3fr_auto] items-center gap-1.5">
                    <input
                      value={col.header}
                      onChange={(e) => {
                        const next = [...(node.config.columns ?? [])];
                        next[idx] = { ...col, header: e.target.value };
                        updateConfig({ columns: next });
                      }}
                      placeholder="Header"
                      className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                    />
                    <input
                      value={col.valueTemplate}
                      onChange={(e) => {
                        const next = [...(node.config.columns ?? [])];
                        next[idx] = { ...col, valueTemplate: e.target.value };
                        updateConfig({ columns: next });
                      }}
                      placeholder="{{trigger.email}}"
                      className="font-mono-label h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[10px] text-[#c6f879]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateConfig({
                          columns: (node.config.columns ?? []).filter((_, i) => i !== idx),
                        })
                      }
                      className="p-1 text-[#8ea592] hover:text-rose-400"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* MATRIX AI AGENT CONFIG */}
        {node.type === "ai_agent" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Specialist Agent</span>
                <select
                  value={node.config.agentId ?? "email"}
                  onChange={(e) => updateConfig({ agentId: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                >
                  <option value="auto">Auto Specialist</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Model / Failover</span>
                <select
                  value={node.config.modelPreference ?? "auto"}
                  onChange={(e) => updateConfig({ modelPreference: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                >
                  <option value="auto">Auto MATRIX Router (Active Failover)</option>
                  {models.map((m) => (
                    <option key={`${m.providerId}:${m.modelId}`} value={`${m.providerId}:${m.modelId}`}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">System Instruction</span>
              <textarea
                rows={2}
                value={node.config.systemInstruction ?? ""}
                onChange={(e) => updateConfig({ systemInstruction: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>

            <div>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#9eb6a0]">Prompt Template</span>
                <span className="text-[10px] text-[#7c9280]">Click chip to insert</span>
              </div>
              {uniqueVars.length > 0 && (
                <div className="my-1.5 flex flex-wrap gap-1">
                  {uniqueVars.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => appendVarToField("promptTemplate", v)}
                      className="font-mono-label rounded border border-[#324635] bg-[#162018] px-1.5 py-0.5 text-[9px] text-[#c6f879] hover:border-[#c6f879]"
                    >
                      + {v}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                rows={4}
                value={node.config.promptTemplate ?? ""}
                onChange={(e) => updateConfig({ promptTemplate: e.target.value })}
                className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">Structured AI Output Keys</span>
                <button
                  type="button"
                  onClick={() =>
                    updateConfig({
                      outputFields: [
                        ...(node.config.outputFields ?? []),
                        { key: "customField", description: "Describe expected value" },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 rounded border border-[#324635] bg-[#141f16] px-2 py-1 text-[10px] font-bold text-[#c6f879]"
                >
                  <Plus size={11} /> Add Output Key
                </button>
              </div>
              {(node.config.outputFields ?? []).map((f, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-1.5">
                  <input
                    value={f.key}
                    onChange={(e) => {
                      const next = [...(node.config.outputFields ?? [])];
                      next[idx] = { ...f, key: e.target.value.replace(/[^a-zA-Z0-9_]/g, "") };
                      updateConfig({ outputFields: next });
                    }}
                    className="font-mono-label h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[10px] text-[#c6f879]"
                  />
                  <input
                    value={f.description}
                    onChange={(e) => {
                      const next = [...(node.config.outputFields ?? [])];
                      next[idx] = { ...f, description: e.target.value };
                      updateConfig({ outputFields: next });
                    }}
                    className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateConfig({
                        outputFields: (node.config.outputFields ?? []).filter((_, i) => i !== idx),
                      })
                    }
                    className="p-1 text-[#8ea592] hover:text-rose-400"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* EMAIL / GMAIL ACTION CONFIG */}
        {node.type === "action_email" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Email Delivery Mode</span>
              <select
                value={node.config.deliveryMode ?? "approval_queue"}
                onChange={(e) =>
                  updateConfig({
                    deliveryMode: e.target.value as "approval_queue" | "gmail_draft" | "auto_send",
                  })
                }
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
              >
                <option value="approval_queue">Approval Queue (Recommended Safe Gate)</option>
                <option value="gmail_draft">Create Gmail Draft Immediately</option>
                <option value="auto_send">Auto-Send via Connected Gmail</option>
              </select>
            </label>

            {node.config.deliveryMode === "auto_send" && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] text-amber-200">
                <input
                  type="checkbox"
                  checked={Boolean(node.config.allowUnattendedSend)}
                  onChange={(e) => updateConfig({ allowUnattendedSend: e.target.checked })}
                  className="mt-0.5 accent-[#c6f879]"
                />
                <span>
                  I authorize this automated flow step to send Gmail messages without per-run manual confirmation.
                </span>
              </label>
            )}

            {uniqueVars.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {uniqueVars.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => appendVarToField("bodyTemplate", v)}
                    className="font-mono-label rounded border border-[#324635] bg-[#162018] px-1.5 py-0.5 text-[9px] text-[#c6f879]"
                  >
                    + {v}
                  </button>
                ))}
              </div>
            )}

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Recipient To</span>
              <input
                value={node.config.toTemplate ?? "{{trigger.email}}"}
                onChange={(e) => updateConfig({ toTemplate: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Subject</span>
              <input
                value={node.config.subjectTemplate ?? "{{ai.personalizedSubject}}"}
                onChange={(e) => updateConfig({ subjectTemplate: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Personalized Body Template</span>
              <textarea
                rows={5}
                value={node.config.bodyTemplate ?? "{{ai.personalizedBody}}"}
                onChange={(e) => updateConfig({ bodyTemplate: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>
          </div>
        )}

        {/* WHATSAPP ACTION CONFIG */}
        {node.type === "action_whatsapp" && (
          <div className="space-y-3 rounded-xl border border-emerald-500/25 bg-[#0f1610] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
              <MessageCircle size={13} />
              <span>WhatsApp Web Delivery (Linked Device)</span>
            </div>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Delivery & Approval Gate</span>
              <select
                value={node.config.waDeliveryMode ?? "approval_queue"}
                onChange={(e) =>
                  updateConfig({
                    waDeliveryMode: e.target.value as "approval_queue" | "auto_send",
                    waAllowUnattendedSend:
                      e.target.value === "auto_send" ? node.config.waAllowUnattendedSend : false,
                  })
                }
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 py-1.5 text-white"
              >
                <option value="approval_queue">Queue in Approvals (Safe Default)</option>
                <option value="auto_send">Auto-Send Immediately</option>
              </select>
            </label>

            {node.config.waDeliveryMode === "auto_send" && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                <input
                  type="checkbox"
                  checked={node.config.waAllowUnattendedSend ?? false}
                  onChange={(e) => updateConfig({ waAllowUnattendedSend: e.target.checked })}
                  className="mt-0.5 accent-[#9dff3c]"
                />
                <span>
                  I authorize unattended WhatsApp delivery without human approval (audit-logged).
                </span>
              </label>
            )}

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Message Mode</span>
              <select
                value={node.config.waMode === "document" ? "document" : "text"}
                onChange={(e) =>
                  updateConfig({
                    waMode: e.target.value as "text" | "document",
                  })
                }
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 py-1.5 text-white"
              >
                <option value="text">WhatsApp Text Message</option>
                <option value="document">Document / PDF Link + Message</option>
              </select>
            </label>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">
                Recipient Phone Template (auto-prefixed with +91 for 10 digits)
              </span>
              <input
                type="text"
                value={node.config.waRecipientTemplate ?? "{{trigger.phone}}"}
                onChange={(e) => updateConfig({ waRecipientTemplate: e.target.value })}
                placeholder="{{trigger.phone}}"
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 py-1.5 text-white"
              />
            </label>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">
                {node.config.waMode === "document" ? "Document Caption / Message" : "Text Message"}
              </span>
              <textarea
                rows={3}
                value={node.config.waTextTemplate ?? ""}
                onChange={(e) => updateConfig({ waTextTemplate: e.target.value })}
                placeholder="Hi {{trigger.name}}, your requested document is ready."
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>

            {node.config.waMode === "document" && (
              <div className="space-y-2 rounded-lg border border-[#243227] bg-[#0a0f0b] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#9eb6a0]">
                    Document / PDF File URL
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateConfig({ waFileUrlTemplate: "{{doc.publicDownloadUrl}}" })
                    }
                    className="rounded border border-[#324635] bg-[#162018] px-1.5 py-0.5 font-mono text-[10px] text-[#c6f879] hover:border-[#9dff3c]/50"
                  >
                    + {"{{doc.publicDownloadUrl}}"}
                  </button>
                </div>
                <input
                  type="text"
                  value={node.config.waFileUrlTemplate ?? ""}
                  onChange={(e) => updateConfig({ waFileUrlTemplate: e.target.value })}
                  placeholder="{{doc.publicDownloadUrl}}"
                  className="w-full rounded border border-[#2c3d2f] bg-[#0f1610] px-2 py-1 text-white"
                />
              </div>
            )}

            {uniqueVars.length > 0 && (
              <div>
                <div className="text-[10px] font-semibold text-[#8ca38e]">
                  Insert Variable (into recipient phone or message):
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {uniqueVars.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() =>
                        appendVarToField(
                          node.config.waMode === "text" || node.config.waMode === "document"
                            ? "waTextTemplate"
                            : "waRecipientTemplate",
                          v,
                        )
                      }
                      className="rounded border border-[#2f4232] bg-[#142016] px-1.5 py-0.5 font-mono text-[10px] text-[#9dff3c] hover:border-[#9dff3c]/50"
                    >
                      + {v}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* CONDITION / DEPENDS ON CONFIG */}
        {node.type === "logic_condition" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-bold text-white">Condition Rules</div>
                <div className="text-[10px] text-[#8ea592]">
                  Add one or more rules, then create/wire nodes for True &amp; False paths
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  syncConditionRules([
                    ...conditionRules,
                    {
                      id: `cond_${Date.now().toString(36).slice(-4)}`,
                      fieldPath: upstreamConditionPaths[0] || "trigger.email",
                      operator: "equals",
                      compareValue: "",
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded border border-[#3d5642] bg-[#1c291e] px-2 py-1 text-[10px] font-bold text-[#c6f879] hover:border-[#c6f879]"
              >
                <Plus size={11} /> Add Condition
              </button>
            </div>

            {conditionRules.length > 1 && (
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#263629] bg-[#101812] p-1.5">
                <button
                  type="button"
                  onClick={() => updateConfig({ logicCombinator: "all" })}
                  className={`rounded py-1 text-[10px] font-bold ${
                    (node.config.logicCombinator ?? "all") === "all"
                      ? "bg-[#c6f879] text-[#0b140a]"
                      : "text-[#9eb6a0]"
                  }`}
                >
                  Match ALL (AND)
                </button>
                <button
                  type="button"
                  onClick={() => updateConfig({ logicCombinator: "any" })}
                  className={`rounded py-1 text-[10px] font-bold ${
                    node.config.logicCombinator === "any"
                      ? "bg-[#c6f879] text-[#0b140a]"
                      : "text-[#9eb6a0]"
                  }`}
                >
                  Match ANY (OR)
                </button>
              </div>
            )}

            <div className="space-y-2">
              {conditionRules.map((rule, idx) => (
                <div
                  key={rule.id || idx}
                  className="space-y-2 rounded-lg border border-[#263629] bg-[#101812] p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono-label text-[10px] font-bold text-sky-300">
                      Condition #{idx + 1}
                    </span>
                    {conditionRules.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          syncConditionRules(conditionRules.filter((_, i) => i !== idx))
                        }
                        className="text-[#8ea592] hover:text-rose-400"
                        title="Remove condition"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  {upstreamConditionPaths.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {upstreamConditionPaths.slice(0, 8).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            const next = [...conditionRules];
                            next[idx] = { ...rule, fieldPath: p };
                            syncConditionRules(next);
                          }}
                          className={`font-mono-label rounded border px-1.5 py-0.5 text-[9px] ${
                            rule.fieldPath === p
                              ? "border-[#c6f879] bg-[#213123] text-[#c6f879]"
                              : "border-[#2c3d2f] bg-[#0a0f0b] text-[#9eb6a0] hover:border-[#c6f879]"
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  )}

                  <input
                    value={rule.fieldPath}
                    onChange={(e) => {
                      const next = [...conditionRules];
                      next[idx] = { ...rule, fieldPath: e.target.value };
                      syncConditionRules(next);
                    }}
                    placeholder="e.g. ai.severity or trigger.inquiry"
                    className="font-mono-label h-8 w-full rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-[#c6f879]"
                  />

                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={rule.operator ?? "not_empty"}
                      onChange={(e) => {
                        const next = [...conditionRules];
                        next[idx] = {
                          ...rule,
                          operator: e.target.value as (typeof FLOW_CONDITION_OPERATORS)[number],
                        };
                        syncConditionRules(next);
                      }}
                      className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-1.5 text-[11px] text-white"
                    >
                      <option value="not_empty">Is Not Empty</option>
                      <option value="is_empty">Is Empty</option>
                      <option value="equals">Equals</option>
                      <option value="not_equals">Does Not Equal</option>
                      <option value="contains">Contains</option>
                      <option value="not_contains">Does Not Contain</option>
                      <option value="starts_with">Starts With</option>
                      <option value="greater_than">Greater Than (&gt;)</option>
                      <option value="less_than">Less Than (&lt;)</option>
                      <option value="regex">Matches Regex</option>
                    </select>

                    {rule.operator !== "not_empty" && rule.operator !== "is_empty" ? (
                      <input
                        value={rule.compareValue ?? ""}
                        onChange={(e) => {
                          const next = [...conditionRules];
                          next[idx] = { ...rule, compareValue: e.target.value };
                          syncConditionRules(next);
                        }}
                        placeholder="Compare value..."
                        className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                      />
                    ) : (
                      <div className="flex items-center px-2 text-[10px] text-[#7c9280]">
                        No value needed
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Auto-create nodes for both condition branches & continue flow */}
            <div className="space-y-2.5 rounded-xl border border-[#324635] bg-[#0c130e] p-3">
              <div className="flex items-center gap-1.5 font-bold text-[#c6f879]">
                <GitBranch size={13} /> Condition Branch Nodes
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold text-emerald-300">IF / True Branch</span>
                  <input
                    value={node.config.trueLabel ?? "True"}
                    onChange={(e) => updateConfig({ trueLabel: e.target.value })}
                    className="h-6 w-24 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-1.5 text-center text-[10px] text-white"
                    placeholder="True label"
                  />
                </div>
                {outgoingFromNode
                  .filter((e) => e.sourceHandle === "true")
                  .map((edge) => {
                    const tNode = allNodes.find((n) => n.id === edge.target);
                    return (
                      <div
                        key={edge.id}
                        className="flex items-center justify-between rounded border border-emerald-500/30 bg-[#101812] px-2 py-1 text-[11px]"
                      >
                        <span className="truncate text-emerald-200">
                          → {tNode?.label || edge.target}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onEdgesChange(edges.filter((item) => item.id !== edge.id))
                          }
                          className="text-[#8ea592] hover:text-rose-400"
                          title="Disconnect branch"
                        >
                          <Unlink size={11} />
                        </button>
                      </div>
                    );
                  })}
                <div className="flex gap-1.5">
                  <select
                    value={trueBranchType}
                    onChange={(e) => setTrueBranchType(e.target.value as FlowNodeType)}
                    className="h-8 flex-1 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                  >
                    {BRANCH_STEP_OPTIONS.map((opt) => (
                      <option key={opt.type} value={opt.type}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onCreateConnectedStep?.(node.id, "true", trueBranchType)}
                    className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-[10px] font-bold text-emerald-200 hover:border-emerald-300"
                  >
                    + True Node
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-[#223025] pt-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold text-amber-300">ELSE / False Branch</span>
                  <input
                    value={node.config.falseLabel ?? "False"}
                    onChange={(e) => updateConfig({ falseLabel: e.target.value })}
                    className="h-6 w-24 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-1.5 text-center text-[10px] text-white"
                    placeholder="False label"
                  />
                </div>
                {outgoingFromNode
                  .filter((e) => e.sourceHandle === "false")
                  .map((edge) => {
                    const tNode = allNodes.find((n) => n.id === edge.target);
                    return (
                      <div
                        key={edge.id}
                        className="flex items-center justify-between rounded border border-amber-500/30 bg-[#101812] px-2 py-1 text-[11px]"
                      >
                        <span className="truncate text-amber-200">
                          → {tNode?.label || edge.target}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onEdgesChange(edges.filter((item) => item.id !== edge.id))
                          }
                          className="text-[#8ea592] hover:text-rose-400"
                          title="Disconnect branch"
                        >
                          <Unlink size={11} />
                        </button>
                      </div>
                    );
                  })}
                <div className="flex gap-1.5">
                  <select
                    value={falseBranchType}
                    onChange={(e) => setFalseBranchType(e.target.value as FlowNodeType)}
                    className="h-8 flex-1 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                  >
                    {BRANCH_STEP_OPTIONS.map((opt) => (
                      <option key={opt.type} value={opt.type}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onCreateConnectedStep?.(node.id, "false", falseBranchType)}
                    className="rounded border border-amber-500/40 bg-amber-500/15 px-2.5 text-[10px] font-bold text-amber-200 hover:border-amber-300"
                  >
                    + False Node
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-[#223025] pt-2">
                <button
                  type="button"
                  onClick={() =>
                    onCreateConditionBranches?.(node.id, {
                      trueType: trueBranchType,
                      falseType: falseBranchType,
                    })
                  }
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#c6f879] px-3 text-[11px] font-extrabold text-[#0b140a] hover:brightness-105"
                >
                  <Plus size={12} /> Create Both Condition Nodes (True &amp; False)
                </button>

                <div className="flex gap-1.5 pt-1">
                  <select
                    value={mergeContinueType}
                    onChange={(e) => setMergeContinueType(e.target.value as FlowNodeType)}
                    className="h-8 flex-1 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                  >
                    {BRANCH_STEP_OPTIONS.map((opt) => (
                      <option key={opt.type} value={opt.type}>
                        Continue with: {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      onCreateConditionBranches?.(node.id, {
                        trueType: trueBranchType,
                        falseType: falseBranchType,
                        continueType: mergeContinueType,
                        mergeBoth: true,
                      })
                    }
                    className="rounded border border-[#3d5642] bg-[#1c291e] px-2.5 text-[10px] font-bold text-[#c6f879] hover:border-[#c6f879]"
                  >
                    + Continue Flow
                  </button>
                </div>

                <label className="flex items-start gap-2 pt-1 text-[11px] text-[#cad8ca]">
                  <input
                    type="checkbox"
                    checked={Boolean(node.config.continueBothBranches)}
                    onChange={(e) =>
                      updateConfig({ continueBothBranches: e.target.checked })
                    }
                    className="mt-0.5 accent-[#c6f879]"
                  />
                  <span>
                    Run &amp; continue BOTH branches in parallel (even when only one condition branch normally matches).
                  </span>
                </label>
              </div>
            </div>
          </div>
        )}

        {/* DELAY CONFIG */}
        {node.type === "logic_delay" && (
          <div className="space-y-2 border-t border-[#223025] pt-3">
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Delay Duration (ms)</span>
              <input
                type="number"
                min={0}
                max={300000}
                value={node.config.durationMs ?? 1000}
                onChange={(e) => updateConfig({ durationMs: Number(e.target.value) })}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
          </div>
        )}

        {/* HTTP CONFIG */}
        {node.type === "action_http" && (
          <div className="space-y-2.5 border-t border-[#223025] pt-3">
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Method</span>
              <select
                value={node.config.httpMethod ?? "POST"}
                onChange={(e) =>
                  updateConfig({ httpMethod: e.target.value as "GET" | "POST" | "PUT" })
                }
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
              >
                <option value="POST">POST</option>
                <option value="GET">GET</option>
                <option value="PUT">PUT</option>
              </select>
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Target Public HTTPS URL</span>
              <input
                value={node.config.httpUrl ?? ""}
                onChange={(e) => updateConfig({ httpUrl: e.target.value })}
                placeholder="https://api.example.com/hook"
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">JSON Body Template</span>
              <textarea
                rows={4}
                value={node.config.httpBodyTemplate ?? "{}"}
                onChange={(e) => updateConfig({ httpBodyTemplate: e.target.value })}
                className="font-mono-label mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-[11px] text-white"
              />
            </label>
          </div>
        )}

        {/* DOCUMENT CONFIG */}
        {node.type === "action_document" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Document Type</span>
                <select
                  value={node.config.docType ?? "process_workflow"}
                  onChange={(e) => updateConfig({ docType: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                >
                  <option value="process_workflow">Workflow Deliverable</option>
                  <option value="sop">SOP (16-Section)</option>
                  <option value="management_report">Management Report</option>
                  <option value="project_proposal">Project Proposal</option>
                  <option value="business_plan">Business Plan</option>
                  <option value="meeting_minutes">Meeting Minutes</option>
                  <option value="policy">Policy Document</option>
                  <option value="business_case">Business Case</option>
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Actual File Format</span>
                <select
                  value={node.config.docOutputFormat ?? "pdf"}
                  onChange={(e) =>
                    updateConfig({
                      docOutputFormat: e.target.value as "pdf" | "docx" | "md" | "html",
                    })
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
                >
                  <option value="pdf">PDF Document (.pdf)</option>
                  <option value="docx">Word Document (.docx)</option>
                  <option value="md">Markdown File (.md)</option>
                  <option value="html">HTML Document (.html)</option>
                </select>
              </label>
            </div>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Generation Mode</span>
              <select
                value={node.config.docGenerationMode ?? "ai_generate"}
                onChange={(e) =>
                  updateConfig({
                    docGenerationMode: e.target.value as
                      | "structured_template"
                      | "ai_generate"
                      | "custom_markdown",
                  })
                }
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
              >
                <option value="ai_generate">AI-Authored Real Document (Uses Flow Data)</option>
                <option value="structured_template">Structured Template + Flow Data</option>
                <option value="custom_markdown">Custom Body Template Only</option>
              </select>
            </label>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Title Template</span>
              <input
                value={node.config.titleTemplate ?? ""}
                onChange={(e) => updateConfig({ titleTemplate: e.target.value })}
                placeholder="e.g. Onboarding Pack — {{trigger.name}}"
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>

            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Objective / Instructions</span>
              <textarea
                rows={2}
                value={node.config.objectiveTemplate ?? ""}
                onChange={(e) => updateConfig({ objectiveTemplate: e.target.value })}
                placeholder="What should this document cover?"
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>

            <div>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#9eb6a0]">
                  Document Body / Sections Template
                </span>
                <span className="text-[10px] text-[#7c9280]">Click chip to insert</span>
              </div>
              {uniqueVars.length > 0 && (
                <div className="my-1.5 flex flex-wrap gap-1">
                  {uniqueVars.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => appendVarToField("contentTemplate", v)}
                      className="font-mono-label rounded border border-[#324635] bg-[#162018] px-1.5 py-0.5 text-[9px] text-[#c6f879] hover:border-[#c6f879]"
                    >
                      + {v}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                rows={3}
                value={node.config.contentTemplate ?? ""}
                onChange={(e) => updateConfig({ contentTemplate: e.target.value })}
                placeholder="Optional custom sections or Markdown body using {{trigger.*}} and {{ai.*}}..."
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </div>

            <div className="space-y-1.5 rounded-lg border border-[#263629] bg-[#101812] p-2.5">
              <label className="flex items-center gap-2 text-[11px] text-[#dce7da]">
                <input
                  type="checkbox"
                  checked={node.config.saveToFiles !== false}
                  onChange={(e) => updateConfig({ saveToFiles: e.target.checked })}
                  className="accent-[#c6f879]"
                />
                Save actual file to Files &amp; Docs (downloadable)
              </label>
              <label className="flex items-center gap-2 text-[11px] text-[#dce7da]">
                <input
                  type="checkbox"
                  checked={Boolean(node.config.saveToGoogleDrive)}
                  onChange={(e) => updateConfig({ saveToGoogleDrive: e.target.checked })}
                  className="accent-[#c6f879]"
                />
                Also save editable Google Doc in Google Drive
              </label>
            </div>
          </div>
        )}

        {/* NOTE CONFIG */}
        {node.type === "note" && (
          <div className="border-t border-[#223025] pt-3">
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Note Text</span>
              <textarea
                rows={4}
                value={node.config.noteText ?? ""}
                onChange={(e) => updateConfig({ noteText: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>
          </div>
        )}

        {/* WEBHOOK / MANUAL SAMPLE PAYLOAD */}
        {(node.type === "trigger_webhook" ||
          node.type === "trigger_manual" ||
          node.type === "trigger_form") && (
          <div className="border-t border-[#223025] pt-3">
            <span className="font-semibold text-[#9eb6a0]">Sample Test Payload (JSON)</span>
            <textarea
              rows={4}
              defaultValue={JSON.stringify(node.config.samplePayload ?? {}, null, 2)}
              onBlur={(e) => {
                try {
                  const parsed = JSON.parse(e.target.value);
                  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    updateConfig({ samplePayload: parsed });
                  }
                } catch {
                  // Ignore invalid JSON until valid
                }
              }}
              className="font-mono-label mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-[11px] text-[#dce7da]"
            />
          </div>
        )}

        {/* Step Connections Wiring Panel */}
        {node.type !== "note" && (
          <div className="space-y-2.5 border-t border-[#223025] pt-3">
            <div className="flex items-center gap-1.5 font-bold text-white">
              <Link2 size={12} className="text-[#c6f879]" /> Step Connections
            </div>

            {incomingToNode.length > 0 && (
              <div className="text-[11px] text-[#9eb6a0]">
                From:{" "}
                {incomingToNode
                  .map((e) => allNodes.find((n) => n.id === e.source)?.label || e.source)
                  .join(", ")}
              </div>
            )}

            {outgoingFromNode.length > 0 && (
              <div className="space-y-1">
                {outgoingFromNode.map((edge) => {
                  const targetNode = allNodes.find((n) => n.id === edge.target);
                  return (
                    <div
                      key={edge.id}
                      className="flex items-center justify-between rounded border border-[#263629] bg-[#101812] px-2 py-1 text-[11px]"
                    >
                      <span className="truncate text-[#dce7da]">
                        {edge.label ? `[${edge.label}] ` : ""}→ {targetNode?.label || edge.target}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onEdgesChange(edges.filter((item) => item.id !== edge.id))
                        }
                        className="text-[#8ea592] hover:text-rose-400"
                        title="Disconnect"
                      >
                        <Unlink size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {node.type !== "logic_condition" && connectableTargets.length > 0 && (
              <div className="flex gap-1.5">
                <select
                  value={connectTargetId}
                  onChange={(e) => setConnectTargetId(e.target.value)}
                  className="h-8 flex-1 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                >
                  <option value="">Connect to existing step...</option>
                  {connectableTargets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {target.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!connectTargetId}
                  onClick={() => {
                    if (!connectTargetId) return;
                    onEdgesChange([
                      ...edges,
                      {
                        id: `edge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                        source: node.id,
                        sourceHandle: "default",
                        target: connectTargetId,
                        targetHandle: "default",
                      },
                    ]);
                    setConnectTargetId("");
                  }}
                  className="rounded border border-[#3d5642] bg-[#1c291e] px-2.5 text-[10px] font-bold text-[#c6f879] disabled:opacity-40"
                >
                  Connect
                </button>
              </div>
            )}

            {node.type !== "logic_condition" && (
              <div className="flex gap-1.5">
                <select
                  value={newNextStepType}
                  onChange={(e) => setNewNextStepType(e.target.value as FlowNodeType)}
                  className="h-8 flex-1 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                >
                  {BRANCH_STEP_OPTIONS.map((opt) => (
                    <option key={opt.type} value={opt.type}>
                      + Next: {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onCreateConnectedStep?.(node.id, "default", newNextStepType)}
                  className="rounded border border-[#3d5642] bg-[#1c291e] px-2.5 text-[10px] font-bold text-[#c6f879]"
                >
                  + Add Step
                </button>
              </div>
            )}
          </div>
        )}

        {/* Last Execution Output Trace for this Node */}
        {trace && (
          <div className="space-y-2 border-t border-[#223025] pt-3">
            <div className="flex items-center justify-between">
              <span className="font-mono-label text-[10px] font-bold text-[#c6f879]">
                LAST RUN OUTPUT ({trace.durationMs}ms)
              </span>
              {trace.status === "failed" ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-300">
                  <AlertTriangle size={11} /> Failed
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#c6f879]">
                  <CheckCircle2 size={11} /> {trace.status}
                </span>
              )}
            </div>
            {typeof trace.output?.downloadUrl === "string" && (
              <a
                href={trace.output.downloadUrl}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#c6f879] px-3 py-1.5 text-[11px] font-extrabold text-[#0b140a] hover:brightness-105"
              >
                <Download size={12} /> Download{" "}
                {typeof trace.output.filename === "string"
                  ? trace.output.filename
                  : "Generated Document"}
              </a>
            )}
            {typeof trace.output?.driveWebViewLink === "string" && (
              <a
                href={trace.output.driveWebViewLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#3d5642] bg-[#141f16] px-3 py-1.5 text-[11px] font-bold text-[#c6f879]"
              >
                <ExternalLink size={12} /> Open in Google Drive
              </a>
            )}
            {trace.error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2 text-[11px] text-rose-200">
                {trace.error}
              </div>
            )}
            <pre className="max-h-56 overflow-auto rounded-lg border border-[#253328] bg-[#090e0a] p-2 font-mono text-[10px] text-[#cfe0cf]">
              {JSON.stringify(trace.output, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}
