import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";
import { disconnectGoogleIntegration } from "@matrix/tools/gmail/oauth";

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing integration id." });

  if (id === "google") {
    const res = await disconnectGoogleIntegration(auth, requestId);
    return NextResponse.json(res);
  }

  const existing = await getDb().integration.findUnique({ where: { id } });
  const owned = assertTenantOwnership(existing, auth, "Integration");
  if (owned.provider === "google") {
    const res = await disconnectGoogleIntegration(auth, requestId);
    return NextResponse.json(res);
  }

  await getDb().integration.update({
    where: { id: owned.id },
    data: { status: "disconnected" },
  });
  return NextResponse.json({ disconnected: true });
});
