import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as actionApprovePost } from "@/app/api/actions/[id]/approve/route";
import { GET as adminAuditGet } from "@/app/api/admin/audit/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as cronTickPost } from "@/app/api/cron/tick/route";
import { PATCH as flowPatch } from "@/app/api/flows/[id]/route";
import { GET as flowRunsGet } from "@/app/api/flows/[id]/runs/route";
import { POST as flowsPost } from "@/app/api/flows/route";
import {
  GET as missionGet,
  PATCH as missionPatch,
  POST as missionRunPost,
} from "@/app/api/missions/[id]/route";
import { GET as missionsGet, POST as missionsPost } from "@/app/api/missions/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { processDueScheduledFlows, validateCronAndComputeNextRun } from "@matrix/flows/schedule";
import * as waWebGateway from "@matrix/tools/whatsapp/web-gateway";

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

describe("Stage 5: Resumable Multi-Step Missions & Scheduled Cron Flows", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `ms_a_${suffix}@matrix.test`;
    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Mission Owner A",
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

    const emailB = `ms_b_${suffix}@matrix.test`;
    const regB = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "Mission Tenant B",
        password: "StrongPassword!2026",
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("executes multi-step Missions with approval pause, idempotent resume, tenant isolation & cancel", async () => {
    const createRes = await missionsPost(
      makeReq(
        "http://localhost:3000/api/missions",
        "POST",
        {
          title: "Margin & WhatsApp Notify",
          goal: "Compute margin, send WhatsApp notification (requires approval), and summarize outcome.",
          autoStart: true,
          steps: [
            {
              title: "Calculate gross margin",
              instruction: "Run finance_calculate deterministically",
              toolName: "finance_calculate",
              toolInput: {
                currency: "USD",
                periodLabel: "Q4",
                revenue: 100000,
                cogs: 60000,
                operatingExpenses: 20000,
              },
            },
            {
              title: "Send WhatsApp notification",
              instruction: "Notify stakeholder via whatsapp_web_send (approval gated)",
              toolName: "whatsapp_web_send",
              toolInput: {
                to: "9876543210",
                text: "Q4 gross margin report is ready for review.",
              },
            },
            {
              title: "Synthesize mission brief",
              instruction: "Summarize verified findings cleanly",
            },
          ],
        },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      mission: {
        id: string;
        status: string;
        progress: number;
        steps: Array<{
          id: string;
          stepOrder: number;
          status: string;
          attempts: number;
          approvalId: string | null;
        }>;
      };
    };

    expect(createdJson.mission.status).toBe("awaiting_approval");
    expect(createdJson.mission.progress).toBe(33);
    expect(createdJson.mission.steps[0]?.status).toBe("completed");
    expect(createdJson.mission.steps[0]?.attempts).toBe(1);
    expect(createdJson.mission.steps[1]?.status).toBe("waiting_approval");
    expect(createdJson.mission.steps[1]?.approvalId).toBeTruthy();

    // Cross-tenant isolation check
    const bGet = await missionGet(
      makeReq(`http://localhost:3000/api/missions/${createdJson.mission.id}`, "GET", undefined, cookieB),
      { params: Promise.resolve({ id: createdJson.mission.id }) },
    );
    expect(bGet.status).toBe(403);

    // Re-triggering run before approval stays cleanly awaiting_approval and never re-runs completed Step 1
    const preAprRes = await missionRunPost(
      makeReq(`http://localhost:3000/api/missions/${createdJson.mission.id}`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: createdJson.mission.id }) },
    );
    const preAprJson = (await preAprRes.json()) as typeof createdJson;
    expect(preAprJson.mission.status).toBe("awaiting_approval");
    expect(preAprJson.mission.steps[0]?.attempts).toBe(1);

    // Approve Step 2 -> Step 2 executes WhatsApp Web dispatch & completes cleanly
    vi.spyOn(waWebGateway, "sendWhatsAppWebText").mockResolvedValue({
      success: true,
      waMessageId: "wamid.mission_01",
      chatJid: "919876543210@s.whatsapp.net",
      sentAt: new Date().toISOString(),
    });
    const aprRes = await actionApprovePost(
      makeReq(
        `http://localhost:3000/api/actions/${createdJson.mission.steps[1]!.approvalId}/approve`,
        "POST",
        {},
        cookieA,
      ),
      { params: Promise.resolve({ id: createdJson.mission.steps[1]!.approvalId! }) },
    );
    expect(aprRes.status).toBe(200);

    // Resume Mission -> runs Step 3 cleanly to completion while keeping Step 1 attempts === 1
    const resumeRes = await missionRunPost(
      makeReq(`http://localhost:3000/api/missions/${createdJson.mission.id}`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: createdJson.mission.id }) },
    );
    expect(resumeRes.status).toBe(200);
    const finalJson = (await resumeRes.json()) as typeof createdJson;
    expect(finalJson.mission.status).toBe("completed");
    expect(finalJson.mission.progress).toBe(100);
    expect(finalJson.mission.steps[0]?.attempts).toBe(1);
    expect(finalJson.mission.steps.every((s) => s.status === "completed")).toBe(true);

    // Cancel workflow check on a draft mission
    const cancelCreate = await missionsPost(
      makeReq(
        "http://localhost:3000/api/missions",
        "POST",
        { goal: "Cancelable draft goal", autoStart: false },
        cookieA,
      ),
    );
    const cancelId = ((await cancelCreate.json()) as { mission: { id: string } }).mission.id;
    const cancelRes = await missionPatch(
      makeReq(`http://localhost:3000/api/missions/${cancelId}`, "PATCH", { action: "cancel" }, cookieA),
      { params: Promise.resolve({ id: cancelId }) },
    );
    expect(cancelRes.status).toBe(200);
    const listRes = await missionsGet(
      makeReq("http://localhost:3000/api/missions", "GET", undefined, cookieA),
    );
    expect(await listRes.text()).toContain("Margin & WhatsApp Notify");
  });

  it("validates cron frequency limits, executes due trigger_schedule Flows once per window, and honors pause", async () => {
    // Reject hyper-frequent < 5 min cron
    expect(() => validateCronAndComputeNextRun("* * * * *", "UTC")).toThrow(/every 5 minutes/i);

    const createFlowRes = await flowsPost(
      makeReq(
        "http://localhost:3000/api/flows",
        "POST",
        {
          name: "Scheduled Morning Brief Flow",
          status: "active",
          nodes: [
            {
              id: "n_sched",
              type: "trigger_schedule",
              label: "Every 15m",
              position: { x: 80, y: 120 },
              config: {
                scheduleEnabled: true,
                cronExpression: "*/15 * * * *",
                scheduleTimezone: "Asia/Kolkata",
              },
            },
            {
              id: "n_doc",
              type: "action_document",
              label: "Scheduled Report",
              position: { x: 340, y: 120 },
              config: {
                docType: "report",
                docOutputFormat: "md",
                docGenerationMode: "structured_template",
                titleTemplate: "Scheduled Digest",
                saveToFiles: false,
              },
            },
          ],
          edges: [{ id: "e1", source: "n_sched", target: "n_doc" }],
        },
        cookieA,
      ),
    );
    expect(createFlowRes.status).toBe(201);
    const createdFlow = ((await createFlowRes.json()) as {
      flow: { id: string; scheduleEnabled: boolean; scheduleCron: string; nextScheduledRunAt: string };
    }).flow;
    expect(createdFlow.scheduleEnabled).toBe(true);
    expect(createdFlow.scheduleCron).toBe("*/15 * * * *");
    expect(createdFlow.nextScheduledRunAt).toBeTruthy();

    // Move nextScheduledRunAt into past due window & fire two concurrent ticks -> runs EXACT ONCE
    const pastDue = new Date(Date.now() - 120_000);
    await getDb().workflowFlow.update({
      where: { id: createdFlow.id },
      data: { nextScheduledRunAt: pastDue },
    });

    const [t1, t2] = await Promise.all([
      processDueScheduledFlows({ tenantId: ctxA.tenantId, userId: ctxA.userId }),
      processDueScheduledFlows({ tenantId: ctxA.tenantId, userId: ctxA.userId }),
    ]);
    const totalTriggers = [...t1.triggeredFlowIds, ...t2.triggeredFlowIds].filter(
      (id) => id === createdFlow.id,
    ).length;
    expect(totalTriggers).toBe(1);

    const runsRes = await flowRunsGet(
      makeReq(`http://localhost:3000/api/flows/${createdFlow.id}/runs`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: createdFlow.id }) },
    );
    const runsJson = (await runsRes.json()) as {
      runs: Array<{ triggerType: string; status: string }>;
    };
    expect(runsJson.runs.length).toBe(1);
    expect(runsJson.runs[0]?.triggerType).toBe("schedule");
    expect(runsJson.runs[0]?.status).toBe("completed");

    // Pausing flow prevents future cron tick execution even if nextScheduledRunAt is due
    await flowPatch(
      makeReq(
        `http://localhost:3000/api/flows/${createdFlow.id}`,
        "PATCH",
        { status: "paused" },
        cookieA,
      ),
      { params: Promise.resolve({ id: createdFlow.id }) },
    );
    await getDb().workflowFlow.update({
      where: { id: createdFlow.id },
      data: { nextScheduledRunAt: new Date(Date.now() - 120_000) },
    });

    const tickAfterPause = await cronTickPost(
      makeReq("http://localhost:3000/api/cron/tick", "POST", {}, cookieA),
    );
    expect(tickAfterPause.status).toBe(200);
    const tickJson = (await tickAfterPause.json()) as {
      summary: { scheduledFlows: { triggeredFlowIds: string[] } };
    };
    expect(tickJson.summary.scheduledFlows.triggeredFlowIds).not.toContain(createdFlow.id);

    // Stage 6 observability telemetry check (tenant-scoped toolMetrics, approvalStats, missions, scheduledFlows)
    const auditA = await adminAuditGet(
      makeReq("http://localhost:3000/api/admin/audit", "GET", undefined, cookieA),
    );
    expect(auditA.status).toBe(200);
    const auditAJson = (await auditA.json()) as {
      toolMetrics: { totalToolCalls: number };
      approvalStats: { executed: number };
      missions: Array<{ id: string }>;
      scheduledFlows: Array<{ id: string }>;
    };
    expect(auditAJson.toolMetrics.totalToolCalls).toBeGreaterThanOrEqual(2);
    expect(auditAJson.approvalStats.executed).toBeGreaterThanOrEqual(1);
    expect(auditAJson.missions.length).toBeGreaterThanOrEqual(1);
    expect(auditAJson.scheduledFlows.some((f) => f.id === createdFlow.id)).toBe(true);

    const auditB = await adminAuditGet(
      makeReq("http://localhost:3000/api/admin/audit", "GET", undefined, cookieB),
    );
    const auditBJson = (await auditB.json()) as {
      missions: Array<{ id: string }>;
      scheduledFlows: Array<{ id: string }>;
    };
    expect(auditBJson.missions.length).toBe(0);
    expect(auditBJson.scheduledFlows.some((f) => f.id === createdFlow.id)).toBe(false);
  });
});
