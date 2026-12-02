import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import { initiateGoogleOAuth } from "@matrix/tools/gmail/oauth";

const ConnectGoogleSchema = z.object({
  scopes: z.array(z.string()).optional(),
  includeGrantedScopes: z.boolean().optional(),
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
    scopes = parsed.data.scopes;
    includeGrantedScopes = parsed.data.includeGrantedScopes;
  }

  const flow = await initiateGoogleOAuth(auth, scopes, { includeGrantedScopes });
  return NextResponse.json({
    authUrl: flow.authUrl,
    scopes: flow.scopes,
  });
});
