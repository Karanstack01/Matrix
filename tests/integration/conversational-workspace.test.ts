import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { registerUser } from "@matrix/auth/session";
import { encryptSecret } from "@matrix/config/crypto";
import { getDb, type AuthContext } from "@matrix/database/client";
import type { ModelAdapter, ModelRequest, ModelResponse } from "@matrix/model-gateway/types";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";
import { runMatrixOrchestrator } from "@matrix/orchestrator/orchestrator";

describe("Conversational References & Commands across Email, Calendar, Drive & Meetings", () => {
  let auth: AuthContext;

  beforeAll(async () => {
    const suffix = Date.now();
    const email = `conv_ws_${suffix}@matrix.test`;
    await registerUser({
      email,
      name: "Conversational Workspace User",
      password: "StrongPassword!2026",
    });
    const u = await getDb().user.findUniqueOrThrow({
      where: { email },
      include: { memberships: true },
    });
    auth = {
      userId: u.id,
      tenantId: u.memberships[0]!.tenantId,
      email: u.email,
      name: u.name,
      role: "owner",
      language: "en",
      memoryEnabled: true,
    };

    const allScopes = [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/gmail.modify",
      "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/spreadsheets.readonly",
    ].join(" ");

    const enc = encryptSecret("ya29.conversational-token");
    const integration = await getDb().integration.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        provider: "google",
        accountEmail: email,
        status: "connected",
        scopes: allScopes,
      },
    });
    await getDb().oAuthCredential.create({
      data: {
        integrationId: integration.id,
        tenantId: auth.tenantId,
        userId: auth.userId,
        accessCiphertext: enc.ciphertext,
        accessIv: enc.iv,
        accessTag: enc.authTag,
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: allScopes,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("classifies everyday general commands & @email/@calendar/@meetings/@drive references into right tools", () => {
    const combo = classifyIntentDeterministically(
      "Using @email and @drive prepare for today's @meetings",
    );
    expect(combo.suggestedTools).toContain("gmail_search");
    expect(combo.suggestedTools).toContain("calendar_list");
    expect(combo.suggestedTools).toContain("drive_search");
    expect(combo.suggestedTools).toContain("drive_read_file");

    const bookCall = classifyIntentDeterministically("book a call with Rohit tomorrow at 4pm");
    expect(bookCall.suggestedTools).toContain("calendar_list");
    expect(bookCall.suggestedTools).toContain("calendar_create");

    const moveSync = classifyIntentDeterministically("move the 3pm sync to Friday");
    expect(moveSync.suggestedTools).toContain("calendar_list");
    expect(moveSync.suggestedTools).toContain("calendar_update");

    const sentMail = classifyIntentDeterministically(
      "check sent mail from karan@ceoitbox.in and write and send a reply",
    );
    expect(sentMail.suggestedTools).toContain("gmail_search");
    expect(sentMail.suggestedTools).toContain("gmail_send");
  });

  it("auto-hydrates email thread bodies, calendar meetings, drive files, and executes conversational read + approval-gated actions", async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const bodyBase64 = Buffer.from(
      "Hi Karan, the Q4 budget cap is $500k and the launch call needs to move to 5pm.",
      "utf8",
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/gmail/v1/users/me/threads?q=")) {
          return new Response(
            JSON.stringify({ threads: [{ id: "thr_budget_1", snippet: "Q4 budget cap..." }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/gmail/v1/users/me/threads/thr_budget_1?format=metadata")) {
          return new Response(
            JSON.stringify({
              id: "thr_budget_1",
              messages: [
                {
                  snippet: "Q4 budget cap...",
                  labelIds: ["INBOX", "UNREAD"],
                  payload: {
                    headers: [
                      { name: "Subject", value: "Q4 Budget & Launch Call" },
                      { name: "From", value: "Rohit <rohit@ceoitbox.in>" },
                      { name: "To", value: auth.email },
                      { name: "Date", value: "Mon, 7 Dec 2026 09:00:00 +0530" },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/gmail/v1/users/me/threads/thr_budget_1?format=full")) {
          return new Response(
            JSON.stringify({
              id: "thr_budget_1",
              messages: [
                {
                  id: "msg_budget_1",
                  labelIds: ["INBOX", "UNREAD"],
                  payload: {
                    mimeType: "text/plain",
                    body: { data: bodyBase64 },
                    headers: [
                      { name: "Subject", value: "Q4 Budget & Launch Call" },
                      { name: "From", value: "Rohit <rohit@ceoitbox.in>" },
                      { name: "To", value: auth.email },
                      { name: "Date", value: "Mon, 7 Dec 2026 09:00:00 +0530" },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/calendar/v3/calendars/")) {
          return new Response(
            JSON.stringify({
              timeZone: "UTC",
              items: [
                {
                  id: "evt_launch_sync",
                  summary: "Launch Sync",
                  status: "confirmed",
                  start: { dateTime: `${todayIso}T09:00:00Z` },
                  end: { dateTime: `${todayIso}T09:30:00Z` },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("googleapis.com/drive/v3/files?")) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: "drv_q4_doc",
                  name: "Q4 Launch Plan",
                  mimeType: "text/plain",
                  modifiedTime: `${todayIso}T08:00:00Z`,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("googleapis.com/drive/v3/files/drv_q4_doc")) {
          return new Response("Milestone 1: Finalize vendor quotes by Friday.", {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          });
        }
        return new Response("Not Found", { status: 404 });
      }),
    );

    const seenUserContents: string[] = [];
    let callStep = 0;
    const scriptableRealAdapter: ModelAdapter = {
      providerId: "openai",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true, latencyMs: 1 }),
      generate: async (req: ModelRequest): Promise<ModelResponse> => {
        if (req.system?.includes("QUALITY AUDITOR")) {
          return {
            text: JSON.stringify({
              critical_failure: false,
              critical_reason: null,
              dimensions: {
                intent_fulfilment: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                factual_accuracy_evidence: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                completeness: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                context_preservation: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                actionability: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                domain_relevance: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                clarity_structure: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
                follow_up_relevance: { score: 9, evidence: "ok", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              },
            }),
          };
        }
        if (req.system?.includes("Next Best Action recommender")) {
          return { text: JSON.stringify({ suggestions: [] }) };
        }
        for (const m of req.messages) {
          if (typeof m.content === "string") seenUserContents.push(m.content);
        }
        callStep += 1;
        if (callStep === 1) {
          return {
            toolCalls: [
              { id: "tc_1", name: "drive_read_file", arguments: JSON.stringify({ fileId: "drv_q4_doc" }) },
              {
                id: "tc_2",
                name: "calendar_update",
                arguments: {
                  eventId: "evt_launch_sync",
                  startIso: `${todayIso}T17:00:00Z`,
                  endIso: `${todayIso}T17:30:00Z`,
                  summary: "Launch Sync",
                },
              },
              {
                id: "tc_3",
                name: "gmail_send",
                arguments: {
                  to: "rohit@ceoitbox.in",
                  subject: "Re: Q4 Budget & Launch Call",
                  body: "Confirmed the $500k budget and queued moving Launch Sync to 5pm UTC.",
                  threadId: "thr_budget_1",
                },
              },
            ],
          };
        }
        return {
          text: "I checked your email from Rohit ($500k budget cap), your Launch Sync meeting today, and the Q4 Launch Plan file in Drive (`Milestone 1: Finalize vendor quotes by Friday`). I have queued approval previews to reschedule Launch Sync to 5:00 PM UTC and send your reply to rohit@ceoitbox.in.",
        };
      },
    };

    const res = await runMatrixOrchestrator({
      auth,
      message:
        "Check today's @meetings, @email from rohit@ceoitbox.in, and @drive Q4 Launch Plan — reschedule Launch Sync to 5pm and reply to Rohit confirming $500k.",
      preferredProviderId: "openai",
      preferredModelId: "gpt-4.1-mini",
      providersOverride: [
        {
          providerId: "openai",
          enabled: true,
          allowFailover: false,
          defaultModel: "gpt-4.1-mini",
          adapter: scriptableRealAdapter,
        },
      ],
    });

    const contextJoined = seenUserContents.join("\n");
    // Auto-hydrated full email body was present in initial context
    expect(contextJoined).toContain("Q4 budget cap is $500k");
    expect(contextJoined).toContain("Launch Sync");
    expect(contextJoined).toContain("Q4 Launch Plan");

    // Both write actions produced explicit confirmation previews without executing prematurely
    expect(res.pendingApprovals.map((a) => a.toolName)).toContain("calendar_update");
    expect(res.pendingApprovals.map((a) => a.toolName)).toContain("gmail_send");
    expect(res.content).toContain("rohit@ceoitbox.in");
  });
});
