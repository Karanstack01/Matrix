import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { getValidGoogleAccessToken } from "../gmail/oauth";

const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const CAL_READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const CAL_WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  status: string;
  hasDescription: boolean;
  attendeeCount: number;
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

export async function listCalendarEvents(
  ctx: AuthContext,
  params: { timeMin: string; timeMax: string; calendarId?: string },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_READ_SCOPE);
  const calId = encodeURIComponent(params.calendarId || "primary");
  const url = `${CALENDAR_API}/calendars/${calId}/events?singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(params.timeMin)}&timeMax=${encodeURIComponent(params.timeMax)}`;

  const res = await fetchWithResilience(
    url,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "calendar_list",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    timeZone?: string;
    items?: Array<{
      id: string;
      summary?: string;
      status?: string;
      description?: string;
      recurringEventId?: string;
      attendees?: unknown[];
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
  };

  const events: CalendarEventItem[] = (data.items ?? []).map((item) => ({
    id: item.id,
    summary: item.summary || "(Untitled event)",
    start: item.start?.dateTime || item.start?.date || "",
    end: item.end?.dateTime || item.end?.date || "",
    status: item.status || "confirmed",
    hasDescription: Boolean(item.description && item.description.trim().length > 0),
    attendeeCount: item.attendees?.length ?? 0,
    recurring: Boolean(item.recurringEventId),
  }));

  return {
    timeZone: data.timeZone || "UTC",
    events,
    overlaps: detectCalendarOverlaps(events),
    meetingsWithoutAgenda: events.filter((e) => !e.hasDescription && e.attendeeCount > 1),
  };
}

export async function createConfirmedCalendarEvent(
  ctx: AuthContext,
  params: {
    summary: string;
    startIso: string;
    endIso: string;
    timeZone: string;
    description?: string;
    attendees?: string[];
  },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, CAL_WRITE_SCOPE);
  const res = await fetchWithResilience(
    `${CALENDAR_API}/calendars/primary/events`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary: params.summary,
        description: params.description,
        start: { dateTime: params.startIso, timeZone: params.timeZone },
        end: { dateTime: params.endIso, timeZone: params.timeZone },
        ...(params.attendees
          ? { attendees: params.attendees.map((email) => ({ email })) }
          : {}),
      }),
    },
    "calendar_create",
    { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
  );

  const created = (await res.json()) as { id: string; htmlLink?: string };
  return {
    created: true,
    eventId: created.id,
    htmlLink: created.htmlLink,
  };
}
