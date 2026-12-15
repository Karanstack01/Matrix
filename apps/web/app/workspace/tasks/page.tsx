"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bell, CheckSquare, Play, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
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
  expiresAt?: string | null;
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

interface UserTaskItem {
  id: string;
  title: string;
  description?: string | null;
  category?: string | null;
  responsibleContact?: string | null;
  sourceType?: string | null;
  sourceRef?: string | null;
  evidence?: string | null;
  status: string;
  priority: string;
  dueAt?: string | null;
  createdAt: string;
}

interface ReminderItem {
  id: string;
  title: string;
  message?: string | null;
  scheduledFor: string;
  timezone: string;
  recurrence: string;
  channel?: string;
  repeatUntilConfirmed?: boolean;
  deliveredVia?: string | null;
  lastError?: string | null;
  status: string;
  deliveredAt?: string | null;
}

interface MissionItem {
  id: string;
  title: string;
  goal: string;
  status: string;
  progress: number;
  outcomeSummary?: string | null;
  steps: Array<{
    id: string;
    stepOrder: number;
    title: string;
    status: string;
  }>;
}

export default function TasksApprovalsPage() {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [userTasks, setUserTasks] = useState<UserTaskItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [missions, setMissions] = useState<MissionItem[]>([]);
  const [newMissionGoal, setNewMissionGoal] = useState("");
  const [missionFeedback, setMissionFeedback] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [scanningCommitments, setScanningCommitments] = useState(false);
  const [newRemTitle, setNewRemTitle] = useState("");
  const [newRemAt, setNewRemAt] = useState("");
  const [newRemTz, setNewRemTz] = useState("Asia/Kolkata");
  const [newRemRecurrence, setNewRemRecurrence] = useState<"none" | "daily" | "weekly" | "monthly">("none");
  const [newRemChannel, setNewRemChannel] = useState<"in_app" | "whatsapp_self">("in_app");
  const [newRemRepeatUntilConfirmed, setNewRemRepeatUntilConfirmed] = useState(false);
  const [taskFeedback, setTaskFeedback] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<"status" | "tool" | "flat">("status");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [approvalMessage, setApprovalMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [runningWorkflow, setRunningWorkflow] = useState<string | null>(null);
  const [workflowMessage, setWorkflowMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [selectedJobOutput, setSelectedJobOutput] = useState<{ id: string; type: string; markdown: string } | null>(null);

  const load = useCallback(async () => {
    const [aRes, tRes, utRes, remRes, mRes] = await Promise.all([
      fetch("/api/approvals"),
      fetch("/api/tasks"),
      fetch("/api/user-tasks"),
      fetch("/api/reminders"),
      fetch("/api/missions"),
    ]);
    if (aRes.ok) {
      const d = (await aRes.json()) as { approvals: ApprovalItem[] };
      setApprovals(d.approvals ?? []);
    }
    if (tRes.ok) {
      const d = (await tRes.json()) as { tasks: TaskItem[] };
      setTasks(d.tasks ?? []);
    }
    if (utRes.ok) {
      const d = (await utRes.json()) as { tasks: UserTaskItem[] };
      setUserTasks(d.tasks ?? []);
    }
    if (remRes.ok) {
      const d = (await remRes.json()) as { reminders: ReminderItem[] };
      setReminders(d.reminders ?? []);
    }
    if (mRes.ok) {
      const d = (await mRes.json()) as { missions: MissionItem[] };
      setMissions(d.missions ?? []);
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

  const addUserTask = async (e: FormEvent) => {
    e.preventDefault();
    setTaskFeedback(null);
    const res = await fetch("/api/user-tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: newTaskTitle.trim(), priority: newTaskPriority }),
    });
    if (res.ok) {
      setNewTaskTitle("");
      await load();
    } else {
      const d = (await res.json()) as { error?: { message?: string } };
      setTaskFeedback(d.error?.message || "Failed to add task.");
    }
  };

  const toggleUserTaskDone = async (t: UserTaskItem) => {
    await fetch(`/api/user-tasks/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: t.status === "completed" ? "pending" : "completed" }),
    });
    await load();
  };

  const setUserTaskStatus = async (
    taskId: string,
    status: "pending" | "in_progress" | "waiting" | "blocked" | "completed" | "dismissed",
  ) => {
    await fetch(`/api/user-tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    await load();
  };

  const scanCommitments = async () => {
    setScanningCommitments(true);
    setTaskFeedback(null);
    try {
      const res = await fetch("/api/user-tasks/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includeGmail: true }),
      });
      const d = (await res.json()) as {
        proposedCount?: number;
        scannedSources?: string[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setTaskFeedback(d.error?.message || "Failed to scan commitments.");
        return;
      }
      setTaskFeedback(
        `Scanned ${(d.scannedSources ?? []).join(", ")}: proposed ${d.proposedCount ?? 0} new task(s) for review.`,
      );
      await load();
    } finally {
      setScanningCommitments(false);
    }
  };

  const addReminder = async (e: FormEvent) => {
    e.preventDefault();
    setTaskFeedback(null);
    const iso = new Date(newRemAt).toISOString();
    const res = await fetch("/api/reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newRemTitle.trim(),
        scheduledFor: iso,
        timezone: newRemTz.trim() || undefined,
        recurrence: newRemRecurrence,
        channel: newRemChannel,
        repeatUntilConfirmed: newRemRepeatUntilConfirmed,
      }),
    });
    if (res.ok) {
      setNewRemTitle("");
      setNewRemAt("");
      setNewRemRepeatUntilConfirmed(false);
      await load();
    } else {
      const d = (await res.json()) as { error?: { message?: string } };
      setTaskFeedback(d.error?.message || "Failed to schedule reminder.");
    }
  };

  const reminderAction = async (
    id: string,
    action: "confirm" | "snooze" | "cancel",
    snoozeMinutes = 30,
  ) => {
    if (action === "cancel") {
      await fetch(`/api/reminders/${id}`, { method: "DELETE" });
    } else {
      await fetch(`/api/reminders/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, snoozeMinutes }),
      });
    }
    await load();
  };

  const runRemindersTick = async () => {
    setTaskFeedback(null);
    const res = await fetch("/api/cron/tick", { method: "POST" });
    const d = (await res.json()) as {
      summary?: { reminders?: { deliveredIds?: string[]; deferredQuietIds?: string[] } };
    };
    setTaskFeedback(
      `Scheduler tick: ${d.summary?.reminders?.deliveredIds?.length ?? 0} delivered, ${d.summary?.reminders?.deferredQuietIds?.length ?? 0} deferred (quiet hours).`,
    );
    await load();
  };

  const createNewMission = async (e: FormEvent) => {
    e.preventDefault();
    setMissionFeedback(null);
    const res = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal: newMissionGoal.trim(), autoStart: true }),
    });
    if (res.ok) {
      setNewMissionGoal("");
      setMissionFeedback("Mission created & started cleanly.");
      await load();
    } else {
      const d = (await res.json()) as { error?: { message?: string } };
      setMissionFeedback(d.error?.message || "Failed to start mission.");
    }
  };

  const controlMission = async (id: string, mode: "resume" | "pause" | "cancel") => {
    if (mode === "resume") {
      await fetch(`/api/missions/${id}`, { method: "POST" });
    } else {
      await fetch(`/api/missions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: mode }),
      });
    }
    await load();
  };

  return (
    <WorkspaceShell
      title="Tasks, Workflows & Approval Queue"
      subtitle="Human-in-the-loop confirmation gate for write actions, background syncs & AI automation workflows"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-6">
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
                              {a.expiresAt && a.status === "pending"
                                ? ` · expires: ${new Date(a.expiresAt).toLocaleString()}`
                                : ""}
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

        {/* Durable Personal Tasks & Timezone Reminders */}
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <CheckSquare size={17} className="text-[#c6f879]" /> Tasks &amp; Commitments ({userTasks.filter((t) => t.status !== "dismissed").length})
              </h2>
              <button
                type="button"
                disabled={scanningCommitments}
                onClick={scanCommitments}
                className="rounded-md border border-[#2f4232] px-2.5 py-1 text-[11px] font-bold text-[#c6f879] hover:border-[#c6f879] disabled:opacity-50"
              >
                {scanningCommitments ? "Scanning..." : "Scan Commitments"}
              </button>
            </div>
            <form onSubmit={addUserTask} className="flex flex-wrap gap-2">
              <input
                required
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Add a durable task..."
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
              />
              <select
                value={newTaskPriority}
                onChange={(e) =>
                  setNewTaskPriority(e.target.value as "low" | "medium" | "high" | "urgent")
                }
                className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <button
                type="submit"
                className="h-9 rounded-lg bg-[#c6f879] px-3 text-xs font-extrabold text-[#0b140a]"
              >
                Add
              </button>
            </form>
            <div className="max-h-[300px] divide-y divide-[#223025] overflow-y-auto pr-1">
              {userTasks.filter((ut) => ut.status !== "dismissed").length === 0 ? (
                <p className="py-4 text-xs text-[#7c9280]">No tasks created yet.</p>
              ) : (
                userTasks
                  .filter((ut) => ut.status !== "dismissed")
                  .map((ut) => (
                    <div key={ut.id} className="space-y-1.5 py-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleUserTaskDone(ut)}
                          className={`text-left font-medium ${
                            ut.status === "completed" ? "line-through text-[#7c9280]" : "text-white"
                          }`}
                        >
                          [{ut.status}] {ut.title}
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {ut.category && ut.category !== "general" && (
                            <span className="font-mono-label rounded border border-[#354c39] px-1.5 py-0.5 text-[9px] uppercase text-[#9eb6a0]">
                              {ut.category.replace(/_/g, " ")}
                            </span>
                          )}
                          <span className="font-mono-label rounded bg-[#18241a] px-2 py-0.5 text-[10px] uppercase text-[#c6f879]">
                            {ut.priority}
                          </span>
                        </div>
                      </div>
                      {(ut.sourceType || ut.responsibleContact || ut.evidence) && (
                        <div className="rounded border border-[#223025] bg-[#0b110c] px-2.5 py-1.5 text-[10px] text-[#8ea592]">
                          {ut.sourceType ? `Source: ${ut.sourceType}` : ""}
                          {ut.responsibleContact ? ` · Contact: ${ut.responsibleContact}` : ""}
                          {ut.evidence ? ` — "${ut.evidence.slice(0, 120)}"` : ""}
                        </div>
                      )}
                      {ut.status === "proposed" && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setUserTaskStatus(ut.id, "pending")}
                            className="rounded bg-[#c6f879] px-2 py-0.5 text-[10px] font-extrabold text-[#0b140a]"
                          >
                            Confirm Task
                          </button>
                          <button
                            type="button"
                            onClick={() => setUserTaskStatus(ut.id, "dismissed")}
                            className="rounded border border-rose-500/40 px-2 py-0.5 text-[10px] text-rose-200"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                  ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[#263629] bg-[#101812] p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Bell size={17} className="text-[#c6f879]" /> Scheduled Reminders ({reminders.length})
              </h2>
              <button
                type="button"
                onClick={runRemindersTick}
                className="rounded-md border border-[#2f4232] px-2.5 py-1 text-[11px] font-bold text-[#dbe9d9] hover:border-[#c6f879]"
              >
                Run Scheduler Tick
              </button>
            </div>
            <form onSubmit={addReminder} className="grid gap-2 sm:grid-cols-2">
              <input
                required
                value={newRemTitle}
                onChange={(e) => setNewRemTitle(e.target.value)}
                placeholder="Reminder title..."
                className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white sm:col-span-2"
              />
              <input
                required
                type="datetime-local"
                value={newRemAt}
                onChange={(e) => setNewRemAt(e.target.value)}
                className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
              />
              <input
                required
                value={newRemTz}
                onChange={(e) => setNewRemTz(e.target.value)}
                placeholder="Timezone (e.g. Asia/Kolkata)"
                className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
              />
              <select
                value={newRemRecurrence}
                onChange={(e) =>
                  setNewRemRecurrence(e.target.value as "none" | "daily" | "weekly" | "monthly")
                }
                className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
              >
                <option value="none">One-time</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
              <select
                value={newRemChannel}
                onChange={(e) => setNewRemChannel(e.target.value as "in_app" | "whatsapp_self")}
                className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
              >
                <option value="in_app">In-App Notification</option>
                <option value="whatsapp_self">WhatsApp Self-Chat</option>
              </select>
              <label className="flex items-center gap-2 text-[11px] text-[#9eb6a0]">
                <input
                  type="checkbox"
                  checked={newRemRepeatUntilConfirmed}
                  onChange={(e) => setNewRemRepeatUntilConfirmed(e.target.checked)}
                />
                Repeat until confirmed
              </label>
              <button
                type="submit"
                className="h-9 rounded-lg bg-[#c6f879] px-3 text-xs font-extrabold text-[#0b140a]"
              >
                Schedule Reminder
              </button>
            </form>
            {taskFeedback && (
              <div className="rounded-lg border border-[#324635] bg-[#121d14] px-3 py-2 text-xs text-[#c6f879]">
                {taskFeedback}
              </div>
            )}
            <div className="max-h-[250px] divide-y divide-[#223025] overflow-y-auto pr-1">
              {reminders.length === 0 ? (
                <p className="py-4 text-xs text-[#7c9280]">No reminders scheduled yet.</p>
              ) : (
                reminders.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-white">{r.title}</div>
                      <div className="font-mono-label text-[10px] text-[#839a87]">
                        {new Date(r.scheduledFor).toLocaleString()} · {r.timezone} · {r.recurrence} · {r.channel ?? "in_app"} · {r.status}
                        {r.deliveredVia ? ` (${r.deliveredVia})` : ""}
                      </div>
                      {r.lastError && (
                        <div className="text-[10px] text-rose-300">Error: {r.lastError}</div>
                      )}
                    </div>
                    <div className="flex gap-1.5">
                      {(r.status === "delivered" || r.repeatUntilConfirmed) && r.status !== "confirmed" && r.status !== "cancelled" && (
                        <button
                          type="button"
                          onClick={() => reminderAction(r.id, "confirm")}
                          className="rounded bg-[#c6f879] px-2 py-1 text-[10px] font-bold text-[#0b140a]"
                        >
                          Confirm
                        </button>
                      )}
                      {r.status === "pending" && (
                        <>
                          <button
                            type="button"
                            onClick={() => reminderAction(r.id, "snooze", 30)}
                            className="rounded border border-[#2f4232] px-2 py-1 text-[10px] text-[#dbe9d9]"
                          >
                            +30m
                          </button>
                          <button
                            type="button"
                            onClick={() => reminderAction(r.id, "cancel")}
                            className="rounded border border-rose-500/40 px-2 py-1 text-[10px] text-rose-200"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Resumable Multi-Step Missions */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Sparkles size={17} className="text-[#c6f879]" /> Resumable Missions ({missions.length})
            </h2>
          </div>
          <form onSubmit={createNewMission} className="flex flex-wrap gap-2">
            <input
              required
              value={newMissionGoal}
              onChange={(e) => setNewMissionGoal(e.target.value)}
              placeholder="Launch a multi-step mission goal..."
              className="h-9 min-w-0 flex-1 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <button
              type="submit"
              className="h-9 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a]"
            >
              Launch Mission
            </button>
          </form>
          {missionFeedback && (
            <div className="rounded-lg border border-[#324635] bg-[#121d14] px-3 py-2 text-xs text-[#c6f879]">
              {missionFeedback}
            </div>
          )}
          <div className="space-y-3">
            {missions.length === 0 ? (
              <p className="text-xs text-[#7c9280]">No missions launched yet.</p>
            ) : (
              missions.map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg border border-[#223025] bg-[#0c120d] p-4 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{m.title}</div>
                      <div className="font-mono-label text-[10px] text-[#c6f879]">
                        status: {m.status} · progress: {m.progress}%
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {(m.status === "draft" || m.status === "paused" || m.status === "awaiting_approval") && (
                        <button
                          type="button"
                          onClick={() => controlMission(m.id, "resume")}
                          className="rounded border border-[#c6f879]/50 px-2.5 py-1 text-[10px] font-bold text-[#c6f879]"
                        >
                          Run / Resume
                        </button>
                      )}
                      {m.status === "running" && (
                        <button
                          type="button"
                          onClick={() => controlMission(m.id, "pause")}
                          className="rounded border border-[#2f4232] px-2.5 py-1 text-[10px] text-[#dbe9d9]"
                        >
                          Pause
                        </button>
                      )}
                      {m.status !== "completed" && m.status !== "cancelled" && (
                        <button
                          type="button"
                          onClick={() => controlMission(m.id, "cancel")}
                          className="rounded border border-rose-500/40 px-2.5 py-1 text-[10px] text-rose-200"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {m.steps.map((s) => (
                      <span
                        key={s.id}
                        className="rounded border border-[#263629] bg-[#101812] px-2 py-0.5 text-[10px] text-[#9eb6a0]"
                      >
                        {s.stepOrder}. {s.title} [{s.status}]
                      </span>
                    ))}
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
