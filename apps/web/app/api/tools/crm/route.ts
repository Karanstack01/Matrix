import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import {
  CustomerInteractionInputSchema,
  CustomerInteractionPatchSchema,
  deleteCustomerInteraction,
  updateCustomerInteraction,
} from "@matrix/tools/crm/service";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

export const GET = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const listTool = getRegisteredTool("crm_interactions_list")!;
  const gw = await authorizeAndExecuteTool(
    listTool,
    {
      customerEmail: req.nextUrl.searchParams.get("customerEmail") || undefined,
      status: req.nextUrl.searchParams.get("status") || undefined,
      threadId: req.nextUrl.searchParams.get("threadId") || undefined,
      q: req.nextUrl.searchParams.get("q") || undefined,
      limit: Number(req.nextUrl.searchParams.get("limit") || "30") || 30,
    },
    { auth, requestId },
  );

  const out = (gw.output ?? {}) as { interactions?: unknown[] };
  return NextResponse.json({ interactions: out.interactions ?? [] });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CustomerInteractionInputSchema);
  const saveTool = getRegisteredTool("crm_interaction_save")!;
  const gw = await authorizeAndExecuteTool(saveTool, body, { auth, requestId });

  return NextResponse.json(
    {
      status: gw.status,
      ...(typeof gw.output === "object" && gw.output !== null ? gw.output : {}),
    },
    { status: 201 },
  );
});

export const PATCH = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CustomerInteractionPatchSchema);
  const interaction = await updateCustomerInteraction(auth, requestId, body);
  return NextResponse.json({ interaction });
});

export const DELETE = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing CRM interaction id." });
  }
  const deleted = await deleteCustomerInteraction(auth, requestId, id);
  return NextResponse.json(deleted);
});
