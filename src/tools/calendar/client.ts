import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { getValidGoogleAccessToken } from "../gmail/oauth";

const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const CAL_READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const CAL_LIST_SCOPE = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
const CAL_WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export interface CalendarReminderOverride {
  method: "email" | "popup";
  minutes: number;
}

export interface CalendarListEntry {
  id: string;
  summary: string;
  primary: boolean;
  accessRole: string;
  timeZone: string;
  backgroundColor?: string;
  selected: boolean;
}

export interface CalendarEventAttendee {
  email: string;
  displayName?: string;
  responseStatus?: string;
}

export interface CalendarEventItem {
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
  attendees?: CalendarEventAttendee[];
  reminders?: {
    useDefault: boolean;
    overrides: CalendarReminderOverride[];
  };
  htmlLink?: string;
  recurring: boolean;
}

export interface EventOverlap {
  firstEventId: string;
  firstSummary: string;
  secondEventId: string;
  secondSummary: string;
  overlapMinutes: number;
}

export function detectCalendarOverlaps(
  events: CalendarEventItem[],
): EventOverlap[] {
  const timed = events
    .filter((e) => e.status !== "cancelled" && e.start.includes("T") && e.end.includes("T"))
    .map((e) => ({
      ...e,
      startMs: Date.parse(e.start),
      endMs: Date.parse(e.end),
    }))
    .filter((e) => !Number.isNaN(e.startMs) && !Number.isNaN(e.endMs))
    .sort((a, b) => a.startMs - b.startMs);

  const overlaps: EventOverlap[] = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      const a = timed[i]!;
      const b = timed[j]!;
      if (b.startMs >= a.endMs) break;
      const overlapMs = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
      if (overlapMs > 0) {
        overlaps.push({
          firstEventId: a.id,
          firstSummary: a.summary,
          secondEventId: b.id,
          secondSummary: b.summary,
          overlapMinutes: Math.round(overlapMs / 60000),
        });
      }
    }
  }
  return overlaps;
}

export function findAvailableSlots(
  events: CalendarEventItem[],
  windowStartIso: string,
  windowEndIso: string,
  durationMinutes = 30,
): Array<{ start: string; end: string }> {
  const startMs = Date.parse(windowStartIso);
  const endMs = Date.parse(windowEndIso);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return [];
  }

  const busy = events
    .filter((e) => e.status !== "cancelled" && e.start.includes("T"))
    .map((e) => ({ s: Date.parse(e.start), e: Date.parse(e.end) }))
    .filter((x) => !Number.isNaN(x.s) && !Number.isNaN(x.e))
    .sort((a, b) => a.s - b.s);

  const slots: Array<{ start: string; end: string }> = [];
  let cursor = startMs;
  const durationMs = durationMinutes * 60 * 1000;

  for (const b of busy) {
    if (b.s - cursor >= durationMs) {
      slots.push({
        start: new Date(cursor).toISOString(),
        end: new Date(cursor + durationMs).toISOString(),
      });
      if (slots.length >= 5) return slots;
    }
    cursor = Math.max(cursor, b.e);
  }

  if (endMs - cursor >= durationMs && slots.length < 5) {
    slots.push({
      start: new Date(cursor).toISOString(),
      end: new Date(cursor + durationMs).toISOString(),
    });
  }

  return slots;
}

interface GoogleCalendarEventRaw {
  id: string;
  summary?: string;
  status?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  recurringEventId?: string;
  attendees?: Array<{
    email?: string;
    displayName?: string;
    responseStatus?: string;
  }>;
  reminders?: {
    useDefault?: boolean;
    overrides?: Array<{ method?: string; minutes?: number }>;
  };
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

function mapRawCalendarEvent(
  item: GoogleCalendarEventRaw,
  calendarId: string,
): CalendarEventItem {
  const attendees: CalendarEventAttendee[] = (item.attendees ?? [])
    .filter((a) => Boolean(a.email))
    .map((a) => ({
      email: a.email!,
      displayName: a.displayName,
      responseStatus: a.responseStatus,
    }));

  const overrides: CalendarReminderOverride[] = (item.reminders?.overrides ?? [])
    .filter(
      (r): r is { method: "email" | "popup"; minutes: number } =>
        (r.method === "email" || r.method === "popup") &&
        typeof r.minutes === "number",
    )
    .map((r) => ({ method: r.method, minutes: r.minutes }));

  return {
    id: item.id,
    calendarId,
    summary: item.summary || "(Untitled event)",
    start: item.start?.dateTime || item.start?.date || "",
    end: item.end?.dateTime || item.end?.date || "",
    status: item.status || "confirmed",
    hasDescription: Boolean(item.description && item.description.trim().length > 0),
    description: item.description ? item.description.slice(0, 1200) : undefined,
    location: item.location || undefined,
    attendeeCount: attendees.length,
    attendees,
    reminders: item.reminders
      ? {
          useDefault: item.reminders.useDefault ?? overrides.length === 0,
          overrides,
        }
      : undefined,
    htmlLink: item.htmlLink,
    recurring: Boolean(item.recurringEventId),
  };
}

export async function listUserCalendars(
  ctx: AuthContext,
): Promise<{ calendars: CalendarListEntry[] }> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_LIST_SCOPE);
  const res = await fetchWithResilience(
    `${CALENDAR_API}/users/me/calendarList`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "calendar_calendars_list",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      primary?: boolean;
      accessRole?: string;
      timeZone?: string;
      backgroundColor?: string;
      selected?: boolean;
    }>;
  };

  return {
    calendars: (data.items ?? []).map((c) => ({
      id: c.id,
      summary: c.summary || c.id,
      primary: Boolean(c.primary),
      accessRole: c.accessRole || "reader",
      timeZone: c.timeZone || "UTC",
      backgroundColor: c.backgroundColor,
      selected: c.selected ?? true,
    })),
  };
}

async function fetchSingleCalendarEvents(
  accessToken: string,
  calendarId: string,
  params: { timeMin: string; timeMax: string; q?: string },
): Promise<{ timeZone: string; events: CalendarEventItem[] }> {
  const calId = encodeURIComponent(calendarId);
  const qs = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: params.timeMin,
    timeMax: params.timeMax,
  });
  if (params.q && params.q.trim()) {
    qs.set("q", params.q.trim());
  }

  const res = await fetchWithResilience(
    `${CALENDAR_API}/calendars/${calId}/events?${qs.toString()}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "calendar_list",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    timeZone?: string;
    items?: GoogleCalendarEventRaw[];
  };

  return {
    timeZone: data.timeZone || "UTC",
    events: (data.items ?? []).map((item) => mapRawCalendarEvent(item, calendarId)),
  };
}

export async function listCalendarEvents(
  ctx: AuthContext,
  params: {
    timeMin: string;
    timeMax: string;
    calendarId?: string;
    calendarIds?: string[];
    q?: string;
  },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_READ_SCOPE);
  const targetCalendars =
    params.calendarIds && params.calendarIds.length > 0
      ? Array.from(new Set(params.calendarIds.filter(Boolean)))
      : [params.calendarId || "primary"];

  const results = await Promise.all(
    targetCalendars.map((cid) =>
      fetchSingleCalendarEvents(accessToken, cid, {
        timeMin: params.timeMin,
        timeMax: params.timeMax,
        q: params.q,
      }),
    ),
  );

  const combinedEvents = results
    .flatMap((r) => r.events)
    .sort((a, b) => Date.parse(a.start || "0") - Date.parse(b.start || "0"));

  const timeZone = results[0]?.timeZone || "UTC";

  return {
    timeZone,
    calendarId: targetCalendars[0] || "primary",
    calendarIds: targetCalendars,
    events: combinedEvents,
    overlaps: detectCalendarOverlaps(combinedEvents),
    meetingsWithoutAgenda: combinedEvents.filter(
      (e) => !e.hasDescription && e.attendeeCount > 1,
    ),
  };
}

function buildRemindersPayload(reminders?: CalendarReminderOverride[]) {
  if (!reminders || reminders.length === 0) return undefined;
  return {
    useDefault: false,
    overrides: reminders.map((r) => ({
      method: r.method,
      minutes: Math.max(0, Math.min(40320, Math.round(r.minutes))),
    })),
  };
}

export async function createConfirmedCalendarEvent(
  ctx: AuthContext,
  params: {
    summary: string;
    startIso: string;
    endIso: string;
    timeZone: string;
    calendarId?: string;
    description?: string;
    location?: string;
    attendees?: string[];
    reminders?: CalendarReminderOverride[];
    sendUpdates?: "all" | "externalOnly" | "none";
  },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_WRITE_SCOPE);
  const calId = encodeURIComponent(params.calendarId || "primary");
  const wantMeet =
    Boolean(params.attendees && params.attendees.length > 0) ||
    !params.location ||
    /meet|online|video|call|zoom/i.test(params.location);
  const qsParams = new URLSearchParams();
  if (params.sendUpdates) qsParams.set("sendUpdates", params.sendUpdates);
  if (wantMeet) qsParams.set("conferenceDataVersion", "1");
  const qsStr = qsParams.toString();
  const qs = qsStr ? `?${qsStr}` : "";
  const remindersPayload = buildRemindersPayload(params.reminders);

  const res = await fetchWithResilience(
    `${CALENDAR_API}/calendars/${calId}/events${qs}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary: params.summary,
        description: params.description,
        ...(params.location ? { location: params.location } : {}),
        start: { dateTime: params.startIso, timeZone: params.timeZone },
        end: { dateTime: params.endIso, timeZone: params.timeZone },
        ...(params.attendees && params.attendees.length > 0
          ? { attendees: params.attendees.map((email) => ({ email })) }
          : {}),
        ...(remindersPayload ? { reminders: remindersPayload } : {}),
        ...(wantMeet
          ? {
              conferenceData: {
                createRequest: {
                  requestId: `matrix_meet_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                  conferenceSolutionKey: { type: "hangoutsMeet" },
                },
              },
            }
          : {}),
      }),
    },
    "calendar_create",
    { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
  );

  const created = (await res.json()) as {
    id: string;
    htmlLink?: string;
    hangoutLink?: string;
  };
  return {
    created: true,
    calendarId: params.calendarId || "primary",
    eventId: created.id,
    htmlLink: created.htmlLink,
    hangoutLink: created.hangoutLink,
  };
}

export async function updateConfirmedCalendarEvent(
  ctx: AuthContext,
  params: {
    eventId: string;
    calendarId?: string;
    summary?: string;
    startIso?: string;
    endIso?: string;
    timeZone?: string;
    description?: string;
    location?: string;
    attendees?: string[];
    reminders?: CalendarReminderOverride[];
    sendUpdates?: "all" | "externalOnly" | "none";
  },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_WRITE_SCOPE);
  const calId = encodeURIComponent(params.calendarId || "primary");
  const evId = encodeURIComponent(params.eventId);
  const qs = params.sendUpdates
    ? `?sendUpdates=${encodeURIComponent(params.sendUpdates)}`
    : "";

  const tz = params.timeZone || "UTC";
  const patchBody: Record<string, unknown> = {};
  if (params.summary !== undefined) patchBody.summary = params.summary;
  if (params.description !== undefined) patchBody.description = params.description;
  if (params.location !== undefined) patchBody.location = params.location;
  if (params.startIso !== undefined) {
    patchBody.start = { dateTime: params.startIso, timeZone: tz };
  }
  if (params.endIso !== undefined) {
    patchBody.end = { dateTime: params.endIso, timeZone: tz };
  }
  if (params.attendees !== undefined) {
    patchBody.attendees = params.attendees.map((email) => ({ email }));
  }
  const remindersPayload = buildRemindersPayload(params.reminders);
  if (remindersPayload) {
    patchBody.reminders = remindersPayload;
  }

  const res = await fetchWithResilience(
    `${CALENDAR_API}/calendars/${calId}/events/${evId}${qs}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(patchBody),
    },
    "calendar_update",
    { idempotent: true, maxRetries: 0, timeoutMs: 12000 },
  );

  const updated = (await res.json()) as {
    id: string;
    summary?: string;
    htmlLink?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
  };

  return {
    updated: true,
    calendarId: params.calendarId || "primary",
    eventId: updated.id,
    summary: updated.summary,
    start: updated.start?.dateTime || updated.start?.date,
    end: updated.end?.dateTime || updated.end?.date,
    htmlLink: updated.htmlLink,
  };
}

export async function cancelConfirmedCalendarEvent(
  ctx: AuthContext,
  params: {
    eventId: string;
    calendarId?: string;
    sendUpdates?: "all" | "externalOnly" | "none";
  },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_WRITE_SCOPE);
  const calId = encodeURIComponent(params.calendarId || "primary");
  const evId = encodeURIComponent(params.eventId);
  const qs = params.sendUpdates
    ? `?sendUpdates=${encodeURIComponent(params.sendUpdates)}`
    : "";

  await fetchWithResilience(
    `${CALENDAR_API}/calendars/${calId}/events/${evId}${qs}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    "calendar_cancel",
    { idempotent: true, maxRetries: 0, timeoutMs: 12000 },
  );

  return {
    cancelled: true,
    calendarId: params.calendarId || "primary",
    eventId: params.eventId,
  };
}
