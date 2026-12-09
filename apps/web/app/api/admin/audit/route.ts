import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const prisma = getDb();

  const [auditLogs, evaluations, toolExecutions, approvals, missions, scheduledFlows, mcpServers] =
    await Promise.all([
      prisma.auditLog.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        orderBy: { createdAt: "desc" },
        take: 60,
      }),
      prisma.evaluation.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.toolExecution.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.approval.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        select: { status: true, createdAt: true, decidedAt: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.mission.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        select: {
          id: true,
          title: true,
          status: true,
          progress: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 15,
      }),
      prisma.workflowFlow.findMany({
        where: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          scheduleEnabled: true,
        },
        select: {
          id: true,
          name: true,
          status: true,
          scheduleCron: true,
          scheduleTimezone: true,
          nextScheduledRunAt: true,
          lastRunAt: true,
          lastRunStatus: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 20,
      }),
      prisma.mcpServer.findMany({
        where: { tenantId: auth.tenantId, userId: auth.userId },
        select: {
          id: true,
          name: true,
          status: true,
          enabled: true,
          lastSyncedAt: true,
          _count: { select: { tools: true } },
        },
      }),
    ]);

  const totalToolCalls = toolExecutions.length;
  const avgToolLatencyMs =
    totalToolCalls > 0
      ? Math.round(toolExecutions.reduce((acc, t) => acc + t.durationMs, 0) / totalToolCalls)
      : 0;
  const toolFailures = toolExecutions.filter((t) => t.status === "failed").length;
  const toolTimeouts = toolExecutions.filter((t) => t.errorCode === "TIMEOUT").length;

  const decidedApprovals = approvals.filter((a) => a.decidedAt);
  const avgWaitMs =
    decidedApprovals.length > 0
      ? Math.round(
          decidedApprovals.reduce(
            (acc, a) => acc + Math.max(0, a.decidedAt!.getTime() - a.createdAt.getTime()),
            0,
          ) / decidedApprovals.length,
        )
      : 0;

  return NextResponse.json({
    auditLogs,
    evaluations,
    toolExecutions,
    toolMetrics: {
      totalToolCalls,
      avgToolLatencyMs,
      toolFailures,
      toolTimeouts,
    },
    approvalStats: {
      pending: approvals.filter((a) => a.status === "pending").length,
      executed: approvals.filter((a) => a.status === "executed").length,
      failed: approvals.filter((a) => a.status === "failed").length,
      expired: approvals.filter((a) => a.status === "expired").length,
      rejected: approvals.filter((a) => a.status === "rejected").length,
      avgWaitMs,
    },
    missions,
    scheduledFlows,
    mcpServers,
  });
});
