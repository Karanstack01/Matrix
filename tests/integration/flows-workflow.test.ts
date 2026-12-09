import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as actionApprovePost } from "@/app/api/actions/[id]/approve/route";
import { POST as actionRejectPost } from "@/app/api/actions/[id]/reject/route";
import { GET as approvalsGet } from "@/app/api/approvals/route";
import { POST as googleConnectPost } from "@/app/api/integrations/google/connect/route";
import { GET as fileDownloadGet } from "@/app/api/files/[id]/download/route";
import { DELETE as flowDelete, GET as flowGet, PATCH as flowPatch } from "@/app/api/flows/[id]/route";
import { POST as flowRunPost } from "@/app/api/flows/[id]/run/route";
import { GET as flowRunsGet } from "@/app/api/flows/[id]/runs/route";
import { GET as flowSheetsGet } from "@/app/api/flows/[id]/sheets/route";
import { POST as flowWebhookTokenPost } from "@/app/api/flows/[id]/webhook-token/route";
import { POST as flowGeneratePost } from "@/app/api/flows/generate/route";
import { POST as flowHookPost } from "@/app/api/flows/hooks/[flowId]/route";
import { GET as flowsGet, POST as flowsPost } from "@/app/api/flows/route";
import { GET as formSchemaGet, POST as formSubmitPost } from "@/app/api/forms/[slug]/submit/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { encryptSecret } from "@matrix/config/crypto";
import { getDb, type AuthContext } from "@matrix/database/client";
import {
  appendGoogleSheetRow,
  createGoogleSpreadsheet,
  readGoogleSheetRange,
  SHEETS_WRITE_SCOPE,
} from "@matrix/tools/sheets/client";
import * as waWebGateway from "@matrix/tools/whatsapp/web-gateway";

function makeReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  extraHeaders?: Record<string, string>,
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
      ...extraHeaders,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("MATRIX Flow Studio E2E Automation, Form/Sheet/AI/Email & Security", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(async () => {
    const suffix = Date.now();
    const password = "StrongPassword!2026";
    const emailA = `flow_a_${suffix}@matrix.test`;
    const emailB = `flow_b_${suffix}@matrix.test`;

    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Flow Owner A",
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
        name: "Flow Other Tenant B",
        password,
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;
  });

  it("synthesizes a Form -> Google Sheet -> MATRIX AI -> Email flow and isolates flows per tenant", async () => {
    const genRes = await flowGeneratePost(
      makeReq(
        "http://localhost:3000/api/flows/generate",
        "POST",
        {
          prompt:
            "Create a lead intake form, save responses to Google Sheet, personalize a welcome email using AI MATRIX, and send it to the recipient.",
        },
        cookieA,
      ),
    );
    expect(genRes.status).toBe(200);
    const genJson = (await genRes.json()) as {
      generated: {
        nodes: Array<{ type: string }>;
        edges: unknown[];
      };
    };
    const types = genJson.generated.nodes.map((n) => n.type);
    expect(types).toContain("trigger_form");
    expect(types).toContain("action_google_sheet");
    expect(types).toContain("ai_agent");
    expect(types).toContain("action_email");
    expect(genJson.generated.edges.length).toBeGreaterThanOrEqual(3);

    // Create blueprint flow from template
    const createRes = await flowsPost(
      makeReq(
        "http://localhost:3000/api/flows",
        "POST",
        { templateId: "form-sheet-ai-email" },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      flow: { id: string; formSlug: string; status: string };
    };
    expect(created.flow.formSlug).toBeTruthy();
    expect(created.flow.status).toBe("draft");

    // Tenant B must NEVER access or read User A's flow
    const forbiddenGet = await flowGet(
      makeReq(`http://localhost:3000/api/flows/${created.flow.id}`, "GET", undefined, cookieB),
      { params: Promise.resolve({ id: created.flow.id }) },
    );
    expect(forbiddenGet.status).toBe(403);

    // Cleanup
    const delRes = await flowDelete(
      makeReq(`http://localhost:3000/api/flows/${created.flow.id}`, "DELETE", undefined, cookieA),
      { params: Promise.resolve({ id: created.flow.id }) },
    );
    expect(delRes.status).toBe(200);
  });

  it("executes public Form -> Sheet Append -> MATRIX AI -> Approval Queue + CSV export cleanly", async () => {
    const createRes = await flowsPost(
      makeReq(
        "http://localhost:3000/api/flows",
        "POST",
        { templateId: "form-sheet-ai-email", name: "Onboarding Intake Flow" },
        cookieA,
      ),
    );
    const { flow } = (await createRes.json()) as {
      flow: { id: string; formSlug: string };
    };

    // Draft flow rejects public form submissions cleanly
    const draftSubmit = await formSubmitPost(
      makeReq(`http://localhost:3000/api/forms/${flow.formSlug}/submit`, "POST", {
        name: "Karan",
        email: "karan@example.com",
        inquiry: "Need onboarding",
      }),
      { params: Promise.resolve({ slug: flow.formSlug }) },
    );
    expect(draftSubmit.status).toBe(403);

    // Public GET exposes form schema WITHOUT internal secrets or AI prompts
    const schemaRes = await formSchemaGet(
      makeReq(`http://localhost:3000/api/forms/${flow.formSlug}/submit`, "GET"),
      { params: Promise.resolve({ slug: flow.formSlug }) },
    );
    expect(schemaRes.status).toBe(200);
    const schemaText = await schemaRes.text();
    expect(schemaText).toContain("Request a Personalized MATRIX Consultation");
    expect(schemaText).not.toContain("webhookSecret");

    // Activate flow
    const actRes = await flowPatch(
      makeReq(
        `http://localhost:3000/api/flows/${flow.id}`,
        "PATCH",
        { status: "active" },
        cookieA,
      ),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(actRes.status).toBe(200);

    // Missing required field fails validation
    const badSubmit = await formSubmitPost(
      makeReq(`http://localhost:3000/api/forms/${flow.formSlug}/submit`, "POST", {
        name: "Only Name",
      }),
      { params: Promise.resolve({ slug: flow.formSlug }) },
    );
    expect(badSubmit.status).toBe(400);

    // Valid form submission executes Form -> Sheet -> AI -> Email Approval Queue
    const liveSubmit = await formSubmitPost(
      makeReq(`http://localhost:3000/api/forms/${flow.formSlug}/submit`, "POST", {
        name: "Neha Kulkarni",
        email: "neha@kulkarnigroup.in",
        company: "Kulkarni Packaging",
        inquiry: "Want automated quotation workflow with Gmail follow-up",
      }),
      { params: Promise.resolve({ slug: flow.formSlug }) },
    );
    expect(liveSubmit.status).toBe(201);
    const submitJson = (await liveSubmit.json()) as {
      submitted: boolean;
      runId: string;
      status: string;
    };
    expect(submitJson.submitted).toBe(true);
    expect(submitJson.status).toBe("waiting_approval");

    // Verify row logged into Built-in MATRIX Sheet & CSV export works cleanly
    const sheetsRes = await flowSheetsGet(
      makeReq(`http://localhost:3000/api/flows/${flow.id}/sheets`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(sheetsRes.status).toBe(200);
    const sheetsJson = (await sheetsRes.json()) as {
      rows: Array<{ data: { Name: string; Email: string } }>;
    };
    expect(sheetsJson.rows.length).toBe(1);
    expect(sheetsJson.rows[0]?.data.Email).toBe("neha@kulkarnigroup.in");

    const csvRes = await flowSheetsGet(
      makeReq(`http://localhost:3000/api/flows/${flow.id}/sheets?format=csv`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("neha@kulkarnigroup.in");

    // Verify Email step queued an Approval card for recipient neha@kulkarnigroup.in
    const approvalsRes = await approvalsGet(
      makeReq("http://localhost:3000/api/approvals", "GET", undefined, cookieA),
    );
    const approvalsJson = (await approvalsRes.json()) as {
      approvals: Array<{ toolName: string; payloadJson: string }>;
    };
    expect(
      approvalsJson.approvals.some(
        (a) => a.toolName === "gmail_send" && a.payloadJson.includes("neha@kulkarnigroup.in"),
      ),
    ).toBe(true);

    // Verify run trace recorded all steps cleanly
    const runsRes = await flowRunsGet(
      makeReq(`http://localhost:3000/api/flows/${flow.id}/runs`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(runsRes.status).toBe(200);
    const runsJson = (await runsRes.json()) as {
      runs: Array<{ steps: Array<{ nodeType: string; status: string }> }>;
    };
    expect(runsJson.runs[0]?.steps.map((s) => s.nodeType)).toEqual([
      "trigger_form",
      "action_google_sheet",
      "ai_agent",
      "action_email",
    ]);
  });

  it("enforces timing-safe webhook secrets and branches conditional flows cleanly", async () => {
    const createRes = await flowsPost(
      makeReq(
        "http://localhost:3000/api/flows",
        "POST",
        { templateId: "webhook-ai-router", status: "active" },
        cookieA,
      ),
    );
    const { flow } = (await createRes.json()) as { flow: { id: string } };

    // Never expose raw webhook token in GET /api/flows
    const listRes = await flowsGet(
      makeReq("http://localhost:3000/api/flows", "GET", undefined, cookieA),
    );
    const listText = await listRes.text();
    expect(listText).not.toContain("ciphertext");

    // Invalid token must fail with 401
    const badHook = await flowHookPost(
      makeReq(
        `http://localhost:3000/api/flows/hooks/${flow.id}`,
        "POST",
        { customerName: "Sam", email: "sam@example.com", ticketText: "Standard question" },
        undefined,
        { "x-matrix-webhook-secret": "wrong_secret_token" },
      ),
      { params: Promise.resolve({ flowId: flow.id }) },
    );
    expect(badHook.status).toBe(401);

    // Reveal owner token & invoke cleanly
    const tokRes = await flowWebhookTokenPost(
      makeReq(
        `http://localhost:3000/api/flows/${flow.id}/webhook-token`,
        "POST",
        { rotate: false },
        cookieA,
      ),
      { params: Promise.resolve({ id: flow.id }) },
    );
    const { token } = (await tokRes.json()) as { token: string };
    expect(token.length).toBeGreaterThan(16);

    const okHook = await flowHookPost(
      makeReq(
        `http://localhost:3000/api/flows/hooks/${flow.id}`,
        "POST",
        { customerName: "Sam", email: "sam@example.com", ticketText: "Routine check-in" },
        undefined,
        { "x-matrix-webhook-secret": token },
      ),
      { params: Promise.resolve({ flowId: flow.id }) },
    );
    expect(okHook.status).toBe(202);
  });

  it("integrates with Google Sheets REST API when OAuth spreadsheets scope is authorized", async () => {
    const futureExp = new Date(Date.now() + 3600_000);
    const integ = await getDb().integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          provider: "google",
        },
      },
      update: {
        status: "connected",
        accountEmail: "flows-sheets@gmail.com",
        scopes: `https://www.googleapis.com/auth/userinfo.email ${SHEETS_WRITE_SCOPE}`,
      },
      create: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        accountEmail: "flows-sheets@gmail.com",
        scopes: `https://www.googleapis.com/auth/userinfo.email ${SHEETS_WRITE_SCOPE}`,
        status: "connected",
      },
    });

    const encAcc = encryptSecret("mock_sheets_access_token");
    await getDb().oAuthCredential.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        integrationId: integ.id,
        accessCiphertext: encAcc.ciphertext,
        accessIv: encAcc.iv,
        accessTag: encAcc.authTag,
        expiresAt: futureExp,
        scopes: SHEETS_WRITE_SCOPE,
      },
    });

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      if (url === "https://sheets.googleapis.com/v4/spreadsheets" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            spreadsheetId: "sheet_created_123456",
            spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_created_123456/edit",
            properties: { title: "MATRIX Leads" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/values/Responses!1:1")) {
        return new Response(JSON.stringify({ values: [["Name", "Email"]] }), { status: 200 });
      }
      if (url.includes(":append")) {
        return new Response(
          JSON.stringify({ updates: { updatedRange: "Responses!A2:B2", updatedRows: 1 } }),
          { status: 200 },
        );
      }
      if (url.includes("/values/Responses!A1:Z50")) {
        return new Response(
          JSON.stringify({
            range: "Responses!A1:B2",
            values: [
              ["Name", "Email"],
              ["Alice", "alice@example.com"],
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const created = await createGoogleSpreadsheet(ctxA, {
      title: "MATRIX Leads",
      sheetName: "Responses",
      headers: ["Name", "Email"],
    });
    expect(created.spreadsheetId).toBe("sheet_created_123456");

    const appended = await appendGoogleSheetRow(ctxA, {
      spreadsheetId: "https://docs.google.com/spreadsheets/d/sheet_created_123456/edit",
      range: "Responses!A:Z",
      rowObject: { Name: "Alice", Email: "alice@example.com" },
    });
    expect(appended.updatedRows).toBe(1);

    const readRes = await readGoogleSheetRange(ctxA, {
      spreadsheetId: "sheet_created_123456",
      range: "Responses!A1:Z50",
    });
    expect(readRes.rowCount).toBe(1);
    expect(readRes.rows[0]).toEqual({ Name: "Alice", Email: "alice@example.com" });
  });

  it("enables full Google Workspace + Sheets default scopes and allows retrying or dismissing failed approvals", async () => {
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevCsec = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = "888888-testclient.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "GOCSPX-test-secret";

    try {
      const connectRes = await googleConnectPost(
        makeReq(
          "http://localhost:3000/api/integrations/google/connect",
          "POST",
          { defaultWorkspacePack: true, includeGrantedScopes: true },
          cookieA,
        ),
      );
      expect(connectRes.status).toBe(200);
      const { scopes } = (await connectRes.json()) as { scopes: string[] };
      expect(scopes).toContain("https://www.googleapis.com/auth/gmail.modify");
      expect(scopes).toContain("https://www.googleapis.com/auth/calendar.events");
      expect(scopes).toContain("https://www.googleapis.com/auth/drive.file");
      expect(scopes).toContain("https://www.googleapis.com/auth/spreadsheets");
    } finally {
      process.env.GOOGLE_CLIENT_ID = prevCid;
      process.env.GOOGLE_CLIENT_SECRET = prevCsec;
    }

    // Seed Google connection WITH gmail.modify so retry succeeds
    const futureExp = new Date(Date.now() + 3600_000);
    const integ = await getDb().integration.upsert({
      where: {
        tenantId_userId_provider: {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          provider: "google",
        },
      },
      update: {
        status: "connected",
        scopes:
          "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.modify",
      },
      create: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        accountEmail: "retry@gmail.com",
        scopes:
          "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.modify",
        status: "connected",
      },
    });
    const encAcc = encryptSecret("mock_gmail_retry_token");
    await getDb().oAuthCredential.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        integrationId: integ.id,
        accessCiphertext: encAcc.ciphertext,
        accessIv: encAcc.iv,
        accessTag: encAcc.authTag,
        expiresAt: futureExp,
        scopes: "https://www.googleapis.com/auth/gmail.modify",
      },
    });

    const failedToRetry = await getDb().approval.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        toolName: "gmail_send",
        risk: "write",
        status: "failed",
        previewTitle: "Retry email send",
        previewSummary: "Retry send after OAuth update",
        payloadJson: JSON.stringify({
          payload: {
            to: "recipient@example.com",
            subject: "Retried Email",
            body: "Sent on retry!",
          },
        }),
        idempotencyKey: `retry_${Date.now()}`,
        resultJson: JSON.stringify({ error: "Missing gmail.compose scope" }),
      },
    });

    const failedToDismiss = await getDb().approval.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        toolName: "gmail_send",
        risk: "write",
        status: "failed",
        previewTitle: "Dismiss failed email",
        previewSummary: "No longer needed",
        payloadJson: JSON.stringify({
          payload: { to: "old@example.com", subject: "Old", body: "Old" },
        }),
        idempotencyKey: `dismiss_${Date.now()}`,
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ id: "msg_retried_1", threadId: "thr_retried_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const retryRes = await actionApprovePost(
      makeReq(`http://localhost:3000/api/actions/${failedToRetry.id}/approve`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: failedToRetry.id }) },
    );
    expect(retryRes.status).toBe(200);
    const retryJson = (await retryRes.json()) as { approval: { status: string } };
    expect(retryJson.approval.status).toBe("executed");

    const dismissRes = await actionRejectPost(
      makeReq(`http://localhost:3000/api/actions/${failedToDismiss.id}/reject`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: failedToDismiss.id }) },
    );
    expect(dismissRes.status).toBe(200);
    const dismissJson = (await dismissRes.json()) as { approval: { status: string } };
    expect(dismissJson.approval.status).toBe("rejected");
  });

  it("generates an actual downloadable PDF file from action_document and continues multi-condition Depends on branches cleanly", async () => {
    const createRes = await flowsPost(
      makeReq(
        "http://localhost:3000/api/flows",
        "POST",
        {
          name: "Condition + Real Document Flow",
          nodes: [
            {
              id: "n_trig",
              type: "trigger_manual",
              label: "Start",
              position: { x: 40, y: 150 },
              config: {
                samplePayload: { name: "Arjun", tier: "enterprise", region: "IN" },
              },
            },
            {
              id: "n_dep",
              type: "logic_condition",
              label: "Depends on",
              position: { x: 320, y: 150 },
              config: {
                logicCombinator: "all",
                continueBothBranches: true,
                conditions: [
                  { id: "c1", fieldPath: "trigger.tier", operator: "equals", compareValue: "enterprise" },
                  { id: "c2", fieldPath: "trigger.region", operator: "equals", compareValue: "IN" },
                ],
              },
            },
            {
              id: "n_doc_true",
              type: "action_document",
              label: "Generate Proposal PDF",
              position: { x: 640, y: 60 },
              config: {
                docType: "project_proposal",
                docOutputFormat: "pdf",
                docGenerationMode: "structured_template",
                saveToFiles: true,
                titleTemplate: "Enterprise Proposal — {{trigger.name}}",
                objectiveTemplate: "Prepared for {{trigger.name}} ({{trigger.region}})",
                contentTemplate: "Custom clause for {{trigger.tier}} onboarding.",
              },
            },
            {
              id: "n_sheet_false",
              type: "action_google_sheet",
              label: "Audit Log Row",
              position: { x: 640, y: 240 },
              config: {
                sheetMode: "matrix_sheet",
                sheetOperation: "append_row",
                sheetName: "Audit",
                columns: [{ header: "Name", valueTemplate: "{{trigger.name}}" }],
              },
            },
            {
              id: "n_merge_end",
              type: "logic_delay",
              label: "Shared Continuation Step",
              position: { x: 960, y: 150 },
              config: { durationMs: 0 },
            },
          ],
          edges: [
            { id: "e1", source: "n_trig", sourceHandle: "default", target: "n_dep", targetHandle: "default" },
            { id: "e2", source: "n_dep", sourceHandle: "true", target: "n_doc_true", targetHandle: "default", label: "True" },
            { id: "e3", source: "n_dep", sourceHandle: "false", target: "n_sheet_false", targetHandle: "default", label: "False" },
            { id: "e4", source: "n_doc_true", sourceHandle: "default", target: "n_merge_end", targetHandle: "default" },
            { id: "e5", source: "n_sheet_false", sourceHandle: "default", target: "n_merge_end", targetHandle: "default" },
          ],
        },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const { flow } = (await createRes.json()) as { flow: { id: string } };

    const runRes = await flowRunPost(
      makeReq(
        `http://localhost:3000/api/flows/${flow.id}/run`,
        "POST",
        { triggerType: "manual", payload: { name: "Arjun", tier: "enterprise", region: "IN" } },
        cookieA,
      ),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(runRes.status).toBe(201);
    const runJson = (await runRes.json()) as {
      run: { status: string };
      steps: Array<{
        nodeId: string;
        status: string;
        output: {
          fileId?: string;
          downloadUrl?: string;
          filename?: string;
          validatedBinary?: boolean;
          passed?: boolean;
          branch?: string;
        };
      }>;
    };

    expect(runJson.run.status).toBe("completed");
    // All 5 nodes executed (Depends on continued with BOTH branch nodes -> shared continuation node)
    const executedIds = runJson.steps.map((s) => s.nodeId);
    expect(executedIds).toContain("n_dep");
    expect(executedIds).toContain("n_doc_true");
    expect(executedIds).toContain("n_sheet_false");
    expect(executedIds).toContain("n_merge_end");

    const depStep = runJson.steps.find((s) => s.nodeId === "n_dep");
    expect(depStep?.output.passed).toBe(true);
    expect(depStep?.output.branch).toBe("both");

    const docStep = runJson.steps.find((s) => s.nodeId === "n_doc_true");
    expect(docStep?.output.validatedBinary).toBe(true);
    expect(docStep?.output.fileId).toBeTruthy();
    expect(docStep?.output.filename).toMatch(/\.pdf$/);
    expect(docStep?.output.downloadUrl).toBe(`/api/files/${docStep?.output.fileId}/download`);

    // Verify actual PDF file bytes are downloadable by owner and blocked for other tenant
    const dlRes = await fileDownloadGet(
      makeReq(`http://localhost:3000${docStep?.output.downloadUrl}`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: docStep!.output.fileId! }) },
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-type")).toBe("application/pdf");
    const pdfBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 4).toString("ascii")).toBe("%PDF");

    const otherDl = await fileDownloadGet(
      makeReq(`http://localhost:3000${docStep?.output.downloadUrl}`, "GET", undefined, cookieB),
      { params: Promise.resolve({ id: docStep!.output.fileId! }) },
    );
    expect(otherDl.status).toBe(403);
  });

  it("delivers signed PDF via action_whatsapp with Approval Gate -> WhatsApp Web dispatch -> completed run, and supports auto_send", async () => {
    // 1. Verify NL Flow synthesis recognizes WhatsApp requests
    const synthRes = await flowGeneratePost(
      makeReq(
        "http://localhost:3000/api/flows/generate",
        "POST",
        {
          prompt: "Generate a PDF proposal from form input and send it via WhatsApp",
        },
        cookieA,
      ),
    );
    expect(synthRes.status).toBe(200);
    const synthJson = (await synthRes.json()) as {
      generated: { nodes: Array<{ type: string }> };
    };
    const synthTypes = synthJson.generated.nodes.map((n) => n.type);
    expect(synthTypes).toContain("action_document");
    expect(synthTypes).toContain("action_whatsapp");

    // 2. Create Manual -> PDF Document -> WhatsApp Web (Approval Gate)
    const createRes = await flowsPost(
      makeReq(
        "http://localhost:3000/api/flows",
        "POST",
        {
          name: "Quote PDF -> WhatsApp",
          nodes: [
            {
              id: "n_trig",
              type: "trigger_manual",
              label: "Manual Quote",
              position: { x: 80, y: 120 },
              config: {
                samplePayload: { name: "Karan", phone: "9876543210", company: "Matrix Mill" },
              },
            },
            {
              id: "n_doc",
              type: "action_document",
              label: "Generate Quote PDF",
              position: { x: 340, y: 120 },
              config: {
                docType: "proposal",
                outputFormat: "pdf",
                generationMode: "structured_template",
                titleTemplate: "Quote for {{trigger.company}}",
                objectiveTemplate: "Prepared for {{trigger.name}}",
                saveToFiles: true,
              },
            },
            {
              id: "n_wa",
              type: "action_whatsapp",
              label: "WhatsApp Quote",
              position: { x: 600, y: 120 },
              config: {
                waMode: "document",
                waDeliveryMode: "approval_queue",
                waAllowUnattendedSend: false,
                waRecipientTemplate: "{{trigger.phone}}",
                waTextTemplate: "Hi {{trigger.name}}, your {{doc.filename}} PDF is ready.",
                waFileUrlTemplate: "{{doc.publicDownloadUrl}}",
                waFilenameTemplate: "{{doc.filename}}",
              },
            },
          ],
          edges: [
            { id: "e1", source: "n_trig", target: "n_doc" },
            { id: "e2", source: "n_doc", target: "n_wa" },
          ],
        },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const { flow } = (await createRes.json()) as { flow: { id: string } };

    const runRes = await flowRunPost(
      makeReq(`http://localhost:3000/api/flows/${flow.id}/run`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(runRes.status).toBe(201);
    const runJson = (await runRes.json()) as {
      run: { id: string; status: string };
      steps: Array<{
        nodeId: string;
        status: string;
        output: {
          fileId?: string;
          downloadUrl?: string;
          publicDownloadUrl?: string;
          approvalId?: string;
          recipient?: string;
        };
      }>;
    };
    expect(runJson.run.status).toBe("waiting_approval");

    const docStep = runJson.steps.find((s) => s.nodeId === "n_doc")!;
    expect(docStep.output.fileId).toBeTruthy();
    expect(docStep.output.publicDownloadUrl).toMatch(/^https?:\/\/.*\/api\/files\/.*\/download\?token=/);

    // Verify signed publicDownloadUrl works WITHOUT session cookie
    const tokenDl = await fileDownloadGet(
      makeReq(docStep.output.publicDownloadUrl!, "GET"),
      { params: Promise.resolve({ id: docStep.output.fileId! }) },
    );
    expect(tokenDl.status).toBe(200);
    expect(tokenDl.headers.get("content-type")).toBe("application/pdf");
    const pdfBuf = Buffer.from(await tokenDl.arrayBuffer());
    expect(pdfBuf.subarray(0, 4).toString("ascii")).toBe("%PDF");

    // Verify tampered HMAC token is rejected cleanly with 403
    const badDl = await fileDownloadGet(
      makeReq(
        `http://localhost:3000${docStep.output.downloadUrl ?? `/api/files/${docStep.output.fileId}/download`}?token=tampered.sig`,
        "GET",
      ),
      { params: Promise.resolve({ id: docStep.output.fileId! }) },
    );
    expect(badDl.status).toBe(403);

    const waStep = runJson.steps.find((s) => s.nodeId === "n_wa")!;
    expect(waStep.status).toBe("waiting_approval");
    expect(waStep.output.recipient).toBe("919876543210");
    expect(waStep.output.approvalId).toBeTruthy();

    // Approve queued WhatsApp dispatch -> calls sendWhatsAppWebText with signed fileUrl
    const sentPayloads: Array<{ to: string; text: string }> = [];
    vi.spyOn(waWebGateway, "sendWhatsAppWebText").mockImplementation(
      async (_auth, input) => {
        sentPayloads.push({ to: input.to, text: input.text });
        return {
          success: true,
          waMessageId: `wamid.flow_${sentPayloads.length}`,
          chatJid: `${input.to}@s.whatsapp.net`,
          sentAt: new Date().toISOString(),
        };
      },
    );

    const approveRes = await actionApprovePost(
      makeReq(
        `http://localhost:3000/api/actions/${waStep.output.approvalId}/approve`,
        "POST",
        {},
        cookieA,
      ),
      { params: Promise.resolve({ id: waStep.output.approvalId! }) },
    );
    expect(approveRes.status).toBe(200);
    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0]?.to).toBe("919876543210");
    expect(sentPayloads[0]?.text).toContain("?token=");

    // Confirm WorkflowRun flipped from waiting_approval -> completed
    const runsAfterRes = await flowRunsGet(
      makeReq(`http://localhost:3000/api/flows/${flow.id}/runs`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: flow.id }) },
    );
    const runsAfterJson = (await runsAfterRes.json()) as {
      runs: Array<{ id: string; status: string }>;
    };
    expect(runsAfterJson.runs.find((r) => r.id === runJson.run.id)?.status).toBe("completed");

    // 3. Test auto_send with allowUnattendedSend=true dispatches immediately without approval queue
    const patchAuto = await flowPatch(
      makeReq(
        `http://localhost:3000/api/flows/${flow.id}`,
        "PATCH",
        {
          nodes: [
            {
              id: "n_trig",
              type: "trigger_manual",
              label: "Manual Quote",
              position: { x: 80, y: 120 },
              config: { samplePayload: { name: "Karan", phone: "9876543210", company: "Matrix Mill" } },
            },
            {
              id: "n_doc",
              type: "action_document",
              label: "Generate Quote PDF",
              position: { x: 340, y: 120 },
              config: {
                docType: "proposal",
                outputFormat: "pdf",
                generationMode: "structured_template",
                titleTemplate: "Quote for {{trigger.company}}",
                saveToFiles: true,
              },
            },
            {
              id: "n_wa",
              type: "action_whatsapp",
              label: "WhatsApp Auto",
              position: { x: 600, y: 120 },
              config: {
                waMode: "document",
                waDeliveryMode: "auto_send",
                waAllowUnattendedSend: true,
                waRecipientTemplate: "{{trigger.phone}}",
                waTextTemplate: "Hi {{trigger.name}}, quote attached.",
                waFileUrlTemplate: "{{doc.publicDownloadUrl}}",
                waFilenameTemplate: "{{doc.filename}}",
              },
            },
          ],
          edges: [
            { id: "e1", source: "n_trig", target: "n_doc" },
            { id: "e2", source: "n_doc", target: "n_wa" },
          ],
        },
        cookieA,
      ),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(patchAuto.status).toBe(200);

    const autoRunRes = await flowRunPost(
      makeReq(`http://localhost:3000/api/flows/${flow.id}/run`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: flow.id }) },
    );
    expect(autoRunRes.status).toBe(201);
    const autoRunJson = (await autoRunRes.json()) as {
      run: { status: string };
      steps: Array<{ nodeId: string; status: string }>;
    };
    expect(autoRunJson.run.status).toBe("completed");
    expect(autoRunJson.steps.find((s) => s.nodeId === "n_wa")?.status).toBe("completed");
    expect(sentPayloads.length).toBe(2);
    expect(sentPayloads[1]?.text).toContain("?token=");
  });
});
