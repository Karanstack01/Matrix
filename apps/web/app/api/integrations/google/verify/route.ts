import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { verifyGooglePermissions } from "@matrix/tools/gmail/oauth";

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const verification = await verifyGooglePermissions(auth, requestId);
  return NextResponse.json(verification);
});
