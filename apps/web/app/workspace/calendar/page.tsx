"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CalendarDays, Clock, Plus, RefreshCw } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface CalEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  status: string;
  hasDescription: boolean;
}

export default function CalendarWorkspacePage() {
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState("UTC");
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [overlaps, setOverlaps] = useState<Array<{ firstSummary: string; secondSummary: string; overlapMinutes: number }>>([]);
  const [slots, setSlots] = useState<Array<{ start: string; end: string }>>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [summary, setSummary] = useState("");
  const [startIso, setStartIso] = useState("");
  const [endIso, setEndIso] = useState("");
  const [description, setDescription] = useState("");

  const loadCalendar = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/tools/calendar");
      if (res.ok) {
        const d = (await res.json()) as {
          connected: boolean;
          accountEmail?: string;
          timeZone?: string;
          events?: CalEvent[];
          overlaps?: typeof overlaps;
          availableSlots?: typeof slots;
          message?: string;
        };
        setConnected(d.connected);
        setAccountEmail(d.accountEmail ?? null);
        setTimeZone(d.timeZone ?? "UTC");
        setEvents(d.events ?? []);
        setOverlaps(d.overlaps ?? []);
        setSlots(d.availableSlots ?? []);
        if (!d.connected && d.message) setStatusMsg(d.message);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCalendar().catch(() => undefined);
  }, []);

  const requestEventApproval = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const res = await fetch("/api/tools/calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        summary,
        startIso,
        endIso,
        timeZone,
        description: description || undefined,
      }),
    });
    const d = (await res.json()) as {
      status?: string;
      approval?: { id: string; previewTitle: string };
      error?: { message?: string };
    };
    if (!res.ok) {
      setStatusMsg(d.error?.message || "Failed to queue calendar preview.");
      return;
    }
    setSummary("");
    setDescription("");
    setStatusMsg(
      `Approval preview created (${d.approval?.id}). Confirm or reject under Tasks & Approvals before modifying your calendar.`,
    );
  };

  return (
    <WorkspaceShell
      title="Calendar Intelligence"
      subtitle="Authorized schedule audit, overlap detection, focus slots & confirmation-gated event creation"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
          <div className="flex items-center gap-3">
            <CalendarDays size={20} className="text-[#c6f879]" />
            <div>
              <div className="text-sm font-bold text-white">
                {connected
                  ? `Connected: ${accountEmail || "Google Calendar"} (${timeZone})`
                  : "Google Calendar Not Connected"}
              </div>
              <div className="text-xs text-[#8ea592]">
                {connected
                  ? "Read operations run with least-privilege scope; creating or editing events requires explicit approval."
                  : "Connect Google OAuth under Integrations to pull live events. Event creation still remains strictly gated."}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => loadCalendar()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4232] px-3 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
            {!connected && (
              <Link
                href="/workspace/integrations"
                className="rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]"
              >
                Connect Google OAuth
              </Link>
            )}
          </div>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-[#354b38] bg-[#131d15] px-4 py-3 text-xs text-[#c6f879]">
            {statusMsg}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-4">
            {overlaps.length > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                  <AlertTriangle size={14} /> Detected Schedule Overlaps
                </div>
                <ul className="mt-2 space-y-1 text-xs text-amber-100">
                  {overlaps.map((o, idx) => (
                    <li key={idx}>
                      {o.firstSummary} overlaps with {o.secondSummary} ({o.overlapMinutes} mins)
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
              <h2 className="text-sm font-bold text-white">Upcoming 7-Day Events</h2>
              <div className="mt-3 max-h-[360px] divide-y divide-[#223025] overflow-y-auto pr-1">
                {events.length === 0 ? (
                  <p className="py-6 text-xs text-[#7c9280]">
                    {connected ? "No events scheduled in the next 7 days." : "No connected calendar events to display."}
                  </p>
                ) : (
                  events.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                      <div>
                        <div className="font-bold text-[#edf5eb]">{ev.summary}</div>
                        <div className="font-mono-label text-[10px] text-[#839a87]">
                          {ev.start} → {ev.end}
                        </div>
                      </div>
                      <span className="font-mono-label rounded bg-[#1a261c] px-2 py-0.5 text-[10px] text-[#c6f879]">
                        {ev.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {slots.length > 0 && (
              <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#c6f879]">
                  <Clock size={14} /> Suggested Open Slots (30 min)
                </h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {slots.map((s) => (
                    <button
                      key={s.start}
                      type="button"
                      onClick={() => {
                        setStartIso(s.start);
                        setEndIso(s.end);
                      }}
                      className="rounded-lg border border-[#2b3c2e] bg-[#131d15] p-2.5 text-left font-mono-label text-[11px] text-[#dbe9d9] hover:border-[#c6f879]"
                    >
                      {s.start} → {s.end}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <form onSubmit={requestEventApproval} className="h-fit space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5">
            <h2 className="flex items-center gap-2 text-sm font-bold text-white">
              <Plus size={15} className="text-[#c6f879]" /> Queue Calendar Event (Approval Gated)
            </h2>
            <p className="text-[11px] text-[#8ea592]">
              Creates a reviewable preview in Tasks &amp; Approvals. Nothing is written to Google Calendar until approved.
            </p>
            <input
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Event title (e.g. Q4 Ops Sync)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              required
              value={startIso}
              onChange={(e) => setStartIso(e.target.value)}
              placeholder="Start ISO (e.g. 2026-12-02T10:00:00Z)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              required
              value={endIso}
              onChange={(e) => setEndIso(e.target.value)}
              placeholder="End ISO (e.g. 2026-12-02T10:30:00Z)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Meeting agenda (recommended)..."
              className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-[#c6f879] py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
            >
              Create Approval Preview
            </button>
          </form>
        </div>
      </div>
    </WorkspaceShell>
  );
}
