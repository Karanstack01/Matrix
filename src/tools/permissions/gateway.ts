import { assertTenantOwnership, getDb } from "../../database/client";
import { recordAuditLog } from "../../observability/audit";
import { MatrixError } from "../../shared/errors";
import type { MatrixTool, ToolContext, ToolRisk } from "../registry/types";
import { satisfiesGoogleScope } from "../gmail/oauth";
import { createPendingApproval, inspectApprovalIntegrity } from "./approvals";

const DEFAULT_TOOL_TIMEOUT_MS = 30_000;

async function runToolWithTimeout<T>(
  toolName: string,
  timeoutMs: number,
  idempotent: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return fn();
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new MatrixError({
              code: "TIMEOUT",
              retryable: idempotent,
              message: `Tool "${toolName}" timed out after ${timeoutMs}ms.`,
            }),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const DEFAULT_POLICY_BY_RISK: Record<ToolRisk, "allow" | "ask"> = {
  read: "allow",
  draft: "allow",
  write: "ask",
  destructive: "ask",
};

const HARD_BLOCKED_TOOLS = new Set([
  "financial_transfer",
  "bank_payment",
  "execute_shell",
]);

export interface ToolGatewayResult<TOutput = unknown> {
  status: "executed" | "approval_required" | "denied";
  toolName: string;
  risk: ToolRisk;
  output?: TOutput;
  approval?: {
    id: string;
    previewTitle: string;
    previewSummary: string;
    payload: Record<string, unknown>;
  };
  reason?: string;
}

/**
 * Authorizes, validates, and executes any MATRIX tool call on the server.
 * Write and destructive actions ALWAYS require explicit prior approval and preview.
 */
export async function authorizeAndExecuteTool<TInput, TOutput>(
  tool: MatrixTool<TInput, TOutput>,
  rawInput: unknown,
  context: ToolContext,
): Promise<ToolGatewayResult<TOutput>> {
  const prisma = getDb();
  const start = Date.now();

  if (HARD_BLOCKED_TOOLS.has(tool.name)) {
    await recordAuditLog({
      tenantId: context.auth.tenantId,
      userId: context.auth.userId,
      requestId: context.requestId,
      action: "tool.blocked",
      resource: `tool:${tool.name}`,
      outcome: "blocked",
      detail: { reason: "Excluded high-risk capability" },
    });
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: `Tool "${tool.name}" is prohibited by MATRIX safety policy.`,
    });
  }

  // Validate input contract strictly via Zod
  const parsed = tool.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Invalid arguments for tool "${tool.name}".`,
      details: { issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
    });
  }
  const input = parsed.data;

  // Check user/tenant permission override
  const perm = await prisma.toolPermission.findUnique({
    where: {
      tenantId_userId_toolName: {
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        toolName: tool.name,
      },
    },
  });

  if (perm?.policy === "deny") {
    await prisma.toolExecution.create({
      data: {
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        toolName: tool.name,
        risk: tool.risk,
        status: "denied",
        inputJson: JSON.stringify(input),
        errorCode: "TOOL_PERMISSION_DENIED",
      },
    });
    throw new MatrixError({
      code: "TOOL_PERMISSION_DENIED",
      message: `Permission denied for tool "${tool.name}".`,
    });
  }

  const effectivePolicy =
    tool.risk === "write" || tool.risk === "destructive"
      ? "ask" // Write/destructive tools ALWAYS enforce explicit confirmation gate
      : perm?.policy ?? DEFAULT_POLICY_BY_RISK[tool.risk];

  if (effectivePolicy === "ask" && !context.confirmedByUser) {
    const basePreview = tool.buildPreview
      ? tool.buildPreview(input)
      : {
          title: `Confirm ${tool.name}`,
          summary: `Approve execution of "${tool.name}" (${tool.risk} action).`,
          target: tool.name,
          consequences: [`Executes ${tool.risk} operation ${tool.name}`],
          payload: input as Record<string, unknown>,
        };
    const extraMeta = {
      ...(context.flowMeta ?? {}),
      ...(context.missionMeta ?? {}),
    };
    const preview =
      Object.keys(extraMeta).length > 0
        ? {
            ...basePreview,
            metadata: {
              ...(basePreview.metadata ?? {}),
              ...extraMeta,
            },
          }
        : basePreview;

    const approval = await createPendingApproval({
      auth: context.auth,
      conversationId: context.conversationId,
      toolName: tool.name,
      risk: tool.risk === "destructive" ? "destructive" : "write",
      preview,
      requestId: context.requestId,
    });

    await prisma.toolExecution.create({
      data: {
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        toolName: tool.name,
        risk: tool.risk,
        status: "pending_approval",
        inputJson: JSON.stringify(input),
      },
    });

    return {
      status: "approval_required",
      toolName: tool.name,
      risk: tool.risk,
      approval: {
        id: approval.id,
        previewTitle: approval.previewTitle,
        previewSummary: approval.previewSummary,
        payload: preview.payload,
      },
    };
  }

  // If executing via an approved action ID, verify ownership & idempotency
  if (context.approvedActionId) {
    const apr = await prisma.approval.findUnique({
      where: { id: context.approvedActionId },
    });
    const owned = assertTenantOwnership(apr, context.auth, "Approval");
    if (owned.status === "executed") {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "This approval has already been executed (idempotency guard).",
      });
    }
    if (owned.status === "rejected" || owned.status === "expired") {
      throw new MatrixError({
        code: "TOOL_PERMISSION_DENIED",
        message: `Cannot execute a ${owned.status} approval.`,
      });
    }
    const integrity = inspectApprovalIntegrity(owned);
    if (!integrity.valid) {
      throw new MatrixError({
        code: integrity.reason === "tampered" ? "POLICY_BLOCKED" : "VALIDATION_ERROR",
        statusCode: integrity.reason === "expired" ? 410 : 403,
        message: integrity.message,
      });
    }
  }

  // Enforce required external OAuth scopes on the server before execution
  const anyScopes = tool.requiredAnyScopes ?? [];
  if (tool.requiredScopes.length > 0 || anyScopes.length > 0) {
    const googleIntegration = await prisma.integration.findUnique({
      where: {
        tenantId_userId_provider: {
          tenantId: context.auth.tenantId,
          userId: context.auth.userId,
          provider: "google",
        },
      },
      include: { oauthCredentials: { take: 1, orderBy: { updatedAt: "desc" } } },
    });

    if (!googleIntegration || googleIntegration.status !== "connected") {
      await recordAuditLog({
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        action: "tool.scope_denied",
        resource: `tool:${tool.name}`,
        outcome: "blocked",
        detail: {
          reason: "google_not_connected",
          requiredScopes: tool.requiredScopes,
          requiredAnyScopes: anyScopes,
        },
      });
      throw new MatrixError({
        code: "OAUTH_EXPIRED",
        message: `Google account must be connected with scope(s) [${[...tool.requiredScopes, ...anyScopes].join(", ")}] to run "${tool.name}".`,
      });
    }

    const grantedSet = new Set(
      (googleIntegration.oauthCredentials[0]?.scopes || googleIntegration.scopes || "")
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const missingAll = tool.requiredScopes.filter((s) => !satisfiesGoogleScope(grantedSet, s));
    const missingAny =
      anyScopes.length > 0 && !anyScopes.some((s) => satisfiesGoogleScope(grantedSet, s))
        ? anyScopes
        : [];
    const missing = missingAll.length > 0 ? missingAll : missingAny;
    if (missing.length > 0) {
      await recordAuditLog({
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        action: "tool.scope_denied",
        resource: `tool:${tool.name}`,
        outcome: "blocked",
        detail: { missingScopes: missing },
      });
      throw new MatrixError({
        code: "MISSING_SCOPE",
        message: `Missing Google OAuth permission [${missing.join(missingAll.length > 0 ? ", " : " or ")}] for tool "${tool.name}". Update permissions under Integrations.`,
        details: { missingScopes: missing },
      });
    }
  }

  try {
    const timeoutMs = tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    const isIdempotent = tool.idempotent ?? tool.risk === "read";
    const output = await runToolWithTimeout(tool.name, timeoutMs, isIdempotent, () =>
      tool.execute(input, context),
    );
    const durationMs = Date.now() - start;

    await prisma.toolExecution.create({
      data: {
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        toolName: tool.name,
        risk: tool.risk,
        status: "succeeded",
        inputJson: JSON.stringify(input),
        outputJson: JSON.stringify(output).slice(0, 8000),
        durationMs,
      },
    });

    await recordAuditLog({
      tenantId: context.auth.tenantId,
      userId: context.auth.userId,
      requestId: context.requestId,
      action: `tool.executed.${tool.name}`,
      resource: `tool:${tool.name}`,
      outcome: "success",
      detail: { risk: tool.risk, durationMs },
    });

    return {
      status: "executed",
      toolName: tool.name,
      risk: tool.risk,
      output,
    };
  } catch (err) {
    const durationMs = Date.now() - start;
    const errCode = err instanceof MatrixError ? err.code : "INTERNAL_ERROR";

    await prisma.toolExecution.create({
      data: {
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        toolName: tool.name,
        risk: tool.risk,
        status: "failed",
        inputJson: JSON.stringify(input),
        errorCode: errCode,
        durationMs,
      },
    });

    throw err;
  }
}
