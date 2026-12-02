import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { SPECIALIST_AGENTS } from "@matrix/agents/registry";

export const GET = withApiHandler(async (req) => {
  await requireApiAuth(req);
  return NextResponse.json({
    agents: Object.values(SPECIALIST_AGENTS),
  });
});
