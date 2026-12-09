# Missions & Scheduled Automations (`Stage 5`)

**Modules:** `src/missions/service.ts`, `src/missions/approval-sync.ts`, `src/flows/schedule.ts`  
**APIs:** `/api/missions`, `/api/missions/[id]`, `/api/cron/tick`, `/api/flows/*`

---

## 1. Resumable Multi-Step Missions
- **Models:** `Mission` (`draft | awaiting_approval | queued | running | paused | blocked | completed | failed | cancelled`) and ordered `MissionStep` records linked with `dependsOnStepId` and unique `idempotencyKey`.
- **Execution Guarantees:**
  - Every `toolName` is verified against `TOOL_REGISTRY` on creation and executed server-side via `authorizeAndExecuteTool`.
  - Write/destructive steps pause the Mission cleanly at `awaiting_approval` and resume/update progress automatically when the linked `Approval` is approved or rejected (`syncMissionStepApprovalOutcome`).
  - Resuming a Mission skips already-`completed` steps cleanly so non-idempotent side effects are never re-run.
  - Supports explicit `pause`, `cancel`, and `runOrResumeMission`.

---

## 2. Scheduled Cron Flow Studio Automations (`trigger_schedule`)
- **Flow Config:** `WorkflowFlow` stores `scheduleEnabled`, 5-field `scheduleCron`, `scheduleTimezone` (IANA), `nextScheduledRunAt`, and `scheduleLockKey`.
- **Loop & Frequency Guard:** Schedules firing more often than once every 5 minutes (e.g. `* * * * *`) are rejected at validation time cleanly (`validateCronAndComputeNextRun`).
- **Deduplicated Cron Execution:** `processDueScheduledFlows` inside `runSchedulerTick` (`POST /api/cron/tick`) claims due active flows atomically using a per-minute `scheduleLockKey` and advances `nextScheduledRunAt` before running `executeWorkflowFlow({ triggerType: "schedule" })`.
