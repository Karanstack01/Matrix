import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";
import {
  findAvailableSlots,
  type CalendarEventItem,
  type CalendarListEntry,
} from "@matrix/tools/calendar/client";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

const ReminderSchema = z.object({
  method: z.enum(["email", "popup"]),
  minutes: z.number().int().min(0).max(40320),
});

const CalendarActionSchema = z.object({
  summary: z.string().min(1).max(200),
  startIso: z.string().min(1),
  endIso: z.string().min(1),
  timeZone: z.string().default("UTC"),
  calendarId: z.string().min(1).optional(),
  description: z.string().max(2000).optional(),
  location: z.string().max(400).optional(),
  attendees: z.array(z.string().email()).optional(),
  reminders: z.array(ReminderSchema).max(5).optional(),
  sendUpdates: z.enum(["all", "externalOnly", "none"]).optional(),
});

const CalendarUpdateSchema = z
  .object({
    eventId: z.string().min(1),
    calendarId: z.string().min(1).optional(),
    summary: z.string().min(1).max(200).optional(),
    startIso: z.string().min(1).optional(),
    endIso: z.string().min(1).optional(),
    timeZone: z.string().default("UTC"),
    description: z.string().max(2000).optional(),
    location: z.string().max(400).optional(),
    attendees: z.array(z.string().email()).optional(),
    reminders: z.array(ReminderSchema).max(5).optional(),
    sendUpdates: z.enum(["all", "externalOnly", "none"]).optional(),
  })
  .refine(
    (d) =>
      Boolean(
        d.summary ||
          d.startIso ||
          d.endIso ||
          d.description !== undefined ||
          d.location !== undefined ||
          d.attendees ||
          d.reminders,
      ),
    { message: "Specify at least one calendar field to update." },
  );

const CalendarCancelSchema = z.object({
  eventId: z.string().min(1),
  calendarId: z.string().min(1).optional(),
  sendUpdates: z.enum(["all", "externalOnly", "none"]).optional(),
});

export const GET = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const integration = await getDb().integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        provider: "google",
      },
    },
  });

  if (!integration || integration.status !== "connected") {
    return NextResponse.json({
      connected: false,
      message:
        "Google Calendar is not connected. Connect Google OAuth under Integrations with calendar.events & calendar.calendarlist.readonly scopes to manage live events.",
      calendars: [],
      events: [],
      overlaps: [],
      availableSlots: [],
      meetingsWithoutAgenda: [],
    });
  }

  const action = req.nextUrl.searchParams.get("action");
  if (action === "calendars") {
    const listCalTool = getRegisteredTool("calendar_calendars_list")!;
    const gw = await authorizeAndExecuteTool(listCalTool, {}, { auth, requestId });
    const out = gw.output as { calendars?: CalendarListEntry[] } | undefined;
    return NextResponse.json({
      connected: true,
      status: gw.status,
      accountEmail: integration.accountEmail,
      calendars: out?.calendars ?? [],
    });
  }

  const now = new Date();
  const timeMin = req.nextUrl.searchParams.get("timeMin") || now.toISOString();
  const timeMax =
    req.nextUrl.searchParams.get("timeMax") ||
    new Date(now.getTime() + 7 * 86400 * 1000).toISOString();
  const calendarId = req.nextUrl.searchParams.get("calendarId") || undefined;
  const calendarIdsParam = req.nextUrl.searchParams.get("calendarIds");
  const calendarIds = calendarIdsParam
    ? calendarIdsParam
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
    : undefined;
  const q = req.nextUrl.searchParams.get("q")?.trim() || undefined;
  const durationMinutes = Math.max(
    15,
    Math.min(240, Number(req.nextUrl.searchParams.get("durationMinutes") || "30") || 30),
  );

  const calTool = getRegisteredTool("calendar_list")!;
  const gw = await authorizeAndExecuteTool(
    calTool,
    {
      timeMin,
      timeMax,
      ...(calendarId ? { calendarId } : {}),
      ...(calendarIds?.length ? { calendarIds } : {}),
      ...(q ? { q } : {}),
    },
    { auth, requestId },
  );

  const cal = gw.output as
    | {
        timeZone: string;
        calendarId?: string;
        events: CalendarEventItem[];
        overlaps: unknown[];
        meetingsWithoutAgenda: unknown[];
      }
    | undefined;

  const events = cal?.events ?? [];
  const availableSlots = cal
    ? findAvailableSlots(events, timeMin, timeMax, durationMinutes)
    : [];

  return NextResponse.json({
    connected: true,
    status: gw.status,
    approval: gw.approval,
    accountEmail: integration.accountEmail,
    calendarId: cal?.calendarId ?? calendarId ?? "primary",
    timeZone: cal?.timeZone ?? "UTC",
    events,
    overlaps: cal?.overlaps ?? [],
    meetingsWithoutAgenda: cal?.meetingsWithoutAgenda ?? [],
    availableSlots,
  });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CalendarActionSchema);
  const tool = getRegisteredTool("calendar_create")!;

  const result = await authorizeAndExecuteTool(tool, body, {
    auth,
    requestId,
  });

  return NextResponse.json(result, {
    status: result.status === "approval_required" ? 202 : 200,
  });
});

export const PATCH = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CalendarUpdateSchema);
  const tool = getRegisteredTool("calendar_update")!;

  const result = await authorizeAndExecuteTool(tool, body, {
    auth,
    requestId,
  });

  return NextResponse.json(result, {
    status: result.status === "approval_required" ? 202 : 200,
  });
});

export const DELETE = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const queryEventId = req.nextUrl.searchParams.get("eventId") || undefined;
  const queryCalendarId = req.nextUrl.searchParams.get("calendarId") || undefined;
  const querySendUpdates = req.nextUrl.searchParams.get("sendUpdates") || undefined;

  let rawBody: Record<string, unknown> = {};
  if (!queryEventId) {
    try {
      rawBody = (await req.json()) as Record<string, unknown>;
    } catch {
      rawBody = {};
    }
  }

  const parsed = CalendarCancelSchema.safeParse({
    eventId: queryEventId ?? rawBody.eventId,
    calendarId: queryCalendarId ?? rawBody.calendarId,
    sendUpdates: querySendUpdates ?? rawBody.sendUpdates,
  });
  if (!parsed.success) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Missing or invalid eventId for calendar cancellation.",
      details: { issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
    });
  }

  const tool = getRegisteredTool("calendar_cancel")!;
  const result = await authorizeAndExecuteTool(tool, parsed.data, {
    auth,
    requestId,
  });

  return NextResponse.json(result, {
    status: result.status === "approval_required" ? 202 : 200,
  });
});
