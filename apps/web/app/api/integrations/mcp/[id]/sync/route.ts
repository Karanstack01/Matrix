import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { serializeMcpServerForPublic, syncMcpServerTools } from "@matrix/mcp/client";
import { MatrixError } from "@matrix/shared/errors";

export const POST = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing MCP server id." });
  const server = await syncMcpServerTools(auth, id, requestId);
  return NextResponse.json({ server: serializeMcpServerForPublic(server) });
});
