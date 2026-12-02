import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { decryptSecret } from "@matrix/config/crypto";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { buildAdapterFromCredentials } from "@matrix/model-gateway/gateway";
import type { ProviderId } from "@matrix/model-gateway/types";
import { MatrixError } from "@matrix/shared/errors";

export const POST = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing provider id." });

  const prisma = getDb();
  const provider = await prisma.modelProvider.findUnique({
    where: { id },
    include: { secrets: { take: 1, orderBy: { updatedAt: "desc" } } },
  });
  const owned = assertTenantOwnership(provider, auth, "Model provider");

  const secret = owned.secrets[0];
  if (!secret) {
    throw new MatrixError({
      code: "INVALID_API_KEY",
      message: "No encrypted API key saved for this provider.",
    });
  }

  const apiKey = decryptSecret({
    ciphertext: secret.ciphertext,
    iv: secret.iv,
    authTag: secret.authTag,
  });

  const adapter = buildAdapterFromCredentials({
    providerId: owned.providerId as ProviderId,
    apiKey,
    baseUrl: owned.baseUrl ?? undefined,
    defaultModel: owned.defaultModel,
  });

  const health = await adapter.healthCheck();
  await prisma.modelProvider.update({
    where: { id: owned.id },
    data: {
      lastHealthStatus: health.ok ? "ok" : health.errorCode || "error",
      lastHealthMessage: health.message || (health.ok ? "Connection verified" : "Failed"),
      lastCheckedAt: new Date(),
    },
  });

  return NextResponse.json({ health });
});
