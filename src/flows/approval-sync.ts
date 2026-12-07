import { getDb } from "../database/client";
import type { FlowStepTrace } from "./types";

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface FlowApprovalMetadata {
  flowId?: string;
  flowRunId?: string;
  flowNodeId?: string;
}

export function extractFlowApprovalMetadata(payloadJson: string): FlowApprovalMetadata | null {
  const parsed = safeParseJson<{ metadata?: FlowApprovalMetadata } | null>(payloadJson, null);
  const meta = parsed?.metadata;
  if (!meta || typeof meta.flowRunId !== "string" || !meta.flowRunId) {
    return null;
  }
  return meta;
}

/**
 * Synchronizes a linked WorkflowRun (and its parent WorkflowFlow lastRunStatus)
 * whenever a flow-queued human Approval is executed, failed, or rejected.
 */
export async function syncWorkflowRunApprovalOutcome(params: {
  tenantId: string;
  userId: string;
  flowRunId: string;
  flowId?: string;
  flowNodeId?: string;
  approvalId: string;
  outcome: "executed" | "failed" | "rejected";
  result?: unknown;
  error?: string;
}): Promise<void> {
  const prisma = getDb();
  const run = await prisma.workflowRun.findUnique({ where: { id: params.flowRunId } });
  if (!run || run.tenantId !== params.tenantId || run.userId !== params.userId) {
    return;
  }

  const traces = safeParseJson<FlowStepTrace[]>(run.nodeResultsJson, []);
  const updatedTraces = traces.map((step) => {
    const stepApprovalId =
      typeof step.output?.approvalId === "string" ? step.output.approvalId : undefined;
    const matches =
      (params.flowNodeId && step.nodeId === params.flowNodeId) ||
      stepApprovalId === params.approvalId;
    if (!matches) return step;

    if (params.outcome === "executed") {
      return {
        ...step,
        status: "completed" as const,
        error: undefined,
        output: {
          ...step.output,
          status: "executed",
          approvalId: params.approvalId,
          executionResult: params.result ?? {},
        },
      };
    }

    const failureMessage =
      params.outcome === "rejected"
        ? "Approval rejected by user."
        : params.error || "Approved action execution failed.";
    return {
      ...step,
      status: "failed" as const,
      error: failureMessage,
      output: {
        ...step.output,
        status: params.outcome,
        approvalId: params.approvalId,
      },
    };
  });

  const stillWaiting = updatedTraces.some((s) => s.status === "waiting_approval");
  const nextStatus =
    params.outcome === "executed"
      ? stillWaiting
        ? "waiting_approval"
        : "completed"
      : "failed";
  const nextError =
    params.outcome === "executed"
      ? null
      : params.outcome === "rejected"
        ? "Approval rejected by user."
        : params.error || "Approved action execution failed.";
  const completedAt = new Date();

  await prisma.workflowRun.update({
    where: { id: run.id },
    data: {
      status: nextStatus,
      nodeResultsJson: JSON.stringify(updatedTraces),
      error: nextError,
      completedAt,
    },
  });

  await prisma.workflowFlow.update({
    where: { id: params.flowId || run.flowId },
    data: {
      lastRunAt: completedAt,
      lastRunStatus: nextStatus,
    },
  });
}
