import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

export const GET = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const fileId = req.nextUrl.searchParams.get("fileId");

  if (fileId) {
    const readTool = getRegisteredTool("drive_read_file")!;
    const gw = await authorizeAndExecuteTool(
      readTool,
      { fileId },
      { auth, requestId },
    );
    return NextResponse.json({
      status: gw.status,
      approval: gw.approval,
      file: gw.output ?? null,
    });
  }

  const query = req.nextUrl.searchParams.get("q") || "";
  const searchTool = getRegisteredTool("drive_search")!;
  const gw = await authorizeAndExecuteTool(
    searchTool,
    { query, maxResults: 12 },
    { auth, requestId },
  );
  return NextResponse.json({
    status: gw.status,
    approval: gw.approval,
    ...(typeof gw.output === "object" && gw.output !== null ? gw.output : {}),
  });
});
