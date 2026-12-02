import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { getUserJob } from "@matrix/jobs/queue";
import { MatrixError } from "@matrix/shared/errors";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing task id." });
  const task = await getUserJob(auth, id);
  return NextResponse.json({ task });
});
