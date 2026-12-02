import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

const WebSearchApiSchema = z.object({
  query: z.string().min(2).max(400),
  maxResults: z.number().int().min(1).max(10).default(5),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, WebSearchApiSchema);
  const tool = getRegisteredTool("web_search")!;
  const gw = await authorizeAndExecuteTool(tool, body, { auth, requestId });
  return NextResponse.json(gw);
});
