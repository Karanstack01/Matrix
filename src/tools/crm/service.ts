import { z } from "zod";
import { assertTenantOwnership, getDb, type AuthContext } from "../../database/client";
import { recordAuditLog } from "../../observability/audit";

export const CustomerInteractionStatusEnum = z.enum([
  "open",
  "waiting_reply",
  "follow_up_due",
  "resolved",
]);

export const CustomerInteractionInputSchema = z.object({
  customerEmail: z.string().email(),
  customerName: z.string().max(120).optional(),
  company: z.string().max(120).optional(),
  channel: z.enum(["email", "meeting", "note"]).default("email"),
  threadId: z.string().max(120).optional(),
  subject: z.string().max(240).optional(),
  summary: z.string().min(2).max(2000),
  status: CustomerInteractionStatusEnum.default("open"),
  followUpDueAt: z.string().datetime().optional().or(z.literal("")),
  tags: z.array(z.string().min(1).max(32)).max(10).optional(),
});

export const CustomerInteractionPatchSchema = z.object({
  id: z.string().min(1),
  status: CustomerInteractionStatusEnum.optional(),
  summary: z.string().min(2).max(2000).optional(),
  customerName: z.string().max(120).optional(),
  company: z.string().max(120).optional(),
  followUpDueAt: z.string().datetime().optional().nullable().or(z.literal("")),
  tags: z.array(z.string().min(1).max(32)).max(10).optional(),
});

function parseTags(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function listCustomerInteractions(
  ctx: Pick<AuthContext, "tenantId" | "userId">,
  filters?: {
    customerEmail?: string;
    status?: string;
    threadId?: string;
    q?: string;
    limit?: number;
  },
) {
  const rows = await getDb().customerInteraction.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(filters?.customerEmail
        ? { customerEmail: filters.customerEmail.trim().toLowerCase() }
        : {}),
      ...(filters?.status ? { status: filters.status } : {}),
      ...(filters?.threadId ? { threadId: filters.threadId } : {}),
    },
    orderBy: [{ updatedAt: "desc" }],
    take: Math.min(Math.max(filters?.limit ?? 30, 1), 100),
  });

  const q = filters?.q?.trim().toLowerCase();
  const filtered = q
    ? rows.filter(
        (r) =>
          r.customerEmail.toLowerCase().includes(q) ||
          (r.customerName ?? "").toLowerCase().includes(q) ||
          (r.company ?? "").toLowerCase().includes(q) ||
          (r.subject ?? "").toLowerCase().includes(q) ||
          r.summary.toLowerCase().includes(q),
      )
    : rows;

  return filtered.map((r) => ({
    id: r.id,
    customerEmail: r.customerEmail,
    customerName: r.customerName,
    company: r.company,
    channel: r.channel,
    threadId: r.threadId,
    subject: r.subject,
    summary: r.summary,
    status: r.status,
    followUpDueAt: r.followUpDueAt,
    tags: parseTags(r.tagsJson),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function saveCustomerInteraction(
  ctx: AuthContext,
  requestId: string,
  input: z.infer<typeof CustomerInteractionInputSchema>,
) {
  const prisma = getDb();
  const normalizedEmail = input.customerEmail.trim().toLowerCase();
  const followUpDate =
    input.followUpDueAt && input.followUpDueAt.trim()
      ? new Date(input.followUpDueAt)
      : null;

  // If threadId matches an existing record owned by this tenant/user, update cleanly rather than duplicating
  const existing = input.threadId
    ? await prisma.customerInteraction.findFirst({
        where: {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          threadId: input.threadId,
        },
      })
    : null;

  const saved = existing
    ? await prisma.customerInteraction.update({
        where: { id: existing.id },
        data: {
          customerEmail: normalizedEmail,
          ...(input.customerName !== undefined ? { customerName: input.customerName } : {}),
          ...(input.company !== undefined ? { company: input.company } : {}),
          subject: input.subject ?? existing.subject,
          summary: input.summary,
          status: input.status,
          followUpDueAt: followUpDate,
          ...(input.tags ? { tagsJson: JSON.stringify(input.tags) } : {}),
        },
      })
    : await prisma.customerInteraction.create({
        data: {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          customerEmail: normalizedEmail,
          customerName: input.customerName ?? null,
          company: input.company ?? null,
          channel: input.channel,
          threadId: input.threadId ?? null,
          subject: input.subject ?? null,
          summary: input.summary,
          status: input.status,
          followUpDueAt: followUpDate,
          tagsJson: input.tags ? JSON.stringify(input.tags) : null,
        },
      });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: existing ? "crm.interaction.updated" : "crm.interaction.created",
    resource: `crm:${saved.id}`,
    outcome: "success",
    detail: { customerEmail: normalizedEmail, status: saved.status, threadId: saved.threadId },
  });

  return {
    ...saved,
    tags: parseTags(saved.tagsJson),
  };
}

export async function updateCustomerInteraction(
  ctx: AuthContext,
  requestId: string,
  input: z.infer<typeof CustomerInteractionPatchSchema>,
) {
  const prisma = getDb();
  const existing = await prisma.customerInteraction.findUnique({
    where: { id: input.id },
  });
  const owned = assertTenantOwnership(existing, ctx, "Customer interaction");

  const updated = await prisma.customerInteraction.update({
    where: { id: owned.id },
    data: {
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.customerName !== undefined ? { customerName: input.customerName } : {}),
      ...(input.company !== undefined ? { company: input.company } : {}),
      ...(input.followUpDueAt !== undefined
        ? {
            followUpDueAt:
              input.followUpDueAt && input.followUpDueAt.trim()
                ? new Date(input.followUpDueAt)
                : null,
          }
        : {}),
      ...(input.tags !== undefined ? { tagsJson: JSON.stringify(input.tags) } : {}),
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "crm.interaction.updated",
    resource: `crm:${updated.id}`,
    outcome: "success",
    detail: { status: updated.status },
  });

  return {
    ...updated,
    tags: parseTags(updated.tagsJson),
  };
}

export async function deleteCustomerInteraction(
  ctx: AuthContext,
  requestId: string,
  id: string,
) {
  const prisma = getDb();
  const existing = await prisma.customerInteraction.findUnique({ where: { id } });
  const owned = assertTenantOwnership(existing, ctx, "Customer interaction");
  await prisma.customerInteraction.delete({ where: { id: owned.id } });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "crm.interaction.deleted",
    resource: `crm:${owned.id}`,
    outcome: "success",
  });

  return { deleted: true, id: owned.id };
}
