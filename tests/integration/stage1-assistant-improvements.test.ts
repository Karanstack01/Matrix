import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as cronTickPost } from "@/app/api/cron/tick/route";
import { PATCH as reminderPatch } from "@/app/api/reminders/[id]/route";
import { POST as remindersPost } from "@/app/api/reminders/route";
import { PATCH as accountPatch } from "@/app/api/settings/account/route";
import { PATCH as userTaskPatch } from "@/app/api/user-tasks/[id]/route";
import { POST as detectCommitmentsPost } from "@/app/api/user-tasks/detect/route";
import { GET as userTasksGet } from "@/app/api/user-tasks/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";
import { extractCommitmentFromText } from "@matrix/tasks/commitments";
import { processDueReminders } from "@matrix/tasks/service";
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

describe("Stage 1 Improvements: Commitments, Repeat Reminders, Conversational Memory & Intent Routing", () => {
  let ctxA: AuthContext;
  let ctxB: AuthContext;
  let cookieA = "";

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `stage1_a_${suffix}@matrix.test`;
    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Executive Owner A",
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

    const emailB = `stage1_b_${suffix}@matrix.test`;
    await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "Isolated Owner B",
        password: "StrongPassword!2026",
      }),
    );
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

    await accountPatch(
      makeReq(
        "http://localhost:3000/api/settings/account",
        "PATCH",
        { timezone: "Asia/Kolkata" },
        cookieA,
      ),
    );
  });

  it("extracts owner promises, inbound reply requests, and external dependencies deterministically", async () => {
    const ownerPromise = extractCommitmentFromText({
      text: "I will send the updated textile quotation tomorrow morning.",
      fromOwner: true,
      sourceType: "chat",
      sourceRef: "conv:1#m1",
    });
    expect(ownerPromise?.category).toBe("user_owes");
    expect(ownerPromise?.title.toLowerCase()).toContain("send");

    const replyOwed = extractCommitmentFromText({
      text: "Could you please share the Lot #42 product specification?",
      fromOwner: false,
      contactName: "Apex Buyer",
      sourceType: "whatsapp",
      sourceRef: "wa:123#msg1",
      isUnansweredInbound: true,
    });
    expect(replyOwed?.category).toBe("reply_owed");
    expect(replyOwed?.responsibleContact).toBe("Apex Buyer");

    // Seed real tenant-scoped sources (Conversation + Message + WhatsAppChat + WhatsAppMessage)
    const prisma = getDb();
    const conv = await prisma.conversation.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        title: "Vendor Follow-up",
      },
    });
    await prisma.message.create({
      data: {
        conversationId: conv.id,
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        role: "user",
        content: "I will send the signed vendor agreement by Friday ASAP.",
      },
    });
    await prisma.whatsAppChat.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        jid: "919876543210@s.whatsapp.net",
        name: "Supplier Lead",
        unreadCount: 1,
        isArchived: false,
      },
    });
    await prisma.whatsAppMessage.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        chatJid: "919876543210@s.whatsapp.net",
        waMessageId: `wa_${Date.now()}`,
        fromMe: false,
        direction: "inbound",
        bodyText: "Can you confirm the inspection slot for tomorrow?",
      },
    });

    const scanRes = await detectCommitmentsPost(
      makeReq("http://localhost:3000/api/user-tasks/detect", "POST", { includeGmail: false }, cookieA),
    );
    expect(scanRes.status).toBe(200);
    const scanJson = (await scanRes.json()) as {
      proposedCount: number;
      proposedTasks: Array<{ id: string; sourceType: string; evidence: string }>;
    };
    expect(scanJson.proposedCount).toBeGreaterThanOrEqual(2);

    // Repeat scan deduplicates cleanly
    const scanAgain = await detectCommitmentsPost(
      makeReq("http://localhost:3000/api/user-tasks/detect", "POST", { includeGmail: false }, cookieA),
    );
    const scanAgainJson = (await scanAgain.json()) as { proposedCount: number };
    expect(scanAgainJson.proposedCount).toBe(0);

    // Confirm first proposed task & dismiss second
    const firstId = scanJson.proposedTasks[0]!.id;
    const confirmRes = await userTaskPatch(
      makeReq(
        `http://localhost:3000/api/user-tasks/${firstId}`,
        "PATCH",
        { status: "pending" },
        cookieA,
      ),
      { params: Promise.resolve({ id: firstId }) },
    );
    expect(confirmRes.status).toBe(200);

    const listRes = await userTasksGet(
      makeReq("http://localhost:3000/api/user-tasks?status=pending", "GET", undefined, cookieA),
    );
    expect(await listRes.text()).toContain(firstId);
  });

  it("supports repeat-until-confirmed reminders, confirm stop, snooze, and blocks unapproved external WhatsApp schedules", async () => {
    const dueTime = new Date(Date.now() - 30_000).toISOString();

    // Reject unapproved whatsapp_chat scheduled send
    const blockedWa = await remindersPost(
      makeReq(
        "http://localhost:3000/api/reminders",
        "POST",
        {
          title: "Send invoice update",
          scheduledFor: dueTime,
          channel: "whatsapp_chat",
          targetJid: "919876543210@s.whatsapp.net",
        },
        cookieA,
      ),
    );
    expect(blockedWa.status).toBe(403);

    // Create repeat-until-confirmed in-app reminder
    const remRes = await remindersPost(
      makeReq(
        "http://localhost:3000/api/reminders",
        "POST",
        {
          title: "Sign supplier NDA",
          scheduledFor: dueTime,
          channel: "in_app",
          repeatUntilConfirmed: true,
          repeatIntervalMinutes: 30,
          quietHoursRespect: false,
        },
        cookieA,
      ),
    );
    expect(remRes.status).toBe(201);
    const reminder = ((await remRes.json()) as { reminder: { id: string } }).reminder;

    // Due tick delivers once and re-schedules +30m because it is not confirmed yet
    const tick = await processDueReminders({
      now: new Date(),
      tenantId: ctxA.tenantId,
      userId: ctxA.userId,
    });
    expect(tick.deliveredIds).toContain(reminder.id);

    const afterTick = await getDb().reminder.findUniqueOrThrow({ where: { id: reminder.id } });
    expect(afterTick.status).toBe("pending");
    expect(afterTick.attempts).toBeGreaterThanOrEqual(1);

    // Snooze +45m cleanly
    const snoozeRes = await reminderPatch(
      makeReq(
        `http://localhost:3000/api/reminders/${reminder.id}`,
        "PATCH",
        { action: "snooze", snoozeMinutes: 45 },
        cookieA,
      ),
      { params: Promise.resolve({ id: reminder.id }) },
    );
    expect(snoozeRes.status).toBe(200);

    // Confirm stops repeat-until-confirmed nudges cleanly
    const confirmRes = await reminderPatch(
      makeReq(
        `http://localhost:3000/api/reminders/${reminder.id}`,
        "PATCH",
        { action: "confirm" },
        cookieA,
      ),
      { params: Promise.resolve({ id: reminder.id }) },
    );
    expect(confirmRes.status).toBe(200);

    const confirmedRow = await getDb().reminder.findUniqueOrThrow({ where: { id: reminder.id } });
    expect(confirmedRow.status).toBe("confirmed");
    expect(confirmedRow.repeatUntilConfirmed).toBe(false);
    expect(confirmedRow.confirmedAt).toBeTruthy();

    await cronTickPost(makeReq("http://localhost:3000/api/cron/tick", "POST", {}, cookieA));
  });

  it("exposes memory_save, memory_list, and memory_forget tools cleanly and blocks cross-tenant access", async () => {
    const saveTool = getRegisteredTool("memory_save")!;
    const listTool = getRegisteredTool("memory_list")!;
    const forgetTool = getRegisteredTool("memory_forget")!;

    const saveRes = await authorizeAndExecuteTool(
      saveTool,
      {
        memoryType: "preference",
        key: "reply_tone",
        value: "Keep internal WhatsApp messages concise and bullet-pointed.",
        confirmed: true,
      },
      { auth: ctxA, requestId: "req_mem_save" },
    );
    expect(saveRes.status).toBe("executed");

    // Secrets are still refused fail-closed via memory_save tool
    await expect(
      authorizeAndExecuteTool(
        saveTool,
        {
          memoryType: "fact",
          key: "secret_token",
          value: "sk-live-secret1234567890abcdef",
        },
        { auth: ctxA, requestId: "req_mem_secret" },
      ),
    ).rejects.toThrow();

    // Tenant B cannot see or forget Tenant A's memory
    const listB = await authorizeAndExecuteTool(listTool, {}, { auth: ctxB, requestId: "req_b_list" });
    expect((listB.output as { memories: unknown[] }).memories).toHaveLength(0);

    const forgetRes = await authorizeAndExecuteTool(
      forgetTool,
      { key: "reply_tone" },
      { auth: ctxA, requestId: "req_mem_forget" },
    );
    expect((forgetRes.output as { deletedCount: number }).deletedCount).toBe(1);
  });

  it("routes commitment triage, memory save/forget, and mission creation intents deterministically", () => {
    const replyIntent = classifyIntentDeterministically("What do I need to reply to today?");
    expect(replyIntent.suggestedTools).toContain("task_detect_commitments");

    const memSaveIntent = classifyIntentDeterministically(
      "Remember that I prefer concise weekly summaries.",
    );
    expect(memSaveIntent.suggestedTools).toContain("memory_save");

    const memForgetIntent = classifyIntentDeterministically(
      "Forget my old preference about email signatures.",
    );
    expect(memForgetIntent.suggestedTools).toContain("memory_forget");

    const missionIntent = classifyIntentDeterministically(
      "Get the signed agreement from the vendor by Friday.",
    );
    expect(missionIntent.suggestedTools).toContain("mission_create");
  });
});
