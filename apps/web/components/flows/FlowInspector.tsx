"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Plus,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import type { FlowFormField, FlowNode, FlowStepTrace } from "@matrix/flows/types";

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
  upstreamNodes: FlowNode[];
  trace?: FlowStepTrace;
  onUpdateNode: (nextNode: FlowNode) => void;
  onClose: () => void;
}

export function FlowInspector({
  node,
  formSlug,
  agents,
  models,
  upstreamNodes,
  trace,
  onUpdateNode,
  onClose,
}: FlowInspectorProps) {
  const [creatingSheet, setCreatingSheet] = useState(false);
  const [sheetCreateMsg, setSheetCreateMsg] = useState<string | null>(null);
  const [copiedFormUrl, setCopiedFormUrl] = useState(false);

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
    if (up.type === "ai_agent") {
      for (const f of up.config.outputFields ?? []) {
        availableVariables.push(`{{ai.${f.key}}}`);
      }
      availableVariables.push("{{ai.text}}");
    }
  }
  const uniqueVars = Array.from(new Set(availableVariables));

  const appendVarToField = (fieldName: "promptTemplate" | "bodyTemplate" | "subjectTemplate" | "toTemplate" | "objectiveTemplate", token: string) => {
    const current = String(node.config[fieldName] ?? "");
    const spacer = current && !current.endsWith(" ") && !current.endsWith("\n") ? " " : "";
    updateConfig({ [fieldName]: `${current}${spacer}${token}` });
  };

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

        {/* CONDITION / DEPENDS ON CONFIG */}
        {node.type === "logic_condition" && (
          <div className="space-y-3 border-t border-[#223025] pt-3">
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Variable Path</span>
              <input
                value={node.config.fieldPath ?? "trigger.email"}
                onChange={(e) => updateConfig({ fieldPath: e.target.value })}
                placeholder="e.g. ai.severity or trigger.email"
                className="font-mono-label mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-[11px] text-[#c6f879]"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Operator</span>
              <select
                value={node.config.operator ?? "not_empty"}
                onChange={(e) =>
                  updateConfig({
                    operator: e.target.value as FlowNode["config"]["operator"],
                  })
                }
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-white"
              >
                <option value="not_empty">Is Not Empty</option>
                <option value="equals">Equals</option>
                <option value="not_equals">Does Not Equal</option>
                <option value="contains">Contains</option>
                <option value="greater_than">Greater Than (&gt;)</option>
                <option value="less_than">Less Than (&lt;)</option>
              </select>
            </label>
            {node.config.operator && node.config.operator !== "not_empty" && (
              <label className="block">
                <span className="font-semibold text-[#9eb6a0]">Compare Value</span>
                <input
                  value={node.config.compareValue ?? ""}
                  onChange={(e) => updateConfig({ compareValue: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                />
              </label>
            )}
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
          <div className="space-y-2.5 border-t border-[#223025] pt-3">
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Title Template</span>
              <input
                value={node.config.titleTemplate ?? ""}
                onChange={(e) => updateConfig({ titleTemplate: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-[#9eb6a0]">Objective / Content Template</span>
              <textarea
                rows={3}
                value={node.config.objectiveTemplate ?? ""}
                onChange={(e) => updateConfig({ objectiveTemplate: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-white"
              />
            </label>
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
