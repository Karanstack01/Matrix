import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

const UpdateToolPermissionSchema = z.object({
  toolName: z.string().min(1).max(80),
  policy: z.enum(["allow", "ask", "deny"]),
});

export const PATCH = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, UpdateToolPermissionSchema);

  const tool = getRegisteredTool(body.toolName);
  if (!tool) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: `Tool "${body.toolName}" is not registered.`,
    });
  }

  const isWriteLocked = tool.risk === "write" || tool.risk === "destructive";
  if (isWriteLocked && body.policy === "allow") {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: `Tool "${body.toolName}" performs external write/irreversible actions and cannot be set to auto-allow. Select "ask" (confirmation required) or "deny".`,
    });
  }

  const perm = await getDb().toolPermission.upsert({
    where: {
      tenantId_userId_toolName: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        toolName: body.toolName,
      },
    },
    create: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      toolName: body.toolName,
      policy: body.policy,
    },
    update: {
      policy: body.policy,
    },
  });

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "tool.permission.updated",
    resource: `tool:${body.toolName}`,
    outcome: "success",
    detail: { policy: body.policy, risk: tool.risk },
  });

  return NextResponse.json({
    ok: true,
    permission: {
      toolName: perm.toolName,
      policy: perm.policy,
      risk: tool.risk,
      requiredScopes: tool.requiredScopes,
      writeLocked: isWriteLocked,
    },
  });
});
