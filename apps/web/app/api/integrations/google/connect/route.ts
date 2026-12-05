import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getEnv } from "@matrix/config/env";
import { MatrixError } from "@matrix/shared/errors";
import {
  GOOGLE_PKCE_COOKIE_NAME,
  initiateGoogleOAuth,
  WORKSPACE_DEFAULT_GOOGLE_SCOPES,
} from "@matrix/tools/gmail/oauth";

const ConnectGoogleSchema = z.object({
  scopes: z.array(z.string()).optional(),
  includeGrantedScopes: z.boolean().optional(),
  defaultWorkspacePack: z.boolean().optional(),
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  let scopes: string[] | undefined;
  let includeGrantedScopes: boolean | undefined;

  const rawText = await req.text();
  if (rawText.trim()) {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Request body must be valid JSON.",
      });
    }
    const parsed = ConnectGoogleSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Invalid Google OAuth connection request.",
        details: {
          issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
        },
      });
    }
    scopes =
      parsed.data.scopes ??
      (parsed.data.defaultWorkspacePack ? WORKSPACE_DEFAULT_GOOGLE_SCOPES : undefined);
    includeGrantedScopes = parsed.data.includeGrantedScopes;
  }

  const flow = await initiateGoogleOAuth(auth, scopes, { includeGrantedScopes });
  const res = NextResponse.json({
    authUrl: flow.authUrl,
    scopes: flow.scopes,
  });
  res.cookies.set(GOOGLE_PKCE_COOKIE_NAME, flow.sealedPkceCookie, {
    httpOnly: true,
    sameSite: "lax",
    secure: getEnv().APP_URL.startsWith("https://"),
    path: "/api/integrations/google",
    maxAge: 600,
  });
  return res;
});
