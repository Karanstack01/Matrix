import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import {
  findAvailableSlots,
  type CalendarEventItem,
} from "@matrix/tools/calendar/client";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

const CalendarActionSchema = z.object({
  summary: z.string().min(1).max(200),
  startIso: z.string().min(1),
  endIso: z.string().min(1),
  timeZone: z.string().default("UTC"),
  description: z.string().max(2000).optional(),
  attendees: z.array(z.string().email()).optional(),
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
        "Google Calendar is not connected. Connect Google OAuth under Integrations with calendar.readonly scope to read live events.",
      events: [],
      overlaps: [],
      availableSlots: [],
      meetingsWithoutAgenda: [],
    });
  }

  const now = new Date();
  const timeMin = req.nextUrl.searchParams.get("timeMin") || now.toISOString();
  const timeMax =
    req.nextUrl.searchParams.get("timeMax") ||
    new Date(now.getTime() + 7 * 86400 * 1000).toISOString();

  const calTool = getRegisteredTool("calendar_list")!;
  const gw = await authorizeAndExecuteTool(
    calTool,
    { timeMin, timeMax },
    { auth, requestId },
  );

  const cal = gw.output as
    | {
        timeZone: string;
        events: CalendarEventItem[];
        overlaps: unknown[];
        meetingsWithoutAgenda: unknown[];
      }
    | undefined;

  const events = cal?.events ?? [];
  const availableSlots = cal
    ? findAvailableSlots(events, timeMin, timeMax, 30)
    : [];

  return NextResponse.json({
    connected: true,
    status: gw.status,
    approval: gw.approval,
    accountEmail: integration.accountEmail,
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

  return NextResponse.json(result, { status: 202 });
});
