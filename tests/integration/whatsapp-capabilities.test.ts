import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as mcpServerPost } from "@/app/api/mcp/route";
import { POST as waChatsPost } from "@/app/api/whatsapp/web/chats/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";
import {
  formatFinalAssistantResponse,
  formatHumanDateTimeRange,
  sanitizePublicResponseText,
} from "@matrix/orchestrator/formatter";
import { parseWhatsAppApprovalCommand } from "@matrix/tools/whatsapp/web-policy";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";
import { sendDocumentOrFileViaWhatsApp } from "@matrix/tools/whatsapp/intelligence";

function makeReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("WhatsApp Intelligence, Document Dispatch & MCP Integration", () => {
  let ctxA: AuthContext;
  let ctxB: AuthContext;
  let cookieA = "";
  let cookieB = "";
  const chatJidA = "919822334455@s.whatsapp.net";

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `wa_cap_a_${suffix}@matrix.test`;
    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "WA Cap User A",
        password: "StrongPassword!2026",
      }),
    );
    cookieA = regA.cookies.get(SESSION_COOKIE_NAME)!.value;
    const uA = await getDb().user.findUniqueOrThrow({
      where: { email: emailA },
      include: { memberships: true },
    });
    ctxA = {
      userId: uA.id,
      tenantId: uA.memberships[0]!.tenantId,
      email: uA.email,
      name: uA.name,
      role: "owner",
      language: "en",
      memoryEnabled: true,
    };

    const emailB = `wa_cap_b_${suffix}@matrix.test`;
    const regB = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "WA Cap User B",
        password: "StrongPassword!2026",
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;
    const uB = await getDb().user.findUniqueOrThrow({
      where: { email: emailB },
      include: { memberships: true },
    });
    ctxB = {
      userId: uB.id,
      tenantId: uB.memberships[0]!.tenantId,
      email: uB.email,
      name: uB.name,
      role: "owner",
      language: "en",
      memoryEnabled: true,
    };

    const db = getDb();
    await db.whatsAppChat.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        jid: chatJidA,
        name: "Vendor Textile Group",
        phoneNumber: "919822334455",
        unreadCount: 1,
        lastMessageText: "Can you send the revised GST invoice?",
        lastMessageAt: new Date(),
      },
    });

    await db.whatsAppMessage.createMany({
      data: [
        {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          chatJid: chatJidA,
          waMessageId: "cap_msg_1",
          senderJid: chatJidA,
          senderName: "Rohan Mill",
          fromMe: false,
          direction: "inbound",
          messageType: "text",
          bodyText: "We confirmed the fabric delivery slot for Friday 10am.",
          timestamp: new Date(Date.now() - 120_000),
        },
        {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          chatJid: chatJidA,
          waMessageId: "cap_msg_2",
          fromMe: true,
          direction: "outbound",
          messageType: "text",
          bodyText: "I will send the signed PO tomorrow morning.",
          timestamp: new Date(Date.now() - 60_000),
        },
        {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          chatJid: chatJidA,
          waMessageId: "cap_msg_3",
          senderJid: chatJidA,
          senderName: "Rohan Mill",
          fromMe: false,
          direction: "inbound",
          messageType: "text",
          bodyText: "Can you send the revised GST invoice?",
          timestamp: new Date(),
        },
      ],
    });
  });

  it("routes summarize and send-document WhatsApp prompts deterministically", () => {
    const sumPlan = classifyIntentDeterministically(
      "Summarize my WhatsApp vendor chat with key decisions",
    );
    expect(sumPlan.suggestedTools).toContain("whatsapp_web_summarize_chat");

    const docPlan = classifyIntentDeterministically(
      "Send the Q4 PDF proposal on WhatsApp to +919822334455",
    );
    expect(docPlan.suggestedTools).toContain("whatsapp_web_send_document");
    expect(docPlan.risk).toBe("high");
  });

  it("summarizes WhatsApp thread, extracts decisions/questions/commitments, and proposes tasks with tenant isolation", async () => {
    const resA = await waChatsPost(
      makeReq(
        "http://localhost:3000/api/whatsapp/web/chats",
        "POST",
        { mode: "ai_summarize", chatJid: chatJidA, proposeTasks: true },
        cookieA,
      ),
    );
    expect(resA.status).toBe(200);
    const dataA = (await resA.json()) as {
      messageCount: number;
      summary: string;
      keyDecisions: string[];
      unresolvedQuestions: string[];
      extractedCommitments: Array<{ title: string }>;
      proposedTaskIds: string[];
    };
    expect(dataA.messageCount).toBe(3);
    expect(dataA.summary.length).toBeGreaterThan(10);
    expect(dataA.keyDecisions.some((d) => /confirmed/i.test(d))).toBe(true);
    expect(dataA.unresolvedQuestions.some((q) => /invoice/i.test(q))).toBe(true);
    expect(dataA.extractedCommitments.length).toBeGreaterThan(0);
    expect(dataA.proposedTaskIds.length).toBeGreaterThan(0);

    // Verify tool registry wrapper works too
    const sumTool = getRegisteredTool("whatsapp_web_summarize_chat")!;
    const toolRes = await authorizeAndExecuteTool(
      sumTool,
      { chatJid: "919822334455", limit: 20, proposeTasks: false },
      { auth: ctxA, requestId: "req_wa_sum_tool" },
    );
    expect(toolRes.status).toBe("executed");

    // Tenant B must see 0 messages for Tenant A's JID
    const resB = await waChatsPost(
      makeReq(
        "http://localhost:3000/api/whatsapp/web/chats",
        "POST",
        { mode: "ai_summarize", chatJid: chatJidA },
        cookieB,
      ),
    );
    expect(resB.status).toBe(200);
    const dataB = (await resB.json()) as { messageCount: number };
    expect(dataB.messageCount).toBe(0);
  });

  it("gates whatsapp_web_send_document via Approval Queue and enforces tenant FileRecord ownership", async () => {
    const docTool = getRegisteredTool("whatsapp_web_send_document")!;
    const gwRes = await authorizeAndExecuteTool(
      docTool,
      {
        to: "919822334455",
        title: "Q4 Vendor Contract",
        markdownContent: "# Contract\nApproved terms.",
        format: "pdf",
      },
      { auth: ctxA, requestId: "req_wa_doc_gw" },
    );
    expect(gwRes.status).toBe("approval_required");
    expect(gwRes.approval?.previewTitle).toContain("919822334455");

    // Create a FileRecord owned by Tenant A; Tenant B attempting to send it must fail with FORBIDDEN
    const fileRow = await getDb().fileRecord.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        originalName: "secret-tenant-a.pdf",
        mimeType: "application/pdf",
        sizeBytes: 128,
        checksumSha256: "deadbeef",
        storagePath: "tmp/nonexistent-secret-tenant-a.pdf",
      },
    });

    await expect(
      sendDocumentOrFileViaWhatsApp(ctxB, {
        to: "919822334455",
        fileId: fileRow.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      sendDocumentOrFileViaWhatsApp(ctxA, {
        to: "919822334455",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("exposes read-only WhatsApp tools on MATRIX MCP Server with tenant isolation and ToolPermission deny", async () => {
    const listRpc = await mcpServerPost(
      makeReq(
        "http://localhost:3000/api/mcp",
        "POST",
        { jsonrpc: "2.0", id: 10, method: "tools/list" },
        cookieA,
      ),
    );
    expect(listRpc.status).toBe(200);
    const listJson = (await listRpc.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    const names = listJson.result.tools.map((t) => t.name);
    expect(names).toContain("matrix_whatsapp_list_chats");
    expect(names).toContain("matrix_whatsapp_search_messages");

    const searchA = await mcpServerPost(
      makeReq(
        "http://localhost:3000/api/mcp",
        "POST",
        {
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: {
            name: "matrix_whatsapp_search_messages",
            arguments: { query: "GST invoice" },
          },
        },
        cookieA,
      ),
    );
    const searchAText = await searchA.text();
    expect(searchA.status).toBe(200);
    expect(searchAText).toContain("revised GST invoice");

    const searchB = await mcpServerPost(
      makeReq(
        "http://localhost:3000/api/mcp",
        "POST",
        {
          jsonrpc: "2.0",
          id: 12,
          method: "tools/call",
          params: {
            name: "matrix_whatsapp_search_messages",
            arguments: { query: "GST invoice" },
          },
        },
        cookieB,
      ),
    );
    expect(await searchB.text()).not.toContain("revised GST invoice");

    // Deny permission for Tenant A and verify MCP rejects the tool call
    await getDb().toolPermission.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        toolName: "whatsapp_web_search_messages",
        policy: "deny",
      },
    });
    const deniedRes = await mcpServerPost(
      makeReq(
        "http://localhost:3000/api/mcp",
        "POST",
        {
          jsonrpc: "2.0",
          id: 13,
          method: "tools/call",
          params: {
            name: "matrix_whatsapp_search_messages",
            arguments: { query: "GST invoice" },
          },
        },
        cookieA,
      ),
    );
    expect(deniedRes.status).toBe(200);
    const deniedJson = (await deniedRes.json()) as {
      error?: { code?: number; message?: string };
    };
    expect(deniedJson.error?.code).toBe(-32003);
    expect(deniedJson.error?.message).toMatch(/permission denied/i);
  });

  it("formats dates cleanly without UTC bugs/IDs/placeholders and differentiates WhatsApp vs Web responses", () => {
    // 1. +05:30 ISO must render in IST human time, never raw ISO or wrong "(UTC)"
    const humanRange = formatHumanDateTimeRange(
      "2026-12-15T12:30:00+05:30",
      "2026-12-15T13:00:00+05:30",
      "UTC",
    );
    expect(humanRange).toContain("IST");
    expect(humanRange).not.toContain("UTC");
    expect(humanRange).not.toContain("2026-12-15T12:30:00");

    // 2. Sanitizer strips internal IDs & placeholder brackets while preserving Markdown URLs
    const cleaned = sanitizePublicResponseText(
      "[Approval Required] Meeting set for [Insert Name] (ID: cmxo960r21ufmlwq0wjft76r4). Reference [Google Docs](https://docs.google.com/document/d/1).",
    );
    expect(cleaned).not.toContain("cmxo960r21ufmlwq0wjft76r4");
    expect(cleaned).not.toContain("[Approval Required]");
    expect(cleaned).not.toContain("[Insert Name]");
    expect(cleaned).toContain("[Google Docs](https://docs.google.com/document/d/1)");

    // 3. Channel formatting: WhatsApp concise YES/NO without IDs vs Website detailed Markdown
    const intent = classifyIntentDeterministically(
      "Can you reply for me on my behalf to tusar",
      { sourceChannel: "whatsapp" },
    );
    expect(intent.suggestedTools).toContain("whatsapp_web_list_chats");
    expect(intent.suggestedTools).toContain("whatsapp_web_send");

    const waFormatted = formatFinalAssistantResponse({
      intent,
      rawText: "## Reply Draft\nHey Tusar, sharing the update now.",
      channel: "whatsapp",
      pendingApprovals: [
        {
          id: "cmxo960r21ufmlwq0wjft76r4",
          previewTitle: "Create calendar event: Meeting: Karan & Ishan",
          previewSummary: humanRange,
        },
      ],
      disclosures: [],
      citations: [],
    });
    expect(waFormatted).toContain("Reply *YES* to confirm or *NO* to cancel.");
    expect(waFormatted).not.toContain("cmxo960r21ufmlwq0wjft76r4");
    expect(waFormatted).toContain("*Reply Draft*");

    const webFormatted = formatFinalAssistantResponse({
      intent,
      rawText: "## Reply Draft\nHey Tusar, sharing the detailed breakdown.",
      channel: "web",
      pendingApprovals: [
        {
          id: "cmxo960r21ufmlwq0wjft76r4",
          previewTitle: "Create calendar event: Meeting: Karan & Ishan",
          previewSummary: humanRange,
        },
      ],
      disclosures: [],
      citations: [],
    });
    expect(webFormatted).toContain("### Confirmation Required Before Execution");
    expect(webFormatted).not.toContain("cmxo960r21ufmlwq0wjft76r4");

    // 4. Natural WhatsApp approval commands work alongside explicit IDs
    expect(parseWhatsAppApprovalCommand("YES")).toEqual({
      action: "approve",
      approvalId: "latest",
    });
    expect(parseWhatsAppApprovalCommand("no")).toEqual({
      action: "reject",
      approvalId: "latest",
    });
    expect(parseWhatsAppApprovalCommand("YES 2")).toEqual({
      action: "approve",
      approvalId: "index:2",
    });
  });
});
