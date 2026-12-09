import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import {
  getMission,
  runOrResumeMission,
  updateMissionState,
} from "@matrix/missions/service";
import { MatrixError } from "@matrix/shared/errors";

const MissionActionSchema = z.object({
  action: z.enum(["pause", "cancel"]),
});

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing mission id." });
  const mission = await getMission(auth, id);
  return NextResponse.json({ mission });
});

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing mission id." });
  const mission = await runOrResumeMission(auth, id, requestId);
  return NextResponse.json({ mission });
});

export const PATCH = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing mission id." });
  const body = await parseValidatedBody(req, MissionActionSchema);
  const mission = await updateMissionState(auth, id, body.action, requestId);
  return NextResponse.json({ mission });
});
