import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { handleMcpServerRpc } from "@matrix/mcp/server";
import { MatrixError } from "@matrix/shared/errors";

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  enforceRateLimit({
    key: `mcp:server:${auth.tenantId}:${auth.userId}`,
    maxRequests: 60,
    windowMs: 60_000,
  });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Request body must be valid JSON-RPC 2.0.",
    });
  }

  const rpcResponse = await handleMcpServerRpc(auth, body, requestId);
  return NextResponse.json(rpcResponse);
});
