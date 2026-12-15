import { z } from "zod";
import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { recordAuditLog } from "../observability/audit";
import { MatrixError } from "../shared/errors";

export const CreateSkillSchema = z.object({
  name: z.string().trim().min(2).max(120),
  purpose: z.string().trim().min(3).max(500),
  triggerPhrases: z.array(z.string().trim().min(2).max(120)).min(1).max(20),
  steps: z.array(z.string().trim().min(2).max(400)).min(1).max(25),
  outputFormat: z.string().trim().max(400).optional(),
  restrictions: z.string().trim().max(400).optional(),
  enabled: z.boolean().default(true),
  note: z.string().trim().max(240).optional(),
});

export const UpdateSkillSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  purpose: z.string().trim().min(3).max(500).optional(),
  triggerPhrases: z.array(z.string().trim().min(2).max(120)).min(1).max(20).optional(),
  steps: z.array(z.string().trim().min(2).max(400)).min(1).max(25).optional(),
  outputFormat: z.string().trim().max(400).nullable().optional(),
  restrictions: z.string().trim().max(400).nullable().optional(),
  enabled: z.boolean().optional(),
  note: z.string().trim().max(240).optional(),
});

export interface HydratedSkill {
  id: string;
  name: string;
  purpose: string;
  triggerPhrases: string[];
  steps: string[];
  outputFormat: string | null;
  restrictions: string | null;
  enabled: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

function hydrateSkill(row: {
  id: string;
  name: string;
  purpose: string;
  triggerPhrasesJson: string;
  stepsJson: string;
  outputFormat: string | null;
  restrictions: string | null;
  enabled: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}): HydratedSkill {
  const safeParseArray = (raw: string): string[] => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
    } catch {
      return [];
    }
  };
  return {
    id: row.id,
    name: row.name,
    purpose: row.purpose,
    triggerPhrases: safeParseArray(row.triggerPhrasesJson),
    steps: safeParseArray(row.stepsJson),
    outputFormat: row.outputFormat,
    restrictions: row.restrictions,
    enabled: row.enabled,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listSkills(ctx: AuthContext): Promise<HydratedSkill[]> {
  const rows = await getDb().skill.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    orderBy: [{ enabled: "desc" }, { updatedAt: "desc" }],
  });
  return rows.map(hydrateSkill);
}

export async function createSkill(
  ctx: AuthContext,
  rawInput: unknown,
  requestId: string,
): Promise<HydratedSkill> {
  const input = CreateSkillSchema.parse(rawInput);
  const prisma = getDb();

  const existing = await prisma.skill.findUnique({
    where: {
      tenantId_userId_name: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        name: input.name,
      },
    },
  });
  if (existing) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `A skill named "${input.name}" already exists.`,
    });
  }

  const created = await prisma.skill.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      name: input.name,
      purpose: input.purpose,
      triggerPhrasesJson: JSON.stringify(input.triggerPhrases),
      stepsJson: JSON.stringify(input.steps),
      outputFormat: input.outputFormat ?? null,
      restrictions: input.restrictions ?? null,
      enabled: input.enabled,
      version: 1,
    },
  });

  await prisma.skillRevision.create({
    data: {
      skillId: created.id,
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      version: 1,
      snapshotJson: JSON.stringify({
        name: created.name,
        purpose: created.purpose,
        triggerPhrases: input.triggerPhrases,
        steps: input.steps,
        outputFormat: created.outputFormat,
        restrictions: created.restrictions,
        enabled: created.enabled,
      }),
      note: input.note ?? "Initial skill version",
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "skill.created",
    resource: `skill:${created.id}`,
    outcome: "success",
    detail: { name: created.name, version: 1 },
  });

  return hydrateSkill(created);
}

export async function updateSkill(
  ctx: AuthContext,
  skillId: string,
  rawPatch: unknown,
  requestId: string,
): Promise<HydratedSkill> {
  const patch = UpdateSkillSchema.parse(rawPatch);
  const prisma = getDb();
  const existing = await prisma.skill.findUnique({ where: { id: skillId } });
  const skill = assertTenantOwnership(existing, ctx, "Skill");

  const nextVersion = skill.version + 1;
  const updated = await prisma.skill.update({
    where: { id: skill.id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.purpose !== undefined ? { purpose: patch.purpose } : {}),
      ...(patch.triggerPhrases !== undefined
        ? { triggerPhrasesJson: JSON.stringify(patch.triggerPhrases) }
        : {}),
      ...(patch.steps !== undefined ? { stepsJson: JSON.stringify(patch.steps) } : {}),
      ...(patch.outputFormat !== undefined ? { outputFormat: patch.outputFormat } : {}),
      ...(patch.restrictions !== undefined ? { restrictions: patch.restrictions } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      version: nextVersion,
    },
  });

  const hydrated = hydrateSkill(updated);
  await prisma.skillRevision.create({
    data: {
      skillId: updated.id,
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      version: nextVersion,
      snapshotJson: JSON.stringify(hydrated),
      note: patch.note ?? `Updated to v${nextVersion}`,
    },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "skill.updated",
    resource: `skill:${updated.id}`,
    outcome: "success",
    detail: { name: updated.name, version: nextVersion, enabled: updated.enabled },
  });

  return hydrated;
}

export async function deleteSkill(ctx: AuthContext, skillId: string, requestId: string) {
  const prisma = getDb();
  const existing = await prisma.skill.findUnique({ where: { id: skillId } });
  const skill = assertTenantOwnership(existing, ctx, "Skill");
  await prisma.skill.delete({ where: { id: skill.id } });
  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "skill.deleted",
    resource: `skill:${skill.id}`,
    outcome: "success",
  });
  return { deleted: true, id: skill.id };
}

export async function getSkillRevisions(ctx: AuthContext, skillId: string) {
  const prisma = getDb();
  const existing = await prisma.skill.findUnique({ where: { id: skillId } });
  assertTenantOwnership(existing, ctx, "Skill");
  return prisma.skillRevision.findMany({
    where: { skillId, tenantId: ctx.tenantId, userId: ctx.userId },
    orderBy: { version: "desc" },
    take: 25,
  });
}

/**
 * Finds enabled user-defined Playbooks/Skills whose trigger phrases match the current query.
 * Returned instructions are advisory procedures and cannot override system safety policies.
 */
export async function matchActiveSkillsForQuery(
  ctx: AuthContext,
  query: string,
): Promise<HydratedSkill[]> {
  const lower = query.toLowerCase();
  const rows = await getDb().skill.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId, enabled: true },
    orderBy: { updatedAt: "desc" },
    take: 30,
  });
  return rows
    .map(hydrateSkill)
    .filter((skill) =>
      skill.triggerPhrases.some((phrase) => {
        const clean = phrase.trim().toLowerCase();
        return clean.length >= 2 && lower.includes(clean);
      }),
    )
    .slice(0, 3);
}
