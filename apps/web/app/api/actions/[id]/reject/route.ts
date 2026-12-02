import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import { rejectApproval } from "@matrix/tools/permissions/approvals";

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing action id." });
  const approval = await rejectApproval(auth, id, requestId);
  return NextResponse.json({ approval });
});
