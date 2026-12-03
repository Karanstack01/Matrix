import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { GET as providersGet, POST as providersPost } from "@/app/api/providers/route";
import { PATCH as providerPatchById, DELETE as providerDeleteById } from "@/app/api/providers/[id]/route";
import { GET as modelsGet } from "@/app/api/models/route";
import { GET as conversationsListGet } from "@/app/api/conversations/route";
import { GET as conversationGet } from "@/app/api/conversations/[id]/route";
import { getDb } from "@matrix/database/client";
import { GET as memoryGet, POST as memoryPost } from "@/app/api/memory/route";
import { DELETE as memoryDeleteById } from "@/app/api/memory/[id]/route";
import { POST as chatRoute } from "@/app/api/chat/route";
import { POST as waitlistRoute } from "@/app/api/waitlist/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";

function makeJsonReq(url: string, method: string, body?: unknown, cookie?: string): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("E2E API Route Journey", () => {
  const email = `e2e_${Date.now()}@matrix.test`;
  const password = "E2ePassword!2026";
  let sessionCookie = "";

  it("checks health and persists waitlist entry", async () => {
    const hRes = await healthRoute(new NextRequest("http://localhost:3000/api/health"));
    expect(hRes.status).toBe(200);
    const hData = await hRes.json();
    expect(hData.database).toBe("connected");

    const wRes = await waitlistRoute(
      makeJsonReq("http://localhost:3000/api/waitlist", "POST", {
        email: `wait_${Date.now()}@example.com`,
        interest: "Pro plan",
      }),
    );
    expect(wRes.status).toBe(201);
  });

  it("registers, authenticates, stores encrypted provider key without leaking it, and executes chat", async () => {
    const regRes = await registerRoute(
      makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
        email,
        name: "E2E Builder",
        password,
      }),
    );
    expect(regRes.status).toBe(201);

    const loginRes = await loginRoute(
      makeJsonReq("http://localhost:3000/api/auth/login", "POST", { email, password }),
    );
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.cookies.get(SESSION_COOKIE_NAME);
    expect(setCookie?.value).toBeTruthy();
    sessionCookie = setCookie!.value;

    const meRes = await meRoute(makeJsonReq("http://localhost:3000/api/auth/me", "GET", undefined, sessionCookie));
    expect(meRes.status).toBe(200);

    // Reject keyless new provider creation cleanly
    const keylessRes = await providersPost(
      makeJsonReq(
        "http://localhost:3000/api/providers",
        "POST",
        {
          providerId: "groq",
          displayName: "Groq",
          defaultModel: "llama-3.3-70b-versatile",
          enabled: true,
        },
        sessionCookie,
      ),
    );
    expect(keylessRes.status).toBe(400);

    // Save provider key & verify GET never returns raw secret
    const rawKey = "sk-e2e-super-secret-token-9999";
    const pSave = await providersPost(
      makeJsonReq(
        "http://localhost:3000/api/providers",
        "POST",
        {
          providerId: "openai",
          displayName: "OpenAI",
          apiKey: rawKey,
          defaultModel: "gpt-4.1-mini",
          priority: 5,
          enabled: true,
        },
        sessionCookie,
      ),
    );
    expect(pSave.status).toBe(200);
    const savedProviderJson = await pSave.json();
    const providerDbId = savedProviderJson.provider.id as string;

    // /api/models excludes embedding models and shows enabled OpenAI
    const modelsResEnabled = await modelsGet(
      makeJsonReq("http://localhost:3000/api/models", "GET", undefined, sessionCookie),
    );
    const modelsJsonEnabled = (await modelsResEnabled.json()) as {
      models: Array<{ id: string; providerId: string; configured: boolean }>;
    };
    expect(modelsJsonEnabled.models.some((m) => m.id === "text-embedding-3-small")).toBe(false);
    expect(
      modelsJsonEnabled.models.some((m) => m.providerId === "openai" && m.configured),
    ).toBe(true);

    // Edit & disable provider cleanly so chat runs on explicit mock in test
    const pDisable = await providerPatchById(
      makeJsonReq(
        `http://localhost:3000/api/providers/${providerDbId}`,
        "PATCH",
        { displayName: "OpenAI Primary", priority: 2, enabled: false },
        sessionCookie,
      ),
      { params: Promise.resolve({ id: providerDbId }) },
    );
    expect(pDisable.status).toBe(200);
    const pDisableJson = await pDisable.json();
    expect(pDisableJson.provider.displayName).toBe("OpenAI Primary");
    expect(pDisableJson.provider.enabled).toBe(false);
    expect(pDisableJson.provider.priority).toBe(2);

    const pList = await providersGet(
      makeJsonReq("http://localhost:3000/api/providers", "GET", undefined, sessionCookie),
    );
    const pText = await pList.text();
    expect(pText).not.toContain(rawKey);
    expect(pText).toContain("sk-e***9999");

    // Memory CRUD
    const mCreate = await memoryPost(
      makeJsonReq(
        "http://localhost:3000/api/memory",
        "POST",
        {
          memoryType: "preference",
          key: "currency",
          value: "INR",
        },
        sessionCookie,
      ),
    );
    expect(mCreate.status).toBe(201);
    const mJson = await mCreate.json();

    const mList = await memoryGet(
      makeJsonReq("http://localhost:3000/api/memory", "GET", undefined, sessionCookie),
    );
    expect((await mList.json()).memories.length).toBe(1);

    const mDel = await memoryDeleteById(
      makeJsonReq(`http://localhost:3000/api/memory/${mJson.memory.id}`, "DELETE", undefined, sessionCookie),
      { params: Promise.resolve({ id: mJson.memory.id }) },
    );
    expect(mDel.status).toBe(200);

    // Chat non-streaming JSON execution
    const chatRes = await chatRoute(
      makeJsonReq(
        "http://localhost:3000/api/chat",
        "POST",
        {
          message: "Create a hiring SOP for 50 employees",
          stream: false,
        },
        sessionCookie,
      ),
    );
    expect(chatRes.status).toBe(200);
    const chatJson = await chatRes.json();
    expect(chatJson.conversationId).toBeTruthy();
    expect(chatJson.evaluation.totalScore).toBeGreaterThan(0);

    // Retry / Rework trailing unanswered user message without creating duplicate user rows
    const meData = await meRes.json();
    const stuckUserMsg = await getDb().message.create({
      data: {
        conversationId: chatJson.conversationId,
        tenantId: meData.tenant.id,
        userId: meData.user.id,
        role: "user",
        content: "stuck question draft",
      },
    });
    const retryRes = await chatRoute(
      makeJsonReq(
        "http://localhost:3000/api/chat",
        "POST",
        {
          conversationId: chatJson.conversationId,
          replaceUserMessageId: stuckUserMsg.id,
          message: "reworked question: summarize gross margin",
          stream: false,
        },
        sessionCookie,
      ),
    );
    expect(retryRes.status).toBe(200);
    const convAfterRes = await conversationGet(
      makeJsonReq(
        `http://localhost:3000/api/conversations/${chatJson.conversationId}`,
        "GET",
        undefined,
        sessionCookie,
      ),
      { params: Promise.resolve({ id: chatJson.conversationId }) },
    );
    const convAfter = await convAfterRes.json();
    const userMsgs = (convAfter.conversation.messages as Array<{ role: string; content: string }>).filter(
      (m) => m.role === "user",
    );
    expect(userMsgs.length).toBe(2);
    expect(userMsgs[1]?.content).toBe("reworked question: summarize gross margin");

    // Verify conversation search filters across title, activeAgent, and message content + exposes updatedAt
    const convAllRes = await conversationsListGet(
      makeJsonReq("http://localhost:3000/api/conversations", "GET", undefined, sessionCookie),
    );
    expect(convAllRes.status).toBe(200);
    const convAll = (await convAllRes.json()) as {
      conversations: Array<{ id: string; activeAgent: string; updatedAt: string }>;
    };
    expect(convAll.conversations.length).toBeGreaterThanOrEqual(1);
    expect(convAll.conversations[0]?.updatedAt).toBeTruthy();

    const convByMsgRes = await conversationsListGet(
      makeJsonReq(
        "http://localhost:3000/api/conversations?q=gross%20margin",
        "GET",
        undefined,
        sessionCookie,
      ),
    );
    expect(convByMsgRes.status).toBe(200);
    const convByMsg = (await convByMsgRes.json()) as {
      conversations: Array<{ id: string }>;
    };
    expect(convByMsg.conversations.some((c) => c.id === chatJson.conversationId)).toBe(true);

    const matchedAgent = convAll.conversations[0]!.activeAgent;
    const convByAgentRes = await conversationsListGet(
      makeJsonReq(
        `http://localhost:3000/api/conversations?q=${encodeURIComponent(matchedAgent)}`,
        "GET",
        undefined,
        sessionCookie,
      ),
    );
    expect(convByAgentRes.status).toBe(200);
    const convByAgent = (await convByAgentRes.json()) as {
      conversations: Array<{ id: string }>;
    };
    expect(convByAgent.conversations.some((c) => c.id === chatJson.conversationId)).toBe(true);

    const convEmptyRes = await conversationsListGet(
      makeJsonReq(
        "http://localhost:3000/api/conversations?q=__no_matching_matrix_history__",
        "GET",
        undefined,
        sessionCookie,
      ),
    );
    expect(convEmptyRes.status).toBe(200);
    const convEmpty = (await convEmptyRes.json()) as {
      conversations: Array<{ id: string }>;
    };
    expect(convEmpty.conversations.length).toBe(0);

    // Delete configured provider & verify removal
    const pDel = await providerDeleteById(
      makeJsonReq(
        `http://localhost:3000/api/providers/${providerDbId}`,
        "DELETE",
        undefined,
        sessionCookie,
      ),
      { params: Promise.resolve({ id: providerDbId }) },
    );
    expect(pDel.status).toBe(200);
    const pListAfter = await providersGet(
      makeJsonReq("http://localhost:3000/api/providers", "GET", undefined, sessionCookie),
    );
    expect((await pListAfter.json()).providers.length).toBe(0);
  });
});
