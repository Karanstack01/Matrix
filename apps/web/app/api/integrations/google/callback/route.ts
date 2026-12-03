import { NextResponse } from "next/server";
import { optionalApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getEnv } from "@matrix/config/env";
import { getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";
import {
  GOOGLE_PKCE_COOKIE_NAME,
  handleGoogleOAuthCallback,
  verifySignedOAuthState,
} from "@matrix/tools/gmail/oauth";

export const GET = withApiHandler(async (req, { requestId }) => {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const error = req.nextUrl.searchParams.get("error");
  const appUrl = getEnv().APP_URL;

  const clearPkceCookie = (res: NextResponse) => {
    res.cookies.set(GOOGLE_PKCE_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: appUrl.startsWith("https://"),
      path: "/api/integrations/google",
      maxAge: 0,
    });
    return res;
  };

  if (error) {
    if (state) {
      try {
        const verified = verifySignedOAuthState(state);
        await getDb().integration.updateMany({
          where: {
            tenantId: verified.tenantId,
            userId: verified.userId,
            provider: "google",
          },
          data: {
            lastError: `Google authorization cancelled or denied (${error}).`,
          },
        });
      } catch {
        // Ignore invalid state on user-cancelled OAuth error redirect
      }
    }
    return clearPkceCookie(
      NextResponse.redirect(
        new URL(`/workspace/integrations?oauth_error=${encodeURIComponent(error)}`, appUrl),
      ),
    );
  }
  if (!code || !state) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Missing OAuth code or state parameter.",
    });
  }

  const currentAuth = await optionalApiAuth(req);
  const sealedPkceCookie = req.cookies.get(GOOGLE_PKCE_COOKIE_NAME)?.value;

  try {
    await handleGoogleOAuthCallback({
      code,
      state,
      sealedPkceCookie,
      currentAuth,
      requestId,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Google OAuth callback failed.";
    return clearPkceCookie(
      NextResponse.redirect(
        new URL(
          `/workspace/integrations?oauth_error=${encodeURIComponent(message)}`,
          appUrl,
        ),
      ),
    );
  }

  return clearPkceCookie(
    NextResponse.redirect(
      new URL("/workspace/integrations?connected=google", appUrl),
    ),
  );
});
