import crypto from "node:crypto";
import { z } from "zod";
import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { recordAuditLog } from "../observability/audit";
import { MatrixError } from "../shared/errors";

export const USER_TASK_STATUSES = [
  "proposed",
  "pending",
  "in_progress",
  "waiting",
  "blocked",
  "completed",
  "dismissed",
  "cancelled",
] as const;

export const USER_TASK_CATEGORIES = [
  "user_owes",
  "reply_owed",
  "waiting_on_other",
  "general",
] as const;

export const USER_TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export const REMINDER_RECURRENCES = ["none", "daily", "weekly", "monthly"] as const;

export const REMINDER_CHANNELS = ["in_app", "whatsapp_self", "whatsapp_chat"] as const;

export const QuietHoursSchema = z.object({
  enabled: z.boolean().default(false),
  startHour: z.number().int().min(0).max(23).default(22),
  endHour: z.number().int().min(0).max(23).default(7),
});

export type QuietHoursConfig = z.infer<typeof QuietHoursSchema>;

export const CreateUserTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  category: z.enum(USER_TASK_CATEGORIES).optional(),
  responsibleContact: z.string().trim().max(160).optional(),
  sourceType: z.enum(["manual", "chat", "gmail", "whatsapp", "mission"]).optional(),
  sourceRef: z.string().trim().max(250).optional(),
  evidence: z.string().max(600).optional(),
  priority: z.enum(USER_TASK_PRIORITIES).default("medium"),
  status: z.enum(USER_TASK_STATUSES).default("pending"),
  dueAt: z.string().datetime().optional(),
  timezone: z.string().max(80).optional(),
  projectId: z.string().optional(),
  conversationId: z.string().optional(),
  missionId: z.string().optional(),
});

export const UpdateUserTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  category: z.enum(USER_TASK_CATEGORIES).nullable().optional(),
  responsibleContact: z.string().trim().max(160).nullable().optional(),
  completionEvidence: z.string().max(600).nullable().optional(),
  status: z.enum(USER_TASK_STATUSES).optional(),
  priority: z.enum(USER_TASK_PRIORITIES).optional(),
  dueAt: z.string().datetime().nullable().optional(),
  timezone: z.string().max(80).nullable().optional(),
});

export const CreateReminderSchema = z.object({
  title: z.string().trim().min(1).max(200),
  message: z.string().max(2000).optional(),
  scheduledFor: z.string().datetime(),
  timezone: z.string().max(80).optional(),
  recurrence: z.enum(REMINDER_RECURRENCES).default("none"),
  channel: z.enum(REMINDER_CHANNELS).default("in_app"),
  targetJid: z.string().trim().max(160).optional(),
  approvalId: z.string().trim().max(120).optional(),
  repeatIntervalMinutes: z.number().int().min(5).max(1440).optional(),
  repeatUntilConfirmed: z.boolean().default(false),
  taskId: z.string().optional(),
  quietHoursRespect: z.boolean().default(true),
});

export const UpdateReminderSchema = z.object({
  action: z.enum(["confirm", "snooze", "cancel", "update"]).default("update"),
  snoozeMinutes: z.number().int().min(5).max(10080).default(30),
  title: z.string().trim().min(1).max(200).optional(),
  message: z.string().max(2000).nullable().optional(),
  scheduledFor: z.string().datetime().optional(),
});

export function isValidIanaTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function getLocalHour(date: Date, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hour12: false,
  });
  const hr = Number(fmt.format(date));
  return Number.isFinite(hr) ? hr % 24 : date.getUTCHours();
}

export function isWithinQuietHours(
  date: Date,
  timeZone: string,
  quietHours?: QuietHoursConfig | null,
): boolean {
  if (!quietHours || !quietHours.enabled) return false;
  const { startHour, endHour } = quietHours;
  if (startHour === endHour) return false;
  const hour = getLocalHour(date, timeZone);
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Wraps across midnight (e.g. 22 -> 07)
  return hour >= startHour || hour < endHour;
}

export function computeNextQuietHoursExit(
  date: Date,
  timeZone: string,
  quietHours: QuietHoursConfig,
): Date {
  // Step forward in 30-min increments up to 24h until local clock exits quiet window cleanly
  for (let mins = 30; mins <= 24 * 60; mins += 30) {
    const candidate = new Date(date.getTime() + mins * 60_000);
    if (!isWithinQuietHours(candidate, timeZone, quietHours)) {
      return candidate;
    }
  }
  return new Date(date.getTime() + 8 * 60 * 60_000);
}

export function computeNextRecurrence(
  current: Date,
  recurrence: (typeof REMINDER_RECURRENCES)[number],
): Date | null {
  if (recurrence === "daily") {
    return new Date(current.getTime() + 24 * 60 * 60_000);
  }
  if (recurrence === "weekly") {
    return new Date(current.getTime() + 7 * 24 * 60 * 60_000);
  }
  if (recurrence === "monthly") {
    const next = new Date(current.getTime());
    next.setUTCMonth(next.getUTCMonth() + 1);
    return next;
  }
  return null;
}

export async function resolveUserTimeZoneOrThrow(
  ctx: AuthContext,
  explicitTimezone?: string,
): Promise<string> {
  if (explicitTimezone?.trim()) {
    if (!isValidIanaTimeZone(explicitTimezone.trim())) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: `Invalid IANA timezone "${explicitTimezone}". Example: "Asia/Kolkata" or "America/New_York".`,
      });
    }
    return explicitTimezone.trim();
  }

  const user = await getDb().user.findUnique({
    where: { id: ctx.userId },
    select: { timezone: true },
  });
  if (user?.timezone && isValidIanaTimeZone(user.timezone)) {
    return user.timezone;
  }

  throw new MatrixError({
    code: "VALIDATION_ERROR",
    message:
      "Explicit timezone is required because your profile timezone is not configured yet (e.g. 'Asia/Kolkata' or 'UTC').",
  });
}

export async function createUserTask(
  ctx: AuthContext,
  rawInput: unknown,
  requestId: string,
) {
  const input = CreateUserTaskSchema.parse(rawInput);
  if (input.timezone && !isValidIanaTimeZone(input.timezone)) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Invalid IANA timezone "${input.timezone}".`,
    });
  }

  const task = await getDb().userTask.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      projectId: input.projectId ?? null,
      conversationId: input.conversationId ?? null,
      missionId: input.missionId ?? null,
      title: input.title,
      description: input.description?.trim() || null,
      category: input.category ?? "general",
      responsibleContact: input.responsibleContact?.trim() || null,
      sourceType: input.sourceType ?? "manual",
      sourceRef: input.sourceRef?.trim() || null,
      evidence: input.evidence?.trim() || null,
      status: input.status,
      priority: input.priority,
      dueAt: input.dueAt ? new Date(input.dueAt) : null,
      timezone: input.timezone ?? null,
      completedAt: input.status === "completed" ? new Date() : null,
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "user_task.created",
    resource: `user_task:${task.id}`,
    outcome: "success",
    detail: { priority: task.priority, status: task.status, category: task.category },
  });

  return task;
}

export async function listUserTasks(
  ctx: AuthContext,
  options?: { status?: string; limit?: number },
) {
  return getDb().userTask.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(options?.status ? { status: options.status } : {}),
    },
    orderBy: [{ status: "asc" }, { dueAt: "asc" }, { createdAt: "desc" }],
    take: options?.limit ?? 50,
  });
}

export async function updateUserTask(
  ctx: AuthContext,
  taskId: string,
  rawPatch: unknown,
  requestId: string,
) {
  const patch = UpdateUserTaskSchema.parse(rawPatch);
  if (patch.timezone && !isValidIanaTimeZone(patch.timezone)) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Invalid IANA timezone "${patch.timezone}".`,
    });
  }

  const prisma = getDb();
  const existing = await prisma.userTask.findUnique({ where: { id: taskId } });
  const task = assertTenantOwnership(existing, ctx, "UserTask");

  const nextCompletedAt =
    patch.status === "completed"
      ? task.completedAt ?? new Date()
      : patch.status !== undefined
        ? null
        : undefined;

  const updated = await prisma.userTask.update({
    where: { id: task.id },
    data: {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.responsibleContact !== undefined
        ? { responsibleContact: patch.responsibleContact }
        : {}),
      ...(patch.completionEvidence !== undefined
        ? { completionEvidence: patch.completionEvidence }
        : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.dueAt !== undefined
        ? { dueAt: patch.dueAt ? new Date(patch.dueAt) : null }
        : {}),
      ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
      ...(nextCompletedAt !== undefined ? { completedAt: nextCompletedAt } : {}),
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "user_task.updated",
    resource: `user_task:${task.id}`,
    outcome: "success",
    detail: { status: updated.status },
  });

  return updated;
}

export async function deleteUserTask(ctx: AuthContext, taskId: string, requestId: string) {
  const prisma = getDb();
  const existing = await prisma.userTask.findUnique({ where: { id: taskId } });
  const task = assertTenantOwnership(existing, ctx, "UserTask");
  await prisma.userTask.delete({ where: { id: task.id } });
  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "user_task.deleted",
    resource: `user_task:${task.id}`,
    outcome: "success",
  });
  return { deleted: true, id: task.id };
}

function buildDeliveryKey(scheduledFor: Date): string {
  return `rem_${scheduledFor.toISOString()}_${crypto.randomBytes(6).toString("hex")}`;
}

export async function createReminder(
  ctx: AuthContext,
  rawInput: unknown,
  requestId: string,
) {
  const input = CreateReminderSchema.parse(rawInput);
  const timezone = await resolveUserTimeZoneOrThrow(ctx, input.timezone);
  const scheduledFor = new Date(input.scheduledFor);

  const prisma = getDb();
  if (input.taskId) {
    const task = await prisma.userTask.findUnique({ where: { id: input.taskId } });
    assertTenantOwnership(task, ctx, "UserTask");
  }

  if (input.channel === "whatsapp_chat") {
    if (!input.targetJid?.trim()) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Scheduling a WhatsApp message to another contact requires targetJid.",
      });
    }
    if (!input.approvalId?.trim()) {
      throw new MatrixError({
        code: "POLICY_BLOCKED",
        message:
          "Scheduling an outbound WhatsApp message requires an approved action approvalId.",
      });
    }
    const approval = await prisma.approval.findUnique({ where: { id: input.approvalId.trim() } });
    const ownedApproval = assertTenantOwnership(approval, ctx, "Approval");
    if (ownedApproval.status !== "approved" && ownedApproval.status !== "executed") {
      throw new MatrixError({
        code: "POLICY_BLOCKED",
        message: `Approval "${ownedApproval.id}" is "${ownedApproval.status}" and not approved for scheduled send.`,
      });
    }
  }

  const repeatIntervalMinutes = input.repeatUntilConfirmed
    ? input.repeatIntervalMinutes ?? 30
    : input.repeatIntervalMinutes ?? null;

  const reminder = await prisma.reminder.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      taskId: input.taskId ?? null,
      title: input.title,
      message: input.message?.trim() || null,
      scheduledFor,
      timezone,
      recurrence: input.recurrence,
      channel: input.channel,
      targetJid: input.targetJid?.trim() || null,
      approvalId: input.approvalId?.trim() || null,
      repeatIntervalMinutes,
      repeatUntilConfirmed: input.repeatUntilConfirmed,
      maxAttempts: input.repeatUntilConfirmed ? 10 : 3,
      status: "pending",
      quietHoursRespect: input.quietHoursRespect,
      deliveryKey: buildDeliveryKey(scheduledFor),
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "reminder.scheduled",
    resource: `reminder:${reminder.id}`,
    outcome: "success",
    detail: {
      scheduledFor: scheduledFor.toISOString(),
      timezone,
      recurrence: reminder.recurrence,
      channel: reminder.channel,
      repeatUntilConfirmed: reminder.repeatUntilConfirmed,
    },
  });

  return reminder;
}

export async function listReminders(
  ctx: AuthContext,
  options?: { status?: string; limit?: number },
) {
  return getDb().reminder.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(options?.status ? { status: options.status } : {}),
    },
    orderBy: [{ scheduledFor: "asc" }, { createdAt: "desc" }],
    take: options?.limit ?? 50,
  });
}

export async function confirmReminder(
  ctx: AuthContext,
  reminderId: string,
  requestId: string,
) {
  const prisma = getDb();
  const existing = await prisma.reminder.findUnique({ where: { id: reminderId } });
  const reminder = assertTenantOwnership(existing, ctx, "Reminder");
  const updated = await prisma.reminder.update({
    where: { id: reminder.id },
    data: {
      status: "confirmed",
      confirmedAt: new Date(),
      repeatUntilConfirmed: false,
    },
  });
  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "reminder.confirmed",
    resource: `reminder:${reminder.id}`,
    outcome: "success",
  });
  return updated;
}

export async function updateReminderAction(
  ctx: AuthContext,
  reminderId: string,
  rawPatch: unknown,
  requestId: string,
) {
  const patch = UpdateReminderSchema.parse(rawPatch);
  if (patch.action === "confirm") {
    return confirmReminder(ctx, reminderId, requestId);
  }
  if (patch.action === "cancel") {
    return cancelReminder(ctx, reminderId, requestId);
  }

  const prisma = getDb();
  const existing = await prisma.reminder.findUnique({ where: { id: reminderId } });
  const reminder = assertTenantOwnership(existing, ctx, "Reminder");

  if (patch.action === "snooze") {
    const nextDate = new Date(Date.now() + patch.snoozeMinutes * 60_000);
    const updated = await prisma.reminder.update({
      where: { id: reminder.id },
      data: {
        status: "pending",
        scheduledFor: nextDate,
        deliveryKey: buildDeliveryKey(nextDate),
      },
    });
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "reminder.snoozed",
      resource: `reminder:${reminder.id}`,
      outcome: "success",
      detail: { snoozeMinutes: patch.snoozeMinutes, scheduledFor: nextDate.toISOString() },
    });
    return updated;
  }

  const nextSchedule = patch.scheduledFor ? new Date(patch.scheduledFor) : undefined;
  const updated = await prisma.reminder.update({
    where: { id: reminder.id },
    data: {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.message !== undefined ? { message: patch.message } : {}),
      ...(nextSchedule
        ? { scheduledFor: nextSchedule, deliveryKey: buildDeliveryKey(nextSchedule) }
        : {}),
    },
  });
  return updated;
}

export async function cancelReminder(ctx: AuthContext, reminderId: string, requestId: string) {
  const prisma = getDb();
  const existing = await prisma.reminder.findUnique({ where: { id: reminderId } });
  const reminder = assertTenantOwnership(existing, ctx, "Reminder");
  const updated = await prisma.reminder.update({
    where: { id: reminder.id },
    data: { status: "cancelled" },
  });
  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "reminder.cancelled",
    resource: `reminder:${reminder.id}`,
    outcome: "success",
  });
  return updated;
}

export interface ProcessDueRemindersResult {
  checkedCount: number;
  deliveredIds: string[];
  deferredQuietIds: string[];
  failedIds: string[];
}

export async function processDueReminders(options?: {
  now?: Date;
  tenantId?: string;
  userId?: string;
  limit?: number;
  requestId?: string;
}): Promise<ProcessDueRemindersResult> {
  const now = options?.now ?? new Date();
  const requestId = options?.requestId ?? `cron_${crypto.randomBytes(6).toString("hex")}`;
  const prisma = getDb();

  const dueRows = await prisma.reminder.findMany({
    where: {
      status: "pending",
      scheduledFor: { lte: now },
      ...(options?.tenantId ? { tenantId: options.tenantId } : {}),
      ...(options?.userId ? { userId: options.userId } : {}),
    },
    orderBy: { scheduledFor: "asc" },
    take: options?.limit ?? 50,
  });

  const deliveredIds: string[] = [];
  const deferredQuietIds: string[] = [];
  const failedIds: string[] = [];

  for (const row of dueRows) {
    // Atomic claim prevents duplicate delivery across overlapping cron ticks
    const claimed = await prisma.reminder.updateMany({
      where: {
        id: row.id,
        status: "pending",
        scheduledFor: { lte: now },
      },
      data: {
        status: "processing",
        lastAttemptAt: now,
        attempts: { increment: 1 },
      },
    });
    if (claimed.count === 0) continue;

    try {
      const owner = await prisma.user.findUnique({
        where: { id: row.userId },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          language: true,
          memoryEnabled: true,
          quietHoursJson: true,
        },
      });
      let quietCfg: QuietHoursConfig | null = null;
      if (owner?.quietHoursJson) {
        try {
          quietCfg = QuietHoursSchema.parse(JSON.parse(owner.quietHoursJson));
        } catch {
          quietCfg = null;
        }
      }

      if (row.quietHoursRespect && isWithinQuietHours(now, row.timezone, quietCfg)) {
        const nextAllowed = computeNextQuietHoursExit(now, row.timezone, quietCfg!);
        await prisma.reminder.update({
          where: { id: row.id },
          data: {
            status: "pending",
            scheduledFor: nextAllowed,
            attempts: row.attempts, // Quiet-hours deferral is not a delivery failure
            deliveryKey: buildDeliveryKey(nextAllowed),
          },
        });
        deferredQuietIds.push(row.id);
        continue;
      }

      let deliveredVia = "in_app";
      if ((row.channel === "whatsapp_self" || row.channel === "whatsapp_chat") && owner) {
        const ownerAuth: AuthContext = {
          userId: owner.id,
          tenantId: row.tenantId,
          email: owner.email,
          name: owner.name,
          role: owner.role,
          language: owner.language,
          memoryEnabled: owner.memoryEnabled,
        };
        const waSession = await prisma.whatsAppWebSession.findUnique({
          where: {
            tenantId_userId: { tenantId: row.tenantId, userId: owner.id },
          },
        });
        if (!waSession || waSession.status !== "connected") {
          throw new Error("WhatsApp Web Linked Device is disconnected; reconnect to send.");
        }

        const targetTo =
          row.channel === "whatsapp_self"
            ? waSession.phoneJid || waSession.phoneNumber || ""
            : row.targetJid || "";
        if (!targetTo) {
          throw new Error("Missing WhatsApp destination for scheduled reminder.");
        }

        if (row.channel === "whatsapp_chat") {
          if (!row.approvalId) {
            throw new Error("External WhatsApp scheduled message missing required approval.");
          }
          const apr = await prisma.approval.findUnique({ where: { id: row.approvalId } });
          if (!apr || apr.tenantId !== row.tenantId || apr.userId !== owner.id || (apr.status !== "approved" && apr.status !== "executed")) {
            throw new Error("External WhatsApp scheduled message approval is missing or rejected.");
          }
        }

        const { sendWhatsAppWebText } = await import("../tools/whatsapp/web-gateway");
        const bodyText = row.message?.trim()
          ? `*Reminder:* ${row.title}\n${row.message.trim()}`
          : `*Reminder:* ${row.title}`;
        await sendWhatsAppWebText(ownerAuth, {
          to: targetTo,
          text: bodyText,
          markAsAiReply: true,
        });
        deliveredVia = row.channel;
      }

      let nextOccurrence = computeNextRecurrence(
        row.scheduledFor,
        row.recurrence as (typeof REMINDER_RECURRENCES)[number],
      );

      // Repeat-until-confirmed nudge loop (bounded by maxAttempts)
      if (!nextOccurrence && row.repeatUntilConfirmed && !row.confirmedAt) {
        const attemptNumber = row.attempts + 1;
        if (attemptNumber < row.maxAttempts) {
          const mins = row.repeatIntervalMinutes ?? 30;
          nextOccurrence = new Date(now.getTime() + mins * 60_000);
        }
      }

      await prisma.reminder.update({
        where: { id: row.id },
        data: nextOccurrence
          ? {
              status: "pending",
              scheduledFor: nextOccurrence,
              deliveredAt: now,
              deliveredVia,
              attempts: row.repeatUntilConfirmed ? row.attempts + 1 : 0,
              lastError: null,
              deliveryKey: buildDeliveryKey(nextOccurrence),
            }
          : {
              status: "delivered",
              deliveredAt: now,
              deliveredVia,
              lastError: null,
            },
      });

      await recordAuditLog({
        tenantId: row.tenantId,
        userId: row.userId,
        requestId,
        action: "reminder.delivered",
        resource: `reminder:${row.id}`,
        outcome: "success",
        detail: {
          title: row.title,
          channel: row.channel,
          deliveredVia,
          recurrence: row.recurrence,
          repeatUntilConfirmed: row.repeatUntilConfirmed,
          nextScheduledFor: nextOccurrence?.toISOString() ?? null,
        },
      });

      deliveredIds.push(row.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Reminder delivery failed";
      const nextStatus = row.attempts + 1 >= row.maxAttempts ? "failed" : "pending";
      await prisma.reminder.update({
        where: { id: row.id },
        data: {
          status: nextStatus,
          lastError: msg.slice(0, 300),
        },
      });
      failedIds.push(row.id);
    }
  }

  return {
    checkedCount: dueRows.length,
    deliveredIds,
    deferredQuietIds,
    failedIds,
  };
}
