import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { encryptSecret, maskSecret } from "@matrix/config/crypto";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";

const PatchProviderSchema = z.object({
  displayName: z.string().min(2).max(80).optional(),
  baseUrl: z.string().url().optional().or(z.literal("")),
  defaultModel: z.string().min(1).max(120).optional(),
  enabled: z.boolean().optional(),
  allowFailover: z.boolean().optional(),
  priority: z.number().int().min(1).max(999).optional(),
  apiKey: z.string().min(6).max(300).optional(),
  taskRouting: z.record(z.string(), z.string()).optional(),
});

export const PATCH = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing provider id." });

  const prisma = getDb();
  const existing = await prisma.modelProvider.findUnique({ where: { id } });
  const owned = assertTenantOwnership(existing, auth, "Model provider");

  const body = await parseValidatedBody(req, PatchProviderSchema);

  let nextParamsJson: string | undefined;
  if (body.priority !== undefined) {
    let curParams: Record<string, unknown> = {};
    if (owned.parametersJson) {
      try {
        curParams = JSON.parse(owned.parametersJson) as Record<string, unknown>;
      } catch {
        curParams = {};
      }
    }
    nextParamsJson = JSON.stringify({ ...curParams, priority: body.priority });
  }

  const credentialsOrModelChanged = Boolean(
    body.apiKey ||
      (body.defaultModel !== undefined && body.defaultModel !== owned.defaultModel) ||
      (body.baseUrl !== undefined && (body.baseUrl || null) !== owned.baseUrl),
  );

  const updated = await prisma.modelProvider.update({
    where: { id: owned.id },
    data: {
      ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
      ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl || null } : {}),
      ...(body.defaultModel !== undefined ? { defaultModel: body.defaultModel } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.allowFailover !== undefined ? { allowFailover: body.allowFailover } : {}),
      ...(nextParamsJson !== undefined ? { parametersJson: nextParamsJson } : {}),
      ...(body.taskRouting !== undefined
        ? { taskRoutingJson: JSON.stringify(body.taskRouting) }
        : {}),
      ...(credentialsOrModelChanged
        ? { lastHealthStatus: null, lastHealthMessage: null, lastCheckedAt: null }
        : {}),
    },
  });

  let updatedHint: string | undefined;
  if (body.apiKey) {
    const enc = encryptSecret(body.apiKey);
    updatedHint = maskSecret(body.apiKey);
    await prisma.encryptedSecret.deleteMany({ where: { modelProviderId: owned.id } });
    await prisma.encryptedSecret.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        modelProviderId: owned.id,
        secretName: `${owned.providerId}_api_key`,
        keyHint: updatedHint,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
      },
    });
  }

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "provider.updated",
    resource: `provider:${owned.providerId}`,
    outcome: "success",
    detail: {
      enabled: updated.enabled,
      allowFailover: updated.allowFailover,
      hasApiKeyUpdate: Boolean(body.apiKey),
      priority: body.priority,
    },
  });

  return NextResponse.json({
    provider: {
      id: updated.id,
      providerId: updated.providerId,
      displayName: updated.displayName,
      baseUrl: updated.baseUrl,
      defaultModel: updated.defaultModel,
      enabled: updated.enabled,
      allowFailover: updated.allowFailover,
      priority: body.priority,
      ...(updatedHint ? { keyHint: updatedHint } : {}),
    },
  });
});

export const DELETE = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing provider id." });

  const prisma = getDb();
  const existing = await prisma.modelProvider.findUnique({ where: { id } });
  const owned = assertTenantOwnership(existing, auth, "Model provider");

  await prisma.encryptedSecret.deleteMany({
    where: { modelProviderId: owned.id },
  });
  await prisma.modelProvider.delete({
    where: { id: owned.id },
  });

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "provider.deleted",
    resource: `provider:${owned.providerId}`,
    outcome: "success",
  });

  return NextResponse.json({ deleted: true, id: owned.id, providerId: owned.providerId });
});
