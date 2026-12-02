import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { assertTenantOwnership, getDb } from "@matrix/database/client";

const FeedbackSchema = z.object({
  messageId: z.string().min(1),
  rating: z.union([z.literal(1), z.literal(-1)]),
  comment: z.string().max(1000).optional(),
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, FeedbackSchema);
  const prisma = getDb();

  const message = await prisma.message.findUnique({ where: { id: body.messageId } });
  assertTenantOwnership(message, auth, "Message");

  const feedback = await prisma.feedback.create({
    data: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      messageId: body.messageId,
      rating: body.rating,
      comment: body.comment ?? null,
    },
  });

  return NextResponse.json({ feedback }, { status: 201 });
});
