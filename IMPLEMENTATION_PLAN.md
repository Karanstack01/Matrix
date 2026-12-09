# MATRIX Incremental Enhancement Plan (Phase 1)

**Source Audit:** `SYSTEM_AUDIT.md`  
**Blueprint:** `Antigravity_Existing_AI_System_Enhancement_Blueprint.md`  
**Scheduler Choice:** Internal DB-backed scheduler + `/api/cron/tick` (SQLite compatible, zero external cost/infra)

---

## 1. Capability Classification Matrix

| Capability | Current Implementation | Status | Proposed Incremental Change | Dependencies | Risk | Test Plan |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Agent Orchestration (Controls)** | `runMatrixOrchestrator`, `MAX_TOOL_ROUNDS = 6`, `buildExecutionPlan` | `PARTIALLY_IMPLEMENTED` | Add per-turn runtime deadline check, per-turn identical tool-call idempotency/duplicate guard, sync `WRITE_TOOLS` in `src/agents/planner.ts` | None | Low | Integration + unit test for duplicate tool calls & abort/timeout |
| **Tool Registry & Execution** | `TOOL_REGISTRY` (36 tools), `authorizeAndExecuteTool` | `PARTIALLY_IMPLEMENTED` | Add `timeoutMs` & `idempotent` on `MatrixTool`, enforce timeout cleanly in `gateway.ts` with `TIMEOUT` error telemetry | None | Low | Test stalled tool timeout & `ToolExecution` status |
| **Approval & Permission Engine** | Atomic claim, `ToolPermission`, `approveAndExecuteAction` | `EXISTS_BUT_NEEDS_FIX` | Add nullable `expiresAt` (24h default) & `payloadSha256` on `Approval`; reject expired & tampered payloads before execution | Additive Prisma columns | Low (additive/nullable) | Test expired approval rejection, WorkflowRun sync, & payload tamper block |
| **Gmail & Google Calendar** | PKCE OAuth, scoped tools, Calendar/Gmail workspaces | `EXISTS_AND_VERIFIED` | Preserve unchanged; later link optional User default timezone profile for ambiguous reminders | None | None | Existing `gmail-crm.test.ts` & `calendar.test.ts` regression |
| **WhatsApp & Signed Files** | CEOITBOX + Meta Cloud, `action_whatsapp`, HMAC signed URLs | `EXISTS_AND_VERIFIED` | Preserve unchanged | None | None | Existing `whatsapp.test.ts` & `flows-workflow.test.ts` regression |
| **MCP Client & Server** | None | `MISSING` | **Stage 3**: Additive `McpServer` & `McpToolPolicy` models, SSRF-checked HTTP/SSE client, admin allowlists, read-only/task MCP endpoint | `@modelcontextprotocol/sdk` | Medium (SSRF/network) | SSRF block test, mock MCP discovery + tenant isolation test |
| **Memory Lifecycle & TTL** | `Memory` model, secret regex block, lexical retrieval | `PARTIALLY_IMPLEMENTED` | **Stage 4**: Add `"relationship"` type & nullable `expiresAt` TTL filtering/cleanup | Additive Prisma column | Low | Expired memory exclusion test |
| **Durable Tasks & Reminders + Cron** | In-process `Job` queue at `/api/tasks` | `MISSING` | **Stage 4**: Add `UserTask` & `Reminder` models + internal DB poller & `/api/cron/tick` (preserve `Job` & `/api/tasks`) | Scheduler cron loop | Medium (restart/dedupe) | Reminder due/quiet-hours/dedupe & cron idempotency test |
| **Missions & Scheduled Flows** | Flow Studio DAG (`trigger_form`, `webhook`, `manual`) | `MISSING` | **Stage 5**: Add `Mission`, `MissionStep`, & `trigger_schedule` Flow trigger backed by `/api/cron/tick` | Stage 4 scheduler | Medium | Mission pause/resume & cron dedupe test |
| **UX & Execution Observability** | `/workspace/tasks`, `/workspace/admin` | `PARTIALLY_IMPLEMENTED` | **Stage 6**: Show Approval expiry countdowns, Mission progress, MCP status, & tool latency telemetry | Stages 2–5 | Low | Build + UI route verification |

---

## 2. Staged Rollout & Scope Details

### Stage 1 (Complete)
- Deliver `SYSTEM_AUDIT.md` & `IMPLEMENTATION_PLAN.md` (zero application code or DB changes).

### Stage 2 (P0/P1 — Current Implementation Target)
1. **Schema (`prisma/schema.prisma`):** Add nullable `payloadSha256 String?` and `expiresAt DateTime?` on `Approval` (100% backward-compatible with existing SQLite rows; rollback: omit fields or drop columns).
2. **Approval Integrity (`src/tools/permissions/approvals.ts`, `src/tools/permissions/gateway.ts`, `src/tools/registry/registry.ts`):**
   - Compute SHA-256 hash of `payloadJson` on creation and assign 24h default `expiresAt`.
   - Enforce expiry and `crypto.timingSafeEqual` hash verification in both `approveAndExecuteAction` and `authorizeAndExecuteTool` (`approvedActionId` defense-in-depth).
   - Sync linked `WorkflowRun` cleanly if a flow-linked approval expires (`status: "failed"`, error `"Approval expired"`).
3. **Tool & Orchestrator Guards (`src/tools/registry/types.ts`, `src/tools/permissions/gateway.ts`, `src/tools/registry/registry.ts`, `src/agents/planner.ts`, `src/orchestrator/orchestrator.ts`):**
   - Enforce per-tool execution timeouts (`timeoutMs`, default `30_000` ms) with clean timer cleanup and `"TIMEOUT"` audit/execution logging.
   - Annotate non-idempotent external write tools with `idempotent: false` and sync `WRITE_TOOLS` in `planner.ts`.
   - Enforce orchestrator turn deadline + abort signal check + duplicate identical tool-call guard within a turn.
4. **UI (`apps/web/app/workspace/tasks/page.tsx`):** Show expiration status cleanly on Approvals.
5. **Verification:** Expand `tests/integration/state-machines.test.ts` and run `evals`, `typecheck`, `lint`, `test`, and `build`.

### Stages 3–6 (Gated on User Review After Stage 2)
- **Stage 3 (P1/P2):** MCP Client & Optional Limited Server (`McpServer`, SSRF checks, encrypted auth, tool wrapper registration).
- **Stage 4 (P2):** Memory TTL/Relationship category + `UserTask` / `Reminder` models + Internal DB-backed scheduler & `/api/cron/tick`.
- **Stage 5 (P3):** Resumable `Mission` / `MissionStep` engine + `trigger_schedule` Flow Studio node.
- **Stage 6 (P3/P4):** Activity/Observability UI upgrades on `/workspace/tasks` & `/workspace/admin`.
