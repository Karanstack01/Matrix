import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { registerUser } from "@matrix/auth/session";
import { encryptSecret } from "@matrix/config/crypto";
import { getDb, type AuthContext } from "@matrix/database/client";
import { executeWorkflowFlow } from "@matrix/flows/engine";
import { AnthropicAdapter } from "@matrix/model-gateway/adapters/anthropic";
import { GeminiAdapter } from "@matrix/model-gateway/adapters/gemini";
import { OpenAIAdapter } from "@matrix/model-gateway/adapters/openai";
import { generateViaGateway, streamViaGateway } from "@matrix/model-gateway/gateway";
import type { ModelAdapter } from "@matrix/model-gateway/types";
import { runMatrixOrchestrator } from "@matrix/orchestrator/orchestrator";
import { extractTextFromFileBuffer, ingestUploadedFile } from "@matrix/tools/files/processor";
import { SHEETS_READ_SCOPE } from "@matrix/tools/sheets/client";
import { syncGoogleWorkspaceConnection } from "@matrix/tools/integrations/google-sync";
import { createPendingApproval, rejectApproval } from "@matrix/tools/permissions/approvals";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { approveAndExecuteAction } from "@matrix/tools/registry/registry";

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
}

describe("MATRIX Implicit State Machines & Workflow Regression Suite", () => {
  let auth: AuthContext;

  beforeAll(async () => {
    const suffix = Date.now();
    const email = `sm_audit_${suffix}@matrix.test`;
    await registerUser({
      email,
      name: "State Machine Auditor",
      password: "StrongPassword!2026",
    });
    const user = await getDb().user.findUniqueOrThrow({
      where: { email },
      include: { memberships: true },
    });
    auth = {
      userId: user.id,
      tenantId: user.memberships[0]!.tenantId,
      email: user.email,
      name: user.name,
      role: "owner",
      language: "en",
      memoryEnabled: true,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("BUG-1: gateway catch block records passive failure without flipping updated health to ok first", async () => {
    const prisma = getDb();
    const providerRow = await prisma.modelProvider.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        providerId: "openai",
        displayName: "OpenAI Test",
        enabled: true,
        allowFailover: false,
        defaultModel: "gpt-4.1-mini",
        lastHealthStatus: "unknown",
      },
    });
    const encKey = encryptSecret("sk-test-bug1-key");
    await prisma.encryptedSecret.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        modelProviderId: providerRow.id,
        secretName: "api_key",
        keyHint: "sk-***bug1",
        ciphertext: encKey.ciphertext,
        iv: encKey.iv,
        authTag: encKey.authTag,
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Service Unavailable", { status: 503 })),
    );

    await expect(
      generateViaGateway(
        { messages: [{ role: "user", content: "hello" }] },
        {
          taskType: "general",
          complexity: "simple",
          requiredCapabilities: ["text"],
          preferredProviderId: "openai",
          auth,
          requestId: "req_fail_test",
        },
      ),
    ).rejects.toThrow(/503|Service Unavailable/);

    const refreshed = await prisma.modelProvider.findUniqueOrThrow({
      where: { id: providerRow.id },
    });
    expect(refreshed.lastHealthStatus).toBe("PROVIDER_UNAVAILABLE");

    // Non-streaming fallback inside streamViaGateway MUST record passive success
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: "resp_ok",
            choices: [{ message: { content: "Fallback non-stream ok" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 3, completion_tokens: 4 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const origStream = OpenAIAdapter.prototype.stream;
    // Simulate adapter without .stream method so streamViaGateway takes non-streaming generate() branch
    (OpenAIAdapter.prototype as unknown as { stream?: unknown }).stream = undefined;
    try {
      const chunks = [];
      for await (const c of streamViaGateway(
        { messages: [{ role: "user", content: "hi" }] },
        {
          taskType: "general",
          complexity: "simple",
          requiredCapabilities: ["text"],
          preferredProviderId: "openai",
          auth,
          requestId: "req_nostream_ok",
        },
      )) {
        chunks.push(c);
      }
      expect(chunks[0]?.route?.providerId).toBe("openai");
      expect(chunks.some((c) => c.type === "done")).toBe(true);
    } finally {
      OpenAIAdapter.prototype.stream = origStream;
    }

    const afterSuccess = await prisma.modelProvider.findUniqueOrThrow({
      where: { id: providerRow.id },
    });
    expect(afterSuccess.lastHealthStatus).toBe("ok");
  });

  it("BUG-2b: SSE streams without trailing newline flush final event across OpenAI, Gemini, and Anthropic", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("openai.com")) {
          return new Response(
            sseBody([
              'data: {"choices":[{"delta":{"content":"Open"}}]}\n',
              'data: {"choices":[{"delta":{"content":"AI"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2}}',
            ]),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        if (url.includes("generativelanguage.googleapis.com")) {
          return new Response(
            sseBody([
              'data: {"candidates":[{"content":{"parts":[{"text":"Gem"}]}}]}\n',
              'data: {"candidates":[{"content":{"parts":[{"text":"ini"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":3}}',
            ]),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response(
          sseBody([
            'data: {"type":"content_block_delta","delta":{"text":"Cla"}}\n',
            'data: {"type":"content_block_delta","delta":{"text":"ude"}}',
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }),
    );

    const oai = new OpenAIAdapter({ apiKey: "k1" });
    let oaiDone = "";
    for await (const c of oai.stream({ model: "gpt-4.1-mini", messages: [{ role: "user", content: "x" }] })) {
      if (c.type === "done") oaiDone = c.response.text ?? "";
    }
    expect(oaiDone).toBe("OpenAI");

    const gem = new GeminiAdapter({ apiKey: "k2" });
    let gemDone = "";
    for await (const c of gem.stream({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "x" }] })) {
      if (c.type === "done") gemDone = c.response.text ?? "";
    }
    expect(gemDone).toBe("Gemini");

    const ant = new AnthropicAdapter({ apiKey: "k3" });
    let antDone = "";
    for await (const c of ant.stream({ model: "claude-sonnet-4-20250514", messages: [{ role: "user", content: "x" }] })) {
      if (c.type === "done") antDone = c.response.text ?? "";
    }
    expect(antDone).toBe("Claude");
  });

  it("BUG-2a: orchestrator passes newest 24 messages instead of oldest 24 when history grows past 24 turns", async () => {
    const prisma = getDb();
    const conv = await prisma.conversation.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        title: "Long conversation window test",
      },
    });

    const baseTime = Date.now() - 60_000;
    for (let i = 1; i <= 26; i++) {
      await prisma.message.create({
        data: {
          conversationId: conv.id,
          tenantId: auth.tenantId,
          userId: auth.userId,
          role: i % 2 === 1 ? "user" : "assistant",
          content: `HISTORICAL_TURN_${i}`,
          createdAt: new Date(baseTime + i * 1000),
        },
      });
    }

    const capturedPrompts: string[] = [];
    const capturingAdapter: ModelAdapter = {
      providerId: "mock",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true, latencyMs: 1 }),
      generate: async (req) => {
        for (const m of req.messages) {
          capturedPrompts.push(String(m.content));
        }
        return { text: "Window check complete." };
      },
    };

    await runMatrixOrchestrator({
      auth,
      conversationId: conv.id,
      message: "CURRENT_NEWEST_QUESTION",
      preferredProviderId: "mock",
      preferredModelId: "matrix-mock-fast",
      providersOverride: [
        {
          providerId: "mock",
          enabled: true,
          allowFailover: false,
          defaultModel: "matrix-mock-fast",
          adapter: capturingAdapter,
        },
      ],
    });

    const joined = capturedPrompts.join("\n");
    expect(joined).toContain("HISTORICAL_TURN_26");
    expect(joined).not.toContain("HISTORICAL_TURN_1\n");
  });

  it("BUG-3a: Flow DAG waits for all active converging parents on diamond & condition merges", async () => {
    const prisma = getDb();

    // Diamond graph:
    // trigger -> pathFast -> merge
    // trigger -> midStep -> pathSlow -> merge
    const diamondFlow = await prisma.workflowFlow.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        name: "Diamond Convergence Test",
        status: "active",
        nodesJson: JSON.stringify([
          { id: "trig", type: "trigger_manual", label: "Start", position: { x: 0, y: 0 }, config: {} },
          { id: "fast", type: "action_document", label: "Fast", position: { x: 1, y: 0 }, config: { docType: "sop", titleTemplate: "FAST_OK", objectiveTemplate: "Fast branch" } },
          { id: "mid", type: "action_document", label: "Mid", position: { x: 1, y: 1 }, config: { docType: "sop", titleTemplate: "MID_OK", objectiveTemplate: "Mid branch" } },
          { id: "slow", type: "action_document", label: "Slow", position: { x: 2, y: 1 }, config: { docType: "sop", titleTemplate: "SLOW_OK", objectiveTemplate: "Slow branch" } },
          {
            id: "merge",
            type: "action_document",
            label: "Merge",
            position: { x: 3, y: 0 },
            config: {
              docType: "sop",
              titleTemplate: "{{steps.fast.title}}+{{steps.slow.title}}",
              objectiveTemplate: "Merged {{steps.fast.title}} and {{steps.slow.title}}",
            },
          },
        ]),
        edgesJson: JSON.stringify([
          { id: "e1", source: "trig", target: "fast", sourceHandle: "default" },
          { id: "e2", source: "trig", target: "mid", sourceHandle: "default" },
          { id: "e3", source: "fast", target: "merge", sourceHandle: "default" },
          { id: "e4", source: "mid", target: "slow", sourceHandle: "default" },
          { id: "e5", source: "slow", target: "merge", sourceHandle: "default" },
        ]),
        viewportJson: "{}",
      },
    });

    const resDiamond = await executeWorkflowFlow({
      flowId: diamondFlow.id,
      auth,
      requestId: "req_diamond",
      triggerType: "manual",
      payload: {},
    });

    expect(resDiamond.run.status).toBe("completed");
    const mergeSteps = resDiamond.steps.filter((s) => s.nodeId === "merge");
    expect(mergeSteps).toHaveLength(1);
    expect(mergeSteps[0]?.output?.title).toBe("FAST_OK+SLOW_OK");

    // Conditional diamond: false branch pruned, merge STILL runs once cleanly
    const condFlow = await prisma.workflowFlow.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        name: "Conditional Convergence Test",
        status: "active",
        nodesJson: JSON.stringify([
          { id: "trig", type: "trigger_manual", label: "Start", position: { x: 0, y: 0 }, config: {} },
          {
            id: "cond",
            type: "logic_condition",
            label: "Check Tier",
            position: { x: 1, y: 0 },
            config: { fieldPath: "trigger.tier", operator: "equals", compareValue: "vip" },
          },
          { id: "brTrue", type: "action_document", label: "True Branch", position: { x: 2, y: 0 }, config: { docType: "sop", titleTemplate: "VIP_PATH", objectiveTemplate: "VIP" } },
          { id: "brFalse", type: "action_document", label: "False Branch", position: { x: 2, y: 1 }, config: { docType: "sop", titleTemplate: "STD_PATH", objectiveTemplate: "STD" } },
          { id: "merge", type: "action_document", label: "Merge", position: { x: 3, y: 0 }, config: { docType: "sop", titleTemplate: "MERGED:{{steps.brTrue.title}}{{steps.brFalse.title}}", objectiveTemplate: "Merged conditional" } },
        ]),
        edgesJson: JSON.stringify([
          { id: "c1", source: "trig", target: "cond", sourceHandle: "default" },
          { id: "c2", source: "cond", target: "brTrue", sourceHandle: "true" },
          { id: "c3", source: "cond", target: "brFalse", sourceHandle: "false" },
          { id: "c4", source: "brTrue", target: "merge", sourceHandle: "default" },
          { id: "c5", source: "brFalse", target: "merge", sourceHandle: "default" },
        ]),
        viewportJson: "{}",
      },
    });

    const resCond = await executeWorkflowFlow({
      flowId: condFlow.id,
      auth,
      requestId: "req_cond_diamond",
      triggerType: "manual",
      payload: { tier: "vip" },
    });

    expect(resCond.run.status).toBe("completed");
    expect(resCond.steps.some((s) => s.nodeId === "brTrue")).toBe(true);
    expect(resCond.steps.some((s) => s.nodeId === "brFalse")).toBe(false);
    expect(resCond.steps.find((s) => s.nodeId === "merge")?.output?.title).toBe("MERGED:VIP_PATH");
  });

  it("BUG-3b: Approval execution/rejection updates linked WorkflowRun and prevents duplicate approval race", async () => {
    const prisma = getDb();
    const encAccess = encryptSecret("ya29.fake-flow-access");
    const integration = await prisma.integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          provider: "google",
        },
      },
      create: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        provider: "google",
        status: "connected",
        accountEmail: "flowowner@gmail.com",
        scopes: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose",
      },
      update: {
        status: "connected",
        accountEmail: "flowowner@gmail.com",
        scopes: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose",
      },
    });
    await prisma.oAuthCredential.deleteMany({ where: { integrationId: integration.id } });
    await prisma.oAuthCredential.create({
      data: {
        integrationId: integration.id,
        tenantId: auth.tenantId,
        userId: auth.userId,
        accessCiphertext: encAccess.ciphertext,
        accessIv: encAccess.iv,
        accessTag: encAccess.authTag,
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose",
      },
    });

    const emailFlow = await prisma.workflowFlow.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        name: "Approval Sync Email Flow",
        status: "active",
        nodesJson: JSON.stringify([
          { id: "t1", type: "trigger_manual", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
          {
            id: "em1",
            type: "action_email",
            label: "Send Follow-Up",
            position: { x: 1, y: 0 },
            config: {
              deliveryMode: "approval_queue",
              toTemplate: "{{trigger.email}}",
              subjectTemplate: "Welcome",
              bodyTemplate: "Hello from MATRIX Flow",
            },
          },
        ]),
        edgesJson: JSON.stringify([{ id: "e1", source: "t1", target: "em1", sourceHandle: "default" }]),
        viewportJson: "{}",
      },
    });

    const run1 = await executeWorkflowFlow({
      flowId: emailFlow.id,
      auth,
      requestId: "req_flow_appr_1",
      triggerType: "manual",
      payload: { email: "client@example.com" },
    });
    expect(run1.run.status).toBe("waiting_approval");
    const approvalId1 = String(run1.steps.find((s) => s.nodeId === "em1")?.output?.approvalId);
    expect(approvalId1).toBeTruthy();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ id: "sent_msg_99", threadId: "thr_99" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    // Concurrent approve attempt: only 1 may succeed, second must be rejected with conflict
    const [first, second] = await Promise.allSettled([
      approveAndExecuteAction(auth, approvalId1, "req_c1"),
      approveAndExecuteAction(auth, approvalId1, "req_c2"),
    ]);
    const fulfilledCount = [first, second].filter((r) => r.status === "fulfilled").length;
    expect(fulfilledCount).toBe(1);

    const syncedRun1 = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run1.run.id } });
    expect(syncedRun1.status).toBe("completed");
    const refreshedFlow1 = await prisma.workflowFlow.findUniqueOrThrow({ where: { id: emailFlow.id } });
    expect(refreshedFlow1.lastRunStatus).toBe("completed");

    // Rejection path updates WorkflowRun to failed
    const run2 = await executeWorkflowFlow({
      flowId: emailFlow.id,
      auth,
      requestId: "req_flow_appr_2",
      triggerType: "manual",
      payload: { email: "client@example.com" },
    });
    const approvalId2 = String(run2.steps.find((s) => s.nodeId === "em1")?.output?.approvalId);
    await rejectApproval(auth, approvalId2, "req_rej");

    const syncedRun2 = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run2.run.id } });
    expect(syncedRun2.status).toBe("failed");
    expect(syncedRun2.error).toContain("rejected");
  });

  it("BUG-4: corrupt JSON upload does not crash extraction and DB errors clean up written disk file", async () => {
    const extRes = await extractTextFromFileBuffer("bad.json", Buffer.from("{not: valid json"));
    expect(extRes.status).toBe("failed");
    expect(extRes.note).toContain("Invalid JSON");

    const badIngest = await ingestUploadedFile(auth, {
      originalName: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from("{not: valid json"),
    });
    expect(badIngest.extractionStatus).toBe("failed");

    // Verify zero orphan file stays on disk if DB create throws
    const prisma = getDb();
    const userDir = path.join(process.cwd(), "storage", "uploads", auth.tenantId, auth.userId);
    const beforeFiles = await fs.readdir(userDir).catch(() => []);
    vi.spyOn(prisma.fileRecord, "create").mockRejectedValueOnce(new Error("Simulated DB disk full"));

    await expect(
      ingestUploadedFile(auth, {
        originalName: `orphan_${crypto.randomBytes(3).toString("hex")}.txt`,
        mimeType: "text/plain",
        buffer: Buffer.from("should be cleaned up"),
      }),
    ).rejects.toThrow("Simulated DB disk full");

    const afterFiles = await fs.readdir(userDir).catch(() => []);
    expect(afterFiles).toEqual(beforeFiles);
  });

  it("BUG-5: Google sync checks Sheets scope and marks status error when all external service fetches fail", async () => {
    const prisma = getDb();
    const encAccess = encryptSecret("ya29.fake-sheets-token");
    const integration = await prisma.integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          provider: "google",
        },
      },
      create: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        provider: "google",
        status: "connected",
        accountEmail: "syncer@gmail.com",
        scopes: SHEETS_READ_SCOPE,
      },
      update: {
        status: "connected",
        accountEmail: "syncer@gmail.com",
        scopes: SHEETS_READ_SCOPE,
      },
    });
    await prisma.oAuthCredential.deleteMany({ where: { integrationId: integration.id } });
    await prisma.oAuthCredential.create({
      data: {
        integrationId: integration.id,
        tenantId: auth.tenantId,
        userId: auth.userId,
        accessCiphertext: encAccess.ciphertext,
        accessIv: encAccess.iv,
        accessTag: encAccess.authTag,
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: SHEETS_READ_SCOPE,
      },
    });

    const sheetSync = await syncGoogleWorkspaceConnection(auth, "req_sync_sheets");
    expect(sheetSync.services.sheets).toEqual({ synced: true, scopeMode: "read_only" });

    // Now test all failing services (gmail + calendar failing HTTP 500) -> status: "error"
    const gmailCalScopes =
      "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly";
    await prisma.oAuthCredential.updateMany({
      where: { integrationId: integration.id },
      data: { scopes: gmailCalScopes },
    });
    await prisma.integration.update({
      where: { id: integration.id },
      data: { scopes: gmailCalScopes },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Internal Server Error", { status: 500 })),
    );

    const failedSync = await syncGoogleWorkspaceConnection(auth, "req_sync_all_fail");
    expect(failedSync.synced).toBe(false);
    expect(failedSync.status).toBe("error");
  });

  it("STAGE-2: rejects expired or tampered approvals before execution and enforces per-tool timeoutMs", async () => {
    const prisma = getDb();

    // 1. Expired approval flips cleanly to status=expired and blocks execution
    const expiredApr = await createPendingApproval({
      auth,
      toolName: "gmail_send",
      risk: "write",
      requestId: "req_apr_exp",
      ttlMs: -5_000,
      preview: {
        title: "Send expired mail",
        summary: "Test expiry",
        target: "old@example.com",
        consequences: ["Sends email"],
        payload: { to: "old@example.com", subject: "Hi", body: "Body" },
      },
    });
    expect(expiredApr.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    await expect(approveAndExecuteAction(auth, expiredApr.id, "req_exp_exec")).rejects.toThrow(
      /expired/i,
    );
    const expiredRow = await prisma.approval.findUniqueOrThrow({ where: { id: expiredApr.id } });
    expect(expiredRow.status).toBe("expired");

    // 2. Modified payloadJson after approval preview fails SHA-256 integrity check cleanly
    const tamperedApr = await createPendingApproval({
      auth,
      toolName: "gmail_send",
      risk: "write",
      requestId: "req_apr_tamper",
      preview: {
        title: "Send trusted mail",
        summary: "Test integrity",
        target: "trusted@example.com",
        consequences: ["Sends email"],
        payload: { to: "trusted@example.com", subject: "Hi", body: "Safe" },
      },
    });
    await prisma.approval.update({
      where: { id: tamperedApr.id },
      data: {
        payloadJson: JSON.stringify({
          title: "Send trusted mail",
          summary: "Test integrity",
          target: "attacker@evil.example",
          consequences: ["Sends email"],
          payload: { to: "attacker@evil.example", subject: "Hi", body: "Tampered" },
        }),
      },
    });
    await expect(approveAndExecuteAction(auth, tamperedApr.id, "req_tamper_exec")).rejects.toThrow(
      /modified after preview/i,
    );

    // 3. Per-tool timeoutMs aborts stalled tool and records TIMEOUT in ToolExecution
    await expect(
      authorizeAndExecuteTool(
        {
          name: "test_stalled_tool",
          description: "Simulates stalled tool",
          risk: "read",
          timeoutMs: 35,
          idempotent: true,
          inputSchema: z.object({ q: z.string() }),
          jsonParametersSchema: { type: "object", properties: { q: { type: "string" } } },
          requiredScopes: [],
          execute: async () => {
            await new Promise((r) => setTimeout(r, 250));
            return { ok: true };
          },
        },
        { q: "slow" },
        { auth, requestId: "req_timeout_tool" },
      ),
    ).rejects.toThrow(/timed out/i);

    const execLog = await prisma.toolExecution.findFirst({
      where: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        requestId: "req_timeout_tool",
        toolName: "test_stalled_tool",
      },
    });
    expect(execLog?.status).toBe("failed");
    expect(execLog?.errorCode).toBe("TIMEOUT");
  });
});
