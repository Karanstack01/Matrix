import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { GET as integrationsGet } from "@/app/api/integrations/route";
import { POST as googleSyncPost } from "@/app/api/integrations/google/sync/route";
import { GET as taskByIdGet } from "@/app/api/tasks/[id]/route";
import { GET as tasksGet, POST as tasksPost } from "@/app/api/tasks/route";
import { POST as crmPost } from "@/app/api/tools/crm/route";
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

describe("Module 5: Google Workspace Background Sync, Automation Workflows & Scope Accuracy", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(async () => {
    const suffix = Date.now();
    const password = "StrongPassword!2026";
    const emailA = `wf_a_${suffix}@matrix.test`;
    const emailB = `wf_b_${suffix}@matrix.test`;

    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Workflow User A",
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
        name: "Workflow User B",
        password,
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;

    const scopes = [
      "https://www.googleapis.com/auth/gmail.modify",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/drive.file",
    ].join(" ");
    const encAccess = encryptSecret("ya29.sync-fake-access");
    const encRefresh = encryptSecret("1//sync-fake-refresh");

    const integration = await getDb().integration.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        googleAccountId: `goog-wf-${suffix}`,
        accountEmail: "ceo@orga.example",
        scopes,
        status: "connected",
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
        scopes,
      },
    });
  });

  it("reports accurate toolPermissions scopeSatisfied across requiredScopes & requiredAnyScopes", async () => {
    const intARes = await integrationsGet(
      makeReq("http://localhost:3000/api/integrations", "GET", undefined, cookieA),
    );
    expect(intARes.status).toBe(200);
    const intA = (await intARes.json()) as {
      toolPermissions: Array<{ toolName: string; scopeSatisfied: boolean }>;
    };
    expect(intA.toolPermissions.find((t) => t.toolName === "drive_search")?.scopeSatisfied).toBe(true);
    expect(intA.toolPermissions.find((t) => t.toolName === "drive_read_file")?.scopeSatisfied).toBe(true);
    expect(intA.toolPermissions.find((t) => t.toolName === "gmail_manage_labels")?.scopeSatisfied).toBe(true);

    const intBRes = await integrationsGet(
      makeReq("http://localhost:3000/api/integrations", "GET", undefined, cookieB),
    );
    const intB = (await intBRes.json()) as {
      toolPermissions: Array<{ toolName: string; scopeSatisfied: boolean }>;
    };
    expect(intB.toolPermissions.find((t) => t.toolName === "drive_search")?.scopeSatisfied).toBe(false);
    expect(intB.toolPermissions.find((t) => t.toolName === "drive_read_file")?.scopeSatisfied).toBe(false);
  });

  it("syncs Google Workspace health via /api/integrations/google/sync and executes isolated workflows via /api/tasks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith("/gmail/v1/users/me/labels")) {
          return new Response(
            JSON.stringify({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/gmail/v1/users/me/threads")) {
          return new Response(JSON.stringify({ threads: [{ id: "thr_sync_1" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/calendar/v3/calendars/primary/events")) {
          return new Response(
            JSON.stringify({
              timeZone: "Asia/Kolkata",
              items: [
                {
                  id: "ev_sync_1",
                  summary: "Daily Standup",
                  status: "confirmed",
                  start: { dateTime: "2026-12-03T10:00:00Z" },
                  end: { dateTime: "2026-12-03T10:30:00Z" },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/drive/v3/files")) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: "drv_sync_1",
                  name: "Ops Metrics.md",
                  mimeType: "text/markdown",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    // 1. Trigger Workspace Sync directly
    const syncRes = await googleSyncPost(
      makeReq("http://localhost:3000/api/integrations/google/sync", "POST", {}, cookieA),
    );
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      synced: boolean;
      status: string;
      services: {
        gmail?: { synced: boolean; labelCount: number };
        calendar?: { synced: boolean; upcoming24hCount: number };
        drive?: { synced: boolean; scopeMode: string; permittedFilesCount: number };
      };
      task: { id: string; status: string };
    };
    expect(syncJson.synced).toBe(true);
    expect(syncJson.status).toBe("connected");
    expect(syncJson.services.gmail?.synced).toBe(true);
    expect(syncJson.services.calendar?.upcoming24hCount).toBe(1);
    expect(syncJson.services.drive?.scopeMode).toBe("app_files");
    expect(syncJson.task.status).toBe("completed");

    // Seed an overdue CRM follow-up for Org A
    await crmPost(
      makeReq(
        "http://localhost:3000/api/tools/crm",
        "POST",
        {
          customerEmail: "vendor@orga.example",
          customerName: "Raj Textiles",
          channel: "email",
          summary: "Pending contract addendum signature",
          status: "follow_up_due",
          followUpDueAt: "2025-01-01T10:00:00Z",
        },
        cookieA,
      ),
    );

    // 2. Run CRM Follow-Up Sweep workflow
    const sweepRes = await tasksPost(
      makeReq(
        "http://localhost:3000/api/tasks",
        "POST",
        { workflow: "crm_follow_up_sweep", background: false },
        cookieA,
      ),
    );
    expect(sweepRes.status).toBe(201);
    const sweepJson = (await sweepRes.json()) as {
      task: { id: string; type: string; status: string };
      output: { activeCount: number; overdueCount: number; markdown: string };
    };
    expect(sweepJson.task.type).toBe("crm_follow_up_sweep");
    expect(sweepJson.task.status).toBe("completed");
    expect(sweepJson.output.activeCount).toBeGreaterThanOrEqual(1);
    expect(sweepJson.output.overdueCount).toBeGreaterThanOrEqual(1);

    // 3. Run Daily Executive Brief workflow
    const briefRes = await tasksPost(
      makeReq(
        "http://localhost:3000/api/tasks",
        "POST",
        { workflow: "daily_executive_brief", background: false },
        cookieA,
      ),
    );
    expect(briefRes.status).toBe(201);
    const briefJson = (await briefRes.json()) as {
      task: { id: string };
      output: { upcomingEventsCount: number; activeCrmCount: number; markdown: string };
    };
    expect(briefJson.output.upcomingEventsCount).toBe(1);
    expect(briefJson.output.activeCrmCount).toBeGreaterThanOrEqual(1);
    expect(briefJson.output.markdown).toContain("Daily Executive Brief");

    // 4. Tenant isolation check: Org B CANNOT view Org A jobs by ID or list
    const orgBListRes = await tasksGet(
      makeReq("http://localhost:3000/api/tasks", "GET", undefined, cookieB),
    );
    const orgBList = (await orgBListRes.json()) as { tasks: Array<{ id: string }> };
    expect(orgBList.tasks.some((t) => t.id === briefJson.task.id)).toBe(false);

    const orgBByIdRes = await taskByIdGet(
      makeReq(`http://localhost:3000/api/tasks/${briefJson.task.id}`, "GET", undefined, cookieB),
      { params: Promise.resolve({ id: briefJson.task.id }) },
    );
    expect(orgBByIdRes.status).toBe(403);
  });

  it("routes automation workflow & status prompts accurately", () => {
    const briefIntent = classifyIntentDeterministically("Run daily executive brief for my workspace");
    expect(briefIntent.taskType).toBe("automation");
    expect(briefIntent.suggestedTools).toContain("workflow_run");

    const statusIntent = classifyIntentDeterministically("Check workflow status and background jobs");
    expect(statusIntent.taskType).toBe("automation");
    expect(statusIntent.suggestedTools).toContain("workflow_status");
  });
});
