import crypto from "node:crypto";
import { assertTenantOwnership, getDb, type AuthContext } from "../../database/client";
import {
  extractFlowApprovalMetadata,
  syncWorkflowRunApprovalOutcome,
} from "../../flows/approval-sync";
import {
  extractMissionApprovalMetadata,
  syncMissionStepApprovalOutcome,
} from "../../missions/approval-sync";
import { recordAuditLog } from "../../observability/audit";
import { MatrixError } from "../../shared/errors";
import type { ToolActionPreview, ToolRisk } from "../registry/types";

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export function computeApprovalPayloadHash(payloadJson: string): string {
  return crypto.createHash("sha256").update(payloadJson, "utf8").digest("hex");
}

export function inspectApprovalIntegrity(record: {
  payloadJson: string;
  payloadSha256?: string | null;
  expiresAt?: Date | null;
}): { valid: true } | { valid: false; reason: "expired" | "tampered"; message: string } {
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) {
    return {
      valid: false,
      reason: "expired",
      message: "Approval has expired. Please queue a fresh confirmation.",
    };
  }
  if (record.payloadSha256) {
    const actual = computeApprovalPayloadHash(record.payloadJson);
    const aBuf = Buffer.from(actual, "utf8");
    const eBuf = Buffer.from(record.payloadSha256, "utf8");
    if (aBuf.length !== eBuf.length || !crypto.timingSafeEqual(aBuf, eBuf)) {
      return {
        valid: false,
        reason: "tampered",
        message: "Approval arguments were modified after preview; execution blocked.",
      };
    }
  }
  return { valid: true };
}

export async function createPendingApproval(params: {
  auth: AuthContext;
  conversationId?: string;
  toolName: string;
  risk: Extract<ToolRisk, "write" | "destructive">;
  preview: ToolActionPreview;
  requestId: string;
  ttlMs?: number;
}) {
  const idempotencyKey = `apr_${crypto.randomBytes(12).toString("hex")}`;
  const payloadJson = JSON.stringify(params.preview);
  const payloadSha256 = computeApprovalPayloadHash(payloadJson);
  const expiresAt = new Date(Date.now() + (params.ttlMs ?? DEFAULT_APPROVAL_TTL_MS));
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
      payloadJson,
      payloadSha256,
      idempotencyKey,
      expiresAt,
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
      expiresAt: expiresAt.toISOString(),
    },
  });

  return approval;
}

export async function listApprovals(
  ctx: AuthContext,
  status?: "pending" | "approved" | "rejected" | "executed" | "failed" | "expired",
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
  const missionMeta = extractMissionApprovalMetadata(record.payloadJson);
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
  if (missionMeta?.missionId && missionMeta?.missionStepId) {
    await syncMissionStepApprovalOutcome({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      missionId: missionMeta.missionId,
      missionStepId: missionMeta.missionStepId,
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
