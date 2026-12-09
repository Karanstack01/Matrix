import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import {
  UpdateUserTaskSchema,
  deleteUserTask,
  updateUserTask,
} from "@matrix/tasks/service";

export const PATCH = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing task id." });
  const body = await parseValidatedBody(req, UpdateUserTaskSchema);
  const task = await updateUserTask(auth, id, body, requestId);
  return NextResponse.json({ task });
});

export const DELETE = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing task id." });
  const result = await deleteUserTask(auth, id, requestId);
  return NextResponse.json(result);
});
