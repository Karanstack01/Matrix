import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  CreateMissionSchema,
  createMission,
  listMissions,
} from "@matrix/missions/service";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const missions = await listMissions(auth);
  return NextResponse.json({ missions });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateMissionSchema);
  const mission = await createMission(auth, body, requestId);
  return NextResponse.json({ mission }, { status: 201 });
});
