import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import {
  UpdateSkillSchema,
  deleteSkill,
  getSkillRevisions,
  updateSkill,
} from "@matrix/skills/service";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing skill id." });
  const revisions = await getSkillRevisions(auth, id);
  return NextResponse.json({ revisions });
});

export const PATCH = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing skill id." });
  const body = await parseValidatedBody(req, UpdateSkillSchema);
  const skill = await updateSkill(auth, id, body, requestId);
  return NextResponse.json({ skill });
});

export const DELETE = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing skill id." });
  const result = await deleteSkill(auth, id, requestId);
  return NextResponse.json(result);
});
