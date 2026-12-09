import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const user = await getDb().user.findUnique({
    where: { id: auth.userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      language: true,
      memoryEnabled: true,
      retentionDays: true,
      timezone: true,
      quietHoursJson: true,
      createdAt: true,
    },
  });
  const tenant = await getDb().tenant.findUnique({
    where: { id: auth.tenantId },
    select: { id: true, name: true, slug: true, plan: true },
  });

  return NextResponse.json({ user, tenant });
});
