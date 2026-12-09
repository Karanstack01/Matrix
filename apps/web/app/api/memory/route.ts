import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { listMemories, upsertMemory } from "@matrix/memory/service";

const CreateMemorySchema = z.object({
  projectId: z.string().nullable().optional(),
  memoryType: z.enum(["preference", "project", "task_state", "fact", "relationship"]),
  key: z.string().min(1).max(120),
  value: z.string().min(1).max(2000),
  confirmed: z.boolean().default(true),
  ttlDays: z.number().int().min(1).max(3650).nullable().optional(),
});

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const projectId = req.nextUrl.searchParams.get("projectId") ?? undefined;
  const memories = await listMemories(auth, {
    projectId,
    includeDisabled: true,
  });
  return NextResponse.json({ memories });
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateMemorySchema);
  const memory = await upsertMemory(auth, {
    ...body,
    source: "user_explicit",
    confidence: 1.0,
  });
  return NextResponse.json({ memory }, { status: 201 });
});
