import crypto from "node:crypto";
import { getEnv } from "../../config/env";

interface SignedFilePayload {
  f: string;
  t: string;
  u: string;
  exp: number;
}

function getSigningKey(): string {
  return getEnv(process.env.NODE_ENV === "test").resolvedAuthSecret;
}

export function createSignedFileToken(params: {
  fileId: string;
  tenantId: string;
  userId: string;
  ttlSeconds?: number;
}): string {
  const payload: SignedFilePayload = {
    f: params.fileId,
    t: params.tenantId,
    u: params.userId,
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 86400),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningKey())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySignedFileToken(
  token: string,
  expectedFileId: string,
): { tenantId: string; userId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningKey())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<SignedFilePayload>;
    if (
      parsed.f !== expectedFileId ||
      typeof parsed.t !== "string" ||
      typeof parsed.u !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return null;
    }
    return { tenantId: parsed.t, userId: parsed.u };
  } catch {
    return null;
  }
}

export function buildSignedPublicFileUrl(params: {
  fileId: string;
  tenantId: string;
  userId: string;
  ttlSeconds?: number;
}): string {
  const base = getEnv(process.env.NODE_ENV === "test").APP_URL.replace(/\/+$/, "");
  const token = createSignedFileToken(params);
  return `${base}/api/files/${params.fileId}/download?token=${encodeURIComponent(token)}`;
}
