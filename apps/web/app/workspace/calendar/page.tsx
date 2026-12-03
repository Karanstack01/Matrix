"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  Clock,
  Edit3,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface CalReminder {
  method: "email" | "popup";
  minutes: number;
}

interface CalAttendee {
  email: string;
  displayName?: string;
  responseStatus?: string;
}

interface CalEvent {
  id: string;
  calendarId?: string;
  summary: string;
  start: string;
  end: string;
  status: string;
  hasDescription: boolean;
  description?: string;
  location?: string;
  attendeeCount: number;
  attendees?: CalAttendee[];
  reminders?: {
    useDefault: boolean;
    overrides: CalReminder[];
  };
}

interface CalListEntry {
  id: string;
  summary: string;
  primary: boolean;
  accessRole: string;
  timeZone: string;
}

type ReminderPreset = "default" | "10m_popup" | "30m_both" | "1h_popup_1d_email";

function remindersFromPreset(preset: ReminderPreset): CalReminder[] | undefined {
  switch (preset) {
    case "10m_popup":
      return [{ method: "popup", minutes: 10 }];
    case "30m_both":
      return [
        { method: "popup", minutes: 30 },
        { method: "email", minutes: 30 },
      ];
    case "1h_popup_1d_email":
      return [
        { method: "popup", minutes: 60 },
        { method: "email", minutes: 1440 },
      ];
    default:
      return undefined;
  }
}

function parseAttendeeEmails(raw: string): string[] | undefined {
  const list = raw
    .split(/[,\n;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

export default function CalendarWorkspacePage() {
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState("UTC");
  const [calendars, setCalendars] = useState<CalListEntry[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState("primary");
  const [searchQuery, setSearchQuery] = useState("");
  const [windowDays, setWindowDays] = useState(7);
  const [slotDuration, setSlotDuration] = useState(30);

  const [events, setEvents] = useState<CalEvent[]>([]);
  const [overlaps, setOverlaps] = useState<
    Array<{ firstSummary: string; secondSummary: string; overlapMinutes: number }>
  >([]);
  const [slots, setSlots] = useState<Array<{ start: string; end: string }>>([]);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  // Event composer / reschedule form state
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [startIso, setStartIso] = useState("");
  const [endIso, setEndIso] = useState("");
  const [location, setLocation] = useState("");
  const [attendeesText, setAttendeesText] = useState("");
  const [reminderPreset, setReminderPreset] = useState<ReminderPreset>("default");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCalendarList = useCallback(async () => {
    try {
      const res = await fetch("/api/tools/calendar?action=calendars");
      if (res.ok) {
        const d = (await res.json()) as { connected?: boolean; calendars?: CalListEntry[] };
        if (d.calendars) setCalendars(d.calendars);
      }
    } catch {
      // Optional scope calendarlist.readonly may not be granted yet; primary still works
    }
  }, []);

  const fetchCalendarData = useCallback(
    async (opts: { q: string; calendarId: string; days: number; duration: number }) => {
      setLoading(true);
      try {
        const now = new Date();
        const max = new Date(now.getTime() + opts.days * 86400 * 1000);
        const params = new URLSearchParams({
          timeMin: now.toISOString(),
          timeMax: max.toISOString(),
          calendarId: opts.calendarId,
          durationMinutes: String(opts.duration),
        });
        if (opts.q.trim()) params.set("q", opts.q.trim());

        const res = await fetch(`/api/tools/calendar?${params.toString()}`);
        const d = (await res.json()) as {
          connected?: boolean;
          accountEmail?: string;
          timeZone?: string;
          events?: CalEvent[];
          overlaps?: Array<{ firstSummary: string; secondSummary: string; overlapMinutes: number }>;
          availableSlots?: Array<{ start: string; end: string }>;
          message?: string;
          error?: { message?: string };
        };
        if (!res.ok) {
          setStatusMsg({
            text: d.error?.message || "Failed to load Google Calendar events.",
            tone: "error",
          });
          return;
        }
        setConnected(Boolean(d.connected));
        setAccountEmail(d.accountEmail ?? null);
        setTimeZone(d.timeZone ?? "UTC");
        setEvents(d.events ?? []);
        setOverlaps(d.overlaps ?? []);
        setSlots(d.availableSlots ?? []);
        if (!d.connected && d.message) {
          setStatusMsg({ text: d.message, tone: "ok" });
        } else if (d.connected) {
          loadCalendarList().catch(() => undefined);
        }
      } finally {
        setLoading(false);
      }
    },
    [loadCalendarList],
  );

  const loadCalendar = (overrides?: Partial<{ q: string; calendarId: string; days: number; duration: number }>) =>
    fetchCalendarData({
      q: overrides?.q ?? searchQuery,
      calendarId: overrides?.calendarId ?? selectedCalendarId,
      days: overrides?.days ?? windowDays,
      duration: overrides?.duration ?? slotDuration,
    });

  useEffect(() => {
    fetchCalendarData({ q: "", calendarId: "primary", days: 7, duration: 30 }).catch(() => undefined);
  }, [fetchCalendarData]);

  const resetFormToCreate = () => {
    setEditingEventId(null);
    setSummary("");
    setStartIso("");
    setEndIso("");
    setLocation("");
    setAttendeesText("");
    setReminderPreset("default");
    setDescription("");
  };

  const beginReschedule = (ev: CalEvent) => {
    setEditingEventId(ev.id);
    setSummary(ev.summary);
    setStartIso(ev.start);
    setEndIso(ev.end);
    setLocation(ev.location ?? "");
    setAttendeesText((ev.attendees ?? []).map((a) => a.email).join(", "));
    setDescription(ev.description ?? "");
    setStatusMsg({
      text: `Loaded "${ev.summary}" into Reschedule/Edit form. Submitting queues an approval preview.`,
      tone: "ok",
    });
  };

  const submitEventApproval = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const attendees = parseAttendeeEmails(attendeesText);
      const reminders = remindersFromPreset(reminderPreset);
      const isEdit = Boolean(editingEventId);

      const res = await fetch("/api/tools/calendar", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit ? { eventId: editingEventId } : {}),
          calendarId: selectedCalendarId,
          summary,
          startIso,
          endIso,
          timeZone,
          ...(location.trim() ? { location: location.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(attendees ? { attendees } : {}),
          ...(reminders ? { reminders } : {}),
        }),
      });
      const d = (await res.json()) as {
        status?: string;
        approval?: { id: string; previewTitle: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setStatusMsg({
          text: d.error?.message || "Failed to queue calendar approval preview.",
          tone: "error",
        });
        return;
      }
      resetFormToCreate();
      setStatusMsg({
        text: `Approval preview created (${d.approval?.id}). Confirm or reject under Tasks & Approvals before modifying Google Calendar.`,
        tone: "ok",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const requestCancelApproval = async (ev: CalEvent) => {
    setStatusMsg(null);
    const res = await fetch(
      `/api/tools/calendar?eventId=${encodeURIComponent(ev.id)}&calendarId=${encodeURIComponent(ev.calendarId || selectedCalendarId)}`,
      { method: "DELETE" },
    );
    const d = (await res.json()) as {
      approval?: { id: string };
      error?: { message?: string };
    };
    if (!res.ok) {
      setStatusMsg({
        text: d.error?.message || "Failed to queue meeting cancellation preview.",
        tone: "error",
      });
      return;
    }
    setStatusMsg({
      text: `Cancellation approval preview queued (${d.approval?.id}) for "${ev.summary}". Approve in Tasks & Approvals to cancel the event.`,
      tone: "ok",
    });
  };

  return (
    <WorkspaceShell
      title="Calendar Intelligence"
      subtitle="Multi-calendar inspection, event search, open slots, reminders & confirmation-gated create/reschedule/cancel"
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
                  ? "Reads & slot checks run with least-privilege scopes; creating, rescheduling, adding attendees, or cancelling requires explicit approval."
                  : "Connect Google OAuth under Integrations with calendar.events & calendar.calendarlist.readonly scopes to manage live schedules."}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {calendars.length > 0 && (
              <select
                value={selectedCalendarId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedCalendarId(nextId);
                  loadCalendar({ calendarId: nextId }).catch(() => undefined);
                }}
                aria-label="Select Calendar"
                className="rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 py-2 text-xs text-[#dbe9d9]"
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.summary} {c.primary ? "(Primary)" : ""}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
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
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-xs ${
              statusMsg.tone === "error"
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
            }`}
          >
            <span>{statusMsg.text}</span>
            {statusMsg.text.includes("Tasks & Approvals") && (
              <Link
                href="/workspace/tasks"
                className="rounded border border-[#c6f879]/50 px-2.5 py-1 text-[11px] font-bold text-[#c6f879] hover:bg-[#1e2d20]"
              >
                Review in Tasks &amp; Approvals →
              </Link>
            )}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-4">
            {/* Search & Availability Filter Bar */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#263629] bg-[#101812] p-4">
              <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 py-2">
                <Search size={14} className="text-[#788e7c]" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") loadCalendar({ q: searchQuery });
                  }}
                  placeholder="Search meetings (e.g. Ops Sync, client name)..."
                  className="w-full bg-transparent text-xs text-white outline-none"
                />
              </div>
              <select
                value={windowDays}
                onChange={(e) => {
                  const days = Number(e.target.value);
                  setWindowDays(days);
                  loadCalendar({ days }).catch(() => undefined);
                }}
                aria-label="Date range"
                className="rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 py-2 text-xs text-[#dbe9d9]"
              >
                <option value={7}>Next 7 days</option>
                <option value={14}>Next 14 days</option>
                <option value={30}>Next 30 days</option>
              </select>
              <select
                value={slotDuration}
                onChange={(e) => {
                  const dur = Number(e.target.value);
                  setSlotDuration(dur);
                  loadCalendar({ duration: dur }).catch(() => undefined);
                }}
                aria-label="Slot length"
                className="rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 py-2 text-xs text-[#dbe9d9]"
              >
                <option value={15}>15m slots</option>
                <option value={30}>30m slots</option>
                <option value={60}>60m slots</option>
              </select>
              <button
                type="button"
                onClick={() => loadCalendar({ q: searchQuery })}
                className="rounded-lg bg-[#1c291e] px-3 py-2 text-xs font-bold text-[#c6f879] hover:bg-[#253628]"
              >
                Search
              </button>
            </div>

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
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">
                  Upcoming {windowDays}-Day Events {searchQuery.trim() ? `(matching "${searchQuery.trim()}")` : ""}
                </h2>
                <span className="font-mono-label text-[10px] text-[#8ea592]">
                  {events.length} event{events.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-3 max-h-[380px] divide-y divide-[#223025] overflow-y-auto pr-1">
                {events.length === 0 ? (
                  <p className="py-6 text-xs text-[#7c9280]">
                    {connected
                      ? "No events match your current range or search query."
                      : "No connected calendar events to display."}
                  </p>
                ) : (
                  events.map((ev) => (
                    <div key={ev.id} className="space-y-2 py-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="font-bold text-[#edf5eb]">{ev.summary}</div>
                          <div className="font-mono-label text-[10px] text-[#839a87]">
                            {ev.start} → {ev.end}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#97ad9a]">
                            {ev.location && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin size={11} /> {ev.location}
                              </span>
                            )}
                            {ev.attendeeCount > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Users size={11} /> {ev.attendeeCount} attendee
                                {ev.attendeeCount === 1 ? "" : "s"}
                              </span>
                            )}
                            {ev.reminders && ev.reminders.overrides.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-[#c6f879]">
                                <Bell size={11} />
                                {ev.reminders.overrides
                                  .map((r) => `${r.minutes}m ${r.method}`)
                                  .join(", ")}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-label rounded bg-[#1a261c] px-2 py-0.5 text-[10px] text-[#c6f879]">
                            {ev.status}
                          </span>
                          <button
                            type="button"
                            onClick={() => beginReschedule(ev)}
                            title="Reschedule or edit event"
                            className="inline-flex items-center gap-1 rounded border border-[#2f4232] px-2 py-1 text-[10px] font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                          >
                            <Edit3 size={11} /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => requestCancelApproval(ev)}
                            title="Queue event cancellation approval"
                            className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-[10px] font-bold text-rose-300 hover:bg-rose-950/40"
                          >
                            <Trash2 size={11} /> Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {slots.length > 0 && (
              <div className="rounded-xl border border-[#263629] bg-[#101812] p-5">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#c6f879]">
                  <Clock size={14} /> Suggested Open Slots ({slotDuration} min)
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

          <form
            onSubmit={submitEventApproval}
            className="h-fit space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                {editingEventId ? (
                  <>
                    <Edit3 size={15} className="text-[#c6f879]" /> Reschedule / Edit Event
                  </>
                ) : (
                  <>
                    <Plus size={15} className="text-[#c6f879]" /> Queue Calendar Event
                  </>
                )}
              </h2>
              {editingEventId && (
                <button
                  type="button"
                  onClick={resetFormToCreate}
                  className="inline-flex items-center gap-1 rounded border border-[#2f4232] px-2 py-1 text-[10px] text-[#dbe9d9] hover:border-[#c6f879]"
                >
                  <X size={11} /> New Event
                </button>
              )}
            </div>
            <p className="text-[11px] text-[#8ea592]">
              {editingEventId
                ? `Editing event ID ${editingEventId}. Queues a preview in Tasks & Approvals before patching Google Calendar.`
                : "Creates a reviewable preview in Tasks & Approvals. Nothing is written to Google Calendar until approved."}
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
              placeholder="Start ISO (e.g. 2026-12-03T10:00:00Z)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              required
              value={endIso}
              onChange={(e) => setEndIso(e.target.value)}
              placeholder="End ISO (e.g. 2026-12-03T10:30:00Z)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location or Google Meet note (optional)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              value={attendeesText}
              onChange={(e) => setAttendeesText(e.target.value)}
              placeholder="Attendees (comma-separated emails)"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-[#9fb5a3]">
                Meeting Reminders
              </label>
              <select
                value={reminderPreset}
                onChange={(e) => setReminderPreset(e.target.value as ReminderPreset)}
                className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
              >
                <option value="default">Calendar default reminder</option>
                <option value="10m_popup">10 minutes before (popup)</option>
                <option value="30m_both">30 minutes before (popup + email)</option>
                <option value="1h_popup_1d_email">1 hour popup + 1 day email</option>
              </select>
            </div>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Meeting agenda (recommended)..."
              className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#c6f879] py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6] disabled:opacity-60"
            >
              {submitting
                ? "Queuing Preview..."
                : editingEventId
                  ? "Queue Reschedule / Update Preview"
                  : "Create Approval Preview"}
            </button>
          </form>
        </div>
      </div>
    </WorkspaceShell>
  );
}
