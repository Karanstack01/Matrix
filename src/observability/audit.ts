import { getDb } from "../database/client";
import { logEvent, redactValue } from "./logger";

export interface AuditInput {
  tenantId: string;
  userId: string;
  requestId: string;
  action: string;
  resource: string;
  outcome: "success" | "blocked" | "failure";
  detail?: Record<string, unknown>;
}

export async function recordAuditLog(input: AuditInput): Promise<void> {
  const safeDetail = input.detail ? redactValue(input.detail) : undefined;
  logEvent(input.outcome === "failure" ? "warn" : "info", `audit:${input.action}`, {
    requestId: input.requestId,
    tenantId: input.tenantId,
    userId: input.userId,
    resource: input.resource,
    outcome: input.outcome,
  });

  try {
    await getDb().auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        requestId: input.requestId,
        action: input.action,
        resource: input.resource,
        outcome: input.outcome,
        detailJson: safeDetail ? JSON.stringify(safeDetail) : null,
      },
    });
  } catch (err) {
    logEvent("error", "Failed to persist audit log", {
      requestId: input.requestId,
      error: err instanceof Error ? err.message : "unknown",
    });
  }
}

export interface UsageInput {
  tenantId: string;
  userId: string;
  requestId: string;
  providerId: string;
  modelId: string;
  taskType: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
  estimatedCostUsd?: number;
  status: "success" | "error" | "failover";
  errorCode?: string;
}

export async function recordModelUsage(input: UsageInput): Promise<void> {
  try {
    await getDb().modelUsage.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        requestId: input.requestId,
        providerId: input.providerId,
        modelId: input.modelId,
        taskType: input.taskType,
        inputTokens: input.inputTokens ?? 0,
        outputTokens: input.outputTokens ?? 0,
        latencyMs: input.latencyMs,
        estimatedCostUsd: input.estimatedCostUsd ?? 0,
        status: input.status,
        errorCode: input.errorCode ?? null,
      },
    });
  } catch (err) {
    logEvent("error", "Failed to record model usage", {
      requestId: input.requestId,
      error: err instanceof Error ? err.message : "unknown",
    });
  }
}
