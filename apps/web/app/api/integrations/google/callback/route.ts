import { NextResponse } from "next/server";
import { optionalApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getEnv } from "@matrix/config/env";
import { MatrixError } from "@matrix/shared/errors";
import { handleGoogleOAuthCallback } from "@matrix/tools/gmail/oauth";

export const GET = withApiHandler(async (req, { requestId }) => {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const error = req.nextUrl.searchParams.get("error");

  if (error) {
    return NextResponse.redirect(
      new URL(`/workspace/integrations?oauth_error=${encodeURIComponent(error)}`, getEnv().APP_URL),
    );
  }
  if (!code || !state) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Missing OAuth code or state parameter.",
    });
  }

  const currentAuth = await optionalApiAuth(req);
  await handleGoogleOAuthCallback({
    code,
    state,
    currentAuth,
    requestId,
  });

  return NextResponse.redirect(
    new URL("/workspace/integrations?connected=google", getEnv().APP_URL),
  );
});
