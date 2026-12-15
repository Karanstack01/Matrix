import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { MatrixError } from "@matrix/shared/errors";
import { detectAndProposeCommitments } from "@matrix/tasks/commitments";

const DetectSchema = z.object({
  includeGmail: z.boolean().default(true),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const text = await req.text();
  let parsedData = { includeGmail: true };
  if (text.trim()) {
    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(text);
    } catch {
      throw new MatrixError({ code: "VALIDATION_ERROR", message: "Invalid JSON body." });
    }
    const parsed = DetectSchema.safeParse(jsonBody);
    if (!parsed.success) {
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        message: "Invalid commitment scan options.",
      });
    }
    parsedData = parsed.data;
  }

  const result = await detectAndProposeCommitments(auth, requestId, {
    includeGmail: parsedData.includeGmail,
  });
  return NextResponse.json(result);
});
