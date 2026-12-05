import { NextResponse } from "next/server";
import { withDynamicApiHandler } from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { getDb, type AuthContext } from "@matrix/database/client";
import { executeWorkflowFlow } from "@matrix/flows/engine";
import { verifyFlowWebhookSecret } from "@matrix/flows/service";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";

export const POST = withDynamicApiHandler<{ flowId: string }>(async (req, { requestId, params }) => {
  const flowId = params.flowId;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

  enforceRateLimit({
    key: `flows:webhook:${flowId}:${ip}`,
    maxRequests: 40,
    windowMs: 60_000,
  });

  const flow = await getDb().workflowFlow.findUnique({
    where: { id: flowId },
    include: {
      user: {
        select: { id: true, email: true, name: true, role: true, language: true, memoryEnabled: true },
      },
    },
  });

  if (!flow) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: "Webhook endpoint not found.",
    });
  }

  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const suppliedToken =
    req.headers.get("x-matrix-webhook-secret")?.trim() ||
    bearer ||
    req.nextUrl.searchParams.get("token")?.trim();

  if (!verifyFlowWebhookSecret(flow.webhookSecretEncJson, suppliedToken)) {
    await recordAuditLog({
      tenantId: flow.tenantId,
      userId: flow.userId,
      requestId,
      action: "flow.webhook.unauthorized",
      resource: `flow:${flow.id}`,
      outcome: "blocked",
      detail: { ip },
    });
    throw new MatrixError({
      code: "UNAUTHORIZED",
      message: "Invalid or missing webhook token.",
    });
  }

  if (flow.status !== "active") {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: "This workflow is paused or in draft mode. Set status to Active to accept webhooks.",
    });
  }

  let payload: Record<string, unknown> = {};
  const rawText = await req.text();
  if (rawText.length > 262_144) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Webhook payload exceeds 256 KB limit.",
    });
  }
  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      } else {
        payload = { body: parsed };
      }
    } catch {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Webhook body must be valid JSON.",
      });
    }
  }

  const ownerAuth: AuthContext = {
    userId: flow.userId,
    tenantId: flow.tenantId,
    email: flow.user.email,
    name: flow.user.name,
    role: flow.user.role,
    language: flow.user.language,
    memoryEnabled: flow.user.memoryEnabled,
  };

  const result = await executeWorkflowFlow({
    flowId: flow.id,
    auth: ownerAuth,
    requestId,
    triggerType: "webhook",
    payload,
    isPublicFormSubmission: false,
  });

  return NextResponse.json(
    {
      accepted: true,
      runId: result.run.id,
      status: result.run.status,
    },
    { status: 202 },
  );
});
