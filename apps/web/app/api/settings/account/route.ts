import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { hashPassword, verifyPassword } from "@matrix/auth/password";
import { getDb } from "@matrix/database/client";
import { recordAuditLog } from "@matrix/observability/audit";
import { MatrixError } from "@matrix/shared/errors";
import { QuietHoursSchema, isValidIanaTimeZone } from "@matrix/tasks/service";

const AccountPatchSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  language: z.enum(["en", "hinglish"]).optional(),
  memoryEnabled: z.boolean().optional(),
  retentionDays: z.number().int().min(7).max(3650).optional(),
  timezone: z.string().max(80).nullable().optional(),
  quietHours: QuietHoursSchema.nullable().optional(),
  workspaceName: z.string().min(2).max(100).optional(),
  currentPassword: z.string().min(1).optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

export const PATCH = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, AccountPatchSchema);
  if (body.timezone && !isValidIanaTimeZone(body.timezone)) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Invalid IANA timezone "${body.timezone}". Example: "Asia/Kolkata" or "UTC".`,
    });
  }
  const prisma = getDb();

  let passwordHashUpdate: string | undefined;
  if (body.newPassword) {
    if (!body.currentPassword) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Current password is required to set a new password.",
      });
    }
    const existingUser = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { passwordHash: true },
    });
    if (!existingUser || !(await verifyPassword(body.currentPassword, existingUser.passwordHash))) {
      throw new MatrixError({
        code: "UNAUTHORIZED",
        message: "Current password is incorrect.",
      });
    }
    passwordHashUpdate = await hashPassword(body.newPassword);
  }

  const user = await prisma.user.update({
    where: { id: auth.userId },
    data: {
      ...(body.name !== undefined ? { name: body.name.trim() } : {}),
      ...(body.language !== undefined ? { language: body.language } : {}),
      ...(body.memoryEnabled !== undefined ? { memoryEnabled: body.memoryEnabled } : {}),
      ...(body.retentionDays !== undefined ? { retentionDays: body.retentionDays } : {}),
      ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
      ...(body.quietHours !== undefined
        ? { quietHoursJson: body.quietHours ? JSON.stringify(body.quietHours) : null }
        : {}),
      ...(passwordHashUpdate ? { passwordHash: passwordHashUpdate } : {}),
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      language: true,
      memoryEnabled: true,
      retentionDays: true,
      timezone: true,
      quietHoursJson: true,
      createdAt: true,
    },
  });

  let tenant = await prisma.tenant.findUnique({
    where: { id: auth.tenantId },
    select: { id: true, name: true, slug: true, plan: true },
  });

  if (body.workspaceName !== undefined) {
    const membership = await prisma.membership.findUnique({
      where: { userId_tenantId: { userId: auth.userId, tenantId: auth.tenantId } },
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      throw new MatrixError({
        code: "FORBIDDEN",
        message: "Only workspace owners or admins can rename the workspace.",
      });
    }
    tenant = await prisma.tenant.update({
      where: { id: auth.tenantId },
      data: { name: body.workspaceName.trim() },
      select: { id: true, name: true, slug: true, plan: true },
    });
  }

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: passwordHashUpdate ? "account.password_updated" : "account.profile_updated",
    resource: `user:${auth.userId}`,
    outcome: "success",
  });

  return NextResponse.json({ user, tenant });
});

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const prisma = getDb();
  const [conversations, memories, files] = await Promise.all([
    prisma.conversation.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      include: { messages: true },
    }),
    prisma.memory.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
    }),
    prisma.fileRecord.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      select: { id: true, originalName: true, sizeBytes: true, createdAt: true },
    }),
  ]);

  return new NextResponse(
    JSON.stringify({ exportedAt: new Date().toISOString(), conversations, memories, files }, null, 2),
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="matrix-user-export-${auth.userId}.json"`,
      },
    },
  );
});
