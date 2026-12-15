import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { buildTodayBriefingSummary } from "@matrix/tasks/briefings";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const summary = await buildTodayBriefingSummary(auth);
  return NextResponse.json(summary);
});
