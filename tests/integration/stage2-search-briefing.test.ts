import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { GET as briefingGet } from "@/app/api/briefing/route";
import { GET as searchGet } from "@/app/api/search/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

function makeReq(url: string, method: string, body?: unknown, cookie?: string): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Stage 2 Improvements: Cross-Source Search, Morning Briefing & Meeting Prep", () => {
  let ctxA: AuthContext;
  let ctxB: AuthContext;
  let cookieA = "";
  let cookieB = "";

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `stage2_a_${suffix}@matrix.test`;
    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Search Owner A",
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

    const emailB = `stage2_b_${suffix}@matrix.test`;
    const regB = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "Isolated Owner B",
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

    const prisma = getDb();
    const conv = await prisma.conversation.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        title: "Delta Yarn Launch Pricing",
      },
    });
    await prisma.message.create({
      data: {
        conversationId: conv.id,
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        role: "user",
        content: "We agreed on final project price of $14.82 per accepted yarn cone with Apex Textile.",
      },
    });
    await prisma.memory.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        memoryType: "relationship",
        key: "apex_contact_note",
        value: "Apex Textile Director prefers morning briefings before 10 AM IST.",
        confirmed: true,
      },
    });
    await prisma.userTask.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        title: "Verify Apex Textile price sheet",
        status: "pending",
        priority: "high",
      },
    });
    await prisma.whatsAppChat.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        jid: "919876500001@s.whatsapp.net",
        name: "Apex Textile",
        unreadCount: 2,
      },
    });
    await prisma.whatsAppMessage.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        chatJid: "919876500001@s.whatsapp.net",
        waMessageId: `wamsg_${Date.now()}`,
        fromMe: false,
        direction: "inbound",
        bodyText: "Confirming Apex Textile price update and Lot #42 launch date.",
      },
    });
  });

  it("searches across chat, memory, tasks, and WhatsApp with provenance and isolates tenants", async () => {
    const resA = await searchGet(
      makeReq("http://localhost:3000/api/search?q=Apex+Textile+price", "GET", undefined, cookieA),
    );
    expect(resA.status).toBe(200);
    const dataA = (await resA.json()) as {
      hits: Array<{ sourceSystem: string; sourceRef: string }>;
      sourcesSearched: string[];
      unavailableSources: Array<{ source: string; reason: string }>;
    };
    const hitSystems = new Set(dataA.hits.map((h) => h.sourceSystem));
    expect(hitSystems.has("chat")).toBe(true);
    expect(hitSystems.has("memory")).toBe(true);
    expect(hitSystems.has("tasks")).toBe(true);
    expect(hitSystems.has("whatsapp")).toBe(true);
    // Honest disclosure when Google isn't connected
    expect(dataA.unavailableSources.length).toBeGreaterThanOrEqual(1);

    // Tenant B must receive zero results for Tenant A's records
    const resB = await searchGet(
      makeReq("http://localhost:3000/api/search?q=Apex+Textile+price&google=false", "GET", undefined, cookieB),
    );
    const dataB = (await resB.json()) as { hits: unknown[] };
    expect(dataB.hits).toHaveLength(0);
  });

  it("returns accurate Today Briefing digest and supports meeting_brief + search_everything tools", async () => {
    const briefRes = await briefingGet(
      makeReq("http://localhost:3000/api/briefing", "GET", undefined, cookieA),
    );
    expect(briefRes.status).toBe(200);
    const briefJson = (await briefRes.json()) as {
      counts: { openTasks: number; unreadWhatsAppChats: number };
    };
    expect(briefJson.counts.openTasks).toBeGreaterThanOrEqual(1);
    expect(briefJson.counts.unreadWhatsAppChats).toBeGreaterThanOrEqual(1);

    const searchTool = getRegisteredTool("search_everything")!;
    const searchOut = await authorizeAndExecuteTool(
      searchTool,
      { query: "Apex Textile", includeGoogle: false },
      { auth: ctxA, requestId: "req_s2_search" },
    );
    expect((searchOut.output as { hits: unknown[] }).hits.length).toBeGreaterThanOrEqual(2);

    const meetingTool = getRegisteredTool("meeting_brief")!;
    const meetingOut = await authorizeAndExecuteTool(
      meetingTool,
      { query: "Apex Textile" },
      { auth: ctxA, requestId: "req_s2_meet" },
    );
    const meetData = meetingOut.output as {
      calendarUnavailableReason: string | null;
      relatedContextHits: unknown[];
    };
    expect(meetData.calendarUnavailableReason).toBeTruthy();
    expect(meetData.relatedContextHits.length).toBeGreaterThanOrEqual(1);

    // Tenant B calling meeting_brief sees no Tenant A context
    const meetB = await authorizeAndExecuteTool(
      meetingTool,
      { query: "Apex Textile" },
      { auth: ctxB, requestId: "req_s2_meet_b" },
    );
    expect((meetB.output as { relatedContextHits: unknown[] }).relatedContextHits).toHaveLength(0);
  });

  it("routes cross-source search, morning briefing, and meeting prep prompts cleanly", () => {
    const s = classifyIntentDeterministically(
      "Find where we agreed on the final project price.",
    );
    expect(s.suggestedTools).toContain("search_everything");

    const b = classifyIntentDeterministically("Prepare my morning briefing.");
    expect(b.suggestedTools).toContain("today_briefing");

    const m = classifyIntentDeterministically("Prepare me for my next client meeting.");
    expect(m.suggestedTools).toContain("meeting_brief");
  });
});
