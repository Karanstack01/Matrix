import crypto from "node:crypto";
import { getDb, type AuthContext } from "../database/client";
import { recordAuditLog } from "../observability/audit";
import { MatrixError } from "../shared/errors";
import { isValidIanaTimeZone } from "../tasks/service";
import { executeWorkflowFlow } from "./engine";
import type { FlowNode } from "./types";

const CRON_PRESETS: Record<string, string> = {
  every_15_min: "*/15 * * * *",
  hourly: "0 * * * *",
  daily_9am: "0 9 * * *",
  weekly_mon_9am: "0 9 * * 1",
};

function parseCronField(field: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  const parts = field.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error(`Empty cron field`);

  for (const part of parts) {
    const [rangePart, stepStr] = part.split("/");
    const step = stepStr !== undefined ? Number(stepStr) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid cron step "${part}"`);
    }

    if (rangePart === "*") {
      for (let v = min; v <= max; v += step) out.add(v);
      continue;
    }

    if (rangePart?.includes("-")) {
      const [sStr, eStr] = rangePart.split("-");
      const s = Number(sStr);
      const e = Number(eStr);
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < min || e > max || s > e) {
        throw new Error(`Invalid cron range "${part}"`);
      }
      for (let v = s; v <= e; v += step) out.add(v);
      continue;
    }

    const single = Number(rangePart);
    if (!Number.isInteger(single) || single < min || single > max) {
      throw new Error(`Invalid cron value "${part}"`);
    }
    out.add(single);
  }

  return out;
}

export function normalizeCronExpression(raw: string): string {
  const trimmed = raw.trim();
  return CRON_PRESETS[trimmed] ?? trimmed;
}

export function validateCronAndComputeNextRun(
  rawCron: string,
  rawTimezone?: string,
  fromDate = new Date(),
): { cron: string; timezone: string; nextRunAt: Date } {
  const cron = normalizeCronExpression(rawCron);
  const fields = cron.split(/\s+/);
  if (fields.length !== 5) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Cron expression must have 5 fields (min hour day month weekday). Received "${rawCron}".`,
    });
  }

  const timezone = rawTimezone?.trim() || "UTC";
  if (!isValidIanaTimeZone(timezone)) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Invalid schedule timezone "${timezone}". Use an IANA timezone like "Asia/Kolkata" or "UTC".`,
    });
  }

  let minutes: Set<number>;
  let hours: Set<number>;
  let daysOfMonth: Set<number>;
  let months: Set<number>;
  let daysOfWeek: Set<number>;
  try {
    minutes = parseCronField(fields[0]!, 0, 59);
    hours = parseCronField(fields[1]!, 0, 23);
    daysOfMonth = parseCronField(fields[2]!, 1, 31);
    months = parseCronField(fields[3]!, 1, 12);
    daysOfWeek = parseCronField(fields[4]!, 0, 6);
  } catch (err) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: err instanceof Error ? err.message : "Invalid cron expression.",
    });
  }

  // Loop-safety limit (Blueprint 11.3): disallow hyper-frequent < 5 minute automated firing
  if (minutes.size > 12) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message:
        "Automation safety limit: schedules cannot fire more frequently than every 5 minutes (use */5 or slower).",
    });
  }

  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hour12: false,
  });

  const WEEKDAY_MAP: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  // Align to next whole minute and scan up to 35 days
  const startMs = Math.floor(fromDate.getTime() / 60_000) * 60_000 + 60_000;
  const maxIterations = 35 * 24 * 60;
  for (let i = 0; i < maxIterations; i++) {
    const candidate = new Date(startMs + i * 60_000);
    const parts = fmt.formatToParts(candidate);
    const getNum = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
    const min = getNum("minute");
    const hr = getNum("hour") % 24;
    const dom = getNum("day");
    const mon = getNum("month");
    const wkName = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
    const dow = WEEKDAY_MAP[wkName] ?? 0;

    if (
      minutes.has(min) &&
      hours.has(hr) &&
      daysOfMonth.has(dom) &&
      months.has(mon) &&
      daysOfWeek.has(dow)
    ) {
      return { cron, timezone, nextRunAt: candidate };
    }
  }

  throw new MatrixError({
    code: "VALIDATION_ERROR",
    message: `No matching execution window found in the next 35 days for cron "${cron}".`,
  });
}

export function extractFlowScheduleConfig(nodes: FlowNode[], fromDate = new Date()): {
  scheduleEnabled: boolean;
  scheduleCron: string | null;
  scheduleTimezone: string | null;
  nextScheduledRunAt: Date | null;
} {
  const schedNode = nodes.find((n) => n.type === "trigger_schedule");
  if (!schedNode || schedNode.config.scheduleEnabled === false || !schedNode.config.cronExpression?.trim()) {
    return {
      scheduleEnabled: false,
      scheduleCron: schedNode?.config.cronExpression?.trim() || null,
      scheduleTimezone: schedNode?.config.scheduleTimezone?.trim() || null,
      nextScheduledRunAt: null,
    };
  }
  const computed = validateCronAndComputeNextRun(
    schedNode.config.cronExpression,
    schedNode.config.scheduleTimezone,
    fromDate,
  );
  return {
    scheduleEnabled: true,
    scheduleCron: computed.cron,
    scheduleTimezone: computed.timezone,
    nextScheduledRunAt: computed.nextRunAt,
  };
}

export async function processDueScheduledFlows(options?: {
  now?: Date;
  tenantId?: string;
  userId?: string;
  requestId?: string;
}): Promise<{
  checkedCount: number;
  triggeredFlowIds: string[];
  failedFlowIds: string[];
}> {
  const now = options?.now ?? new Date();
  const requestId = options?.requestId ?? `fsched_${crypto.randomBytes(6).toString("hex")}`;
  const prisma = getDb();

  const dueFlows = await prisma.workflowFlow.findMany({
    where: {
      status: "active",
      scheduleEnabled: true,
      nextScheduledRunAt: { lte: now },
      ...(options?.tenantId ? { tenantId: options.tenantId } : {}),
      ...(options?.userId ? { userId: options.userId } : {}),
    },
    take: 25,
  });

  const triggeredFlowIds: string[] = [];
  const failedFlowIds: string[] = [];
  const minuteBucket = Math.floor(now.getTime() / 60_000);

  for (const flow of dueFlows) {
    if (!flow.scheduleCron) continue;
    const lockKey = `${flow.id}:${minuteBucket}`;

    let nextRunAt: Date;
    try {
      nextRunAt = validateCronAndComputeNextRun(
        flow.scheduleCron,
        flow.scheduleTimezone ?? "UTC",
        now,
      ).nextRunAt;
    } catch {
      await prisma.workflowFlow.update({
        where: { id: flow.id },
        data: { scheduleEnabled: false, lastRunStatus: "failed" },
      });
      failedFlowIds.push(flow.id);
      continue;
    }

    // Atomic claim + advance nextScheduledRunAt prevents duplicate execution on concurrent ticks
    const claimed = await prisma.workflowFlow.updateMany({
      where: {
        id: flow.id,
        status: "active",
        scheduleEnabled: true,
        nextScheduledRunAt: { lte: now },
        OR: [{ scheduleLockKey: null }, { scheduleLockKey: { not: lockKey } }],
      },
      data: {
        scheduleLockKey: lockKey,
        nextScheduledRunAt: nextRunAt,
      },
    });
    if (claimed.count === 0) continue;

    try {
      const owner = await prisma.user.findUnique({
        where: { id: flow.userId },
        select: { id: true, email: true, name: true, role: true, language: true, memoryEnabled: true },
      });
      if (!owner) continue;

      const auth: AuthContext = {
        userId: owner.id,
        tenantId: flow.tenantId,
        email: owner.email,
        name: owner.name,
        role: owner.role,
        language: owner.language,
        memoryEnabled: owner.memoryEnabled,
      };

      await executeWorkflowFlow({
        flowId: flow.id,
        auth,
        requestId,
        triggerType: "schedule",
        payload: {
          scheduledAt: now.toISOString(),
          cron: flow.scheduleCron,
          timezone: flow.scheduleTimezone ?? "UTC",
        },
      });

      await recordAuditLog({
        tenantId: flow.tenantId,
        userId: flow.userId,
        requestId,
        action: "flow.scheduled_triggered",
        resource: `flow:${flow.id}`,
        outcome: "success",
        detail: { cron: flow.scheduleCron, nextScheduledRunAt: nextRunAt.toISOString() },
      });

      triggeredFlowIds.push(flow.id);
    } catch (err) {
      await recordAuditLog({
        tenantId: flow.tenantId,
        userId: flow.userId,
        requestId,
        action: "flow.scheduled_failed",
        resource: `flow:${flow.id}`,
        outcome: "failure",
        detail: { error: err instanceof Error ? err.message : "Scheduled execution failed" },
      });
      failedFlowIds.push(flow.id);
    }
  }

  return {
    checkedCount: dueFlows.length,
    triggeredFlowIds,
    failedFlowIds,
  };
}
