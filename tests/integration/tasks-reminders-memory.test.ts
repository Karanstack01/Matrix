import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as cronTickPost } from "@/app/api/cron/tick/route";
import { POST as memoryPost } from "@/app/api/memory/route";
import { DELETE as reminderDelete } from "@/app/api/reminders/[id]/route";
import { GET as remindersGet, POST as remindersPost } from "@/app/api/reminders/route";
import { PATCH as accountPatch } from "@/app/api/settings/account/route";
import {
  DELETE as userTaskDelete,
  PATCH as userTaskPatch,
} from "@/app/api/user-tasks/[id]/route";
import { GET as userTasksGet, POST as userTasksPost } from "@/app/api/user-tasks/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { getDb, type AuthContext } from "@matrix/database/client";
import { runSchedulerTick } from "@matrix/jobs/scheduler";
import { retrieveRelevantMemories, upsertMemory } from "@matrix/memory/service";
import { processDueReminders } from "@matrix/tasks/service";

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

describe("Stage 4: Memory TTL/Relationship, Durable Tasks, Timezone Reminders & Internal Scheduler", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  beforeAll(async () => {
    const suffix = Date.now();
    const emailA = `trm_a_${suffix}@matrix.test`;
    const regA = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Tasks Owner A",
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

    const emailB = `trm_b_${suffix}@matrix.test`;
    const regB = await registerRoute(
      makeReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "Tasks Tenant B",
        password: "StrongPassword!2026",
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;
  });

  it("supports relationship memory type, excludes expired memories at retrieval, and prunes expired rows on tick", async () => {
    const relRes = await memoryPost(
      makeReq(
        "http://localhost:3000/api/memory",
        "POST",
        {
          memoryType: "relationship",
          key: "client_ramesh_textiles",
          value: "Prefers GST invoices via WhatsApp before Friday 5pm",
          ttlDays: 30,
        },
        cookieA,
      ),
    );
    expect(relRes.status).toBe(201);

    const expiredMem = await upsertMemory(ctxA, {
      memoryType: "task_state",
      key: "temp_flash_promo",
      value: "Transient discount code EXPIRED99",
      expiresAt: new Date(Date.now() - 10_000),
    });

    const retrieved = await retrieveRelevantMemories(ctxA, "discount code EXPIRED99 client ramesh");
    const keys = retrieved.map((m) => m.key);
    expect(keys).toContain("client_ramesh_textiles");
    expect(keys).not.toContain("temp_flash_promo");

    const tick = await runSchedulerTick({ tenantId: ctxA.tenantId, userId: ctxA.userId });
    expect(tick.prunedMemories).toBeGreaterThanOrEqual(1);
    const deletedExpired = await getDb().memory.findUnique({ where: { id: expiredMem.id } });
    expect(deletedExpired).toBeNull();
  });

  it("manages tenant-isolated UserTasks and sets completedAt cleanly on completion", async () => {
    const createRes = await userTasksPost(
      makeReq(
        "http://localhost:3000/api/user-tasks",
        "POST",
        { title: "Finalize Q4 yarn procurement sheet", priority: "high" },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const { task } = (await createRes.json()) as { task: { id: string; status: string } };
    expect(task.status).toBe("pending");

    // Cross-tenant isolation check
    const bPatch = await userTaskPatch(
      makeReq(`http://localhost:3000/api/user-tasks/${task.id}`, "PATCH", { status: "completed" }, cookieB),
      { params: Promise.resolve({ id: task.id }) },
    );
    expect(bPatch.status).toBe(403);

    const completeRes = await userTaskPatch(
      makeReq(`http://localhost:3000/api/user-tasks/${task.id}`, "PATCH", { status: "completed" }, cookieA),
      { params: Promise.resolve({ id: task.id }) },
    );
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as {
      task: { status: string; completedAt: string | null };
    };
    expect(completed.task.status).toBe("completed");
    expect(completed.task.completedAt).toBeTruthy();

    const listRes = await userTasksGet(
      makeReq("http://localhost:3000/api/user-tasks", "GET", undefined, cookieA),
    );
    expect(await listRes.text()).toContain("Finalize Q4 yarn procurement sheet");

    const delRes = await userTaskDelete(
      makeReq(`http://localhost:3000/api/user-tasks/${task.id}`, "DELETE", undefined, cookieA),
      { params: Promise.resolve({ id: task.id }) },
    );
    expect(delRes.status).toBe(200);
  });

  it("requires explicit or profile timezone for reminders, respects quiet hours, prevents duplicate delivery, and advances recurrences", async () => {
    const pastDueIso = new Date(Date.now() - 60_000).toISOString();

    // 1. Refuse silent timezone assumption before user configures profile timezone
    const noTzRes = await remindersPost(
      makeReq(
        "http://localhost:3000/api/reminders",
        "POST",
        { title: "Call supplier", scheduledFor: pastDueIso },
        cookieA,
      ),
    );
    expect(noTzRes.status).toBe(400);

    // 2. Save explicit profile timezone (Asia/Kolkata = UTC+5:30) and quiet hours (22:00..07:00)
    const acctRes = await accountPatch(
      makeReq(
        "http://localhost:3000/api/settings/account",
        "PATCH",
        {
          timezone: "Asia/Kolkata",
          quietHours: { enabled: true, startHour: 22, endHour: 7 },
        },
        cookieA,
      ),
    );
    expect(acctRes.status).toBe(200);

    // 3. Create a one-time due reminder + daily recurring due reminder using profile timezone
    const remOneRes = await remindersPost(
      makeReq(
        "http://localhost:3000/api/reminders",
        "POST",
        {
          title: "Send audit PDF",
          scheduledFor: new Date("2026-12-08T10:00:00.000Z").toISOString(), // 15:30 IST (outside quiet hours)
          recurrence: "none",
        },
        cookieA,
      ),
    );
    expect(remOneRes.status).toBe(201);
    const remOne = ((await remOneRes.json()) as { reminder: { id: string } }).reminder;

    const remDailyRes = await remindersPost(
      makeReq(
        "http://localhost:3000/api/reminders",
        "POST",
        {
          title: "Daily morning standup",
          scheduledFor: new Date("2026-12-08T10:00:00.000Z").toISOString(),
          recurrence: "daily",
        },
        cookieA,
      ),
    );
    expect(remDailyRes.status).toBe(201);
    const remDaily = ((await remDailyRes.json()) as { reminder: { id: string } }).reminder;

    // 4. Test quiet hours deferral: 2026-12-08T18:00:00Z is 23:30 IST -> inside 22..07 quiet hours!
    const quietTick = await processDueReminders({
      now: new Date("2026-12-08T18:00:00.000Z"),
      tenantId: ctxA.tenantId,
      userId: ctxA.userId,
    });
    expect(quietTick.deferredQuietIds).toContain(remOne.id);
    expect(quietTick.deliveredIds.length).toBe(0);

    // 5. At next allowed daytime window (e.g. +24h after exit), concurrent ticks deliver EXACT ONCE!
    const dayTickTime = new Date("2026-12-10T06:00:00.000Z"); // 11:30 IST (well outside quiet hours)
    const [tick1, tick2] = await Promise.all([
      processDueReminders({ now: dayTickTime, tenantId: ctxA.tenantId, userId: ctxA.userId }),
      processDueReminders({ now: dayTickTime, tenantId: ctxA.tenantId, userId: ctxA.userId }),
    ]);
    const totalDeliveredRemOne =
      [...tick1.deliveredIds, ...tick2.deliveredIds].filter((id) => id === remOne.id).length;
    expect(totalDeliveredRemOne).toBe(1);

    const remOneAfter = await getDb().reminder.findUniqueOrThrow({ where: { id: remOne.id } });
    expect(remOneAfter.status).toBe("delivered");

    const remDailyAfter = await getDb().reminder.findUniqueOrThrow({ where: { id: remDaily.id } });
    expect(remDailyAfter.status).toBe("pending");
    expect(remDailyAfter.scheduledFor.getTime()).toBeGreaterThan(
      new Date("2026-12-08T10:00:00.000Z").getTime(),
    );

    // 6. Test authenticated POST /api/cron/tick recovers orphaned "processing" reminders & cancellation
    await getDb().reminder.update({
      where: { id: remDaily.id },
      data: {
        status: "processing",
        lastAttemptAt: new Date(Date.now() - 10 * 60_000),
      },
    });
    const unauthTick = await cronTickPost(
      makeReq("http://localhost:3000/api/cron/tick", "POST", {}),
    );
    expect(unauthTick.status).toBe(401);

    const authTick = await cronTickPost(
      makeReq("http://localhost:3000/api/cron/tick", "POST", {}, cookieA),
    );
    expect(authTick.status).toBe(200);
    const authTickJson = (await authTick.json()) as {
      summary: { recoveredStaleReminders: number };
    };
    expect(authTickJson.summary.recoveredStaleReminders).toBeGreaterThanOrEqual(1);

    // List & cancel cleanly
    const remListRes = await remindersGet(
      makeReq("http://localhost:3000/api/reminders", "GET", undefined, cookieA),
    );
    expect(await remListRes.text()).toContain("Send audit PDF");

    const cancelRes = await reminderDelete(
      makeReq(`http://localhost:3000/api/reminders/${remDaily.id}`, "DELETE", undefined, cookieA),
      { params: Promise.resolve({ id: remDaily.id }) },
    );
    expect(cancelRes.status).toBe(200);
  });
});
