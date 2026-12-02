import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import { deleteMemory, updateMemory } from "@matrix/memory/service";
import { MatrixError } from "@matrix/shared/errors";

const PatchMemorySchema = z.object({
  value: z.string().min(1).max(2000).optional(),
  enabled: z.boolean().optional(),
  confirmed: z.boolean().optional(),
});

export const PATCH = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing memory id." });
  const body = await parseValidatedBody(req, PatchMemorySchema);
  const memory = await updateMemory(auth, id, body);
  return NextResponse.json({ memory });
});

export const DELETE = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing memory id." });
  const result = await deleteMemory(auth, id);
  return NextResponse.json(result);
});
