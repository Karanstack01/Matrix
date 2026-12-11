import crypto from "node:crypto";
import { z } from "zod";
import { buildExecutionPlan } from "../agents/planner";
import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { generateViaGateway } from "../model-gateway/gateway";
import { recordAuditLog } from "../observability/audit";
import { classifyIntentDeterministically } from "../orchestrator/intent-classifier";
import { MatrixError } from "../shared/errors";
import { authorizeAndExecuteTool } from "../tools/permissions/gateway";
import { getRegisteredTool } from "../tools/registry/registry";

export const MISSION_STATUSES = [
  "draft",
  "awaiting_approval",
  "queued",
  "running",
  "waiting",
  "paused",
  "blocked",
  "completed",
  "failed",
  "cancelled",
] as const;

export const CreateMissionStepSchema = z.object({
  title: z.string().trim().min(1).max(200),
  instruction: z.string().trim().min(1).max(2000),
  toolName: z.string().trim().min(1).max(100).optional(),
  toolInput: z.record(z.unknown()).optional(),
  waitConditionType: z.enum(["whatsapp_reply", "gmail_reply", "time"]).optional(),
  waitTargetRef: z.string().trim().max(200).optional(),
});

export const CreateMissionSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  goal: z.string().trim().min(3).max(2000),
  conversationId: z.string().optional(),
  steps: z.array(CreateMissionStepSchema).max(15).optional(),
  autoStart: z.boolean().default(false),
});

export async function createMission(
  ctx: AuthContext,
  rawInput: unknown,
  requestId: string,
) {
  const input = CreateMissionSchema.parse(rawInput);
  const prisma = getDb();

  let plannedSteps = input.steps;
  if (!plannedSteps || plannedSteps.length === 0) {
    const intent = classifyIntentDeterministically(input.goal);
    const plan = buildExecutionPlan(input.goal, intent);
    plannedSteps = plan.steps.map((s) => ({
      title: s.title,
      instruction: s.title,
      toolName: s.tool,
      toolInput: undefined,
    }));
  }

  for (const s of plannedSteps) {
    if (s.toolName && !getRegisteredTool(s.toolName)) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: `Unknown or unapproved mission tool "${s.toolName}".`,
      });
    }
  }

  const missionTitle = input.title || input.goal.slice(0, 80);
  const mission = await prisma.mission.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      conversationId: input.conversationId ?? null,
      title: missionTitle,
      goal: input.goal,
      status: "draft",
      progress: 0,
    },
  });

  let prevStepId: string | null = null;
  for (let i = 0; i < plannedSteps.length; i++) {
    const s = plannedSteps[i]!;
    const tool = s.toolName ? getRegisteredTool(s.toolName) : undefined;
    const requiresApproval = Boolean(tool && (tool.risk === "write" || tool.risk === "destructive"));
    const createdStep: { id: string } = await prisma.missionStep.create({
      data: {
        missionId: mission.id,
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        stepOrder: i + 1,
        title: s.title,
        instruction: s.instruction,
        dependsOnStepId: prevStepId,
        toolName: s.toolName ?? null,
        toolInputJson: s.toolInput ? JSON.stringify(s.toolInput) : null,
        waitConditionType: s.waitConditionType ?? null,
        waitTargetRef: s.waitTargetRef ?? null,
        requiresApproval,
        status: "pending",
        idempotencyKey: `mstep_${mission.id}_${i + 1}_${crypto.randomBytes(5).toString("hex")}`,
      },
      select: { id: true },
    });
    prevStepId = createdStep.id;
  }

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "mission.created",
    resource: `mission:${mission.id}`,
    outcome: "success",
    detail: { title: missionTitle, stepCount: plannedSteps.length },
  });

  if (input.autoStart) {
    return runOrResumeMission(ctx, mission.id, requestId);
  }

  return getMission(ctx, mission.id);
}

export async function listMissions(ctx: AuthContext, limit = 30) {
  return getDb().mission.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    include: { steps: { orderBy: { stepOrder: "asc" } } },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
}

export async function getMission(ctx: AuthContext, missionId: string) {
  const existing = await getDb().mission.findUnique({
    where: { id: missionId },
    include: { steps: { orderBy: { stepOrder: "asc" } } },
  });
  return assertTenantOwnership(existing, ctx, "Mission");
}

export async function updateMissionState(
  ctx: AuthContext,
  missionId: string,
  action: "pause" | "cancel",
  requestId: string,
) {
  const mission = await getMission(ctx, missionId);
  if (mission.status === "completed" || mission.status === "cancelled") {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Mission is already ${mission.status}.`,
    });
  }

  const prisma = getDb();
  const nextStatus = action === "cancel" ? "cancelled" : "paused";
  if (action === "cancel") {
    await prisma.missionStep.updateMany({
      where: {
        missionId: mission.id,
        status: { in: ["pending", "waiting_approval"] },
      },
      data: { status: "cancelled" },
    });
  }

  const updated = await prisma.mission.update({
    where: { id: mission.id },
    data: {
      status: nextStatus,
      ...(action === "cancel" ? { completedAt: new Date() } : {}),
    },
    include: { steps: { orderBy: { stepOrder: "asc" } } },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: `mission.${action}d`,
    resource: `mission:${mission.id}`,
    outcome: "success",
  });

  return updated;
}

export async function runOrResumeMission(
  ctx: AuthContext,
  missionId: string,
  requestId: string,
) {
  const prisma = getDb();
  const mission = await getMission(ctx, missionId);

  if (mission.status === "cancelled") {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Cancelled mission cannot be resumed.",
    });
  }
  if (mission.status === "completed") {
    return mission;
  }

  await prisma.mission.update({
    where: { id: mission.id },
    data: {
      status: "running",
      startedAt: mission.startedAt ?? new Date(),
      error: null,
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "mission.started",
    resource: `mission:${mission.id}`,
    outcome: "success",
  });

  const priorOutputs: Array<{ stepOrder: number; title: string; output: unknown }> = [];
  let completedCount = 0;

  for (const step of mission.steps) {
    // Re-check cancellation or pause between steps
    const liveMission = await prisma.mission.findUnique({
      where: { id: mission.id },
      select: { status: true },
    });
    if (liveMission?.status === "cancelled" || liveMission?.status === "paused") {
      return getMission(ctx, mission.id);
    }

    // Never re-execute completed steps (resumable idempotency guarantee)
    if (step.status === "completed") {
      completedCount++;
      try {
        priorOutputs.push({
          stepOrder: step.stepOrder,
          title: step.title,
          output: step.outputJson ? JSON.parse(step.outputJson) : null,
        });
      } catch {
        priorOutputs.push({ stepOrder: step.stepOrder, title: step.title, output: null });
      }
      continue;
    }

    if (step.dependsOnStepId) {
      const dep = await prisma.missionStep.findUnique({
        where: { id: step.dependsOnStepId },
        select: { status: true },
      });
      if (!dep || dep.status !== "completed") {
        await prisma.mission.update({
          where: { id: mission.id },
          data: {
            status: "blocked",
            error: `Step ${step.stepOrder} ("${step.title}") is waiting on prerequisite step completion.`,
          },
        });
        return getMission(ctx, mission.id);
      }
    }

    if (step.status === "waiting_approval" && step.approvalId) {
      const apr = await prisma.approval.findUnique({ where: { id: step.approvalId } });
      if (apr?.status === "executed") {
        await prisma.missionStep.update({
          where: { id: step.id },
          data: {
            status: "completed",
            outputJson: apr.resultJson ?? "{}",
            completedAt: new Date(),
          },
        });
        completedCount++;
        continue;
      }
      if (apr && (apr.status === "rejected" || apr.status === "expired" || apr.status === "failed")) {
        await prisma.missionStep.update({
          where: { id: step.id },
          data: { status: "failed", error: `Approval ${apr.status}.`, completedAt: new Date() },
        });
        await prisma.mission.update({
          where: { id: mission.id },
          data: { status: "blocked", error: `Step "${step.title}" approval ${apr.status}.` },
        });
        return getMission(ctx, mission.id);
      }

      await prisma.mission.update({
        where: { id: mission.id },
        data: { status: "awaiting_approval" },
      });
      return getMission(ctx, mission.id);
    }

    if (step.status === "waiting_event") {
      await prisma.mission.update({
        where: { id: mission.id },
        data: { status: "waiting" },
      });
      return getMission(ctx, mission.id);
    }

    if (step.waitConditionType && !step.toolName) {
      await prisma.missionStep.update({
        where: { id: step.id },
        data: { status: "waiting_event", startedAt: new Date() },
      });
      await prisma.mission.update({
        where: { id: mission.id },
        data: {
          status: "waiting",
          progress: Math.round((completedCount / Math.max(mission.steps.length, 1)) * 100),
        },
      });
      await recordAuditLog({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        requestId,
        action: "mission.waiting_event",
        resource: `mission:${mission.id}`,
        outcome: "success",
        detail: {
          stepId: step.id,
          waitConditionType: step.waitConditionType,
          waitTargetRef: step.waitTargetRef,
        },
      });
      return getMission(ctx, mission.id);
    }

    await prisma.missionStep.update({
      where: { id: step.id },
      data: {
        status: "running",
        startedAt: new Date(),
        attempts: { increment: 1 },
        error: null,
      },
    });

    try {
      if (step.toolName) {
        const tool = getRegisteredTool(step.toolName);
        if (!tool) {
          throw new MatrixError({
            code: "NOT_FOUND",
            message: `Tool "${step.toolName}" not found in registry.`,
          });
        }
        const parsedInput = step.toolInputJson
          ? (JSON.parse(step.toolInputJson) as Record<string, unknown>)
          : {};
        const res = await authorizeAndExecuteTool(tool, parsedInput, {
          auth: ctx,
          requestId,
          conversationId: mission.conversationId ?? undefined,
          missionMeta: { missionId: mission.id, missionStepId: step.id },
        });

        if (res.status === "approval_required" && res.approval) {
          await prisma.missionStep.update({
            where: { id: step.id },
            data: {
              status: "waiting_approval",
              approvalId: res.approval.id,
            },
          });
          await prisma.mission.update({
            where: { id: mission.id },
            data: {
              status: "awaiting_approval",
              progress: Math.round((completedCount / Math.max(mission.steps.length, 1)) * 100),
            },
          });
          await recordAuditLog({
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            requestId,
            action: "mission.waiting_approval",
            resource: `mission:${mission.id}`,
            outcome: "success",
            detail: { stepId: step.id, approvalId: res.approval.id },
          });
          return getMission(ctx, mission.id);
        }

        await prisma.missionStep.update({
          where: { id: step.id },
          data: {
            status: "completed",
            outputJson: JSON.stringify(res.output ?? {}).slice(0, 12000),
            completedAt: new Date(),
          },
        });
        priorOutputs.push({ stepOrder: step.stepOrder, title: step.title, output: res.output });
      } else {
        // Synthesis step
        let summaryText = `Completed step "${step.title}" using ${priorOutputs.length} prior step result(s).`;
        try {
          const gw = await generateViaGateway(
            {
              system: "Synthesize concise factual progress strictly from completed mission step outputs. Do not fabricate data.",
              messages: [
                {
                  role: "user",
                  content: `Mission goal: ${mission.goal}\nCurrent step: ${step.instruction}\nCompleted evidence: ${JSON.stringify(priorOutputs).slice(0, 6000)}`,
                },
              ],
              temperature: 0.2,
            },
            {
              auth: ctx,
              requestId,
              taskType: "writing",
              complexity: "moderate",
              requiredCapabilities: ["text"],
              allowFailover: true,
            },
          );
          if (gw.route.providerId !== "mock" && gw.response.text?.trim()) {
            summaryText = gw.response.text.trim();
          }
        } catch {
          // Deterministic summary fallback keeps mission resilient offline
        }
        const outObj = { summary: summaryText, evidenceCount: priorOutputs.length };
        await prisma.missionStep.update({
          where: { id: step.id },
          data: {
            status: "completed",
            outputJson: JSON.stringify(outObj),
            completedAt: new Date(),
          },
        });
        priorOutputs.push({ stepOrder: step.stepOrder, title: step.title, output: outObj });
      }

      completedCount++;
      await prisma.mission.update({
        where: { id: mission.id },
        data: {
          progress: Math.round((completedCount / Math.max(mission.steps.length, 1)) * 100),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Mission step failed";
      await prisma.missionStep.update({
        where: { id: step.id },
        data: { status: "failed", error: msg.slice(0, 500), completedAt: new Date() },
      });
      await prisma.mission.update({
        where: { id: mission.id },
        data: { status: "failed", error: msg.slice(0, 500) },
      });
      await recordAuditLog({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        requestId,
        action: "mission.failed",
        resource: `mission:${mission.id}`,
        outcome: "failure",
        detail: { stepId: step.id, error: msg.slice(0, 200) },
      });
      return getMission(ctx, mission.id);
    }
  }

  const finalSummary = `Mission "${mission.title}" completed (${completedCount}/${mission.steps.length} steps verified).`;
  await prisma.mission.update({
    where: { id: mission.id },
    data: {
      status: "completed",
      progress: 100,
      outcomeSummary: finalSummary,
      artifactsJson: JSON.stringify(
        priorOutputs.map((p) => ({ stepOrder: p.stepOrder, title: p.title })),
      ),
      completedAt: new Date(),
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "mission.completed",
    resource: `mission:${mission.id}`,
    outcome: "success",
    detail: { completedSteps: completedCount },
  });

  return getMission(ctx, mission.id);
}

/**
 * Resumes any tenant-isolated Missions currently waiting on an external reply event
 * (e.g. inbound WhatsApp chat message or Gmail reply matching waitTargetRef).
 */
export async function resumeWaitingMissionsForEvent(
  ctx: AuthContext,
  event: {
    eventType: "whatsapp_reply" | "gmail_reply";
    targetRef: string;
    summary: string;
  },
  requestId: string,
): Promise<string[]> {
  const prisma = getDb();
  const waitingSteps = await prisma.missionStep.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      status: "waiting_event",
      waitConditionType: event.eventType,
    },
    include: { mission: { select: { id: true, status: true } } },
  });

  const normalizedIncoming = event.targetRef.trim().toLowerCase();
  const resumedMissionIds: string[] = [];

  for (const step of waitingSteps) {
    if (step.mission.status === "cancelled" || step.mission.status === "paused") {
      continue;
    }
    const target = (step.waitTargetRef ?? "").trim().toLowerCase();
    const matches =
      !target ||
      normalizedIncoming.includes(target) ||
      target.includes(normalizedIncoming) ||
      normalizedIncoming.split("@")[0] === target.split("@")[0];
    if (!matches) continue;

    await prisma.missionStep.update({
      where: { id: step.id },
      data: {
        status: "completed",
        outputJson: JSON.stringify({
          resumedByEvent: event.eventType,
          targetRef: event.targetRef,
          summary: event.summary.slice(0, 500),
          receivedAt: new Date().toISOString(),
        }),
        completedAt: new Date(),
      },
    });

    await runOrResumeMission(ctx, step.missionId, requestId);
    resumedMissionIds.push(step.missionId);
  }

  return resumedMissionIds;
}
