import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";

export async function enqueueJob(
  ctx: AuthContext,
  type: string,
  input: Record<string, unknown>,
  runner?: (jobId: string) => Promise<Record<string, unknown>>,
) {
  const prisma = getDb();
  const job = await prisma.job.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      type,
      status: runner ? "running" : "queued",
      inputJson: JSON.stringify(input),
      progress: runner ? 10 : 0,
    },
  });

  if (runner) {
    // Execute asynchronously without blocking API response if backgrounded
    Promise.resolve()
      .then(async () => {
        const output = await runner(job.id);
        await prisma.job.update({
          where: { id: job.id },
          data: {
            status: "completed",
            progress: 100,
            outputJson: JSON.stringify(output),
          },
        });
      })
      .catch(async (err) => {
        await prisma.job.update({
          where: { id: job.id },
          data: {
            status: "failed",
            error: err instanceof Error ? err.message : "Job failed",
          },
        });
      });
  }

  return job;
}

export async function listUserJobs(ctx: AuthContext) {
  return getDb().job.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

export async function getUserJob(ctx: AuthContext, jobId: string) {
  const job = await getDb().job.findUnique({ where: { id: jobId } });
  return assertTenantOwnership(job, ctx, "Job");
}
