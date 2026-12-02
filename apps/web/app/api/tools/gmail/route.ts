import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import type { GmailThreadSummary } from "@matrix/tools/gmail/client";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

const GmailActionSchema = z.object({
  mode: z.enum(["draft", "send"]),
  to: z.string().email(),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(15000),
  threadId: z.string().optional(),
});

export const GET = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const integration = await getDb().integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        provider: "google",
      },
    },
  });

  if (!integration || integration.status !== "connected") {
    return NextResponse.json({
      connected: false,
      message:
        "Gmail is not connected. Connect Google OAuth under Integrations with gmail.readonly scope to search authorized threads.",
      threads: [],
    });
  }

  const threadId = req.nextUrl.searchParams.get("threadId");
  if (threadId) {
    const readTool = getRegisteredTool("gmail_read_thread")!;
    const gw = await authorizeAndExecuteTool(
      readTool,
      { threadId },
      { auth, requestId },
    );
    return NextResponse.json({
      connected: true,
      status: gw.status,
      approval: gw.approval,
      thread: gw.output ?? null,
    });
  }

  const query = req.nextUrl.searchParams.get("q") || "in:inbox";
  const searchTool = getRegisteredTool("gmail_search")!;
  const gw = await authorizeAndExecuteTool(
    searchTool,
    { query, maxResults: 12 },
    { auth, requestId },
  );
  const out = gw.output as { threads?: GmailThreadSummary[] } | undefined;

  return NextResponse.json({
    connected: true,
    status: gw.status,
    approval: gw.approval,
    accountEmail: integration.accountEmail,
    threads: out?.threads ?? [],
  });
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, GmailActionSchema);

  const toolName = body.mode === "send" ? "gmail_send" : "gmail_draft";
  const tool = getRegisteredTool(toolName)!;
  const result = await authorizeAndExecuteTool(
    tool,
    {
      to: body.to,
      subject: body.subject,
      body: body.body,
      threadId: body.threadId,
    },
    { auth, requestId },
  );

  return NextResponse.json(result, {
    status: result.status === "approval_required" ? 202 : 200,
  });
});
