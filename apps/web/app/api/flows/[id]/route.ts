import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import {
  generateUniqueFormSlug,
  getOwnedFlow,
  sanitizeFlowRecord,
} from "@matrix/flows/service";
import { extractFlowFormConfig, UpdateFlowSchema } from "@matrix/flows/types";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const flow = await getOwnedFlow(auth, params.id);
  return NextResponse.json({ flow: sanitizeFlowRecord(flow) });
});

export const PATCH = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const existing = await getOwnedFlow(auth, params.id);
  const body = await parseValidatedBody(req, UpdateFlowSchema);

  const nextNodes = body.nodes ?? JSON.parse(existing.nodesJson);
  const hasFormNode = Boolean(extractFlowFormConfig(nextNodes));

  let nextFormSlug =
    body.formSlug !== undefined ? body.formSlug : existing.formSlug;
  if (hasFormNode && !nextFormSlug) {
    nextFormSlug = generateUniqueFormSlug(body.name ?? existing.name);
  }

  if (body.formSlug) {
    const conflict = await getDb().workflowFlow.findUnique({
      where: { formSlug: body.formSlug },
    });
    if (conflict && conflict.id !== existing.id) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        statusCode: 409,
        message: `Form slug "${body.formSlug}" is already in use.`,
      });
    }
  }

  const updated = await getDb().workflowFlow.update({
    where: { id: existing.id },
    data: {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(nextFormSlug !== existing.formSlug ? { formSlug: nextFormSlug } : {}),
      ...(body.nodes !== undefined ? { nodesJson: JSON.stringify(body.nodes) } : {}),
      ...(body.edges !== undefined ? { edgesJson: JSON.stringify(body.edges) } : {}),
      ...(body.viewport !== undefined ? { viewportJson: JSON.stringify(body.viewport) } : {}),
    },
  });

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "flow.updated",
    resource: `flow:${existing.id}`,
    outcome: "success",
    detail: { status: updated.status },
  });

  return NextResponse.json({ flow: sanitizeFlowRecord(updated) });
});

export const DELETE = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const existing = await getOwnedFlow(auth, params.id);

  await getDb().workflowFlow.delete({ where: { id: existing.id } });
  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "flow.deleted",
    resource: `flow:${existing.id}`,
    outcome: "success",
  });

  return NextResponse.json({ deleted: true, id: existing.id });
});
