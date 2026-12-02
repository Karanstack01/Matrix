import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const usages = await getDb().modelUsage.findMany({
    where: { tenantId: auth.tenantId, userId: auth.userId },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const totals = usages.reduce(
    (acc, u) => {
      acc.inputTokens += u.inputTokens;
      acc.outputTokens += u.outputTokens;
      acc.estimatedCostUsd += u.estimatedCostUsd;
      acc.requests += 1;
      if (u.status === "error") acc.errors += 1;
      return acc;
    },
    { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, requests: 0, errors: 0 },
  );

  return NextResponse.json({ totals, recent: usages });
});
