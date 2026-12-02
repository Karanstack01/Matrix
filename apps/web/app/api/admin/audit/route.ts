import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const prisma = getDb();

  const [auditLogs, evaluations, toolExecutions] = await Promise.all([
    prisma.auditLog.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    prisma.evaluation.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.toolExecution.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return NextResponse.json({
    auditLogs,
    evaluations,
    toolExecutions,
  });
});
