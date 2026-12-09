import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import { cancelReminder } from "@matrix/tasks/service";

export const DELETE = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing reminder id." });
  const reminder = await cancelReminder(auth, id, requestId);
  return NextResponse.json({ reminder });
});
