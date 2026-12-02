import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";

const CreateProjectSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(600).optional(),
  industry: z.string().max(120).optional(),
  location: z.string().max(120).optional(),
  currency: z.string().max(10).default("USD"),
  instructions: z.string().max(4000).optional(),
});

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const projects = await getDb().project.findMany({
    where: { tenantId: auth.tenantId, userId: auth.userId, archived: false },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: { select: { conversations: true, files: true, memories: true } },
    },
  });
  return NextResponse.json({ projects });
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateProjectSchema);
  const project = await getDb().project.create({
    data: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      ...body,
    },
  });
  return NextResponse.json({ project }, { status: 201 });
});
