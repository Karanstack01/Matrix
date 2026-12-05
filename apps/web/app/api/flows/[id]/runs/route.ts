import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import { getOwnedFlow } from "@matrix/flows/service";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const flow = await getOwnedFlow(auth, params.id);

  const runs = await getDb().workflowRun.findMany({
    where: {
      flowId: flow.id,
      tenantId: auth.tenantId,
      userId: auth.userId,
    },
    orderBy: { startedAt: "desc" },
    take: 25,
  });

  return NextResponse.json({
    runs: runs.map((r) => ({
      id: r.id,
      flowId: r.flowId,
      triggerType: r.triggerType,
      status: r.status,
      triggerPayload: JSON.parse(r.triggerPayloadJson),
      steps: JSON.parse(r.nodeResultsJson),
      finalOutput: r.finalOutputJson ? JSON.parse(r.finalOutputJson) : null,
      error: r.error,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    })),
  });
});
