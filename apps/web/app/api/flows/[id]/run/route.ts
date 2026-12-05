import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { executeWorkflowFlow } from "@matrix/flows/engine";
import { getOwnedFlow } from "@matrix/flows/service";
import { RunFlowSchema } from "@matrix/flows/types";

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  enforceRateLimit({
    key: `flows:run:${auth.tenantId}:${auth.userId}`,
    maxRequests: 40,
    windowMs: 60_000,
  });

  const flow = await getOwnedFlow(auth, params.id);
  const body = await parseValidatedBody(req, RunFlowSchema);

  const result = await executeWorkflowFlow({
    flowId: flow.id,
    auth,
    requestId,
    triggerType: body.triggerType,
    payload: body.payload,
    isPublicFormSubmission: false,
  });

  return NextResponse.json(result, { status: 201 });
});
