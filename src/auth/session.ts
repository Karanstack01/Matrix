import crypto from "node:crypto";
import { getEnv } from "../config/env";
import { generateRandomToken, sha256Hex } from "../config/crypto";
import { getDb, type AuthContext } from "../database/client";
import { MatrixError } from "../shared/errors";
import { hashPassword, verifyPassword } from "./password";

export const SESSION_COOKIE_NAME = "matrix_session";
const SESSION_TTL_DAYS = 14;

function signSessionToken(rawToken: string): string {
  const secret = getEnv().resolvedAuthSecret;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(rawToken)
    .digest("base64url");
  return `${rawToken}.${sig}`;
}

function verifySignedToken(cookieValue: string): string | null {
  const dotIndex = cookieValue.indexOf(".");
  if (dotIndex <= 0) return null;
  const rawToken = cookieValue.slice(0, dotIndex);
  const providedSig = cookieValue.slice(dotIndex + 1);
  if (!rawToken || !providedSig) return null;

  const secret = getEnv().resolvedAuthSecret;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(rawToken)
    .digest("base64url");

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return rawToken;
}

export async function registerUser(input: {
  email: string;
  name: string;
  password: string;
  workspaceName?: string;
}): Promise<{ userId: string; tenantId: string; cookieValue: string }> {
  const prisma = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });
  if (existing) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "An account with this email already exists.",
      statusCode: 409,
    });
  }

  const passwordHash = await hashPassword(input.password);
  const slugBase = normalizedEmail
    .split("@")[0]
    ?.replace(/[^a-z0-9]/g, "-")
    .slice(0, 24) || "workspace";
  const slug = `${slugBase}-${crypto.randomBytes(3).toString("hex")}`;

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: normalizedEmail,
        name: input.name.trim(),
        passwordHash,
        role: "admin",
      },
    });

    const tenant = await tx.tenant.create({
      data: {
        name: input.workspaceName?.trim() || `${input.name.trim()}'s Workspace`,
        slug,
        plan: "free",
      },
    });

    await tx.membership.create({
      data: {
        userId: user.id,
        tenantId: tenant.id,
        role: "owner",
      },
    });

    return { user, tenant };
  });

  const cookieValue = await createSession(created.user.id, created.tenant.id);
  return {
    userId: created.user.id,
    tenantId: created.tenant.id,
    cookieValue,
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<{ userId: string; tenantId: string; cookieValue: string }> {
  const prisma = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { memberships: { take: 1, orderBy: { createdAt: "asc" } } },
  });

  if (!user) {
    throw new MatrixError({
      code: "UNAUTHORIZED",
      message: "Invalid email or password.",
    });
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw new MatrixError({
      code: "UNAUTHORIZED",
      message: "Invalid email or password.",
    });
  }

  let tenantId = user.memberships[0]?.tenantId;
  if (!tenantId) {
    const tenant = await prisma.tenant.create({
      data: {
        name: `${user.name}'s Workspace`,
        slug: `ws-${crypto.randomBytes(4).toString("hex")}`,
      },
    });
    await prisma.membership.create({
      data: { userId: user.id, tenantId: tenant.id, role: "owner" },
    });
    tenantId = tenant.id;
  }

  const cookieValue = await createSession(user.id, tenantId);
  return { userId: user.id, tenantId, cookieValue };
}

export async function createSession(
  userId: string,
  tenantId: string,
): Promise<string> {
  const rawToken = generateRandomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400 * 1000);

  await getDb().session.create({
    data: {
      tokenHash,
      userId,
      tenantId,
      expiresAt,
    },
  });

  return signSessionToken(rawToken);
}

export async function authenticateCookieValue(
  cookieValue: string | undefined,
): Promise<AuthContext | null> {
  if (!cookieValue) return null;
  const rawToken = verifySignedToken(cookieValue);
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const session = await getDb().session.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await getDb().session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }

  return {
    userId: session.user.id,
    tenantId: session.tenantId,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
    language: session.user.language,
    memoryEnabled: session.user.memoryEnabled,
  };
}

export async function revokeSessionCookie(cookieValue: string | undefined): Promise<void> {
  if (!cookieValue) return;
  const rawToken = verifySignedToken(cookieValue);
  if (!rawToken) return;
  const tokenHash = sha256Hex(rawToken);
  await getDb().session.deleteMany({ where: { tokenHash } });
}

export function buildSessionCookieHeader(cookieValue: string, maxAgeSeconds = SESSION_TTL_DAYS * 86400): {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    sameSite: "lax";
    secure: boolean;
    path: string;
    maxAge: number;
  };
} {
  const isHttps = getEnv().APP_URL.startsWith("https://");
  return {
    name: SESSION_COOKIE_NAME,
    value: cookieValue,
    options: {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: maxAgeSeconds,
    },
  };
}
