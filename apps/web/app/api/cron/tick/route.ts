import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getEnv } from "@matrix/config/env";
import { runSchedulerTick } from "@matrix/jobs/scheduler";

function matchesCronSecret(provided: string | null, expected?: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const POST = withApiHandler(async (req, { requestId }) => {
  const env = getEnv();
  const headerSecret =
    req.headers.get("x-cron-secret") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    null;

  if (matchesCronSecret(headerSecret, env.CRON_SECRET)) {
    const summary = await runSchedulerTick({ requestId });
    return NextResponse.json({ scope: "workspace_cron", summary });
  }

  // Otherwise require authenticated user session and scope tick strictly to caller's user/tenant
  const auth = await requireApiAuth(req);
  const summary = await runSchedulerTick({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
  });
  return NextResponse.json({ scope: "user", summary });
});
