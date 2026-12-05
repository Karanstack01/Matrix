"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckSquare, Play, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface ApprovalItem {
  id: string;
  toolName: string;
  risk: string;
  status: string;
  previewTitle: string;
  previewSummary: string;
  resultJson?: string | null;
  createdAt: string;
}

interface TaskItem {
  id: string;
  type: string;
  status: string;
  progress: number;
  outputJson?: string | null;
  error?: string | null;
  createdAt: string;
}

export default function TasksApprovalsPage() {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [groupBy, setGroupBy] = useState<"status" | "tool" | "flat">("status");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [approvalMessage, setApprovalMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [runningWorkflow, setRunningWorkflow] = useState<string | null>(null);
  const [workflowMessage, setWorkflowMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [selectedJobOutput, setSelectedJobOutput] = useState<{ id: string; type: string; markdown: string } | null>(null);

  const load = useCallback(async () => {
    const [aRes, tRes] = await Promise.all([fetch("/api/approvals"), fetch("/api/tasks")]);
    if (aRes.ok) {
      const d = (await aRes.json()) as { approvals: ApprovalItem[] };
      setApprovals(d.approvals ?? []);
    }
    if (tRes.ok) {
      const d = (await tRes.json()) as { tasks: TaskItem[] };
      setTasks(d.tasks ?? []);
    }
  }, []);

  useEffect(() => {
    load().catch(() => undefined);
  }, [load]);

  const decide = async (id: string, approve: boolean) => {
    setDecidingId(id);
    setApprovalMessage(null);
    try {
      const res = await fetch(`/api/actions/${id}/${approve ? "approve" : "reject"}`, {
        method: "POST",
      });
      const d = (await res.json()) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setApprovalMessage({
          text: d.error?.message || "Action failed. Check Integrations permissions and try again.",
          tone: "error",
        });
      } else {
        setApprovalMessage({
          text: approve ? "Action executed cleanly." : "Action dismissed.",
          tone: "ok",
        });
      }
      await load();
    } finally {
      setDecidingId(null);
    }
  };

  const extractApprovalError = (resultJson?: string | null): string | null => {
    if (!resultJson) return null;
    try {
      const parsed = JSON.parse(resultJson) as { error?: string };
      return parsed.error || null;
    } catch {
      return null;
    }
  };

  const triggerWorkflow = async (
    workflow: "google_workspace_sync" | "crm_follow_up_sweep" | "daily_executive_brief",
    background = false,
  ) => {
    setRunningWorkflow(workflow);
    setWorkflowMessage(null);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow, background }),
      });
      const d = (await res.json()) as {
        queued?: boolean;
        task?: TaskItem;
        output?: { markdown?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setWorkflowMessage({
          text: d.error?.message || "Failed to execute workflow.",
          tone: "error",
        });
        return;
      }
      if (d.queued) {
        setWorkflowMessage({
          text: `Queued background workflow "${workflow}" (${d.task?.id}). Click Refresh to inspect output.`,
          tone: "ok",
        });
      } else {
        setWorkflowMessage({
          text: `Completed workflow "${workflow}" (${d.task?.id}).`,
          tone: "ok",
        });
        if (d.output?.markdown && d.task) {
          setSelectedJobOutput({
            id: d.task.id,
            type: workflow,
            markdown: d.output.markdown,
          });
        }
      }
      await load();
    } finally {
      setRunningWorkflow(null);
    }
  };

  const inspectTaskOutput = (t: TaskItem) => {
    if (!t.outputJson) {
      setSelectedJobOutput({
        id: t.id,
        type: t.type,
        markdown: t.error ? `**Error:** ${t.error}` : "_No output payload recorded yet._",
      });
      return;
    }
    try {
      const parsed = JSON.parse(t.outputJson) as { markdown?: string };
      setSelectedJobOutput({
        id: t.id,
        type: t.type,
        markdown: parsed.markdown || `\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\``,
      });
    } catch {
      setSelectedJobOutput({ id: t.id, type: t.type, markdown: t.outputJson });
    }
  };

  const groupedApprovals = approvals.reduce<Record<string, ApprovalItem[]>>((acc, item) => {
    const key =
      groupBy === "status"
        ? item.status.toUpperCase()
        : groupBy === "tool"
          ? item.toolName
          : "ALL APPROVALS";
    (acc[key] ??= []).push(item);
    return acc;
  }, {});

  return (
    <WorkspaceShell
      title="Tasks, Workflows & Approval Queue"
      subtitle="Human-in-the-loop confirmation gate for write actions, background syncs & AI automation workflows"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        {/* Automation Workflows Trigger Bar */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Sparkles size={17} className="text-[#c6f879]" /> AI Automation Workflows
              </h2>
              <p className="mt-1 text-xs text-[#8ea592]">
                Run audited workspace health syncs, CRM follow-up sweeps, or daily executive briefs without triggering unapproved external writes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4232] px-3 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
            >
              <RefreshCw size={13} /> Refresh Queue
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {(
              [
                {
                  id: "google_workspace_sync",
                  label: "Sync Google Workspace",
                },
                {
                  id: "crm_follow_up_sweep",
                  label: "CRM Follow-Up Sweep",
                },
                {
                  id: "daily_executive_brief",
                  label: "Daily Executive Brief",
                },
              ] as const
            ).map((wf) => (
              <button
                key={wf.id}
                type="button"
                disabled={Boolean(runningWorkflow)}
                onClick={() => triggerWorkflow(wf.id, false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-3.5 py-2 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6] disabled:opacity-60"
              >
                <Play size={12} />
                {runningWorkflow === wf.id ? "Running..." : wf.label}
              </button>
            ))}
          </div>

          {workflowMessage && (
            <div
              className={`mt-3 rounded-lg border px-3.5 py-2 text-xs ${
                workflowMessage.tone === "error"
                  ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                  : "border-[#324635] bg-[#121d14] text-[#c6f879]"
              }`}
            >
              {workflowMessage.text}
            </div>
          )}

          {selectedJobOutput && (
            <div className="mt-4 rounded-xl border border-[#354b38] bg-[#0c130d] p-4 text-xs">
              <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-[#c6f879]">
                <span>
                  Workflow Output · {selectedJobOutput.type} ({selectedJobOutput.id})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedJobOutput(null)}
                  className="text-[#8ea592] hover:text-white"
                >
                  Close
                </button>
              </div>
              <MarkdownRenderer content={selectedJobOutput.markdown} />
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <ShieldAlert size={17} className="text-[#c6f879]" /> Action Approvals
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono-label text-[10px] text-[#7c9280]">GROUP BY</span>
              {(["status", "tool", "flat"] as const).map((g) => (
                <button
                  key={g}
                  onClick={() => setGroupBy(g)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-bold capitalize ${
                    groupBy === g
                      ? "bg-[#253527] text-[#c6f879]"
                      : "bg-[#0a0f0b] text-[#8ea592]"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 max-h-[420px] space-y-5 overflow-y-auto pr-1">
            {approvalMessage && (
              <div
                className={`rounded-lg border px-3.5 py-2 text-xs ${
                  approvalMessage.tone === "error"
                    ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                    : "border-[#324635] bg-[#121d14] text-[#c6f879]"
                }`}
              >
                {approvalMessage.text}
              </div>
            )}
            {approvals.length === 0 ? (
              <p className="py-6 text-xs text-[#7c9280]">No pending or historical approvals.</p>
            ) : (
              Object.entries(groupedApprovals).map(([grp, list]) => (
                <div key={grp}>
                  {groupBy !== "flat" && (
                    <div className="font-mono-label mb-2 text-[10px] tracking-widest text-[#7f9683]">
                      {grp} ({list.length})
                    </div>
                  )}
                  <div className="divide-y divide-[#223025] rounded-lg border border-[#212f23] bg-[#0c120d] px-4">
                    {list.map((a) => {
                      const errText = a.status === "failed" ? extractApprovalError(a.resultJson) : null;
                      return (
                        <div key={a.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                          <div className="min-w-0 flex-1">
                            <div className="font-mono-label text-[10px] text-[#c6f879]">
                              {a.toolName} · {a.risk} · status: {a.status}
                            </div>
                            <div className="mt-1 text-sm font-bold text-white">{a.previewTitle}</div>
                            <div className="text-xs text-[#91a795]">{a.previewSummary}</div>
                            {errText && (
                              <div className="mt-1.5 text-[11px] font-medium text-rose-300">
                                Error: {errText}
                              </div>
                            )}
                          </div>
                          {a.status === "pending" && (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={decidingId === a.id}
                                onClick={() => decide(a.id, true)}
                                className="rounded-md bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a] disabled:opacity-50"
                              >
                                {decidingId === a.id ? "Executing..." : "Approve & Execute"}
                              </button>
                              <button
                                type="button"
                                disabled={decidingId === a.id}
                                onClick={() => decide(a.id, false)}
                                className="rounded-md border border-rose-400/50 px-3 py-1.5 text-xs font-bold text-rose-200 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                          {a.status === "failed" && (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={decidingId === a.id}
                                onClick={() => decide(a.id, true)}
                                className="inline-flex items-center gap-1.5 rounded-md bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a] disabled:opacity-50"
                              >
                                <RefreshCw size={12} className={decidingId === a.id ? "animate-spin" : ""} />
                                {decidingId === a.id ? "Retrying..." : "Retry"}
                              </button>
                              <button
                                type="button"
                                disabled={decidingId === a.id}
                                onClick={() => decide(a.id, false)}
                                className="rounded-md border border-rose-400/50 px-3 py-1.5 text-xs font-bold text-rose-200 disabled:opacity-50"
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <CheckSquare size={17} className="text-[#c6f879]" /> Background &amp; Workflow Jobs ({tasks.length})
          </h2>
          <div className="mt-4 max-h-[280px] divide-y divide-[#223025] overflow-y-auto pr-1">
            {tasks.length === 0 ? (
              <p className="py-6 text-xs text-[#7c9280]">No background jobs queued.</p>
            ) : (
              tasks.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                  <div>
                    <div className="font-bold text-[#edf5eb]">{t.type}</div>
                    <div className="font-mono-label text-[10px] text-[#839a87]">
                      {new Date(t.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-label text-[#c6f879]">
                      {t.status} ({t.progress}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => inspectTaskOutput(t)}
                      className="rounded border border-[#2f4232] px-2 py-1 text-[10px] font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                    >
                      Inspect Output
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
