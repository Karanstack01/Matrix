import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import {
  createAutomationFlow,
  getFlowTemplateCatalogSummary,
  sanitizeFlowRecord,
} from "@matrix/flows/service";
import { CreateFlowSchema } from "@matrix/flows/types";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const rows = await getDb().workflowFlow.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });

  return NextResponse.json({
    flows: rows.map(sanitizeFlowRecord),
    templates: getFlowTemplateCatalogSummary(),
  });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateFlowSchema);
  const flow = await createAutomationFlow(auth, requestId, body);
  return NextResponse.json({ flow }, { status: 201 });
});
