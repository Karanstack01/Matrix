import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { revealOrRotateFlowWebhookToken } from "@matrix/flows/service";

const TokenActionSchema = z.object({
  rotate: z.boolean().default(false),
});

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, TokenActionSchema);
  const result = await revealOrRotateFlowWebhookToken(
    auth,
    params.id,
    requestId,
    body.rotate,
  );
  return NextResponse.json(result);
});
