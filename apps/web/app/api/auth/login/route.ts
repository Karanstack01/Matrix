import { NextResponse } from "next/server";
import { z } from "zod";
import { parseValidatedBody, withApiHandler } from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { buildSessionCookieHeader, loginUser } from "@matrix/auth/session";
import { recordAuditLog } from "@matrix/observability/audit";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  enforceRateLimit({ key: `auth:login:${ip}`, maxRequests: 25, windowMs: 60_000 });

  const body = await parseValidatedBody(req, LoginSchema);
  const result = await loginUser(body);

  await recordAuditLog({
    tenantId: result.tenantId,
    userId: result.userId,
    requestId,
    action: "auth.login",
    resource: `user:${result.userId}`,
    outcome: "success",
  });

  const cookie = buildSessionCookieHeader(result.cookieValue);
  const res = NextResponse.json({
    userId: result.userId,
    tenantId: result.tenantId,
  });
  res.cookies.set(cookie.name, cookie.value, cookie.options);
  return res;
});
