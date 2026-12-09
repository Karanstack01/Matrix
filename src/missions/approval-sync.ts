import { getDb } from "../database/client";

export function extractMissionApprovalMetadata(payloadJson: string): {
  missionId?: string;
  missionStepId?: string;
} | null {
  try {
    const parsed = JSON.parse(payloadJson) as {
      metadata?: { missionId?: string; missionStepId?: string };
    } | null;
    const meta = parsed?.metadata;
    if (!meta || typeof meta.missionId !== "string" || typeof meta.missionStepId !== "string") {
      return null;
    }
    return meta;
  } catch {
    return null;
  }
}

export async function syncMissionStepApprovalOutcome(params: {
  tenantId: string;
  userId: string;
  missionId: string;
  missionStepId: string;
  approvalId: string;
  outcome: "executed" | "failed" | "rejected";
  result?: unknown;
  error?: string;
}): Promise<void> {
  const prisma = getDb();
  const step = await prisma.missionStep.findUnique({ where: { id: params.missionStepId } });
  if (!step || step.tenantId !== params.tenantId || step.userId !== params.userId) return;

  if (params.outcome === "executed") {
    await prisma.missionStep.update({
      where: { id: step.id },
      data: {
        status: "completed",
        approvalId: params.approvalId,
        outputJson: JSON.stringify(params.result ?? {}),
        error: null,
        completedAt: new Date(),
      },
    });
  } else {
    const msg =
      params.outcome === "rejected"
        ? "Approval rejected or expired."
        : params.error || "Approved mission step execution failed.";
    await prisma.missionStep.update({
      where: { id: step.id },
      data: {
        status: "failed",
        approvalId: params.approvalId,
        error: msg,
        completedAt: new Date(),
      },
    });
  }

  const allSteps = await prisma.missionStep.findMany({
    where: { missionId: params.missionId },
    orderBy: { stepOrder: "asc" },
  });
  const total = Math.max(allSteps.length, 1);
  const completedCount = allSteps.filter((s) => s.status === "completed").length;
  const hasWaiting = allSteps.some((s) => s.status === "waiting_approval");
  const hasFailed = allSteps.some((s) => s.status === "failed");
  const allCompleted = allSteps.length > 0 && completedCount === allSteps.length;

  const nextStatus = allCompleted
    ? "completed"
    : hasFailed
      ? "blocked"
      : hasWaiting
        ? "awaiting_approval"
        : "paused";

  await prisma.mission.update({
    where: { id: params.missionId },
    data: {
      status: nextStatus,
      progress: Math.round((completedCount / total) * 100),
      ...(allCompleted
        ? {
            completedAt: new Date(),
            outcomeSummary: `Completed (${completedCount}/${allSteps.length} steps verified).`,
          }
        : {}),
      ...(params.outcome !== "executed"
        ? { error: params.error || "Step approval rejected or failed." }
        : { error: null }),
    },
  });
}
