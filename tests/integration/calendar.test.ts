import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as approveRoute } from "@/app/api/actions/[id]/approve/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import {
  DELETE as calendarDelete,
  GET as calendarGet,
  PATCH as calendarPatch,
  POST as calendarPost,
} from "@/app/api/tools/calendar/route";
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

describe("Module 3: Google Calendar Multi-Calendar, Search, Reschedule, Cancel, Attendees & Reminders", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(async () => {
    const suffix = Date.now();
    const password = "StrongPassword!2026";
    const emailA = `cal_a_${suffix}@matrix.test`;
    const emailB = `cal_b_${suffix}@matrix.test`;

    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Calendar User A",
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
        name: "Calendar User B",
        password,
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;

    // Seed Org A Google integration initially with Gmail readonly scope only (no Calendar scopes)
    const encAccess = encryptSecret("ya29.cal-fake-access");
    const encRefresh = encryptSecret("1//cal-fake-refresh");
    const integration = await getDb().integration.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        googleAccountId: `goog-cal-${suffix}`,
        accountEmail: "ops@orga.example",
        scopes: "https://www.googleapis.com/auth/gmail.readonly",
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
        scopes: "https://www.googleapis.com/auth/gmail.readonly",
      },
    });
  });

  it("enforces calendar scopes, supports multi-calendar & event search, and requires approval before create/update/cancel", async () => {
    // 1. Without calendar scopes, GET ?action=calendars & GET events must fail with 403 MISSING_SCOPE
    const denyCalsRes = await calendarGet(
      makeReq("http://localhost:3000/api/tools/calendar?action=calendars", "GET", undefined, cookieA),
    );
    expect(denyCalsRes.status).toBe(403);
    expect(((await denyCalsRes.json()) as { error: { code: string } }).error.code).toBe("MISSING_SCOPE");

    const denyEventsRes = await calendarGet(
      makeReq("http://localhost:3000/api/tools/calendar", "GET", undefined, cookieA),
    );
    expect(denyEventsRes.status).toBe(403);
    expect(((await denyEventsRes.json()) as { error: { code: string } }).error.code).toBe("MISSING_SCOPE");

    // 2. Grant exact minimum Phase 3C scopes: calendar.events + calendar.calendarlist.readonly
    const phase3CScopes = [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ].join(" ");
    await getDb().integration.update({
      where: {
        tenantId_userId_provider: {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          provider: "google",
        },
      },
      data: { scopes: phase3CScopes },
    });
    await getDb().oAuthCredential.updateMany({
      where: { tenantId: ctxA.tenantId, userId: ctxA.userId },
      data: { scopes: phase3CScopes },
    });

    const recordedCalls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        recordedCalls.push({ url, method, body });

        if (url.endsWith("/calendar/v3/users/me/calendarList") && method === "GET") {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: "primary",
                  summary: "Primary Schedule",
                  primary: true,
                  accessRole: "owner",
                  timeZone: "Asia/Kolkata",
                  selected: true,
                },
                {
                  id: "ops@group.calendar.google.com",
                  summary: "Ops & Dispatch",
                  primary: false,
                  accessRole: "writer",
                  timeZone: "Asia/Kolkata",
                  selected: true,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/calendar/v3/calendars/primary/events") && method === "GET") {
          return new Response(
            JSON.stringify({
              timeZone: "Asia/Kolkata",
              items: [
                {
                  id: "ev_existing_1",
                  summary: "Q4 Ops Sync",
                  description: "Review shipment milestones",
                  location: "Meet Room 1",
                  status: "confirmed",
                  start: { dateTime: "2026-12-03T10:00:00Z" },
                  end: { dateTime: "2026-12-03T11:00:00Z" },
                  attendees: [{ email: "lead@orga.example", responseStatus: "accepted" }],
                  reminders: {
                    useDefault: false,
                    overrides: [{ method: "popup", minutes: 10 }],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (
          url.includes("/calendar/v3/calendars/ops%40group.calendar.google.com/events") &&
          method === "GET"
        ) {
          return new Response(
            JSON.stringify({
              timeZone: "Asia/Kolkata",
              items: [
                {
                  id: "ev_ops_overlap",
                  summary: "Dispatch Conflict Call",
                  status: "confirmed",
                  start: { dateTime: "2026-12-03T10:30:00Z" },
                  end: { dateTime: "2026-12-03T11:15:00Z" },
                  attendees: [],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/calendar/v3/calendars/primary/events") && method === "POST") {
          return new Response(
            JSON.stringify({
              id: "ev_created_99",
              htmlLink: "https://calendar.google.com/event?eid=ev_created_99",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/calendar/v3/calendars/primary/events/ev_existing_1") && method === "PATCH") {
          return new Response(
            JSON.stringify({
              id: "ev_existing_1",
              summary: (body?.summary as string) || "Q4 Ops Sync (Rescheduled)",
              start: body?.start ?? { dateTime: "2026-12-04T12:00:00Z" },
              end: body?.end ?? { dateTime: "2026-12-04T12:45:00Z" },
              htmlLink: "https://calendar.google.com/event?eid=ev_existing_1",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/calendar/v3/calendars/primary/events/ev_existing_1") && method === "DELETE") {
          return new Response(null, { status: 204 });
        }

        return new Response("{}", { status: 404 });
      }),
    );

    // 3. GET subscribed calendars
    const calListRes = await calendarGet(
      makeReq("http://localhost:3000/api/tools/calendar?action=calendars", "GET", undefined, cookieA),
    );
    expect(calListRes.status).toBe(200);
    const calListJson = (await calListRes.json()) as {
      connected: boolean;
      calendars: Array<{ id: string; summary: string; primary: boolean }>;
    };
    expect(calListJson.connected).toBe(true);
    expect(calListJson.calendars).toHaveLength(2);
    expect(calListJson.calendars[1]!.id).toBe("ops@group.calendar.google.com");

    // 4. GET multi-calendar events + search query + overlaps + open slots
    const eventsRes = await calendarGet(
      makeReq(
        "http://localhost:3000/api/tools/calendar?q=Sync&calendarIds=primary,ops@group.calendar.google.com&timeMin=2026-12-03T08:00:00Z&timeMax=2026-12-03T16:00:00Z&durationMinutes=30",
        "GET",
        undefined,
        cookieA,
      ),
    );
    expect(eventsRes.status).toBe(200);
    const eventsJson = (await eventsRes.json()) as {
      connected: boolean;
      timeZone: string;
      events: Array<{
        id: string;
        summary: string;
        attendees?: Array<{ email: string }>;
        reminders?: { overrides: Array<{ method: string; minutes: number }> };
      }>;
      overlaps: Array<{ overlapMinutes: number }>;
      availableSlots: Array<{ start: string; end: string }>;
    };
    expect(eventsJson.events).toHaveLength(2);
    expect(eventsJson.events[0]!.attendees?.[0]?.email).toBe("lead@orga.example");
    expect(eventsJson.events[0]!.reminders?.overrides[0]).toEqual({ method: "popup", minutes: 10 });
    expect(eventsJson.overlaps.length).toBeGreaterThan(0);
    expect(eventsJson.availableSlots.length).toBeGreaterThan(0);
    expect(recordedCalls.some((c) => c.url.includes("q=Sync"))).toBe(true);

    // 5. Queue POST (create), PATCH (reschedule/update), DELETE (cancel) — MUST NOT mutate Google Calendar yet!
    const writeCallsBeforeApproval = recordedCalls.filter((c) => c.method !== "GET");
    expect(writeCallsBeforeApproval).toHaveLength(0);

    const queueCreate = await calendarPost(
      makeReq(
        "http://localhost:3000/api/tools/calendar",
        "POST",
        {
          summary: "Client Onboarding Review",
          startIso: "2026-12-04T09:00:00Z",
          endIso: "2026-12-04T09:30:00Z",
          timeZone: "Asia/Kolkata",
          description: "Walk through Phase 3 setup",
          location: "Google Meet",
          attendees: ["client@example.com"],
          reminders: [
            { method: "popup", minutes: 15 },
            { method: "email", minutes: 60 },
          ],
          sendUpdates: "all",
        },
        cookieA,
      ),
    );
    expect(queueCreate.status).toBe(202);
    const createApprovalId = ((await queueCreate.json()) as { approval: { id: string } }).approval.id;

    const queueUpdate = await calendarPatch(
      makeReq(
        "http://localhost:3000/api/tools/calendar",
        "PATCH",
        {
          eventId: "ev_existing_1",
          summary: "Q4 Ops Sync (Rescheduled)",
          startIso: "2026-12-04T12:00:00Z",
          endIso: "2026-12-04T12:45:00Z",
          timeZone: "Asia/Kolkata",
          attendees: ["lead@orga.example", "cfo@orga.example"],
          reminders: [{ method: "popup", minutes: 30 }],
        },
        cookieA,
      ),
    );
    expect(queueUpdate.status).toBe(202);
    const updateApprovalId = ((await queueUpdate.json()) as { approval: { id: string } }).approval.id;

    const queueCancel = await calendarDelete(
      makeReq(
        "http://localhost:3000/api/tools/calendar?eventId=ev_existing_1&calendarId=primary&sendUpdates=all",
        "DELETE",
        undefined,
        cookieA,
      ),
    );
    expect(queueCancel.status).toBe(202);
    const cancelApprovalId = ((await queueCancel.json()) as { approval: { id: string } }).approval.id;

    // ZERO write/patch/delete HTTP calls may happen prior to explicit approval
    expect(recordedCalls.filter((c) => c.method !== "GET")).toHaveLength(0);

    // Cross-tenant security check: Org B CANNOT approve Org A's calendar mutation!
    const crossTenantApprove = await approveRoute(
      makeReq(`http://localhost:3000/api/actions/${createApprovalId}/approve`, "POST", {}, cookieB),
      { params: Promise.resolve({ id: createApprovalId }) },
    );
    expect(crossTenantApprove.status).toBe(403);
    expect(recordedCalls.filter((c) => c.method !== "GET")).toHaveLength(0);

    // 6. Org A approves create -> executes POST /events with attendees & reminders
    const approveCreate = await approveRoute(
      makeReq(`http://localhost:3000/api/actions/${createApprovalId}/approve`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: createApprovalId }) },
    );
    expect(approveCreate.status).toBe(200);
    const createResult = (await approveCreate.json()) as {
      result: { output: { created: boolean; eventId: string } };
    };
    expect(createResult.result.output.created).toBe(true);
    expect(createResult.result.output.eventId).toBe("ev_created_99");
    const postCall = recordedCalls.find((c) => c.method === "POST")!;
    expect(postCall.body?.attendees).toEqual([{ email: "client@example.com" }]);
    expect(postCall.body?.reminders).toEqual({
      useDefault: false,
      overrides: [
        { method: "popup", minutes: 15 },
        { method: "email", minutes: 60 },
      ],
    });

    // 7. Org A approves update/reschedule -> executes PATCH /events/ev_existing_1
    const approveUpdate = await approveRoute(
      makeReq(`http://localhost:3000/api/actions/${updateApprovalId}/approve`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: updateApprovalId }) },
    );
    expect(approveUpdate.status).toBe(200);
    const updateResult = (await approveUpdate.json()) as {
      result: { output: { updated: boolean; eventId: string } };
    };
    expect(updateResult.result.output.updated).toBe(true);
    expect(recordedCalls.some((c) => c.method === "PATCH" && c.url.includes("ev_existing_1"))).toBe(true);

    // 8. Org A approves cancel -> executes DELETE /events/ev_existing_1 handling 204 cleanly
    const approveCancel = await approveRoute(
      makeReq(`http://localhost:3000/api/actions/${cancelApprovalId}/approve`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: cancelApprovalId }) },
    );
    expect(approveCancel.status).toBe(200);
    const cancelResult = (await approveCancel.json()) as {
      result: { output: { cancelled: boolean; eventId: string } };
    };
    expect(cancelResult.result.output.cancelled).toBe(true);
    expect(recordedCalls.some((c) => c.method === "DELETE" && c.url.includes("ev_existing_1"))).toBe(true);
  });

  it("routes calendar list/reschedule/cancel intents to dedicated specialist tools", () => {
    const listIntent = classifyIntentDeterministically("Which calendars do I have on my schedule?");
    expect(listIntent.specialistAgent).toBe("calendar");
    expect(listIntent.suggestedTools).toContain("calendar_calendars_list");

    const rescheduleIntent = classifyIntentDeterministically("Reschedule my Q4 meeting and add reminder");
    expect(rescheduleIntent.suggestedTools).toContain("calendar_update");
    expect(rescheduleIntent.risk).toBe("high");

    const cancelIntent = classifyIntentDeterministically("Cancel the Q4 Ops Sync meeting tomorrow");
    expect(cancelIntent.suggestedTools).toContain("calendar_cancel");
    expect(cancelIntent.risk).toBe("high");
  });
});
