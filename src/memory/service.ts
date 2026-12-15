import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { MatrixError } from "../shared/errors";
import { scoreChunkRelevance } from "../retrieval/chunker";

const SECRET_LIKE_PATTERNS = [
  /\b(sk-[a-zA-Z0-9_-]{12,})\b/i,
  /\b(sk-ant-[a-zA-Z0-9_-]{12,})\b/i,
  /\b(AIza[0-9A-Za-z_-]{20,})\b/,
  /\b(ya29\.[0-9A-Za-z_-]{20,})\b/,
  /password\s*[:=]/i,
  /api[_-]?key\s*[:=]/i,
  /oauth[_-]?token\s*[:=]/i,
  /\b(?:\d[ -]*?){13,16}\b/, // potential payment card digits
];

export type MemoryType = "preference" | "project" | "task_state" | "fact" | "relationship";

export interface MemoryWriteInput {
  projectId?: string | null;
  memoryType: MemoryType;
  key: string;
  value: string;
  source?: "user_explicit" | "conversation_inferred" | "document";
  confidence?: number;
  confirmed?: boolean;
  expiresAt?: Date | string | null;
  ttlDays?: number | null;
}

function resolveMemoryExpiresAt(input: {
  expiresAt?: Date | string | null;
  ttlDays?: number | null;
}): Date | null | undefined {
  if (input.expiresAt === null) return null;
  if (input.expiresAt instanceof Date) return input.expiresAt;
  if (typeof input.expiresAt === "string" && input.expiresAt.trim()) {
    const d = new Date(input.expiresAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof input.ttlDays === "number" && input.ttlDays > 0) {
    return new Date(Date.now() + input.ttlDays * 24 * 60 * 60 * 1000);
  }
  return undefined;
}

export function containsSensitiveSecret(text: string): boolean {
  return SECRET_LIKE_PATTERNS.some((rx) => rx.test(text));
}

export async function listMemories(
  ctx: AuthContext,
  options?: { projectId?: string; includeDisabled?: boolean },
) {
  return getDb().memory.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(options?.projectId ? { projectId: options.projectId } : {}),
      ...(options?.includeDisabled ? {} : { enabled: true }),
    },
    orderBy: [{ updatedAt: "desc" }],
  });
}

export async function upsertMemory(
  ctx: AuthContext,
  input: MemoryWriteInput,
) {
  if (!ctx.memoryEnabled) {
    throw new MatrixError({
      code: "FORBIDDEN",
      message: "Memory storage is disabled in your user preferences.",
    });
  }

  if (containsSensitiveSecret(input.key) || containsSensitiveSecret(input.value)) {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message:
        "Refused to store secret, password, API key, or payment-card pattern in persistent memory.",
    });
  }

  const prisma = getDb();
  if (input.projectId) {
    const project = await prisma.project.findUnique({
      where: { id: input.projectId },
    });
    assertTenantOwnership(project, ctx, "Project");
  }

  const normalizedKey = input.key.trim().slice(0, 120);
  const existing = await prisma.memory.findFirst({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      projectId: input.projectId ?? null,
      key: normalizedKey,
    },
  });

  const resolvedExpiresAt = resolveMemoryExpiresAt(input);

  if (existing) {
    return prisma.memory.update({
      where: { id: existing.id },
      data: {
        value: input.value.trim().slice(0, 2000),
        memoryType: input.memoryType,
        source: input.source ?? existing.source,
        confidence: input.confidence ?? existing.confidence,
        confirmed: input.confirmed ?? existing.confirmed,
        ...(resolvedExpiresAt !== undefined ? { expiresAt: resolvedExpiresAt } : {}),
      },
    });
  }

  return prisma.memory.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      projectId: input.projectId ?? null,
      memoryType: input.memoryType,
      key: normalizedKey,
      value: input.value.trim().slice(0, 2000),
      source: input.source ?? "user_explicit",
      confidence: input.confidence ?? 1.0,
      confirmed: input.confirmed ?? true,
      enabled: true,
      ...(resolvedExpiresAt !== undefined ? { expiresAt: resolvedExpiresAt } : {}),
    },
  });
}

export async function updateMemory(
  ctx: AuthContext,
  memoryId: string,
  patch: { value?: string; enabled?: boolean; confirmed?: boolean },
) {
  const prisma = getDb();
  const record = await prisma.memory.findUnique({ where: { id: memoryId } });
  assertTenantOwnership(record, ctx, "Memory");

  if (patch.value && containsSensitiveSecret(patch.value)) {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: "Refused to store sensitive secret pattern in memory.",
    });
  }

  return prisma.memory.update({
    where: { id: memoryId },
    data: {
      ...(patch.value !== undefined ? { value: patch.value.trim() } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.confirmed !== undefined ? { confirmed: patch.confirmed } : {}),
    },
  });
}

export async function deleteMemory(ctx: AuthContext, memoryId: string) {
  const prisma = getDb();
  const record = await prisma.memory.findUnique({ where: { id: memoryId } });
  assertTenantOwnership(record, ctx, "Memory");

  await prisma.memory.delete({ where: { id: memoryId } });
  return { deleted: true, id: memoryId };
}

export async function forgetMemoriesByMatch(
  ctx: AuthContext,
  input: { memoryId?: string; key?: string; query?: string },
): Promise<{
  deletedCount: number;
  deleted: Array<{ id: string; key: string; memoryType: string; value: string }>;
}> {
  const prisma = getDb();
  if (input.memoryId?.trim()) {
    const existing = await prisma.memory.findUnique({ where: { id: input.memoryId.trim() } });
    const owned = assertTenantOwnership(existing, ctx, "Memory");
    await prisma.memory.delete({ where: { id: owned.id } });
    return {
      deletedCount: 1,
      deleted: [
        {
          id: owned.id,
          key: owned.key,
          memoryType: owned.memoryType,
          value: owned.value,
        },
      ],
    };
  }

  const all = await prisma.memory.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });

  const normalizedKey = input.key?.trim().toLowerCase();
  const normalizedQuery = input.query?.trim().toLowerCase();
  const matched = all.filter((m) => {
    if (normalizedKey && m.key.toLowerCase() === normalizedKey) return true;
    if (normalizedQuery) {
      const hay = `${m.key} ${m.value} ${m.memoryType}`.toLowerCase();
      return (
        hay.includes(normalizedQuery) ||
        normalizedQuery
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .some((w) => hay.includes(w))
      );
    }
    return false;
  });

  if (matched.length === 0) {
    return { deletedCount: 0, deleted: [] };
  }

  await prisma.memory.deleteMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      id: { in: matched.map((m) => m.id) },
    },
  });

  return {
    deletedCount: matched.length,
    deleted: matched.map((m) => ({
      id: m.id,
      key: m.key,
      memoryType: m.memoryType,
      value: m.value,
    })),
  };
}

export async function pruneExpiredMemories(ctx?: AuthContext) {
  const result = await getDb().memory.deleteMany({
    where: {
      ...(ctx ? { tenantId: ctx.tenantId, userId: ctx.userId } : {}),
      expiresAt: { lte: new Date() },
    },
  });
  return { deletedCount: result.count };
}

export async function retrieveRelevantMemories(
  ctx: AuthContext,
  query: string,
  projectId?: string | null,
  limit = 6,
) {
  if (!ctx.memoryEnabled) return [];

  const now = new Date();
  const all = await getDb().memory.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      enabled: true,
      AND: [
        {
          OR: projectId
            ? [{ projectId }, { projectId: null }]
            : [{ projectId: null }],
        },
        {
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  // Always keep confirmed user preferences; score project/facts against current query
  const scored = all
    .map((m) => {
      const lexical = scoreChunkRelevance(query, `${m.key} ${m.value}`);
      const priority =
        m.memoryType === "preference"
          ? 1.5
          : m.projectId && m.projectId === projectId
            ? 0.9
            : 0;
      const total = lexical + priority;
      return { memory: m, score: total };
    })
    .filter((entry) => entry.score > 0.25 || entry.memory.memoryType === "preference")
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map((s) => s.memory);
}
