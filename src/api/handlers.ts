import { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import {
  authenticateCookieValue,
  SESSION_COOKIE_NAME,
} from "../auth/session";
import type { AuthContext } from "../database/client";
import { createRequestId, logEvent } from "../observability/logger";
import { MatrixError, toMatrixError } from "../shared/errors";

export async function requireApiAuth(req: NextRequest): Promise<AuthContext> {
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const auth = await authenticateCookieValue(cookieVal);
  if (!auth) {
    throw new MatrixError({
      code: "UNAUTHORIZED",
      message: "Authentication required. Please sign in.",
    });
  }
  return auth;
}

export async function optionalApiAuth(
  req: NextRequest,
): Promise<AuthContext | null> {
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return authenticateCookieValue(cookieVal);
}

export async function parseValidatedBody<TSchema extends z.ZodTypeAny>(
  req: NextRequest,
  schema: TSchema,
): Promise<z.infer<TSchema>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Request body must be valid JSON.",
    });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Invalid request payload.",
      details: {
        issues: parsed.error.issues.map(
          (i) => `${i.path.join(".") || "body"}: ${i.message}`,
        ),
      },
    });
  }
  return parsed.data;
}

async function executeWrapped(
  req: NextRequest,
  run: (requestId: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  const requestId = createRequestId();
  try {
    const response = await run(requestId);
    response.headers.set("X-Request-Id", requestId);
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return response;
  } catch (err) {
    const matrixErr = toMatrixError(err);
    if (matrixErr.statusCode >= 500) {
      logEvent("error", "API route error", {
        requestId,
        path: req.nextUrl.pathname,
        code: matrixErr.code,
        error: err instanceof Error ? err.message : "unknown",
      });
    }
    return NextResponse.json(matrixErr.toPublicJSON(requestId), {
      status: matrixErr.statusCode,
      headers: {
        "X-Request-Id": requestId,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
}

export function withApiHandler(
  handler: (req: NextRequest, context: { requestId: string }) => Promise<NextResponse>,
) {
  return (req: NextRequest): Promise<NextResponse> =>
    executeWrapped(req, (requestId) => handler(req, { requestId }));
}

export function withDynamicApiHandler<TParams extends Record<string, string> = { id: string }>(
  handler: (
    req: NextRequest,
    context: { requestId: string; params: TParams },
  ) => Promise<NextResponse>,
) {
  return (
    req: NextRequest,
    routeCtx: { params: Promise<TParams> },
  ): Promise<NextResponse> =>
    executeWrapped(req, async (requestId) => {
      const params = await routeCtx.params;
      return handler(req, { requestId, params });
    });
}
