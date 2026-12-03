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

export default function AdminObservabilityPage() {
  const [totals, setTotals] = useState<UsageTotals | null>(null);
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
          };
          setAuditLogs(a.auditLogs ?? []);
          setEvaluations(a.evaluations ?? []);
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
      </div>
    </WorkspaceShell>
  );
}
