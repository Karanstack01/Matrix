import { NextResponse } from "next/server";
import { z } from "zod";
import { parseValidatedBody, withApiHandler } from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { buildSessionCookieHeader, registerUser } from "@matrix/auth/session";
import { recordAuditLog } from "@matrix/observability/audit";

const RegisterSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(80),
  password: z.string().min(8).max(128),
  workspaceName: z.string().min(2).max(100).optional(),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  enforceRateLimit({ key: `auth:register:${ip}`, maxRequests: 15, windowMs: 60_000 });

  const body = await parseValidatedBody(req, RegisterSchema);
  const result = await registerUser(body);

  await recordAuditLog({
    tenantId: result.tenantId,
    userId: result.userId,
    requestId,
    action: "auth.register",
    resource: `user:${result.userId}`,
    outcome: "success",
  });

  const cookie = buildSessionCookieHeader(result.cookieValue);
  const res = NextResponse.json(
    { userId: result.userId, tenantId: result.tenantId },
    { status: 201 },
  );
  res.cookies.set(cookie.name, cookie.value, cookie.options);
  return res;
});
