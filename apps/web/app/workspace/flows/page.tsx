"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Webhook,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import {
  createDefaultNode,
  FlowCanvas,
} from "@/components/flows/FlowCanvas";
import { FlowInspector } from "@/components/flows/FlowInspector";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import type {
  FlowEdge,
  FlowNode,
  FlowNodeType,
  FlowStepTrace,
  FlowViewport,
} from "@matrix/flows/types";

interface FlowDTO {
  id: string;
  name: string;
  description: string | null;
  status: "draft" | "active" | "paused";
  formSlug: string | null;
  hasWebhookSecret: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: FlowViewport;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FlowTemplateSummary {
  id: string;
  name: string;
  category: string;
  badge: string;
  description: string;
  nodeCount: number;
}

interface FlowRunRecord {
  id: string;
  flowId: string;
  triggerType: string;
  status: string;
  triggerPayload: Record<string, unknown>;
  steps: FlowStepTrace[];
  finalOutput: Record<string, unknown> | null;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
}

interface FlowSheetRowItem {
  id: string;
  sheetName: string;
  createdAt: string;
  data: Record<string, unknown>;
}

const DEFAULT_VIEWPORT: FlowViewport = {
  zoom: 1,
  panX: 0,
  panY: 0,
  edgeStyle: "step",
  viewMode: "standard",
};

export default function FlowsAutomationStudioPage() {
  const { agents, models } = useWorkspace();

  const [flows, setFlows] = useState<FlowDTO[]>([]);
  const [templates, setTemplates] = useState<FlowTemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [hubSearch, setHubSearch] = useState("");
  const [banner, setBanner] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  // Active editor state
  const [activeFlow, setActiveFlow] = useState<FlowDTO | null>(null);
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);
  const [viewport, setViewport] = useState<FlowViewport>(DEFAULT_VIEWPORT);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [editorTab, setEditorTab] = useState<"editor" | "form" | "sheet" | "runs">("editor");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);

  // History stack for Undo/Redo
  const [historyPast, setHistoryPast] = useState<Array<{ nodes: FlowNode[]; edges: FlowEdge[] }>>([]);
  const [historyFuture, setHistoryFuture] = useState<Array<{ nodes: FlowNode[]; edges: FlowEdge[] }>>([]);

  // Auxiliary flow data (Runs, Sheet Rows, Webhook Secret, AI Modal)
  const [runs, setRuns] = useState<FlowRunRecord[]>([]);
  const [sheetRows, setSheetRows] = useState<FlowSheetRowItem[]>([]);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);
  const [aiPromptModalOpen, setAiPromptModalOpen] = useState(false);
  const [aiPromptText, setAiPromptText] = useState(
    "Create an onboarding form that collects Name, Email, Company, and Needs, appends every response to a Google Sheet, uses MATRIX AI to write a personalized email reply, and queues/sends it to the form recipient.",
  );
  const [generatingAiFlow, setGeneratingAiFlow] = useState(false);
  const [testFormInputs, setTestFormInputs] = useState<Record<string, string>>({});

  const configuredModels = useMemo(
    () =>
      models
        .filter((m) => m.configured && !m.simulated)
        .map((m) => ({
          providerId: m.providerId,
          modelId: m.id,
          label: `${m.displayName} (${m.providerId})`,
        })),
    [models],
  );

  const loadFlows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/flows");
      if (res.ok) {
        const d = (await res.json()) as {
          flows: FlowDTO[];
          templates: FlowTemplateSummary[];
        };
        setFlows(d.flows ?? []);
        setTemplates(d.templates ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFlows().catch(() => undefined);
  }, [loadFlows]);

  const loadAuxData = useCallback(async (flowId: string) => {
    const [runsRes, sheetsRes] = await Promise.all([
      fetch(`/api/flows/${flowId}/runs`),
      fetch(`/api/flows/${flowId}/sheets`),
    ]);
    if (runsRes.ok) {
      const d = (await runsRes.json()) as { runs: FlowRunRecord[] };
      setRuns(d.runs ?? []);
    }
    if (sheetsRes.ok) {
      const d = (await sheetsRes.json()) as { rows: FlowSheetRowItem[] };
      setSheetRows(d.rows ?? []);
    }
  }, []);

  const openFlowInEditor = async (flow: FlowDTO) => {
    setActiveFlow(flow);
    setNodes(flow.nodes);
    setEdges(flow.edges);
    setViewport(flow.viewport ?? DEFAULT_VIEWPORT);
    setSelectedNodeId(flow.nodes[0]?.id ?? null);
    setEditorTab("editor");
    setDirty(false);
    setHistoryPast([]);
    setHistoryFuture([]);
    setWebhookToken(null);
    setBanner(null);

    const formNode = flow.nodes.find((n) => n.type === "trigger_form");
    if (formNode?.config.samplePayload) {
      const sample: Record<string, string> = {};
      for (const [k, v] of Object.entries(formNode.config.samplePayload)) {
        sample[k] = String(v ?? "");
      }
      setTestFormInputs(sample);
    } else {
      setTestFormInputs({});
    }

    await loadAuxData(flow.id);
  };

  const commitGraphState = (
    nextNodes: FlowNode[],
    nextEdges: FlowEdge[],
    recordHistory = true,
  ) => {
    if (recordHistory) {
      setHistoryPast((prev) => [...prev.slice(-19), { nodes, edges }]);
      setHistoryFuture([]);
    }
    setNodes(nextNodes);
    setEdges(nextEdges);
    setDirty(true);
  };

  const handleCreateFlow = async (opts?: { templateId?: string; name?: string }) => {
    setBanner(null);
    const res = await fetch("/api/flows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: opts?.name || "Untitled Automation Flow",
        templateId: opts?.templateId,
      }),
    });
    const d = (await res.json()) as { flow?: FlowDTO; error?: { message?: string } };
    if (!res.ok || !d.flow) {
      setBanner({ text: d.error?.message || "Could not create flow.", tone: "error" });
      return;
    }
    await loadFlows();
    await openFlowInEditor(d.flow);
  };

  const handleGenerateWithAi = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!aiPromptText.trim()) return;
    setGeneratingAiFlow(true);
    setBanner(null);
    try {
      const genRes = await fetch("/api/flows/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: aiPromptText.trim() }),
      });
      const genData = (await genRes.json()) as {
        generated?: {
          name: string;
          description: string;
          nodes: FlowNode[];
          edges: FlowEdge[];
          viewport: FlowViewport;
          generatedBy: string;
        };
        error?: { message?: string };
      };
      if (!genRes.ok || !genData.generated) {
        setBanner({
          text: genData.error?.message || "Unable to synthesize flow.",
          tone: "error",
        });
        return;
      }

      const g = genData.generated;
      if (activeFlow) {
        commitGraphState(g.nodes, g.edges, true);
        setSelectedNodeId(g.nodes[0]?.id ?? null);
        setAiPromptModalOpen(false);
        setBanner({
          text: `Generated ${g.nodes.length}-step workflow (${g.generatedBy === "matrix_ai" ? "MATRIX AI" : "Smart Workflow Synthesizer"}). Review & click Save.`,
          tone: "ok",
        });
      } else {
        const createRes = await fetch("/api/flows", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: g.name,
            description: g.description,
            nodes: g.nodes,
            edges: g.edges,
            viewport: g.viewport,
          }),
        });
        const created = (await createRes.json()) as { flow?: FlowDTO };
        setAiPromptModalOpen(false);
        if (createRes.ok && created.flow) {
          await loadFlows();
          await openFlowInEditor(created.flow);
        }
      }
    } finally {
      setGeneratingAiFlow(false);
    }
  };

  const saveActiveFlow = async (overrides?: {
    name?: string;
    status?: "draft" | "active" | "paused";
    nodes?: FlowNode[];
    edges?: FlowEdge[];
    viewport?: FlowViewport;
  }) => {
    if (!activeFlow) return null;
    setSaving(true);
    try {
      const res = await fetch(`/api/flows/${activeFlow.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: overrides?.name ?? activeFlow.name,
          status: overrides?.status ?? activeFlow.status,
          nodes: overrides?.nodes ?? nodes,
          edges: overrides?.edges ?? edges,
          viewport: overrides?.viewport ?? viewport,
        }),
      });
      const d = (await res.json()) as { flow?: FlowDTO; error?: { message?: string } };
      if (!res.ok || !d.flow) {
        setBanner({ text: d.error?.message || "Failed to save flow.", tone: "error" });
        return null;
      }
      setActiveFlow(d.flow);
      setDirty(false);
      await loadFlows();
      return d.flow;
    } finally {
      setSaving(false);
    }
  };

  const runFlowNow = async (overridePayload?: Record<string, unknown>, triggerType: "manual" | "form" = "manual") => {
    if (!activeFlow) return;
    setRunning(true);
    setBanner(null);
    try {
      if (dirty) {
        const saved = await saveActiveFlow();
        if (!saved) return;
      }
      const triggerNode = nodes.find((n) => n.type.startsWith("trigger_"));
      const payload = overridePayload ?? triggerNode?.config.samplePayload ?? {};
      const res = await fetch(`/api/flows/${activeFlow.id}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ triggerType, payload }),
      });
      const d = (await res.json()) as {
        run?: { id: string; status: string; error?: string | null };
        steps?: FlowStepTrace[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setBanner({
          text: d.error?.message || "Flow execution failed.",
          tone: "error",
        });
      } else {
        setBanner({
          text:
            d.run?.status === "failed"
              ? `Run finished with error: ${d.run.error || "Check step trace"}`
              : d.run?.status === "waiting_approval"
                ? "Flow ran cleanly! Personalized email queued in Tasks & Approvals for review."
                : `Flow execution ${d.run?.status || "completed"} (${d.steps?.length ?? 0} steps).`,
          tone: d.run?.status === "failed" ? "error" : "ok",
        });
      }
      await loadAuxData(activeFlow.id);
      await loadFlows();
    } finally {
      setRunning(false);
    }
  };

  const autoLayoutNodes = () => {
    const ordered: FlowNode[] = [];
    const visited = new Set<string>();
    const roots = nodes.filter(
      (n) =>
        n.type.startsWith("trigger_") ||
        !edges.some((e) => e.target === n.id),
    );
    const queue = roots.map((r) => ({ id: r.id, depth: 0 }));
    const depthYCounts = new Map<number, number>();

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr.id)) continue;
      visited.add(curr.id);
      const node = nodes.find((n) => n.id === curr.id);
      if (!node) continue;

      const row = depthYCounts.get(curr.depth) ?? 0;
      depthYCounts.set(curr.depth, row + 1);
      ordered.push({
        ...node,
        position: { x: 60 + curr.depth * 340, y: 120 + row * 175 },
      });

      for (const e of edges.filter((ed) => ed.source === curr.id)) {
        queue.push({ id: e.target, depth: curr.depth + 1 });
      }
    }

    for (const remaining of nodes) {
      if (!visited.has(remaining.id)) ordered.push(remaining);
    }

    commitGraphState(ordered, edges, true);
  };

  const latestStepTraces = useMemo(() => {
    const map: Record<string, FlowStepTrace> = {};
    const latest = runs[0];
    if (!latest) return map;
    for (const s of latest.steps) {
      map[s.nodeId] = s;
    }
    return map;
  }, [runs]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  const upstreamForSelected = useMemo(() => {
    if (!selectedNode) return [];
    const ids = new Set<string>();
    const queue = [selectedNode.id];
    while (queue.length > 0) {
      const target = queue.shift()!;
      for (const e of edges) {
        if (e.target === target && !ids.has(e.source)) {
          ids.add(e.source);
          queue.push(e.source);
        }
      }
    }
    return nodes.filter((n) => ids.has(n.id));
  }, [nodes, edges, selectedNode]);

  const sheetColumns = useMemo(() => {
    const keys = new Set<string>();
    for (const r of sheetRows) {
      for (const k of Object.keys(r.data)) keys.add(k);
    }
    return Array.from(keys);
  }, [sheetRows]);

  const revealWebhook = async (rotate = false) => {
    if (!activeFlow) return;
    const res = await fetch(`/api/flows/${activeFlow.id}/webhook-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rotate }),
    });
    if (res.ok) {
      const d = (await res.json()) as { token: string };
      setWebhookToken(d.token);
    }
  };

  const filteredFlows = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    if (!q) return flows;
    return flows.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        (f.description ?? "").toLowerCase().includes(q),
    );
  }, [flows, hubSearch]);

  const formNodeInActive = useMemo(
    () => nodes.find((n) => n.type === "trigger_form") ?? null,
    [nodes],
  );

  return (
    <WorkspaceShell fillHeight={Boolean(activeFlow)}>
      {!activeFlow ? (
        /* ==================== FLOWS AUTOMATION HUB ==================== */
        <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#263629] bg-[#101812] p-5">
            <div className="max-w-2xl">
              <div className="font-mono-label flex items-center gap-2 text-[10px] tracking-widest text-[#c6f879]">
                <Workflow size={13} /> MATRIX AUTOMATION STUDIO (N8N / MAKE STYLE)
              </div>
              <h1 className="mt-1 text-2xl font-bold text-white">
                Build AI-Powered Flows, Forms &amp; Google Sheet Automations
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#8ea592]">
                Design multi-step visual workflows triggered by live hosted forms or webhooks, append/read Google Sheets &amp; MATRIX Tables, personalize responses with MATRIX AI, and draft or send Gmail messages safely.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/workspace/finance"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 text-xs font-semibold text-[#9eb6a0] hover:border-[#c6f879] hover:text-white"
                title="Open deterministic Cash, Margins & Supplier Quote Calculators"
              >
                <Calculator size={13} /> Cash &amp; Procurement Tools
              </Link>
              <button
                type="button"
                onClick={() => setAiPromptModalOpen(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#3d5642] bg-[#1c291e] px-3.5 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
              >
                <Sparkles size={14} /> Build with MATRIX AI
              </button>
              <button
                type="button"
                onClick={() => handleCreateFlow()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a] hover:brightness-105"
              >
                <Plus size={14} /> New Blank Flow
              </button>
            </div>
          </div>

          {banner && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs font-medium ${
                banner.tone === "error"
                  ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                  : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
              }`}
            >
              {banner.text}
            </div>
          )}

          {/* Templates Section */}
          <div>
            <div className="font-mono-label mb-3 text-[10px] tracking-widest text-[#839a87] uppercase">
              Ready-to-Launch Automation Blueprints
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between rounded-xl border border-[#263629] bg-[#101812] p-4 transition hover:border-[#c6f879]/60"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-label text-[9px] text-[#8ea592]">
                        {tpl.category}
                      </span>
                      <span className="font-mono-label rounded bg-[#213123] px-1.5 py-0.5 text-[9px] text-[#c6f879]">
                        {tpl.badge}
                      </span>
                    </div>
                    <h2 className="mt-2 text-sm font-bold text-white">{tpl.name}</h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#8ea592]">
                      {tpl.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCreateFlow({ templateId: tpl.id, name: tpl.name })}
                    className="mt-4 inline-flex items-center justify-between rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
                  >
                    <span>Use Blueprint ({tpl.nodeCount} steps)</span>
                    <ArrowRight size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Saved Flows List */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="font-mono-label text-[10px] tracking-widest text-[#839a87] uppercase">
                Your Automation Flows ({filteredFlows.length})
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-[#263629] bg-[#101812] px-3 py-1.5">
                <Search size={13} className="text-[#8ea592]" />
                <input
                  value={hubSearch}
                  onChange={(e) => setHubSearch(e.target.value)}
                  placeholder="Filter flows..."
                  className="w-48 bg-transparent text-xs text-white outline-none"
                />
              </div>
            </div>

            {loading ? (
              <div className="rounded-xl border border-[#263629] bg-[#101812] p-6 text-xs text-[#8ea592]">
                Loading automation flows...
              </div>
            ) : filteredFlows.length === 0 ? (
              <div className="rounded-xl border border-[#263629] bg-[#101812] p-8 text-center">
                <p className="text-sm font-bold text-white">No automation flows yet</p>
                <p className="mt-1 text-xs text-[#8ea592]">
                  Pick a blueprint above or click &ldquo;Build with MATRIX AI&rdquo; to generate a Form → Google Sheet → AI Email workflow in seconds.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {filteredFlows.map((flow) => (
                  <div
                    key={flow.id}
                    className="flex flex-col justify-between rounded-xl border border-[#263629] bg-[#101812] p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold text-white">{flow.name}</h3>
                            <span
                              className={`font-mono-label rounded px-1.5 py-0.5 text-[9px] uppercase ${
                                flow.status === "active"
                                  ? "bg-[#213123] text-[#c6f879]"
                                  : "bg-[#1a241b] text-[#9eb6a0]"
                              }`}
                            >
                              {flow.status}
                            </span>
                          </div>
                          {flow.description && (
                            <p className="mt-1 text-xs text-[#8ea592]">{flow.description}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/flows/${flow.id}`, { method: "DELETE" });
                            await loadFlows();
                          }}
                          className="rounded p-1.5 text-[#788e7c] hover:text-rose-400"
                          title="Delete flow"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      <div className="font-mono-label mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#7c9280]">
                        <span>{flow.nodes.length} nodes</span>
                        {flow.formSlug && <span>Form: /forms/{flow.formSlug}</span>}
                        {flow.lastRunAt && (
                          <span>
                            Last run ({flow.lastRunStatus}):{" "}
                            {new Date(flow.lastRunAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#223025] pt-3">
                      <button
                        type="button"
                        onClick={async () => {
                          const nextStatus = flow.status === "active" ? "paused" : "active";
                          await fetch(`/api/flows/${flow.id}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ status: nextStatus }),
                          });
                          await loadFlows();
                        }}
                        className="rounded-lg border border-[#2c3d2f] bg-[#141d16] px-2.5 py-1.5 text-[11px] font-bold text-[#dce7da] hover:border-[#c6f879]"
                      >
                        {flow.status === "active" ? "Pause Flow" : "Activate Flow"}
                      </button>

                      <button
                        type="button"
                        onClick={() => openFlowInEditor(flow)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a]"
                      >
                        Open Flow Canvas <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ==================== FLOW STUDIO CANVAS & TABS ==================== */
        <div className="flex h-full min-h-0 flex-col">
          {banner && (
            <div
              className={`flex items-center justify-between border-b px-4 py-2 text-xs font-medium ${
                banner.tone === "error"
                  ? "border-rose-500/40 bg-rose-950/40 text-rose-200"
                  : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)}>
                <X size={13} />
              </button>
            </div>
          )}

          <div className={editorTab === "editor" ? "min-h-0 flex-1" : "shrink-0"}>
            <FlowCanvas
              flowName={activeFlow.name}
              flowStatus={activeFlow.status}
              editorTab={editorTab}
              nodes={nodes}
              edges={edges}
              viewport={viewport}
              selectedNodeId={selectedNodeId}
              dirty={dirty}
              saving={saving}
              running={running}
              canUndo={historyPast.length > 0}
              canRedo={historyFuture.length > 0}
              stepTraces={latestStepTraces}
              inspector={
                selectedNode && editorTab === "editor" ? (
                  <FlowInspector
                    node={selectedNode}
                    flowId={activeFlow.id}
                    formSlug={activeFlow.formSlug}
                    agents={agents}
                    models={configuredModels}
                    allNodes={nodes}
                    edges={edges}
                    upstreamNodes={upstreamForSelected}
                    trace={latestStepTraces[selectedNode.id]}
                    onUpdateNode={(nextNode) =>
                      commitGraphState(
                        nodes.map((n) => (n.id === nextNode.id ? nextNode : n)),
                        edges,
                        true,
                      )
                    }
                    onEdgesChange={(nextEdges) => commitGraphState(nodes, nextEdges, true)}
                    onCreateConnectedStep={(sourceId, handle, targetType) => {
                      const src = nodes.find((n) => n.id === sourceId);
                      if (!src) return;
                      const sameHandleCount = edges.filter(
                        (e) => e.source === sourceId && e.sourceHandle === handle,
                      ).length;
                      const yShift =
                        handle === "true"
                          ? -105 + sameHandleCount * 150
                          : handle === "false"
                            ? 115 + sameHandleCount * 150
                            : sameHandleCount * 150;
                      const createdBase = createDefaultNode(
                        targetType,
                        src.position.x + 330,
                        Math.max(40, src.position.y + yShift),
                      );
                      const created: FlowNode = {
                        ...createdBase,
                        id: `${createdBase.id}_${Math.random().toString(36).slice(2, 5)}`,
                      };
                      const label =
                        handle === "true"
                          ? src.config.trueLabel?.trim() || "True"
                          : handle === "false"
                            ? src.config.falseLabel?.trim() || "False"
                            : undefined;
                      const nextEdge: FlowEdge = {
                        id: `edge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                        source: sourceId,
                        sourceHandle: handle,
                        target: created.id,
                        targetHandle: "default",
                        ...(label ? { label } : {}),
                      };
                      commitGraphState([...nodes, created], [...edges, nextEdge], true);
                      setSelectedNodeId(created.id);
                    }}
                    onCreateConditionBranches={(conditionNodeId, opts) => {
                      const cond = nodes.find((n) => n.id === conditionNodeId);
                      if (!cond) return;
                      let workingNodes = [...nodes];
                      let workingEdges = [...edges];
                      const rand = () => Math.random().toString(36).slice(2, 5);

                      const ensureBranchNode = (
                        handle: "true" | "false",
                        stepType: FlowNodeType | undefined,
                        yOffset: number,
                      ): string | null => {
                        const existingEdge = workingEdges.find(
                          (e) => e.source === cond.id && e.sourceHandle === handle,
                        );
                        if (existingEdge) return existingEdge.target;
                        if (!stepType) return null;

                        const base = createDefaultNode(
                          stepType,
                          cond.position.x + 330,
                          Math.max(40, cond.position.y + yOffset),
                        );
                        const branchNode: FlowNode = {
                          ...base,
                          id: `${base.id}_${handle}_${rand()}`,
                          subtitle: `${handle === "true" ? "If matched" : "Else"} · ${base.subtitle || ""}`.trim(),
                        };
                        const label =
                          handle === "true"
                            ? cond.config.trueLabel?.trim() || "True"
                            : cond.config.falseLabel?.trim() || "False";
                        workingNodes = [...workingNodes, branchNode];
                        workingEdges = [
                          ...workingEdges,
                          {
                            id: `edge_${Date.now().toString(36)}_${handle}_${rand()}`,
                            source: cond.id,
                            sourceHandle: handle,
                            target: branchNode.id,
                            targetHandle: "default",
                            label,
                          },
                        ];
                        return branchNode.id;
                      };

                      const trueId = ensureBranchNode("true", opts.trueType, -105);
                      const falseId = ensureBranchNode("false", opts.falseType, 115);

                      if (opts.mergeBoth && opts.continueType && trueId && falseId) {
                        const findLeaf = (startId: string): string => {
                          let curr = startId;
                          const seen = new Set<string>([curr]);
                          while (true) {
                            const out = workingEdges.find((e) => e.source === curr);
                            if (!out || seen.has(out.target)) break;
                            seen.add(out.target);
                            curr = out.target;
                          }
                          return curr;
                        };
                        const leftLeaf = findLeaf(trueId);
                        const rightLeaf = findLeaf(falseId);
                        const contBase = createDefaultNode(
                          opts.continueType,
                          cond.position.x + 670,
                          cond.position.y,
                        );
                        const contNode: FlowNode = {
                          ...contBase,
                          id: `${contBase.id}_merge_${rand()}`,
                        };
                        workingNodes = [...workingNodes, contNode];
                        workingEdges = [
                          ...workingEdges,
                          {
                            id: `edge_${Date.now().toString(36)}_m1_${rand()}`,
                            source: leftLeaf,
                            sourceHandle: "default",
                            target: contNode.id,
                            targetHandle: "default",
                          },
                          ...(rightLeaf !== leftLeaf
                            ? [
                                {
                                  id: `edge_${Date.now().toString(36)}_m2_${rand()}`,
                                  source: rightLeaf,
                                  sourceHandle: "default",
                                  target: contNode.id,
                                  targetHandle: "default",
                                },
                              ]
                            : []),
                        ];
                        commitGraphState(workingNodes, workingEdges, true);
                        setSelectedNodeId(contNode.id);
                        return;
                      }

                      commitGraphState(workingNodes, workingEdges, true);
                    }}
                    onClose={() => setSelectedNodeId(null)}
                  />
                ) : null
              }
              onBack={() => {
                setActiveFlow(null);
                setBanner(null);
              }}
              onRename={(name) => {
                setActiveFlow((prev) => (prev ? { ...prev, name } : prev));
                setDirty(true);
              }}
              onToggleStatus={async (status) => {
                setActiveFlow((prev) => (prev ? { ...prev, status } : prev));
                await saveActiveFlow({ status });
              }}
              onChangeTab={setEditorTab}
              onChangeViewport={(v) => {
                setViewport(v);
                setDirty(true);
              }}
              onSelectNode={setSelectedNodeId}
              onNodesChange={(nextNodes, recordHistory = true) =>
                commitGraphState(nextNodes, edges, recordHistory)
              }
              onEdgesChange={(nextEdges, recordHistory = true) =>
                commitGraphState(nodes, nextEdges, recordHistory)
              }
              onAddNode={(type: FlowNodeType, x?: number, y?: number) => {
                const selectedSource =
                  selectedNode && selectedNode.type !== "note" ? selectedNode : null;
                const fallbackSource = [...nodes].reverse().find((n) => n.type !== "note") ?? null;
                const parent = type.startsWith("trigger_") ? null : (selectedSource ?? fallbackSource);

                let sourceHandle = "default";
                let edgeLabel: string | undefined;
                let autoYOffset = 0;

                if (parent?.type === "logic_condition") {
                  const hasTrue = edges.some(
                    (e) => e.source === parent.id && e.sourceHandle === "true",
                  );
                  const hasFalse = edges.some(
                    (e) => e.source === parent.id && e.sourceHandle === "false",
                  );
                  if (!hasTrue) {
                    sourceHandle = "true";
                    edgeLabel = parent.config.trueLabel?.trim() || "True";
                    autoYOffset = -95;
                  } else if (!hasFalse) {
                    sourceHandle = "false";
                    edgeLabel = parent.config.falseLabel?.trim() || "False";
                    autoYOffset = 115;
                  } else {
                    sourceHandle = "true";
                    edgeLabel = parent.config.trueLabel?.trim() || "True";
                  }
                }

                const nx = x ?? (parent ? parent.position.x + 330 : 80);
                const ny = y ?? (parent ? Math.max(40, parent.position.y + autoYOffset) : 160);
                const createdBase = createDefaultNode(type, nx, ny);
                const created: FlowNode = {
                  ...createdBase,
                  id: `${createdBase.id}_${Math.random().toString(36).slice(2, 5)}`,
                };
                const nextNodes = [...nodes, created];
                const nextEdges =
                  parent && type !== "note"
                    ? [
                        ...edges,
                        {
                          id: `edge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                          source: parent.id,
                          sourceHandle,
                          target: created.id,
                          targetHandle: "default",
                          ...(edgeLabel ? { label: edgeLabel } : {}),
                        },
                      ]
                    : edges;
                commitGraphState(nextNodes, nextEdges, true);
                setSelectedNodeId(created.id);
              }}
              onQuickConnectNode={(nodeId) => {
                const target = nodes.find((n) => n.id === nodeId);
                if (!target || target.type === "note") return;
                const candidates = nodes
                  .filter((n) => n.id !== nodeId && n.type !== "note")
                  .sort((a, b) => a.position.x - b.position.x);
                const upstream =
                  [...candidates].reverse().find((n) => n.position.x <= target.position.x) ??
                  candidates[candidates.length - 1];
                if (!upstream) return;
                const already = edges.some(
                  (e) => e.source === upstream.id && e.target === nodeId,
                );
                if (already) return;
                let sourceHandle = "default";
                let label: string | undefined;
                if (upstream.type === "logic_condition") {
                  const hasTrue = edges.some(
                    (e) => e.source === upstream.id && e.sourceHandle === "true",
                  );
                  sourceHandle = hasTrue ? "false" : "true";
                  label =
                    sourceHandle === "true"
                      ? upstream.config.trueLabel?.trim() || "True"
                      : upstream.config.falseLabel?.trim() || "False";
                }
                commitGraphState(
                  nodes,
                  [
                    ...edges,
                    {
                      id: `edge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                      source: upstream.id,
                      sourceHandle,
                      target: nodeId,
                      targetHandle: "default",
                      ...(label ? { label } : {}),
                    },
                  ],
                  true,
                );
              }}
              onDeleteNode={(id) => {
                const incoming = edges.filter((e) => e.target === id);
                const outgoing = edges.filter((e) => e.source === id);
                const bridged: FlowEdge[] = [];
                if (incoming.length === 1 && outgoing.length >= 1) {
                  const inc = incoming[0]!;
                  for (const out of outgoing) {
                    if (
                      inc.source !== out.target &&
                      !edges.some(
                        (e) =>
                          e.source === inc.source &&
                          e.sourceHandle === inc.sourceHandle &&
                          e.target === out.target,
                      )
                    ) {
                      bridged.push({
                        id: `edge_bridge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                        source: inc.source,
                        sourceHandle: inc.sourceHandle,
                        target: out.target,
                        targetHandle: out.targetHandle,
                        ...(inc.label ? { label: inc.label } : {}),
                      });
                    }
                  }
                }
                commitGraphState(
                  nodes.filter((n) => n.id !== id),
                  [...edges.filter((e) => e.source !== id && e.target !== id), ...bridged],
                  true,
                );
                if (selectedNodeId === id) setSelectedNodeId(null);
              }}
              onAutoLayout={autoLayoutNodes}
              onOpenAiBuilder={() => setAiPromptModalOpen(true)}
              onUndo={() => {
                const prev = historyPast[historyPast.length - 1];
                if (!prev) return;
                setHistoryPast((p) => p.slice(0, -1));
                setHistoryFuture((f) => [{ nodes, edges }, ...f]);
                setNodes(prev.nodes);
                setEdges(prev.edges);
                setDirty(true);
              }}
              onRedo={() => {
                const next = historyFuture[0];
                if (!next) return;
                setHistoryFuture((f) => f.slice(1));
                setHistoryPast((p) => [...p, { nodes, edges }]);
                setNodes(next.nodes);
                setEdges(next.edges);
                setDirty(true);
              }}
              onSave={() => {
                saveActiveFlow().catch(() => undefined);
              }}
              onRun={() => {
                runFlowNow().catch(() => undefined);
              }}
            />
          </div>

          {/* HOSTED FORM & WEBHOOK TAB */}
          {editorTab === "form" && (
            <div className="min-h-0 flex-1 overflow-y-auto p-6">
              <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-2">
                <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-white">Hosted Public Form Trigger</h2>
                    {activeFlow.formSlug && (
                      <a
                        href={`/forms/${activeFlow.formSlug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#324635] bg-[#141f16] px-2.5 py-1 text-[11px] font-bold text-[#c6f879]"
                      >
                        Open Public Form <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                  {!formNodeInActive ? (
                    <p className="text-xs text-[#8ea592]">
                      Add a <strong>Form</strong> node on the Flow Editor canvas to collect submissions via hosted form URL.
                    </p>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        runFlowNow(testFormInputs, "form").catch(() => undefined);
                      }}
                      className="space-y-3"
                    >
                      {activeFlow.status !== "active" && (
                        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] text-amber-200">
                          Public URL <code>/forms/{activeFlow.formSlug}</code> requires flow status <strong>Active (Live)</strong>. Use the simulator below to test while in Draft.
                        </div>
                      )}
                      {(formNodeInActive.config.fields ?? []).map((f) => (
                        <label key={f.key} className="block text-xs">
                          <span className="font-semibold text-[#dce7da]">{f.label}</span>
                          <input
                            type={f.type === "textarea" ? "text" : f.type}
                            value={testFormInputs[f.key] ?? ""}
                            onChange={(e) =>
                              setTestFormInputs((prev) => ({ ...prev, [f.key]: e.target.value }))
                            }
                            placeholder={f.placeholder}
                            className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                          />
                        </label>
                      ))}
                      <button
                        type="submit"
                        disabled={running}
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#c6f879] text-xs font-extrabold text-[#0b140a]"
                      >
                        <Play size={13} /> {running ? "Running Automation..." : "Simulate Form Submission"}
                      </button>
                    </form>
                  )}
                </div>

                <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Webhook size={16} className="text-[#c6f879]" /> Webhook Trigger Endpoint
                  </div>
                  <p className="text-xs leading-relaxed text-[#8ea592]">
                    Send authenticated JSON payloads directly from external apps (n8n, Tally, Zapier, CRM, ERP) to trigger this workflow automatically when status is Active.
                  </p>
                  <div className="rounded-lg border border-[#253328] bg-[#090e0a] p-3 font-mono text-[11px] text-[#dce7da]">
                    POST /api/flows/hooks/{activeFlow.id}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => revealWebhook(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#c6f879]"
                    >
                      <KeyRound size={12} /> Reveal Webhook Secret
                    </button>
                    <button
                      type="button"
                      onClick={() => revealWebhook(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#dce7da]"
                    >
                      <RefreshCw size={12} /> Rotate Secret
                    </button>
                  </div>
                  {webhookToken && (
                    <div className="space-y-2 rounded-lg border border-[#324635] bg-[#0c130e] p-3">
                      <div className="flex items-center justify-between text-[10px] text-[#c6f879]">
                        <span>HEADER: x-matrix-webhook-secret</span>
                        <button
                          type="button"
                          onClick={() => navigator.clipboard.writeText(webhookToken).catch(() => undefined)}
                          className="inline-flex items-center gap-1 font-bold"
                        >
                          <Copy size={11} /> Copy
                        </button>
                      </div>
                      <div className="break-all font-mono text-[11px] text-white">
                        {webhookToken}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SHEET DATA TABLE TAB */}
          {editorTab === "sheet" && (
            <div className="min-h-0 flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-6xl space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                      <Table2 size={16} className="text-[#c6f879]" /> Collected Sheet Rows ({sheetRows.length})
                    </h2>
                    <p className="mt-0.5 text-xs text-[#8ea592]">
                      Responses captured by Google Sheet nodes in this flow (synced with Google Sheets API when linked, or stored in MATRIX Sheet).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`/api/flows/${activeFlow.id}/sheets?format=csv`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-1.5 text-xs font-bold text-[#c6f879]"
                    >
                      <Download size={12} /> Export CSV
                    </a>
                    <a
                      href={`/api/flows/${activeFlow.id}/sheets?format=xlsx`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-1.5 text-xs font-bold text-[#dce7da]"
                    >
                      <Download size={12} /> Export Excel
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/flows/${activeFlow.id}/sheets`, { method: "DELETE" });
                        await loadAuxData(activeFlow.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs font-bold text-rose-300"
                    >
                      <Trash2 size={12} /> Clear Rows
                    </button>
                  </div>
                </div>

                {sheetRows.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[#8ea592]">
                    No rows logged yet. Click &ldquo;Test Run&rdquo; or submit your form to populate rows.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#253328]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#253328] bg-[#0c130e] text-[#c6f879]">
                          <th className="px-3 py-2 font-bold">Sheet</th>
                          {sheetColumns.map((c) => (
                            <th key={c} className="px-3 py-2 font-bold">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#223025]">
                        {sheetRows.map((row) => (
                          <tr key={row.id} className="hover:bg-[#141d16]">
                            <td className="font-mono-label px-3 py-2 text-[10px] text-[#8ea592]">
                              {row.sheetName}
                            </td>
                            {sheetColumns.map((col) => (
                              <td key={col} className="max-w-[260px] truncate px-3 py-2 text-[#dce7da]">
                                {String(row.data[col] ?? "")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* RUN HISTORY TAB */}
          {editorTab === "runs" && (
            <div className="min-h-0 flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-5xl space-y-4">
                {runs.length === 0 ? (
                  <div className="rounded-xl border border-[#263629] bg-[#101812] p-8 text-center text-xs text-[#8ea592]">
                    No execution runs recorded yet. Click &ldquo;Test Run&rdquo; to verify your workflow!
                  </div>
                ) : (
                  runs.map((run) => (
                    <div
                      key={run.id}
                      className="space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-white">
                          {run.status === "failed" ? (
                            <XCircle size={15} className="text-rose-400" />
                          ) : run.status === "waiting_approval" ? (
                            <Clock size={15} className="text-amber-300" />
                          ) : (
                            <CheckCircle2 size={15} className="text-[#c6f879]" />
                          )}
                          <span>Run {run.id}</span>
                          <span className="font-mono-label rounded bg-[#1a261c] px-2 py-0.5 text-[9px] uppercase text-[#c6f879]">
                            {run.triggerType}
                          </span>
                          <span className="font-mono-label text-[10px] text-[#8ea592]">
                            {run.status}
                          </span>
                        </div>
                        <span className="font-mono-label text-[10px] text-[#7c9280]">
                          {new Date(run.startedAt).toLocaleString()}
                        </span>
                      </div>

                      {run.error && (
                        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                          {run.error}
                        </div>
                      )}

                      <div className="grid gap-2 sm:grid-cols-2">
                        {run.steps.map((st, idx) => (
                          <div
                            key={`${st.nodeId}_${idx}`}
                            className="rounded-lg border border-[#253328] bg-[#0a0f0b] p-3 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-white">{st.label}</span>
                              <span className="font-mono-label text-[9px] text-[#8ea592]">
                                {st.status} · {st.durationMs}ms
                              </span>
                            </div>
                            {typeof st.output?.downloadUrl === "string" && (
                              <a
                                href={st.output.downloadUrl}
                                className="mt-2 inline-flex items-center gap-1.5 rounded bg-[#c6f879] px-2.5 py-1 text-[10px] font-extrabold text-[#0b140a] hover:brightness-105"
                              >
                                <Download size={11} /> Download{" "}
                                {typeof st.output.filename === "string"
                                  ? st.output.filename
                                  : "Generated Document"}
                              </a>
                            )}
                            <pre className="mt-2 max-h-36 overflow-auto font-mono text-[10px] text-[#9eb6a0]">
                              {JSON.stringify(st.output, null, 2)}
                            </pre>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* AI FLOW GENERATOR MODAL */}
      {aiPromptModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setAiPromptModalOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl border border-[#324635] bg-[#101812] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-[#c6f879]">
                <Sparkles size={16} /> Build Automation Flow with MATRIX AI
              </div>
              <button
                type="button"
                onClick={() => setAiPromptModalOpen(false)}
                className="rounded p-1 text-[#8ea592] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#8ea592]">
              Describe what you want automated (triggers, forms, Google Sheets, MATRIX AI reasoning, branches, Gmail messages) and MATRIX will build the connected visual nodes cleanly.
            </p>
            <form onSubmit={handleGenerateWithAi} className="mt-4 space-y-3">
              <textarea
                rows={4}
                required
                value={aiPromptText}
                onChange={(e) => setAiPromptText(e.target.value)}
                placeholder="e.g., Create a customer inquiry form, save responses to Google Sheet, personalize a follow-up email with MATRIX AI, and send to the recipient..."
                className="w-full rounded-xl border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-sm text-white outline-none focus:border-[#c6f879]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAiPromptModalOpen(false)}
                  className="rounded-lg border border-[#2c3d2f] bg-[#141d16] px-4 py-2 text-xs font-bold text-[#dce7da]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={generatingAiFlow}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a] disabled:opacity-50"
                >
                  <Sparkles size={13} />
                  {generatingAiFlow ? "Synthesizing Flow..." : "Generate Visual Flow"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
