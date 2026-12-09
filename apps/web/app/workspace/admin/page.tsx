"use client";

import { useEffect, useState } from "react";
import { Activity, ShieldCheck } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  requests: number;
  errors: number;
}

interface ToolExecutionItem {
  id: string;
  toolName: string;
  risk: string;
  status: string;
  durationMs: number;
  errorCode?: string | null;
  createdAt: string;
}

interface TelemetrySummary {
  toolMetrics?: {
    totalToolCalls: number;
    avgToolLatencyMs: number;
    toolFailures: number;
    toolTimeouts: number;
  };
  approvalStats?: {
    pending: number;
    executed: number;
    failed: number;
    expired: number;
    rejected: number;
    avgWaitMs: number;
  };
  missions?: Array<{
    id: string;
    title: string;
    status: string;
    progress: number;
  }>;
  scheduledFlows?: Array<{
    id: string;
    name: string;
    status: string;
    scheduleCron: string | null;
    nextScheduledRunAt: string | null;
  }>;
}

export default function AdminObservabilityPage() {
  const [totals, setTotals] = useState<UsageTotals | null>(null);
  const [toolExecutions, setToolExecutions] = useState<ToolExecutionItem[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetrySummary>({});
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: string;
      action: string;
      resource: string;
      outcome: string;
      detailJson?: string | null;
      createdAt: string;
    }>
  >([]);
  const [evaluations, setEvaluations] = useState<Array<{ id: string; totalScore: number; gate: string; regenerated: boolean; createdAt: string }>>([]);

  useEffect(() => {
    Promise.all([fetch("/api/usage"), fetch("/api/admin/audit")])
      .then(async ([uRes, aRes]) => {
        if (uRes.ok) {
          const u = (await uRes.json()) as { totals: UsageTotals };
          setTotals(u.totals);
        }
        if (aRes.ok) {
          const a = (await aRes.json()) as {
            auditLogs: typeof auditLogs;
            evaluations: typeof evaluations;
            toolExecutions?: ToolExecutionItem[];
            toolMetrics?: TelemetrySummary["toolMetrics"];
            approvalStats?: TelemetrySummary["approvalStats"];
            missions?: TelemetrySummary["missions"];
            scheduledFlows?: TelemetrySummary["scheduledFlows"];
          };
          setAuditLogs(a.auditLogs ?? []);
          setEvaluations(a.evaluations ?? []);
          setToolExecutions(a.toolExecutions ?? []);
          setTelemetry({
            toolMetrics: a.toolMetrics,
            approvalStats: a.approvalStats,
            missions: a.missions,
            scheduledFlows: a.scheduledFlows,
          });
        }
      })
      .catch(() => undefined);
  }, []);

  return (
    <WorkspaceShell
      title="Observability, Quality & Audit Logs"
      subtitle="Token usage, weighted quality gate evaluations, and immutable security audit trace"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-6">
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">MODEL REQUESTS</div>
            <div className="mt-2 text-2xl font-bold text-[#c6f879]">{totals?.requests ?? 0}</div>
          </div>
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">INPUT TOKENS</div>
            <div className="mt-2 text-2xl font-bold">{totals?.inputTokens ?? 0}</div>
          </div>
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">OUTPUT TOKENS</div>
            <div className="mt-2 text-2xl font-bold">{totals?.outputTokens ?? 0}</div>
          </div>
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">ESTIMATED COST (USD)</div>
            <div className="mt-2 text-2xl font-bold">${(totals?.estimatedCostUsd ?? 0).toFixed(4)}</div>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col rounded-xl border border-[#263629] bg-[#101812] p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <ShieldCheck size={17} className="text-[#c6f879]" /> Quality Gate Evaluations
              </h2>
              <span className="font-mono-label text-[10px] text-[#839a87]">
                {evaluations.length} records
              </span>
            </div>
            <div className="mt-4 max-h-[400px] divide-y divide-[#223025] overflow-y-auto pr-2">
              {evaluations.length === 0 ? (
                <p className="py-4 text-xs text-[#7c9280]">No evaluations recorded yet.</p>
              ) : (
                evaluations.map((e) => (
                  <div key={e.id} className="flex items-center justify-between py-3 text-xs">
                    <span>
                      Score: <strong className="text-[#c6f879]">{e.totalScore}/100</strong>{" "}
                      {e.regenerated ? "(Regenerated)" : ""}
                    </span>
                    <span className="font-mono-label uppercase text-[#9db4a0]">{e.gate}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex flex-col rounded-xl border border-[#263629] bg-[#101812] p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <Activity size={17} className="text-[#c6f879]" /> Security Audit Trace
              </h2>
              <span className="font-mono-label text-[10px] text-[#839a87]">
                {auditLogs.length} events
              </span>
            </div>
            <div className="mt-4 max-h-[400px] divide-y divide-[#223025] overflow-y-auto pr-2">
              {auditLogs.length === 0 ? (
                <p className="py-4 text-xs text-[#7c9280]">No audit events recorded yet.</p>
              ) : (
                auditLogs.map((l) => {
                  let detailText: string | null = null;
                  if (l.detailJson) {
                    try {
                      const d = JSON.parse(l.detailJson) as Record<string, unknown>;
                      detailText =
                        typeof d.problemStatement === "string"
                          ? d.problemStatement
                          : typeof d.reason === "string"
                            ? d.reason
                            : typeof d.error === "string"
                              ? d.error
                              : Object.keys(d).length > 0
                                ? JSON.stringify(d)
                                : null;
                    } catch {
                      detailText = l.detailJson;
                    }
                  }
                  return (
                    <div key={l.id} className="space-y-1 py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-white">{l.action}</div>
                          <div className="font-mono-label truncate text-[10px] text-[#788e7c]">
                            {l.resource} · {new Date(l.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <span
                          className={`font-mono-label shrink-0 text-[10px] uppercase ${
                            l.outcome === "blocked" || l.outcome === "failure"
                              ? "text-rose-300"
                              : "text-[#c6f879]"
                          }`}
                        >
                          {l.outcome}
                        </span>
                      </div>
                      {detailText && (
                        <div
                          className={`rounded border px-2 py-1 font-mono-label text-[10px] break-words ${
                            l.outcome === "failure" || l.outcome === "blocked"
                              ? "border-rose-500/30 bg-rose-950/30 text-rose-200"
                              : "border-[#223025] bg-[#0b110d] text-[#9eb6a0]"
                          }`}
                        >
                          {detailText}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Agent Tool Latency, Approvals & Automation Health */}
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">AVG TOOL LATENCY</div>
            <div className="mt-2 text-2xl font-bold text-[#c6f879]">
              {telemetry.toolMetrics?.avgToolLatencyMs ?? 0}ms
            </div>
            <div className="mt-1 text-[11px] text-[#7c9280]">
              {telemetry.toolMetrics?.totalToolCalls ?? 0} calls ·{" "}
              {telemetry.toolMetrics?.toolTimeouts ?? 0} timeouts
            </div>
          </div>
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">APPROVAL WAIT AVG</div>
            <div className="mt-2 text-2xl font-bold">
              {Math.round((telemetry.approvalStats?.avgWaitMs ?? 0) / 1000)}s
            </div>
            <div className="mt-1 text-[11px] text-[#7c9280]">
              {telemetry.approvalStats?.pending ?? 0} pending ·{" "}
              {telemetry.approvalStats?.expired ?? 0} expired
            </div>
          </div>
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">ACTIVE MISSIONS</div>
            <div className="mt-2 text-2xl font-bold">{telemetry.missions?.length ?? 0}</div>
            <div className="mt-1 text-[11px] text-[#7c9280]">
              {telemetry.missions?.filter((m) => m.status === "completed").length ?? 0} completed
            </div>
          </div>
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="font-mono-label text-[10px] text-[#839a87]">SCHEDULED FLOWS</div>
            <div className="mt-2 text-2xl font-bold">
              {telemetry.scheduledFlows?.length ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-[#7c9280]">
              {telemetry.scheduledFlows?.filter((f) => f.status === "active").length ?? 0} active crons
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">Recent Tool Executions &amp; Latencies</h2>
            <span className="font-mono-label text-[10px] text-[#839a87]">
              {toolExecutions.length} recent
            </span>
          </div>
          <div className="mt-3 max-h-[280px] divide-y divide-[#223025] overflow-y-auto pr-2">
            {toolExecutions.length === 0 ? (
              <p className="py-4 text-xs text-[#7c9280]">No tool executions logged yet.</p>
            ) : (
              toolExecutions.map((tx) => (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                  <div>
                    <span className="font-mono-label font-bold text-white">{tx.toolName}</span>{" "}
                    <span className="text-[10px] text-[#8ea592]">({tx.risk})</span>
                  </div>
                  <div className="font-mono-label flex items-center gap-3 text-[10px]">
                    <span className="text-[#9eb6a0]">{tx.durationMs}ms</span>
                    <span
                      className={
                        tx.status === "failed" || tx.status === "denied"
                          ? "text-rose-300 uppercase"
                          : "text-[#c6f879] uppercase"
                      }
                    >
                      {tx.status}
                      {tx.errorCode ? ` (${tx.errorCode})` : ""}
                    </span>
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
