import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { assertTenantOwnership, getDb } from "@matrix/database/client";

const CreateConversationSchema = z.object({
  title: z.string().min(1).max(160).default("New conversation"),
  projectId: z.string().optional(),
  activeAgent: z.string().default("general"),
});

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const query = req.nextUrl.searchParams.get("q")?.trim();

  const conversations = await getDb().conversation.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      ...(query
        ? {
            OR: [
              { title: { contains: query } },
              { activeAgent: { contains: query } },
              { messages: { some: { content: { contains: query } } } },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 50,
    include: {
      _count: { select: { messages: true } },
    },
  });

  return NextResponse.json({ conversations });
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateConversationSchema);

  if (body.projectId) {
    const project = await getDb().project.findUnique({
      where: { id: body.projectId },
    });
    assertTenantOwnership(project, auth, "Project");
  }

  const conversation = await getDb().conversation.create({
    data: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      projectId: body.projectId ?? null,
      title: body.title,
      activeAgent: body.activeAgent,
    },
  });

  return NextResponse.json({ conversation }, { status: 201 });
});
