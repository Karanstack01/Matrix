import crypto from "node:crypto";
import { assertTenantOwnership, getDb, type AuthContext } from "../../database/client";
import {
  extractFlowApprovalMetadata,
  syncWorkflowRunApprovalOutcome,
} from "../../flows/approval-sync";
import { recordAuditLog } from "../../observability/audit";
import { MatrixError } from "../../shared/errors";
import type { ToolActionPreview, ToolRisk } from "../registry/types";

export async function createPendingApproval(params: {
  auth: AuthContext;
  conversationId?: string;
  toolName: string;
  risk: Extract<ToolRisk, "write" | "destructive">;
  preview: ToolActionPreview;
  requestId: string;
}) {
  const idempotencyKey = `apr_${crypto.randomBytes(12).toString("hex")}`;
  const approval = await getDb().approval.create({
    data: {
      tenantId: params.auth.tenantId,
      userId: params.auth.userId,
      conversationId: params.conversationId ?? null,
      toolName: params.toolName,
      risk: params.risk,
      status: "pending",
      previewTitle: params.preview.title,
      previewSummary: params.preview.summary,
      payloadJson: JSON.stringify(params.preview),
      idempotencyKey,
    },
  });

  await recordAuditLog({
    tenantId: params.auth.tenantId,
    userId: params.auth.userId,
    requestId: params.requestId,
    action: "approval.created",
    resource: `approval:${approval.id}`,
    outcome: "success",
    detail: {
      toolName: params.toolName,
      risk: params.risk,
      target: params.preview.target,
    },
  });

  return approval;
}

export async function listApprovals(
  ctx: AuthContext,
  status?: "pending" | "approved" | "rejected" | "executed" | "failed",
) {
  return getDb().approval.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(status ? { status } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

export async function rejectApproval(
  ctx: AuthContext,
  approvalId: string,
  requestId: string,
) {
  const prisma = getDb();
  const existing = await prisma.approval.findUnique({ where: { id: approvalId } });
  const record = assertTenantOwnership(existing, ctx, "Approval");

  if (record.status !== "pending" && record.status !== "failed") {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Approval "${approvalId}" is already ${record.status}.`,
    });
  }

  const flowMeta = extractFlowApprovalMetadata(record.payloadJson);
  const claimed = await prisma.approval.updateMany({
    where: {
      id: approvalId,
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      status: { in: ["pending", "failed"] },
    },
    data: { status: "rejected", decidedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      statusCode: 409,
      message: `Approval "${approvalId}" has already been claimed or decided.`,
    });
  }

  const updated = await prisma.approval.findUniqueOrThrow({
    where: { id: approvalId },
  });

  if (flowMeta?.flowRunId) {
    await syncWorkflowRunApprovalOutcome({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      flowRunId: flowMeta.flowRunId,
      flowId: flowMeta.flowId,
      flowNodeId: flowMeta.flowNodeId,
      approvalId,
      outcome: "rejected",
    });
  }

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "approval.rejected",
    resource: `approval:${approvalId}`,
    outcome: "success",
    detail: { toolName: record.toolName },
  });

  return updated;
}
