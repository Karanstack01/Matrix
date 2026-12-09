import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  CreateMcpServerSchema,
  createMcpServerConfig,
  listMcpServers,
  serializeMcpServerForPublic,
} from "@matrix/mcp/client";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const servers = await listMcpServers(auth);
  return NextResponse.json({
    servers: servers.map(serializeMcpServerForPublic),
  });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateMcpServerSchema);
  const server = await createMcpServerConfig(auth, body, requestId);
  return NextResponse.json(
    { server: serializeMcpServerForPublic(server) },
    { status: 201 },
  );
});
