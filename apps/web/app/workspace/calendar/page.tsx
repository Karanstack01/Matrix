"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Edit3,
  ExternalLink,
  LayoutGrid,
  List,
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
  htmlLink?: string;
  recurring?: boolean;
}

interface CalListEntry {
  id: string;
  summary: string;
  primary: boolean;
  accessRole: string;
  timeZone: string;
}

interface CalOverlap {
  firstEventId?: string;
  firstSummary: string;
  secondEventId?: string;
  secondSummary: string;
  overlapMinutes: number;
}

type ViewMode = "month" | "week" | "schedule";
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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalTimeInput(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseEventDateKey(raw: string): string {
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw.slice(0, 10) : toLocalDateKey(parsed);
}

function formatEventTime(raw: string): string {
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "All day";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatEventDateTimeFull(startRaw: string, endRaw: string): string {
  const isAllDay = /^\d{4}-\d{2}-\d{2}$/.test(startRaw);
  if (isAllDay) {
    const startD = new Date(`${startRaw}T00:00:00`);
    const label = Number.isNaN(startD.getTime())
      ? startRaw
      : startD.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    return `${label} (All day)`;
  }
  const s = new Date(startRaw);
  const e = new Date(endRaw);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
    return `${startRaw} → ${endRaw}`;
  }
  const datePart = s.toLocaleDateString([], {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const startTime = s.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const endTime = e.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const mins = Math.max(0, Math.round((e.getTime() - s.getTime()) / 60000));
  const durLabel =
    mins >= 60
      ? mins % 60 === 0
        ? `${mins / 60}h`
        : `${Math.floor(mins / 60)}h ${mins % 60}m`
      : `${mins}m`;
  return `${datePart} · ${startTime} – ${endTime} (${durLabel})`;
}

function cleanDescriptionText(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function startOfWeekSunday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function computeVisibleRange(cursor: Date, view: ViewMode, windowDays: number): {
  timeMin: Date;
  timeMax: Date;
  gridDays: Date[];
} {
  if (view === "month") {
    const firstOfMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const gridStart = startOfWeekSunday(firstOfMonth);
    const days: Date[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      days.push(d);
    }
    const gridEnd = new Date(gridStart);
    gridEnd.setDate(gridStart.getDate() + 42);
    return { timeMin: gridStart, timeMax: gridEnd, gridDays: days };
  }

  if (view === "week") {
    const weekStart = startOfWeekSunday(cursor);
    const days: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + i);
      days.push(d);
    }
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    return { timeMin: weekStart, timeMax: weekEnd, gridDays: days };
  }

  const now = new Date();
  const min = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const max = new Date(min.getTime() + windowDays * 86400 * 1000);
  return { timeMin: min, timeMax: max, gridDays: [] };
}

function attendeeStatusStyle(status?: string): string {
  switch (status) {
    case "accepted":
      return "bg-[#192c1b] text-[#c6f879] border-[#325135]";
    case "declined":
      return "bg-rose-950/40 text-rose-300 border-rose-500/40";
    case "tentative":
      return "bg-amber-950/40 text-amber-300 border-amber-500/40";
    default:
      return "bg-[#141f16] text-[#9eb6a0] border-[#2c3d2f]";
  }
}

export default function CalendarWorkspacePage() {
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState("UTC");
  const [calendars, setCalendars] = useState<CalListEntry[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState("primary");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("month");
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date());
  const [windowDays, setWindowDays] = useState(7);
  const [slotDuration, setSlotDuration] = useState(30);

  const [events, setEvents] = useState<CalEvent[]>([]);
  const [overlaps, setOverlaps] = useState<CalOverlap[]>([]);
  const [showOverlapsDrawer, setShowOverlapsDrawer] = useState(false);
  const [slots, setSlots] = useState<Array<{ start: string; end: string }>>([]);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  // Event reader modal state
  const [selectedEvent, setSelectedEvent] = useState<CalEvent | null>(null);
  const [dayOverflowModal, setDayOverflowModal] = useState<{
    dateKey: string;
    label: string;
    dayEvents: CalEvent[];
  } | null>(null);

  // Event composer / reschedule modal state (proper Date + Time controls, no manual ISO required!)
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [startDate, setStartDate] = useState(() => toLocalDateKey(new Date()));
  const [startTime, setStartTime] = useState("10:00");
  const [endDate, setEndDate] = useState(() => toLocalDateKey(new Date()));
  const [endTime, setEndTime] = useState("10:30");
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
    async (opts: {
      q: string;
      calendarId: string;
      days: number;
      duration: number;
      cursor: Date;
      mode: ViewMode;
    }) => {
      setLoading(true);
      try {
        const { timeMin, timeMax } = computeVisibleRange(opts.cursor, opts.mode, opts.days);
        const params = new URLSearchParams({
          timeMin: timeMin.toISOString(),
          timeMax: timeMax.toISOString(),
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
          overlaps?: CalOverlap[];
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
      } catch {
        setStatusMsg({ text: "Network error while loading calendar.", tone: "error" });
      } finally {
        setLoading(false);
      }
    },
    [loadCalendarList],
  );

  const loadCalendar = (
    overrides?: Partial<{
      q: string;
      calendarId: string;
      days: number;
      duration: number;
      cursor: Date;
      mode: ViewMode;
    }>,
  ) =>
    fetchCalendarData({
      q: overrides?.q ?? searchQuery,
      calendarId: overrides?.calendarId ?? selectedCalendarId,
      days: overrides?.days ?? windowDays,
      duration: overrides?.duration ?? slotDuration,
      cursor: overrides?.cursor ?? cursorDate,
      mode: overrides?.mode ?? viewMode,
    });

  useEffect(() => {
    fetchCalendarData({
      q: "",
      calendarId: "primary",
      days: 7,
      duration: 30,
      cursor: new Date(),
      mode: "month",
    }).catch(() => undefined);
  }, [fetchCalendarData]);

  const applyDurationMinutes = (mins: number) => {
    const startDt = new Date(`${startDate}T${startTime || "10:00"}`);
    if (Number.isNaN(startDt.getTime())) return;
    const endDt = new Date(startDt.getTime() + mins * 60000);
    setEndDate(toLocalDateKey(endDt));
    setEndTime(toLocalTimeInput(endDt));
  };

  const openCreateModal = (opts?: { dateKey?: string; startIso?: string; endIso?: string }) => {
    setEditingEventId(null);
    setSummary("");
    setLocation("");
    setAttendeesText("");
    setReminderPreset("default");
    setDescription("");
    setAllDay(false);

    if (opts?.startIso && opts?.endIso) {
      const s = new Date(opts.startIso);
      const e = new Date(opts.endIso);
      if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime())) {
        setStartDate(toLocalDateKey(s));
        setStartTime(toLocalTimeInput(s));
        setEndDate(toLocalDateKey(e));
        setEndTime(toLocalTimeInput(e));
      }
    } else {
      const key = opts?.dateKey || toLocalDateKey(new Date());
      setStartDate(key);
      setEndDate(key);
      setStartTime("10:00");
      setEndTime("10:30");
    }
    setComposerOpen(true);
  };

  const beginReschedule = (ev: CalEvent) => {
    setSelectedEvent(null);
    setDayOverflowModal(null);
    setEditingEventId(ev.id);
    if (ev.calendarId) setSelectedCalendarId(ev.calendarId);
    setSummary(ev.summary);

    const isAllDay = /^\d{4}-\d{2}-\d{2}$/.test(ev.start);
    setAllDay(isAllDay);
    if (isAllDay) {
      setStartDate(ev.start);
      setEndDate(ev.end || ev.start);
      setStartTime("09:00");
      setEndTime("10:00");
    } else {
      const s = new Date(ev.start);
      const e = new Date(ev.end);
      setStartDate(Number.isNaN(s.getTime()) ? toLocalDateKey(new Date()) : toLocalDateKey(s));
      setStartTime(Number.isNaN(s.getTime()) ? "09:00" : toLocalTimeInput(s));
      setEndDate(Number.isNaN(e.getTime()) ? toLocalDateKey(new Date()) : toLocalDateKey(e));
      setEndTime(Number.isNaN(e.getTime()) ? "10:00" : toLocalTimeInput(e));
    }

    setLocation(ev.location ?? "");
    setAttendeesText((ev.attendees ?? []).map((a) => a.email).join(", "));
    const ovs = ev.reminders?.overrides ?? [];
    if (ovs.length === 1 && ovs[0]?.method === "popup" && ovs[0]?.minutes === 10) {
      setReminderPreset("10m_popup");
    } else if (ovs.length === 2 && ovs.some((o) => o.minutes === 30)) {
      setReminderPreset("30m_both");
    } else if (ovs.some((o) => o.minutes === 1440)) {
      setReminderPreset("1h_popup_1d_email");
    } else {
      setReminderPreset("default");
    }
    setDescription(cleanDescriptionText(ev.description));
    setComposerOpen(true);
  };

  const submitEventApproval = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const startDt = allDay
        ? new Date(`${startDate}T00:00:00`)
        : new Date(`${startDate}T${startTime || "09:00"}`);
      const endDt = allDay
        ? new Date(`${endDate || startDate}T23:59:00`)
        : new Date(`${endDate || startDate}T${endTime || "10:00"}`);

      if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) {
        setStatusMsg({ text: "Please select valid start and end date/time values.", tone: "error" });
        return;
      }
      if (endDt.getTime() <= startDt.getTime()) {
        setStatusMsg({ text: "End time must be after start time.", tone: "error" });
        return;
      }

      const attendees = parseAttendeeEmails(attendeesText);
      const reminders = remindersFromPreset(reminderPreset);
      const isEdit = Boolean(editingEventId);

      const res = await fetch("/api/tools/calendar", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit ? { eventId: editingEventId } : {}),
          calendarId: selectedCalendarId,
          summary: summary.trim(),
          startIso: startDt.toISOString(),
          endIso: endDt.toISOString(),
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
      setComposerOpen(false);
      setEditingEventId(null);
      setStatusMsg({
        text: `Approval preview created (${d.approval?.id}). Confirm or reject under Tasks & Approvals before modifying Google Calendar.`,
        tone: "ok",
      });
    } catch {
      setStatusMsg({ text: "Network error submitting calendar event preview.", tone: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const requestCancelApproval = async (ev: CalEvent) => {
    setStatusMsg(null);
    try {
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
      setSelectedEvent(null);
      setStatusMsg({
        text: `Cancellation approval preview queued (${d.approval?.id}) for "${ev.summary}". Approve in Tasks & Approvals to cancel the event.`,
        tone: "ok",
      });
    } catch {
      setStatusMsg({
        text: "Network error while queuing meeting cancellation preview.",
        tone: "error",
      });
    }
  };

  const navigatePeriod = (dir: -1 | 0 | 1) => {
    let next: Date;
    if (dir === 0) {
      next = new Date();
    } else if (viewMode === "month") {
      next = new Date(cursorDate.getFullYear(), cursorDate.getMonth() + dir, 1);
    } else if (viewMode === "week") {
      next = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate() + dir * 7);
    } else {
      next = new Date();
    }
    setCursorDate(next);
    loadCalendar({ cursor: next }).catch(() => undefined);
  };

  const switchViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    loadCalendar({ mode }).catch(() => undefined);
  };

  const { gridDays } = useMemo(
    () => computeVisibleRange(cursorDate, viewMode, windowDays),
    [cursorDate, viewMode, windowDays],
  );

  const overlappingIds = useMemo(() => {
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const o of overlaps) {
      if (o.firstEventId) ids.add(o.firstEventId);
      if (o.secondEventId) ids.add(o.secondEventId);
      names.add(o.firstSummary);
      names.add(o.secondSummary);
    }
    return { ids, names };
  }, [overlaps]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalEvent[]>();
    for (const ev of events) {
      const key = parseEventDateKey(ev.start);
      if (!key) continue;
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort((a, b) => a.start.localeCompare(b.start));
      map.set(k, list);
    }
    return map;
  }, [events]);

  const groupedScheduleDays = useMemo(() => {
    return Array.from(eventsByDay.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [eventsByDay]);

  const todayKey = toLocalDateKey(new Date());
  const periodTitle =
    viewMode === "week" && gridDays.length >= 7
      ? `${gridDays[0]!.toLocaleDateString([], { month: "short", day: "numeric" })} – ${gridDays[6]!.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`
      : cursorDate.toLocaleDateString([], { month: "long", year: "numeric" });

  return (
    <WorkspaceShell
      title="Calendar Intelligence"
      subtitle="Interactive Month, Week & Schedule views with open slots & confirmation-gated event management"
    >
      <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
        {/* Top Calendar Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#263629] bg-[#101812] p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays size={18} className="text-[#c6f879]" />
              <span className="text-sm font-bold text-white">
                {connected ? accountEmail || "Google Calendar" : "Calendar Not Connected"}
              </span>
              {connected && (
                <span className="font-mono-label rounded border border-[#2c3d2f] bg-[#141f16] px-2 py-0.5 text-[10px] text-[#9eb6a0]">
                  {timeZone}
                </span>
              )}
            </div>

            {calendars.length > 0 && (
              <select
                value={selectedCalendarId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedCalendarId(nextId);
                  loadCalendar({ calendarId: nextId }).catch(() => undefined);
                }}
                aria-label="Select Calendar"
                className="h-8 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-[#dbe9d9]"
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.summary} {c.primary ? "(Primary)" : ""}
                  </option>
                ))}
              </select>
            )}

            {overlaps.length > 0 && (
              <button
                type="button"
                onClick={() => setShowOverlapsDrawer((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-2.5 text-xs font-bold text-amber-300 hover:border-amber-400"
              >
                <AlertTriangle size={13} />
                {overlaps.length} overlap{overlaps.length === 1 ? "" : "s"}
                {showOverlapsDrawer ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!connected ? (
              <Link
                href="/workspace/integrations"
                className="rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]"
              >
                Connect Google OAuth
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
              >
                <Plus size={14} /> New Event
              </button>
            )}
          </div>
        </div>

        {/* Status Banner */}
        {statusMsg && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-xs ${
              statusMsg.tone === "error"
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
            }`}
          >
            <span>{statusMsg.text}</span>
            <div className="flex items-center gap-2">
              {statusMsg.text.includes("Tasks & Approvals") && (
                <Link
                  href="/workspace/tasks"
                  className="rounded border border-[#c6f879]/50 px-2.5 py-1 text-[11px] font-bold text-[#c6f879] hover:bg-[#1e2d20]"
                >
                  Review in Tasks &amp; Approvals →
                </Link>
              )}
              <button
                type="button"
                onClick={() => setStatusMsg(null)}
                className="rounded p-0.5 text-[#8ea592] hover:text-white"
                aria-label="Dismiss message"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Overlaps Drawer (Compact instead of blocking entire screen) */}
        {showOverlapsDrawer && overlaps.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-[#101812] p-4">
            <div className="flex items-center justify-between gap-2 pb-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                <AlertTriangle size={14} /> Detected Schedule Overlaps ({overlaps.length})
              </div>
              <button
                type="button"
                onClick={() => setShowOverlapsDrawer(false)}
                className="text-xs text-[#8ea592] hover:text-white"
              >
                Close
              </button>
            </div>
            <div className="grid max-h-48 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {overlaps.map((o, idx) => (
                <div
                  key={`${o.firstSummary}-${o.secondSummary}-${idx}`}
                  className="rounded-lg border border-amber-500/20 bg-[#0a0f0b] p-2.5 text-[11px]"
                >
                  <div className="font-semibold text-white">
                    {o.firstSummary}
                  </div>
                  <div className="text-[#8ea592]">
                    overlaps with <span className="text-[#dbe9d9]">{o.secondSummary}</span>
                  </div>
                  <div className="font-mono-label mt-1 text-[10px] text-amber-300">
                    {o.overlapMinutes} min conflict
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Calendar Controls: Period Nav, View Switcher, Search & Slots */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#263629] bg-[#101812] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {viewMode !== "schedule" && (
              <div className="inline-flex items-center rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-0.5">
                <button
                  type="button"
                  onClick={() => navigatePeriod(-1)}
                  className="rounded-md p-1.5 text-[#dbe9d9] hover:bg-[#162118]"
                  title="Previous period"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => navigatePeriod(0)}
                  className="rounded-md px-2.5 py-1 text-xs font-bold text-[#c6f879] hover:bg-[#162118]"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => navigatePeriod(1)}
                  className="rounded-md p-1.5 text-[#dbe9d9] hover:bg-[#162118]"
                  title="Next period"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            )}

            <h2 className="px-1 text-base font-extrabold tracking-tight text-white">
              {viewMode === "schedule" ? `Next ${windowDays} Days Agenda` : periodTitle}
            </h2>

            <div className="inline-flex items-center rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-0.5 text-xs">
              {(
                [
                  { id: "month", label: "Month", icon: LayoutGrid },
                  { id: "week", label: "Week", icon: CalendarDays },
                  { id: "schedule", label: "Schedule", icon: List },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => switchViewMode(id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
                    viewMode === id
                      ? "bg-[#213123] text-[#c6f879]"
                      : "text-[#8ea592] hover:text-white"
                  }`}
                >
                  <Icon size={12} /> {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5">
              <Search size={13} className="text-[#788e7c]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") loadCalendar().catch(() => undefined);
                }}
                placeholder="Search events..."
                className="w-36 bg-transparent text-xs text-white outline-none sm:w-44"
              />
            </div>

            {viewMode === "schedule" && (
              <select
                value={windowDays}
                onChange={(e) => {
                  const nextDays = Number(e.target.value);
                  setWindowDays(nextDays);
                  loadCalendar({ days: nextDays }).catch(() => undefined);
                }}
                className="h-8 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-[#dbe9d9]"
              >
                <option value={2}>Next 48 hours</option>
                <option value={7}>Next 7 days</option>
                <option value={14}>Next 14 days</option>
                <option value={30}>Next 30 days</option>
              </select>
            )}

            <select
              value={slotDuration}
              onChange={(e) => {
                const nextDur = Number(e.target.value);
                setSlotDuration(nextDur);
                loadCalendar({ duration: nextDur }).catch(() => undefined);
              }}
              aria-label="Open slot duration"
              className="h-8 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-[#dbe9d9]"
            >
              <option value={15}>15m slots</option>
              <option value={30}>30m slots</option>
              <option value={60}>60m slots</option>
            </select>

            <button
              type="button"
              onClick={() => loadCalendar().catch(() => undefined)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2f4232] bg-[#141f16] px-3 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
            >
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Sync
            </button>
          </div>
        </div>

        {/* Main Calendar Canvas */}
        {viewMode === "month" && (
          <div className="overflow-hidden rounded-xl border border-[#263629] bg-[#101812]">
            <div className="grid grid-cols-7 border-b border-[#223025] bg-[#0c120d]">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dayName) => (
                <div
                  key={dayName}
                  className="font-mono-label border-r border-[#223025] py-2 text-center text-[11px] font-bold uppercase text-[#8ea592] last:border-r-0"
                >
                  {dayName}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {gridDays.map((dayObj) => {
                const key = toLocalDateKey(dayObj);
                const inMonth = dayObj.getMonth() === cursorDate.getMonth();
                const isToday = key === todayKey;
                const dayEvents = eventsByDay.get(key) ?? [];
                const visibleSlice = dayEvents.slice(0, 3);
                const hiddenCount = dayEvents.length - visibleSlice.length;

                return (
                  <div
                    key={key}
                    className={`group flex min-h-[118px] flex-col border-b border-r border-[#223025] p-1.5 transition last:border-r-0 ${
                      inMonth ? "bg-[#101812]" : "bg-[#0a0f0b]/70 opacity-65"
                    } hover:bg-[#131d15]`}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span
                        className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold ${
                          isToday
                            ? "bg-[#c6f879] text-[#0b140a]"
                            : inMonth
                              ? "text-white"
                              : "text-[#788e7c]"
                        }`}
                      >
                        {dayObj.getDate()}
                      </span>
                      {connected && (
                        <button
                          type="button"
                          onClick={() => openCreateModal({ dateKey: key })}
                          title={`New event on ${key}`}
                          className="rounded p-1 text-[#788e7c] opacity-0 transition hover:bg-[#1e2d20] hover:text-[#c6f879] group-hover:opacity-100"
                        >
                          <Plus size={12} />
                        </button>
                      )}
                    </div>

                    <div className="space-y-1">
                      {visibleSlice.map((ev) => {
                        const hasOverlap =
                          overlappingIds.ids.has(ev.id) || overlappingIds.names.has(ev.summary);
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => setSelectedEvent(ev)}
                            className={`flex w-full items-center gap-1 truncate rounded px-1.5 py-1 text-left text-[11px] font-medium transition ${
                              hasOverlap
                                ? "border border-amber-500/40 bg-amber-950/35 text-amber-200 hover:border-amber-400"
                                : "border border-[#2c3d2f] bg-[#162118] text-[#edf5eb] hover:border-[#c6f879]"
                            }`}
                          >
                            <span className="font-mono-label shrink-0 text-[9px] text-[#c6f879]">
                              {formatEventTime(ev.start)}
                            </span>
                            <span className="truncate">{ev.summary}</span>
                          </button>
                        );
                      })}
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDayOverflowModal({
                              dateKey: key,
                              label: dayObj.toLocaleDateString([], {
                                weekday: "long",
                                month: "long",
                                day: "numeric",
                                year: "numeric",
                              }),
                              dayEvents,
                            })
                          }
                          className="w-full rounded px-1.5 py-0.5 text-left text-[10px] font-bold text-[#c6f879] hover:bg-[#1e2d20]"
                        >
                          +{hiddenCount} more event{hiddenCount === 1 ? "" : "s"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {viewMode === "week" && (
          <div className="grid gap-3 md:grid-cols-7">
            {gridDays.map((dayObj) => {
              const key = toLocalDateKey(dayObj);
              const isToday = key === todayKey;
              const dayEvents = eventsByDay.get(key) ?? [];
              return (
                <div
                  key={key}
                  className={`flex min-h-[400px] flex-col rounded-xl border p-3 ${
                    isToday
                      ? "border-[#c6f879] bg-[#131d15]"
                      : "border-[#263629] bg-[#101812]"
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between border-b border-[#223025] pb-2">
                    <div>
                      <div className="font-mono-label text-[10px] uppercase text-[#8ea592]">
                        {dayObj.toLocaleDateString([], { weekday: "short" })}
                      </div>
                      <div className={`text-lg font-extrabold ${isToday ? "text-[#c6f879]" : "text-white"}`}>
                        {dayObj.getDate()}
                      </div>
                    </div>
                    {connected && (
                      <button
                        type="button"
                        onClick={() => openCreateModal({ dateKey: key })}
                        className="rounded-lg border border-[#2c3d2f] bg-[#141f16] p-1.5 text-[#c6f879] hover:border-[#c6f879]"
                        title={`Add event on ${key}`}
                      >
                        <Plus size={13} />
                      </button>
                    )}
                  </div>

                  <div className="flex-1 space-y-2 overflow-y-auto">
                    {dayEvents.length === 0 ? (
                      <p className="pt-8 text-center text-[11px] text-[#788e7c]">Free day</p>
                    ) : (
                      dayEvents.map((ev) => {
                        const hasOverlap =
                          overlappingIds.ids.has(ev.id) || overlappingIds.names.has(ev.summary);
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => setSelectedEvent(ev)}
                            className={`w-full space-y-1 rounded-lg border p-2.5 text-left transition ${
                              hasOverlap
                                ? "border-amber-500/40 bg-amber-950/30 hover:border-amber-400"
                                : "border-[#2c3d2f] bg-[#0c120d] hover:border-[#c6f879]"
                            }`}
                          >
                            <div className="font-mono-label text-[10px] font-bold text-[#c6f879]">
                              {formatEventTime(ev.start)}
                              {ev.end && !/^\d{4}-\d{2}-\d{2}$/.test(ev.end)
                                ? ` – ${formatEventTime(ev.end)}`
                                : ""}
                            </div>
                            <div className="line-clamp-2 text-xs font-bold text-white">
                              {ev.summary}
                            </div>
                            {ev.location && (
                              <div className="flex items-center gap-1 truncate text-[10px] text-[#8ea592]">
                                <MapPin size={10} /> {ev.location}
                              </div>
                            )}
                            {ev.attendeeCount > 0 && (
                              <div className="flex items-center gap-1 text-[10px] text-[#8ea592]">
                                <Users size={10} /> {ev.attendeeCount}
                              </div>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {viewMode === "schedule" && (
          <div className="grid gap-5 lg:grid-cols-[1.5fr_0.9fr]">
            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
              <div className="flex items-center justify-between border-b border-[#223025] pb-3">
                <h3 className="text-sm font-bold text-white">Chronological Schedule</h3>
                <span className="font-mono-label text-[11px] text-[#8ea592]">
                  {events.length} event{events.length === 1 ? "" : "s"}
                </span>
              </div>

              {groupedScheduleDays.length === 0 ? (
                <p className="py-12 text-center text-xs text-[#7c9280]">
                  {connected
                    ? "No events match your current range or search query."
                    : "Connect Google Calendar to inspect live events."}
                </p>
              ) : (
                <div className="space-y-5">
                  {groupedScheduleDays.map(([dateKey, dayEvents]) => {
                    const d = new Date(`${dateKey}T12:00:00`);
                    const dayHeading = Number.isNaN(d.getTime())
                      ? dateKey
                      : d.toLocaleDateString([], {
                          weekday: "long",
                          month: "short",
                          day: "numeric",
                        });
                    return (
                      <div key={dateKey} className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-mono-label text-xs font-bold uppercase text-[#c6f879]">
                            {dayHeading} {dateKey === todayKey ? "· TODAY" : ""}
                          </span>
                          <span className="text-[11px] text-[#8ea592]">
                            {dayEvents.length} item{dayEvents.length === 1 ? "" : "s"}
                          </span>
                        </div>
                        <div className="divide-y divide-[#223025] rounded-xl border border-[#263629] bg-[#0c120d]">
                          {dayEvents.map((ev) => (
                            <div
                              key={ev.id}
                              className="flex flex-wrap items-center justify-between gap-3 p-3.5 transition hover:bg-[#141f16]"
                            >
                              <button
                                type="button"
                                onClick={() => setSelectedEvent(ev)}
                                className="min-w-0 flex-1 space-y-1 text-left"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono-label rounded bg-[#162118] px-2 py-0.5 text-[10px] font-bold text-[#c6f879]">
                                    {formatEventTime(ev.start)}
                                    {ev.end && !/^\d{4}-\d{2}-\d{2}$/.test(ev.end)
                                      ? ` – ${formatEventTime(ev.end)}`
                                      : ""}
                                  </span>
                                  <span className="text-xs font-bold text-white">{ev.summary}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8ea592]">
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
                              </button>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => beginReschedule(ev)}
                                  className="inline-flex items-center gap-1 rounded border border-[#2f4232] px-2.5 py-1 text-[11px] font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                                >
                                  <Edit3 size={11} /> Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestCancelApproval(ev)}
                                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2.5 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-950/40"
                                >
                                  <Trash2 size={11} /> Cancel
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Suggested Open Slots Card */}
            <div className="h-fit space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#c6f879]">
                <Clock size={15} /> Open Focus Slots ({slotDuration} min)
              </h3>
              <p className="text-xs text-[#8ea592]">
                Click any open window below to schedule a new meeting without conflicts.
              </p>
              {slots.length === 0 ? (
                <p className="py-6 text-xs text-[#788e7c]">No open focus windows detected in range.</p>
              ) : (
                <div className="space-y-2">
                  {slots.map((s) => {
                    const sd = new Date(s.start);
                    const ed = new Date(s.end);
                    return (
                      <button
                        key={s.start}
                        type="button"
                        onClick={() => openCreateModal({ startIso: s.start, endIso: s.end })}
                        className="flex w-full items-center justify-between rounded-lg border border-[#2b3c2e] bg-[#0c120d] px-3 py-2.5 text-left transition hover:border-[#c6f879] hover:bg-[#141f16]"
                      >
                        <div>
                          <div className="text-xs font-bold text-white">
                            {sd.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}
                          </div>
                          <div className="font-mono-label text-[11px] text-[#c6f879]">
                            {sd.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} –{" "}
                            {ed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                          </div>
                        </div>
                        <span className="rounded bg-[#1e2d20] px-2 py-1 text-[10px] font-bold text-[#c6f879]">
                          Book +
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Quick Open Focus Bar when in Month or Week view */}
        {viewMode !== "schedule" && slots.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#263629] bg-[#101812] px-4 py-3">
            <span className="font-mono-label flex items-center gap-1.5 text-[11px] font-bold text-[#c6f879]">
              <Clock size={13} /> QUICK OPEN SLOTS ({slotDuration}M):
            </span>
            {slots.slice(0, 4).map((s) => {
              const sd = new Date(s.start);
              return (
                <button
                  key={s.start}
                  type="button"
                  onClick={() => openCreateModal({ startIso: s.start, endIso: s.end })}
                  className="rounded-lg border border-[#2c3d2f] bg-[#141f16] px-2.5 py-1 text-xs font-medium text-[#dbe9d9] hover:border-[#c6f879]"
                >
                  {sd.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ·{" "}
                  {sd.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Day Overflow List Modal (+N more events on busy calendar days) */}
      {dayOverflowModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setDayOverflowModal(null)}
        >
          <div
            className="w-full max-w-md space-y-3 rounded-2xl border border-[#2c3d2f] bg-[#101812] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#223025] pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">{dayOverflowModal.label}</h3>
                <p className="text-xs text-[#8ea592]">
                  {dayOverflowModal.dayEvents.length} scheduled events
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDayOverflowModal(null)}
                className="rounded-lg p-1 text-[#8ea592] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {dayOverflowModal.dayEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    setDayOverflowModal(null);
                    setSelectedEvent(ev);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#263629] bg-[#0c120d] p-3 text-left hover:border-[#c6f879]"
                >
                  <div className="min-w-0">
                    <div className="font-mono-label text-[10px] font-bold text-[#c6f879]">
                      {formatEventTime(ev.start)}
                    </div>
                    <div className="truncate text-xs font-bold text-white">{ev.summary}</div>
                  </div>
                  <ChevronRight size={14} className="shrink-0 text-[#8ea592]" />
                </button>
              ))}
            </div>
            {connected && (
              <button
                type="button"
                onClick={() => {
                  const dk = dayOverflowModal.dateKey;
                  setDayOverflowModal(null);
                  openCreateModal({ dateKey: dk });
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#c6f879] py-2 text-xs font-extrabold text-[#0b140a]"
              >
                <Plus size={13} /> Add Event to This Day
              </button>
            )}
          </div>
        </div>
      )}

      {/* Event Detail Reader Modal (Formatted Opening UI) */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="w-full max-w-xl space-y-4 rounded-2xl border border-[#2c3d2f] bg-[#101812] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#223025] pb-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-label rounded border border-[#2c3d2f] bg-[#162118] px-2 py-0.5 text-[10px] uppercase text-[#c6f879]">
                    {selectedEvent.status}
                  </span>
                  {selectedEvent.recurring && (
                    <span className="font-mono-label rounded bg-[#141f16] px-2 py-0.5 text-[10px] text-[#9eb6a0]">
                      Recurring
                    </span>
                  )}
                </div>
                <h2 className="text-lg font-extrabold text-white">{selectedEvent.summary}</h2>
                <div className="flex items-center gap-2 text-xs text-[#c6f879]">
                  <Clock size={14} />
                  <span>{formatEventDateTimeFull(selectedEvent.start, selectedEvent.end)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="rounded-lg p-1.5 text-[#8ea592] hover:bg-[#162118] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {selectedEvent.location && (
                <div className="flex items-start gap-2.5 rounded-lg border border-[#223025] bg-[#0c120d] p-3">
                  <MapPin size={15} className="mt-0.5 shrink-0 text-[#c6f879]" />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono-label text-[10px] uppercase text-[#8ea592]">
                      Location / Meeting Link
                    </div>
                    {/^https?:\/\//i.test(selectedEvent.location.trim()) ? (
                      <a
                        href={selectedEvent.location.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-semibold text-[#c6f879] underline"
                      >
                        {selectedEvent.location} <ExternalLink size={11} />
                      </a>
                    ) : (
                      <div className="mt-0.5 text-[#edf5eb]">{selectedEvent.location}</div>
                    )}
                  </div>
                </div>
              )}

              {selectedEvent.attendees && selectedEvent.attendees.length > 0 && (
                <div className="rounded-lg border border-[#223025] bg-[#0c120d] p-3">
                  <div className="font-mono-label mb-2 flex items-center gap-1.5 text-[10px] uppercase text-[#8ea592]">
                    <Users size={12} /> Attendees ({selectedEvent.attendees.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedEvent.attendees.map((att) => (
                      <span
                        key={att.email}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${attendeeStatusStyle(att.responseStatus)}`}
                      >
                        <span>{att.displayName || att.email}</span>
                        {att.responseStatus && (
                          <span className="font-mono-label text-[9px] opacity-80">
                            · {att.responseStatus}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {selectedEvent.reminders && (
                <div className="flex items-center gap-2 rounded-lg border border-[#223025] bg-[#0c120d] p-3">
                  <Bell size={14} className="text-[#c6f879]" />
                  <span className="text-[#dbe9d9]">
                    {selectedEvent.reminders.useDefault
                      ? "Using Google Calendar default reminder"
                      : selectedEvent.reminders.overrides
                          .map((r) => `${r.minutes} minutes before (${r.method})`)
                          .join(", ") || "No custom reminders"}
                  </span>
                </div>
              )}

              <div className="rounded-lg border border-[#223025] bg-[#0c120d] p-3.5">
                <div className="font-mono-label mb-1.5 text-[10px] uppercase text-[#8ea592]">
                  Agenda &amp; Notes
                </div>
                {selectedEvent.description ? (
                  <div className="max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed text-[#dbe9d9]">
                    {cleanDescriptionText(selectedEvent.description)}
                  </div>
                ) : (
                  <p className="italic text-[#788e7c]">No agenda or description attached.</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#223025] pt-4">
              {selectedEvent.htmlLink ? (
                <a
                  href={selectedEvent.htmlLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#8ea592] hover:text-[#c6f879]"
                >
                  Open in Google Calendar <ExternalLink size={12} />
                </a>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => requestCancelApproval(selectedEvent)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-950/40"
                >
                  <Trash2 size={13} /> Cancel Event
                </button>
                <button
                  type="button"
                  onClick={() => beginReschedule(selectedEvent)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                >
                  <Edit3 size={13} /> Edit / Reschedule
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Calendar Event Creation / Edit Modal (Clean Date & Time Pickers) */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setComposerOpen(false)}
        >
          <form
            onSubmit={submitEventApproval}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-3.5 rounded-2xl border border-[#2c3d2f] bg-[#101812] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#223025] pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
                  {editingEventId ? (
                    <>
                      <Edit3 size={16} className="text-[#c6f879]" /> Edit / Reschedule Event
                    </>
                  ) : (
                    <>
                      <CalendarDays size={16} className="text-[#c6f879]" /> Create Calendar Event
                    </>
                  )}
                </h2>
                <p className="mt-0.5 text-[11px] text-[#8ea592]">
                  Queues a confirmation preview in Tasks &amp; Approvals before modifying Google Calendar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded-lg p-1.5 text-[#8ea592] hover:bg-[#162118] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[#9fb5a3]">Event Title</label>
              <input
                required
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="e.g. Weekly Operations Sync"
                className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[#dbe9d9]">
                <input
                  type="checkbox"
                  checked={allDay}
                  onChange={(e) => setAllDay(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#c6f879]"
                />
                All-day event
              </label>

              {!allDay && (
                <div className="flex items-center gap-1">
                  <span className="font-mono-label text-[10px] text-[#8ea592]">Duration:</span>
                  {[15, 30, 45, 60, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => applyDurationMinutes(m)}
                      className="rounded border border-[#2c3d2f] bg-[#141f16] px-2 py-0.5 text-[10px] font-bold text-[#c6f879] hover:border-[#c6f879]"
                    >
                      {m >= 60 ? `${m / 60}h` : `${m}m`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#9fb5a3]">Start Date</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (endDate < e.target.value) setEndDate(e.target.value);
                  }}
                  className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
              </div>
              {!allDay && (
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-[#9fb5a3]">Start Time</label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                  />
                </div>
              )}
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#9fb5a3]">End Date</label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
              </div>
              {!allDay && (
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-[#9fb5a3]">End Time</label>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                  />
                </div>
              )}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#9fb5a3]">
                  Location / Meet Note
                </label>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Conference Room or Meet link"
                  className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#9fb5a3]">Reminders</label>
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
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[#9fb5a3]">
                Attendees (comma-separated emails)
              </label>
              <input
                value={attendeesText}
                onChange={(e) => setAttendeesText(e.target.value)}
                placeholder="alex@company.com, ops@company.com"
                className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[#9fb5a3]">
                Meeting Agenda / Description
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Key topics, goals, or preparation notes..."
                className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
              />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#223025] pt-3">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded-lg border border-[#2c3d2f] px-4 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-5 py-2 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6] disabled:opacity-50"
              >
                {submitting
                  ? "Queueing..."
                  : editingEventId
                    ? "Queue Reschedule Preview"
                    : "Queue Event Preview"}
              </button>
            </div>
          </form>
        </div>
      )}
    </WorkspaceShell>
  );
}
