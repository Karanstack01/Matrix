import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withDynamicApiHandler,
} from "@matrix/api/handlers";
import {
  UpdateMcpServerSchema,
  deleteMcpServerConfig,
  serializeMcpServerForPublic,
  updateMcpServerConfig,
} from "@matrix/mcp/client";
import { MatrixError } from "@matrix/shared/errors";

export const PATCH = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing MCP server id." });
  const body = await parseValidatedBody(req, UpdateMcpServerSchema);
  const server = await updateMcpServerConfig(auth, id, body, requestId);
  return NextResponse.json({ server: serializeMcpServerForPublic(server) });
});

export const DELETE = withDynamicApiHandler(async (req, { requestId, params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing MCP server id." });
  const res = await deleteMcpServerConfig(auth, id, requestId);
  return NextResponse.json(res);
});
