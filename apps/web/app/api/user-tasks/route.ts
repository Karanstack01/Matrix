import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  CreateUserTaskSchema,
  createUserTask,
  listUserTasks,
} from "@matrix/tasks/service";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const status = req.nextUrl.searchParams.get("status") ?? undefined;
  const tasks = await listUserTasks(auth, { status });
  return NextResponse.json({ tasks });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateUserTaskSchema);
  const task = await createUserTask(auth, body, requestId);
  return NextResponse.json({ task }, { status: 201 });
});
