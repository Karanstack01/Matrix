import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { listUserJobs } from "@matrix/jobs/queue";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const jobs = await listUserJobs(auth);
  return NextResponse.json({ tasks: jobs });
});
