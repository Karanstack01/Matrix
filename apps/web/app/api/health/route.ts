import { NextResponse } from "next/server";
import { withApiHandler } from "@matrix/api/handlers";
import { getConfiguredCapabilitiesSummary } from "@matrix/config/env";
import { getDb } from "@matrix/database/client";
import { ensureInternalSchedulerStarted } from "@matrix/jobs/scheduler";

export const GET = withApiHandler(async (_req, { requestId }) => {
  let dbOk = false;
  try {
    await getDb().$queryRaw`SELECT 1`;
    dbOk = true;
    ensureInternalSchedulerStarted();
  } catch {
    dbOk = false;
  }

  const capabilities = getConfiguredCapabilitiesSummary();
  return NextResponse.json(
    {
      status: dbOk ? "ok" : "degraded",
      service: "MATRIX AI Operating System",
      requestId,
      timestamp: new Date().toISOString(),
      database: dbOk ? "connected" : "unavailable",
      capabilities,
    },
    { status: dbOk ? 200 : 503 },
  );
});
