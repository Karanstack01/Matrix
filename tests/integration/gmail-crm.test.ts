import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { DELETE as crmDelete, GET as crmGet, PATCH as crmPatch, POST as crmPost } from "@/app/api/tools/crm/route";
import { GET as gmailGet, PATCH as gmailPatch } from "@/app/api/tools/gmail/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { encryptSecret } from "@matrix/config/crypto";
import { getDb, type AuthContext } from "@matrix/database/client";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";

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

describe("Module 2: Gmail Labels, Thread Actions, AI Summary/Draft & Multi-Tenant CRM", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(async () => {
    const suffix = Date.now();
    const password = "StrongPassword!2026";
    const emailA = `gmail_crm_a_${suffix}@matrix.test`;
    const emailB = `gmail_crm_b_${suffix}@matrix.test`;

    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Gmail CRM User A",
        password,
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
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };

    const regB = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "Gmail CRM User B",
        password,
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;

    // Seed Org A Google integration initially with readonly Gmail scope only
    const readonlyScope = "https://www.googleapis.com/auth/gmail.readonly";
    const encAccess = encryptSecret("ya29.fake-access-token");
    const encRefresh = encryptSecret("1//fake-refresh-token");
    const integration = await getDb().integration.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        googleAccountId: `goog-crm-${suffix}`,
        accountEmail: "sales@orga.example",
        scopes: readonlyScope,
        status: "connected",
        lastSyncedAt: new Date(),
      },
    });
    await getDb().oAuthCredential.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        integrationId: integration.id,
        accessCiphertext: encAccess.ciphertext,
        accessIv: encAccess.iv,
        accessTag: encAccess.authTag,
        refreshCiphertext: encRefresh.ciphertext,
        refreshIv: encRefresh.iv,
        refreshTag: encRefresh.authTag,
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: readonlyScope,
      },
    });
  });

  it("enforces gmail.modify scope gate for mark_read & modify_labels and supports label/AI endpoints once granted", async () => {
    // 1. Readonly-only grant MUST reject mark_read and modify_labels with 403 MISSING_SCOPE
    const denyReadRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        { action: "mark_read", threadId: "thr_100", read: true },
        cookieA,
      ),
    );
    expect(denyReadRes.status).toBe(403);
    const denyReadJson = (await denyReadRes.json()) as { error: { code: string } };
    expect(denyReadJson.error.code).toBe("MISSING_SCOPE");

    const denyLabelRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        { action: "modify_labels", threadId: "thr_100", addLabelIds: ["Label_VIP"] },
        cookieA,
      ),
    );
    expect(denyLabelRes.status).toBe(403);
    const denyLabelJson = (await denyLabelRes.json()) as { error: { code: string } };
    expect(denyLabelJson.error.code).toBe("MISSING_SCOPE");

    // 2. Upgrade Org A grant to https://www.googleapis.com/auth/gmail.modify
    const modifyScope = "https://www.googleapis.com/auth/gmail.modify";
    await getDb().integration.update({
      where: {
        tenantId_userId_provider: {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          provider: "google",
        },
      },
      data: {
        scopes: modifyScope,
      },
    });
    await getDb().oAuthCredential.updateMany({
      where: { tenantId: ctxA.tenantId, userId: ctxA.userId },
      data: { scopes: modifyScope },
    });

    const calledUrls: Array<{ url: string; method: string; body?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? init.body : undefined;
        calledUrls.push({ url, method, body });

        if (url.endsWith("/gmail/v1/users/me/labels") && method === "GET") {
          return new Response(
            JSON.stringify({
              labels: [
                { id: "INBOX", name: "INBOX", type: "system" },
                { id: "UNREAD", name: "UNREAD", type: "system" },
                { id: "Label_VIP", name: "VIP Clients", type: "user", messagesUnread: 2 },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.endsWith("/gmail/v1/users/me/labels") && method === "POST") {
          return new Response(
            JSON.stringify({ id: "Label_New", name: "Urgent Renewal", type: "user" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/gmail/v1/users/me/threads/thr_100/modify") && method === "POST") {
          const parsedBody = body ? (JSON.parse(body) as { addLabelIds?: string[]; removeLabelIds?: string[] }) : {};
          const nextLabels = new Set(["INBOX", "UNREAD"]);
          for (const rem of parsedBody.removeLabelIds ?? []) nextLabels.delete(rem);
          for (const add of parsedBody.addLabelIds ?? []) nextLabels.add(add);
          return new Response(
            JSON.stringify({
              id: "thr_100",
              messages: [{ labelIds: Array.from(nextLabels) }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/gmail/v1/users/me/threads/thr_100")) {
          const encodedBody = Buffer.from(
            "Hi Alex, please share the Q4 invoice status and renewal timeline by Friday.",
            "utf8",
          ).toString("base64url");
          return new Response(
            JSON.stringify({
              id: "thr_100",
              messages: [
                {
                  id: "msg_100",
                  labelIds: ["INBOX", "UNREAD"],
                  snippet: "Hi Alex, please share the Q4 invoice status...",
                  payload: {
                    mimeType: "text/plain",
                    headers: [
                      { name: "From", value: "Priya <priya@acmetextiles.com>" },
                      { name: "To", value: "sales@orga.example" },
                      { name: "Subject", value: "Q4 Renewal & Invoice Follow-Up" },
                      { name: "Date", value: "Thu, 03 Dec 2026 09:00:00 +0530" },
                    ],
                    body: { data: encodedBody },
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response("{}", { status: 404 });
      }),
    );

    // GET labels
    const labelsRes = await gmailGet(
      makeReq("http://localhost:3000/api/tools/gmail?action=labels", "GET", undefined, cookieA),
    );
    expect(labelsRes.status).toBe(200);
    const labelsJson = (await labelsRes.json()) as {
      connected: boolean;
      labels: Array<{ id: string; name: string; type: string }>;
    };
    expect(labelsJson.connected).toBe(true);
    expect(labelsJson.labels.some((l) => l.name === "VIP Clients")).toBe(true);

    // PATCH create_label
    const createLblRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        { action: "create_label", name: "Urgent Renewal" },
        cookieA,
      ),
    );
    expect(createLblRes.status).toBe(200);
    const createLblJson = (await createLblRes.json()) as {
      ok: boolean;
      output: { created: boolean; label: { id: string; name: string } };
    };
    expect(createLblJson.ok).toBe(true);
    expect(createLblJson.output.label.id).toBe("Label_New");

    // PATCH mark_read (removes UNREAD)
    const markReadRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        { action: "mark_read", threadId: "thr_100", read: true },
        cookieA,
      ),
    );
    expect(markReadRes.status).toBe(200);
    const markReadJson = (await markReadRes.json()) as {
      ok: boolean;
      output: { isUnread: boolean; labelIds: string[] };
    };
    expect(markReadJson.output.isUnread).toBe(false);
    expect(markReadJson.output.labelIds).not.toContain("UNREAD");

    // PATCH modify_labels (adds Label_VIP)
    const modLblRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        { action: "modify_labels", threadId: "thr_100", addLabelIds: ["Label_VIP"] },
        cookieA,
      ),
    );
    expect(modLblRes.status).toBe(200);
    const modLblJson = (await modLblRes.json()) as {
      ok: boolean;
      output: { labelIds: string[] };
    };
    expect(modLblJson.output.labelIds).toContain("Label_VIP");

    // PATCH ai_summarize
    const sumRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        { action: "ai_summarize", threadId: "thr_100" },
        cookieA,
      ),
    );
    expect(sumRes.status).toBe(200);
    const sumJson = (await sumRes.json()) as {
      ok: boolean;
      summary: string;
      customerEmail: string;
      subject: string;
    };
    expect(sumJson.ok).toBe(true);
    expect(sumJson.customerEmail).toBe("priya@acmetextiles.com");
    expect(sumJson.subject).toContain("Q4 Renewal");

    // PATCH ai_draft_reply -> MUST NOT call Gmail /messages/send
    const draftRes = await gmailPatch(
      makeReq(
        "http://localhost:3000/api/tools/gmail",
        "PATCH",
        {
          action: "ai_draft_reply",
          threadId: "thr_100",
          instruction: "Confirm renewal deck will be sent tomorrow",
        },
        cookieA,
      ),
    );
    expect(draftRes.status).toBe(200);
    const draftJson = (await draftRes.json()) as {
      ok: boolean;
      draft: { to: string; subject: string; body: string; threadId: string };
    };
    expect(draftJson.ok).toBe(true);
    expect(draftJson.draft.to).toBe("priya@acmetextiles.com");
    expect(draftJson.draft.subject).toMatch(/^Re: /);
    expect(draftJson.draft.threadId).toBe("thr_100");
    expect(calledUrls.some((c) => c.url.includes("/messages/send"))).toBe(false);
  });

  it("supports multi-tenant isolated CRM follow-up CRUD lifecycle and CRM intent routing", async () => {
    // Deterministic intent classification for CRM follow-up prompt
    const routed = classifyIntentDeterministically("Show customer CRM follow up history due this week");
    expect(routed.suggestedTools).toContain("crm_interactions_list");

    // Org A creates a customer follow-up interaction
    const createRes = await crmPost(
      makeReq(
        "http://localhost:3000/api/tools/crm",
        "POST",
        {
          customerEmail: "priya@acmetextiles.com",
          customerName: "Priya Sharma",
          company: "Acme Textiles",
          channel: "email",
          threadId: "thr_100",
          subject: "Q4 Renewal & Invoice Follow-Up",
          summary: "Needs revised pricing sheet and dispatch schedule by Friday.",
          status: "follow_up_due",
          followUpDueAt: "2026-12-10T10:00:00Z",
          tags: ["renewal", "vip"],
        },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      interaction: { id: string; status: string; customerEmail: string };
    };
    expect(createdJson.interaction.customerEmail).toBe("priya@acmetextiles.com");
    expect(createdJson.interaction.status).toBe("follow_up_due");
    const interactionId = createdJson.interaction.id;

    // Org A lists & filters CRM interactions
    const listARes = await crmGet(
      makeReq(
        "http://localhost:3000/api/tools/crm?status=follow_up_due",
        "GET",
        undefined,
        cookieA,
      ),
    );
    expect(listARes.status).toBe(200);
    const listAJson = (await listARes.json()) as {
      interactions: Array<{ id: string; customerName: string }>;
    };
    expect(listAJson.interactions.some((i) => i.id === interactionId)).toBe(true);

    // Org B sees NO Org A CRM interactions
    const listBRes = await crmGet(
      makeReq("http://localhost:3000/api/tools/crm", "GET", undefined, cookieB),
    );
    expect(listBRes.status).toBe(200);
    const listBJson = (await listBRes.json()) as { interactions: Array<{ id: string }> };
    expect(listBJson.interactions.some((i) => i.id === interactionId)).toBe(false);

    // Org B cannot PATCH or DELETE Org A CRM record
    const crossPatch = await crmPatch(
      makeReq(
        "http://localhost:3000/api/tools/crm",
        "PATCH",
        { id: interactionId, status: "resolved" },
        cookieB,
      ),
    );
    expect(crossPatch.status).toBe(403);

    const crossDel = await crmDelete(
      makeReq(
        `http://localhost:3000/api/tools/crm?id=${encodeURIComponent(interactionId)}`,
        "DELETE",
        undefined,
        cookieB,
      ),
    );
    expect(crossDel.status).toBe(403);

    // Org A updates status -> resolved and deletes clean up
    const patchARes = await crmPatch(
      makeReq(
        "http://localhost:3000/api/tools/crm",
        "PATCH",
        { id: interactionId, status: "resolved" },
        cookieA,
      ),
    );
    expect(patchARes.status).toBe(200);
    const patchAJson = (await patchARes.json()) as { interaction: { status: string } };
    expect(patchAJson.interaction.status).toBe("resolved");

    const delARes = await crmDelete(
      makeReq(
        `http://localhost:3000/api/tools/crm?id=${encodeURIComponent(interactionId)}`,
        "DELETE",
        undefined,
        cookieA,
      ),
    );
    expect(delARes.status).toBe(200);

    const afterDelRes = await crmGet(
      makeReq("http://localhost:3000/api/tools/crm", "GET", undefined, cookieA),
    );
    const afterDelJson = (await afterDelRes.json()) as { interactions: Array<{ id: string }> };
    expect(afterDelJson.interactions.some((i) => i.id === interactionId)).toBe(false);
  });
});
