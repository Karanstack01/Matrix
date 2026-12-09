# MATRIX Changelog — Incremental AI & Assistant Enhancements

Completed incremental upgrades aligned with `Antigravity_Existing_AI_System_Enhancement_Blueprint.md` (preserving existing architecture, auth, SQLite DB data, Google Workspace, WhatsApp, and Flow Studio).

---

## Stage 1 — Audit & Gap Analysis
- Created `SYSTEM_AUDIT.md` and `IMPLEMENTATION_PLAN.md` mapping existing modules, DB models, OAuth scopes, security controls, and staged rollout.

## Stage 2 — P0/P1 Security, Approval Integrity & Orchestration Controls
- Added `payloadSha256` integrity hashing and `24h` `expiresAt` expiration to `Approval` (`prisma/schema.prisma`, `src/tools/permissions/approvals.ts`, `src/tools/permissions/gateway.ts`, `src/tools/registry/registry.ts`).
- Added `timeoutMs` enforcement (`30_000ms` default) and `idempotent` flags to `MatrixTool` (`src/tools/registry/types.ts`, `src/tools/permissions/gateway.ts`).
- Added per-turn orchestration deadline (`90s`), abort signal guard, and per-turn identical tool-call deduplication in `src/orchestrator/orchestrator.ts`.
- Aligned `WRITE_TOOLS` in `src/agents/planner.ts` with `TOOL_REGISTRY`.

## Stage 3 — MCP Client & Authenticated MATRIX MCP Server
- Added `McpServer` & `McpServerTool` models (`prisma/schema.prisma`) and Streamable HTTP JSON-RPC client (`src/mcp/client.ts`) with SSRF protection (`src/tools/web/search.ts`), encrypted auth (`EncryptedSecret`), zero-trust fail-closed tool allowlists, `<untrusted_external_data>` wrapping, and Approval Gate routing.
- Added authenticated read-only MATRIX MCP Server (`src/mcp/server.ts`, `/api/mcp`) and `/api/integrations/mcp/*` management routes + UI on `/workspace/integrations`.
- Documented architecture in `MCP_INTEGRATION.md`.

## Stage 4 — Memory TTL, Durable Tasks, Timezone Reminders & Internal Scheduler
- Extended `Memory` (`"relationship"` category + `expiresAt` TTL expiration + retrieval filtering + `pruneExpiredMemories`) in `src/memory/service.ts` and `/workspace/memory`.
- Added `UserTask` & `Reminder` models (`prisma/schema.prisma`), IANA timezone validation, wrap-around quiet-hours deferral, recurrence calculation (`daily | weekly | monthly`), and atomic dedupe in `src/tasks/service.ts`.
- Added internal DB-backed scheduler & stale-job recovery (`src/jobs/scheduler.ts`), `/api/cron/tick`, `/api/user-tasks/*`, `/api/reminders/*`, profile `timezone` & `quietHours` settings (`/api/settings/account`), 5 agent task/reminder tools, and UI on `/workspace/tasks`.

## Stage 5 — Resumable Multi-Step Missions & Scheduled Flow Triggers
- Added `Mission` & `MissionStep` models with ordered dependencies, approval pause/sync (`src/missions/approval-sync.ts`), and skip-completed resume guarantees (`src/missions/service.ts`), APIs (`/api/missions/*`), tools (`mission_create`, `mission_run`, `mission_status`), and UI on `/workspace/tasks`.
- Added `trigger_schedule` Flow Studio node, 5-field cron validator with 5-minute frequency cap (`src/flows/schedule.ts`), deduplicated cron execution inside `runSchedulerTick`, and UI inspector/canvas support (`FlowCanvas.tsx`, `FlowInspector.tsx`).
- Documented design in `MISSIONS_AND_AUTOMATIONS.md`.

## Stage 6 — UX, Execution Observability & Final Documentation
- Extended `/api/admin/audit` and `/workspace/admin` with `toolMetrics`, per-call `ToolExecution` latencies/status, `approvalStats` (pending/expired counts + avg wait latency), active `Mission` counts, and scheduled cron flows.
- Added `timezone` & `quietHours` configuration to `/api/auth/me`, `WorkspaceProvider.tsx`, and `/workspace/profile`.
- Added `APPROVAL_AND_SECURITY.md`, `TEST_REPORT.md`, and `CHANGELOG_AI_ENHANCEMENTS.md`.
