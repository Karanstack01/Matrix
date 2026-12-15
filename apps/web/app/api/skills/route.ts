import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { CreateSkillSchema, createSkill, listSkills } from "@matrix/skills/service";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const skills = await listSkills(auth);
  return NextResponse.json({ skills });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateSkillSchema);
  const skill = await createSkill(auth, body, requestId);
  return NextResponse.json({ skill }, { status: 201 });
});
