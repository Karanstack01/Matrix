import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { enqueueJob, runTrackedJob } from "@matrix/jobs/queue";
import { syncGoogleWorkspaceConnection } from "@matrix/tools/integrations/google-sync";

const SyncOptionsSchema = z.object({
  background: z.boolean().default(false),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  enforceRateLimit({
    key: `google:sync:${auth.tenantId}:${auth.userId}`,
    maxRequests: 20,
    windowMs: 60_000,
  });

  const queryBg = req.nextUrl.searchParams.get("background") === "true";
  let bodyBg = false;
  try {
    const raw = await req.text();
    if (raw.trim().length > 0) {
      const parsed = SyncOptionsSchema.safeParse(JSON.parse(raw));
      if (parsed.success) bodyBg = parsed.data.background;
    }
  } catch {
    bodyBg = false;
  }

  const background = queryBg || bodyBg;

  if (background) {
    const job = await enqueueJob(
      auth,
      "google_workspace_sync",
      { background: true },
      async () => {
        const res = await syncGoogleWorkspaceConnection(auth, requestId);
        return { ...res };
      },
    );
    return NextResponse.json({ queued: true, task: job }, { status: 202 });
  }

  const { task, output } = await runTrackedJob(
    auth,
    "google_workspace_sync",
    { background: false },
    async () => {
      const res = await syncGoogleWorkspaceConnection(auth, requestId);
      return { ...res };
    },
  );

  return NextResponse.json({
    queued: false,
    task,
    ...output,
  });
});
