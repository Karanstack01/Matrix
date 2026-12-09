import crypto from "node:crypto";
import { getDb } from "../database/client";
import { processDueScheduledFlows } from "../flows/schedule";
import { pruneExpiredMemories } from "../memory/service";
import { logEvent } from "../observability/logger";
import { processDueReminders } from "../tasks/service";

export interface SchedulerTickSummary {
  requestId: string;
  ranAt: string;
  recoveredStaleReminders: number;
  recoveredStaleJobs: number;
  prunedMemories: number;
  reminders: {
    checkedCount: number;
    deliveredIds: string[];
    deferredQuietIds: string[];
    failedIds: string[];
  };
  scheduledFlows: {
    checkedCount: number;
    triggeredFlowIds: string[];
    failedFlowIds: string[];
  };
}

/**
 * Recovers orphaned "processing"/"running" reminders & jobs after an unexpected process restart,
 * prunes expired memories, and dispatches all due reminders idempotently.
 */
export async function runSchedulerTick(options?: {
  now?: Date;
  tenantId?: string;
  userId?: string;
  requestId?: string;
}): Promise<SchedulerTickSummary> {
  const now = options?.now ?? new Date();
  const requestId = options?.requestId ?? `tick_${crypto.randomBytes(6).toString("hex")}`;
  const prisma = getDb();

  const staleThreshold = new Date(now.getTime() - 5 * 60_000);
  const [staleReminders, staleJobs, pruned] = await Promise.all([
    prisma.reminder.updateMany({
      where: {
        status: "processing",
        lastAttemptAt: { lte: staleThreshold },
        ...(options?.tenantId ? { tenantId: options.tenantId } : {}),
        ...(options?.userId ? { userId: options.userId } : {}),
      },
      data: { status: "pending" },
    }),
    prisma.job.updateMany({
      where: {
        status: "running",
        updatedAt: { lte: staleThreshold },
        ...(options?.tenantId ? { tenantId: options.tenantId } : {}),
        ...(options?.userId ? { userId: options.userId } : {}),
      },
      data: {
        status: "failed",
        error: "Recovered orphaned background job after server restart or timeout.",
      },
    }),
    options?.tenantId && options?.userId
      ? pruneExpiredMemories({
          tenantId: options.tenantId,
          userId: options.userId,
          email: "",
          name: "",
          role: "member",
          language: "en",
          memoryEnabled: true,
        })
      : pruneExpiredMemories(),
  ]);

  const [reminders, scheduledFlows] = await Promise.all([
    processDueReminders({
      now,
      tenantId: options?.tenantId,
      userId: options?.userId,
      requestId,
    }),
    processDueScheduledFlows({
      now,
      tenantId: options?.tenantId,
      userId: options?.userId,
      requestId,
    }),
  ]);

  logEvent("info", "Internal DB scheduler tick completed", {
    requestId,
    component: "scheduler",
    delivered: reminders.deliveredIds.length,
    deferredQuiet: reminders.deferredQuietIds.length,
    failed: reminders.failedIds.length,
    triggeredFlows: scheduledFlows.triggeredFlowIds.length,
    recoveredStaleReminders: staleReminders.count,
    recoveredStaleJobs: staleJobs.count,
    prunedMemories: pruned.deletedCount,
  });

  return {
    requestId,
    ranAt: now.toISOString(),
    recoveredStaleReminders: staleReminders.count,
    recoveredStaleJobs: staleJobs.count,
    prunedMemories: pruned.deletedCount,
    reminders,
    scheduledFlows,
  };
}

declare global {
  var __matrixSchedulerStarted: boolean | undefined;
}

export function ensureInternalSchedulerStarted(intervalMs = 60_000) {
  if (process.env.NODE_ENV === "test") return;
  if (globalThis.__matrixSchedulerStarted) return;
  globalThis.__matrixSchedulerStarted = true;

  const timer = setInterval(() => {
    runSchedulerTick().catch(() => undefined);
  }, intervalMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
}
