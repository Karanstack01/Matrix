import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { listApprovals } from "@matrix/tools/permissions/approvals";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const status = req.nextUrl.searchParams.get("status") as
    | "pending"
    | "approved"
    | "rejected"
    | "executed"
    | "failed"
    | null;
  const approvals = await listApprovals(auth, status ?? undefined);
  return NextResponse.json({ approvals });
});
