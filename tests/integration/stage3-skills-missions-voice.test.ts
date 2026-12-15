import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import {
  DELETE as skillDelete,
  GET as skillRevisionsGet,
  PATCH as skillPatch,
} from "@/app/api/skills/[id]/route";
import { GET as skillsGet, POST as skillsPost } from "@/app/api/skills/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { createMission, resumeWaitingMissionsForEvent, runOrResumeMission } from "@matrix/missions/service";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";
import { matchActiveSkillsForQuery } from "@matrix/skills/service";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";
import { transcribeWhatsAppAudioMessage } from "@matrix/tools/whatsapp/voice";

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

describe("Stage 3 Improvements: Custom Skills/Playbooks, Mission Reply Wait & Voice Transcription", () => {
  let ctxA: AuthContext;
  let ctxB: AuthContext;
  let cookieA = "";
  let cookieB = "";

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `stage3_a_${suffix}@matrix.test`;
    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Playbook Owner A",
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

    const emailB = `stage3_b_${suffix}@matrix.test`;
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
  });

  it("creates, versions, matches, disables, and tenant-isolates Custom Skills & Playbooks", async () => {
    const createRes = await skillsPost(
      makeReq(
        "http://localhost:3000/api/skills",
        "POST",
        {
          name: "Weekly Sales Report",
          purpose: "Standardize Monday KPI summary table.",
          triggerPhrases: ["weekly review", "weekly sales report"],
          steps: [
            "Read approved CRM interactions",
            "Calculate KPI changes vs prior period",
            "Ask approval before external delivery",
          ],
          outputFormat: "KPI markdown table + 3 risks",
        },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { skill: { id: string; version: number } }).skill;
    expect(created.version).toBe(1);

    // Matches trigger phrase while enabled
    const matched1 = await matchActiveSkillsForQuery(ctxA, "Prepare my weekly review now");
    expect(matched1.map((s) => s.id)).toContain(created.id);

    // Tenant B cannot see or mutate Tenant A's skill
    const crossPatch = await skillPatch(
      makeReq(
        `http://localhost:3000/api/skills/${created.id}`,
        "PATCH",
        { enabled: false },
        cookieB,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(crossPatch.status).toBe(403);

    // Update skill increments version and preserves revision history
    const updRes = await skillPatch(
      makeReq(
        `http://localhost:3000/api/skills/${created.id}`,
        "PATCH",
        {
          steps: ["Read CRM + Sheets", "Highlight anomalies", "Request approval"],
          note: "Added Sheets check",
        },
        cookieA,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(updRes.status).toBe(200);
    const updated = ((await updRes.json()) as { skill: { version: number } }).skill;
    expect(updated.version).toBe(2);

    const revRes = await skillRevisionsGet(
      makeReq(`http://localhost:3000/api/skills/${created.id}`, "GET", undefined, cookieA),
      { params: Promise.resolve({ id: created.id }) },
    );
    const revJson = (await revRes.json()) as { revisions: Array<{ version: number }> };
    expect(revJson.revisions.map((r) => r.version)).toEqual([2, 1]);

    // Pausing removes it from active trigger matching
    await skillPatch(
      makeReq(
        `http://localhost:3000/api/skills/${created.id}`,
        "PATCH",
        { enabled: false },
        cookieA,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    const matchedAfterDisable = await matchActiveSkillsForQuery(ctxA, "Prepare my weekly review");
    expect(matchedAfterDisable).toHaveLength(0);

    // Skill tools + intent classifier work cleanly
    const listOut = await authorizeAndExecuteTool(
      getRegisteredTool("skill_list")!,
      {},
      { auth: ctxA, requestId: "req_sk_list" },
    );
    expect((listOut.output as { skills: unknown[] }).skills).toHaveLength(1);

    const listAll = await skillsGet(makeReq("http://localhost:3000/api/skills", "GET", undefined, cookieA));
    expect(listAll.status).toBe(200);

    const intent = classifyIntentDeterministically(
      "Whenever I ask for a weekly review, use this format.",
    );
    expect(intent.suggestedTools).toContain("skill_save");

    const delRes = await skillDelete(
      makeReq(`http://localhost:3000/api/skills/${created.id}`, "DELETE", undefined, cookieA),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(delRes.status).toBe(200);
  });

  it("pauses a Mission on waiting_event and auto-resumes to completion upon matching reply event", async () => {
    const mission = await createMission(
      ctxA,
      {
        title: "Vendor Agreement Follow-Up",
        goal: "Prepare brief, wait for vendor WhatsApp reply, then finalize summary.",
        steps: [
          {
            title: "Read current CRM records",
            instruction: "Inspect open vendor status",
            toolName: "crm_interactions_list",
            toolInput: {},
          },
          {
            title: "Wait for vendor WhatsApp confirmation",
            instruction: "Pause until supplier replies on WhatsApp",
            waitConditionType: "whatsapp_reply",
            waitTargetRef: "919876543210@s.whatsapp.net",
          },
          {
            title: "Compile final confirmation brief",
            instruction: "Summarize received agreement reply cleanly",
          },
        ],
        autoStart: false,
      },
      "req_mission_ev_create",
    );

    const paused = await runOrResumeMission(ctxA, mission.id, "req_mission_ev_run");
    expect(paused.status).toBe("waiting");
    expect(paused.steps[0]!.status).toBe("completed");
    expect(paused.steps[1]!.status).toBe("waiting_event");
    expect(paused.steps[2]!.status).toBe("pending");

    // Cross-tenant event must not wake Tenant A's mission
    const wrongTenant = await resumeWaitingMissionsForEvent(
      ctxB,
      {
        eventType: "whatsapp_reply",
        targetRef: "919876543210@s.whatsapp.net",
        summary: "Spoofed cross-tenant reply",
      },
      "req_wrong_tenant",
    );
    expect(wrongTenant).toHaveLength(0);

    // Matching owner event completes step 2 and advances step 3 to completed cleanly
    const resumedIds = await resumeWaitingMissionsForEvent(
      ctxA,
      {
        eventType: "whatsapp_reply",
        targetRef: "919876543210@s.whatsapp.net",
        summary: "Signed agreement PDF sent over WhatsApp.",
      },
      "req_matching_reply",
    );
    expect(resumedIds).toContain(mission.id);

    const completed = await getDb().mission.findUniqueOrThrow({
      where: { id: mission.id },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
    });
    expect(completed.status).toBe("completed");
    expect(completed.progress).toBe(100);
    expect(completed.steps.every((s) => s.status === "completed")).toBe(true);
  });

  it("discloses cleanly when WhatsApp voice-note transcription lacks OpenAI/Groq credentials", async () => {
    const res = await transcribeWhatsAppAudioMessage({
      auth: ctxA,
      msg: { key: { id: "voice1", remoteJid: "919876543210@s.whatsapp.net" } },
    });
    expect(res.transcript).toBeNull();
    expect(res.note).toContain("OpenAI or Groq");
  });
});
