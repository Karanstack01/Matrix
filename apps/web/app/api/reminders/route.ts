import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  CreateReminderSchema,
  createReminder,
  listReminders,
} from "@matrix/tasks/service";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const status = req.nextUrl.searchParams.get("status") ?? undefined;
  const reminders = await listReminders(auth, { status });
  return NextResponse.json({ reminders });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateReminderSchema);
  const reminder = await createReminder(auth, body, requestId);
  return NextResponse.json({ reminder }, { status: 201 });
});
