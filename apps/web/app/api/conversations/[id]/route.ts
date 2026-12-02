import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing id." });

  const conversation = await getDb().conversation.findUnique({
    where: { id },
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
        include: {
          evaluations: { take: 1, orderBy: { createdAt: "desc" } },
          followups: { orderBy: { relevanceScore: "desc" } },
          feedbacks: { where: { userId: auth.userId }, take: 1 },
        },
      },
      approvals: { orderBy: { createdAt: "desc" } },
    },
  });

  const owned = assertTenantOwnership(conversation, auth, "Conversation");
  return NextResponse.json({ conversation: owned });
});

export const DELETE = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing id." });

  const existing = await getDb().conversation.findUnique({ where: { id } });
  assertTenantOwnership(existing, auth, "Conversation");

  await getDb().conversation.delete({ where: { id } });
  return NextResponse.json({ deleted: true, id });
});
