"use client";

import { useEffect, useState } from "react";
import { CheckSquare, ShieldAlert } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface ApprovalItem {
  id: string;
  toolName: string;
  risk: string;
  status: string;
  previewTitle: string;
  previewSummary: string;
  createdAt: string;
}

interface TaskItem {
  id: string;
  type: string;
  status: string;
  progress: number;
  createdAt: string;
}

export default function TasksApprovalsPage() {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [groupBy, setGroupBy] = useState<"status" | "tool" | "flat">("status");

  const load = async () => {
    const [aRes, tRes] = await Promise.all([fetch("/api/approvals"), fetch("/api/tasks")]);
    if (aRes.ok) {
      const d = (await aRes.json()) as { approvals: ApprovalItem[] };
      setApprovals(d.approvals ?? []);
    }
    if (tRes.ok) {
      const d = (await tRes.json()) as { tasks: TaskItem[] };
      setTasks(d.tasks ?? []);
    }
  };

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  const decide = async (id: string, approve: boolean) => {
    await fetch(`/api/actions/${id}/${approve ? "approve" : "reject"}`, {
      method: "POST",
    });
    await load();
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
      title="Tasks & Approval Queue"
      subtitle="Human-in-the-loop confirmation gate for write actions & background jobs"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold">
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

          <div className="mt-4 max-h-[380px] space-y-5 overflow-y-auto pr-1">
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
                    {list.map((a) => (
                      <div key={a.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                        <div>
                          <div className="font-mono-label text-[10px] text-[#c6f879]">
                            {a.toolName} · {a.risk} · status: {a.status}
                          </div>
                          <div className="mt-1 text-sm font-bold text-white">{a.previewTitle}</div>
                          <div className="text-xs text-[#91a795]">{a.previewSummary}</div>
                        </div>
                        {a.status === "pending" && (
                          <div className="flex gap-2">
                            <button
                              onClick={() => decide(a.id, true)}
                              className="rounded-md bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a]"
                            >
                              Approve &amp; Execute
                            </button>
                            <button
                              onClick={() => decide(a.id, false)}
                              className="rounded-md border border-rose-400/50 px-3 py-1.5 text-xs font-bold text-rose-200"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <CheckSquare size={17} className="text-[#c6f879]" /> Background Tasks
          </h2>
          <div className="mt-4 max-h-[260px] divide-y divide-[#223025] overflow-y-auto pr-1">
            {tasks.length === 0 ? (
              <p className="py-6 text-xs text-[#7c9280]">No background jobs queued.</p>
            ) : (
              tasks.map((t) => (
                <div key={t.id} className="flex items-center justify-between py-3 text-xs">
                  <span>{t.type}</span>
                  <span className="font-mono-label text-[#c6f879]">
                    {t.status} ({t.progress}%)
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
