import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { generateFlowGraphFromPrompt } from "@matrix/flows/generator";
import { GenerateFlowSchema } from "@matrix/flows/types";

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  enforceRateLimit({
    key: `flows:generate:${auth.tenantId}:${auth.userId}`,
    maxRequests: 25,
    windowMs: 60_000,
  });

  const body = await parseValidatedBody(req, GenerateFlowSchema);
  const generated = await generateFlowGraphFromPrompt(auth, requestId, body.prompt);
  return NextResponse.json({ generated });
});
