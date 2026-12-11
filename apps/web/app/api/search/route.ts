import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { searchAcrossWorkspace } from "@matrix/retrieval/unified-search";

export const GET = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const query = req.nextUrl.searchParams.get("q") ?? "";
  const includeGoogle = req.nextUrl.searchParams.get("google") !== "false";
  const result = await searchAcrossWorkspace(auth, query, {
    includeGoogle,
    requestId,
  });
  return NextResponse.json(result);
});
