import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { enqueueJob, listUserJobs, runTrackedJob } from "@matrix/jobs/queue";
import { recordAuditLog } from "@matrix/observability/audit";
import {
  runAutomationWorkflow,
  WorkflowRunSchema,
} from "@matrix/tools/integrations/google-sync";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const jobs = await listUserJobs(auth);
  return NextResponse.json({ tasks: jobs });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  enforceRateLimit({
    key: `tasks:trigger:${auth.tenantId}:${auth.userId}`,
    maxRequests: 30,
    windowMs: 60_000,
  });

  const body = await parseValidatedBody(req, WorkflowRunSchema);

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "workflow.triggered",
    resource: `workflow:${body.workflow}`,
    outcome: "success",
    detail: { background: body.background },
  });

  if (body.background) {
    const job = await enqueueJob(
      auth,
      body.workflow,
      { customerEmail: body.customerEmail },
      async () => runAutomationWorkflow(auth, requestId, body),
    );
    return NextResponse.json({ queued: true, task: job }, { status: 202 });
  }

  const { task, output } = await runTrackedJob(
    auth,
    body.workflow,
    { customerEmail: body.customerEmail },
    async () => runAutomationWorkflow(auth, requestId, body),
  );

  return NextResponse.json(
    {
      queued: false,
      task,
      output,
    },
    { status: 201 },
  );
});
