# MATRIX System Audit (Phase 0 Baseline)

**Audit Date:** 2026-12-08  
**Reference Specification:** `Antigravity_Existing_AI_System_Enhancement_Blueprint.md`  
**Audit Principle:** Audit-first, non-destructive incremental enhancement; preserve all working modules, schemas, routes, and credentials.

---

## 1. Technology Stack & Entry Points

- **Framework & UI:** Next.js `15.5.0` App Router (`apps/web/app`), React `19.1.0`, strict TypeScript `5.8.3`, Tailwind CSS v4, Lucide icons, Motion (`package.json`).
- **Database & ORM:** Prisma `6.16.0` on **SQLite** (`prisma/schema.prisma`, `src/database/client.ts`). Note: `docker-compose.yml` provisions optional `pgvector:pg16` and `redis:7-alpine` services, currently unused by the running app.
- **Validation & Security:** Zod `3.25.0`, scrypt password hashing (`src/auth/password.ts`), HTTP-only cookie sessions (`src/auth/session.ts`), AES-256-GCM encrypted secrets & OAuth tokens (`src/config/crypto.ts`), sliding-window rate limiter (`src/auth/rate-limit.ts`), structured JSON logs with secret redaction (`src/observability/logger.ts`), and HMAC-SHA256 signed public download URLs (`src/tools/files/signed-url.ts`).
- **Scheduler Decision:** Approved **Internal DB-backed scheduler + `/api/cron/tick`** compatible with SQLite and single-node Node/Next.js hosting (no mandatory Redis dependency).
- **UI Entry Points (`apps/web/app`):**
  - Public: `/`, `/login`, `/forms/[slug]`
  - Workspace: `/workspace` (Chat), `/workspace/flows` (Flow Studio), `/workspace/tasks` (Tasks & Approvals), `/workspace/integrations`, `/workspace/gmail`, `/workspace/calendar`, `/workspace/files`, `/workspace/finance`, `/workspace/memory`, `/workspace/projects`, `/workspace/operations`, `/workspace/profile`, `/workspace/settings`, `/workspace/admin`.

---

## 2. Current Architecture Diagram

```mermaid
flowchart TD
    UI["Next.js Web UI (/workspace/* & /forms/[slug])"] --> API["App Router API (/api/*)"]
    API --> AUTH["Cookie Session Auth + Rate Limiter + assertTenantOwnership"]
    AUTH --> ORCH["runMatrixOrchestrator (Intent + Planner + 6-Round Tool Loop)"]
    AUTH --> FLOW["Flow Studio Engine (DAG + Condition Branching + HMAC Signed Files)"]
    ORCH --> GW["Model Gateway (OpenAI / Gemini / Anthropic / Groq / Mistral / DeepSeek)"]
    ORCH --> MEM["Memory & Retrieval (Memory + FileChunk lexical scoring)"]
    ORCH --> PGW["Permission Gateway (Zod + Scope Check + HARD_BLOCKED_TOOLS)"]
    FLOW --> PGW
    PGW -->|read / draft| TOOLS["36 Registered Tools (Gmail, Cal, Drive, Sheets, CRM, WhatsApp, Docs, Web)"]
    PGW -->|write / destructive| APR["Approval Queue (Atomic Claim + WorkflowRun Sync)"]
    APR -->|POST /api/actions/[id]/approve| PGW
    API --> JOBS["In-Process Job Runner (Job Table + google-sync Workflows)"]
```

---

## 3. Repository Module Map

| Area | Path | Responsibility |
| :--- | :--- | :--- |
| Orchestrator & Agents | `src/orchestrator/*`, `src/agents/*` | Deterministic intent classifier (`intent-classifier.ts`), bounded context (`context-builder.ts`), planner (`planner.ts`), composite prompt loader, `MAX_TOOL_ROUNDS = 6` tool loop (`orchestrator.ts`), formatter. |
| Model Gateway | `src/model-gateway/*` | Multi-provider adapters (`openai`, `gemini`, `anthropic`, `groq`, `mistral`, `deepseek`, `custom_openai`, `mock`), live model discovery (`model-discovery.ts`), failover routing, per-tenant circuit breakers (`resilience.ts`). |
| Tools & Security | `src/tools/registry/*`, `src/tools/permissions/*` | 36 typed Zod tools (`TOOL_REGISTRY`), server permission gate (`authorizeAndExecuteTool`), `HARD_BLOCKED_TOOLS`, atomic `Approval` queue (`approvals.ts`, `approveAndExecuteAction`). |
| Google Integrations | `src/tools/gmail/*`, `calendar/*`, `drive/*`, `sheets/*`, `integrations/google-sync.ts` | PKCE OAuth with granular scopes (`GOOGLE_OAUTH_SCOPE_CATALOG`), encrypted OAuth token refresh, Gmail read/labels/draft/send, Calendar multi-cal/freebusy/create/update/cancel, Drive `drive.file`/`drive.readonly`, Sheets read/append/create. |
| WhatsApp & Docs | `src/tools/whatsapp/client.ts`, `src/documents/*`, `src/tools/files/*` | CEOITBOX Official + Direct Meta Cloud WhatsApp routes, template sync, positional adjustment, DOCX/PDF/XLSX/CSV/MD exporter, HMAC signed `/api/files/[id]/download?token=...`. |
| Flow Studio | `src/flows/*`, `apps/web/components/flows/*` | Visual DAG canvas/inspector, natural-language flow synthesis (`generator.ts`), form/webhook/manual triggers, condition branching, approval pause/resume sync (`approval-sync.ts`), `action_whatsapp`. |
| Memory & Retrieval | `src/memory/service.ts`, `src/retrieval/chunker.ts` | Tenant/user/project-scoped `Memory` (`preference | project | task_state | fact`), secret regex block, lexical `FileChunk` retrieval. |
| Finance & QA | `src/finance/*`, `src/procurement/*`, `src/quality/*`, `src/followups/*` | Deterministic NPV/IRR/cashflow & landed-cost calculators, quality gate evaluator, follow-up generator. |
| Background Jobs | `src/jobs/queue.ts`, `apps/web/app/api/tasks/route.ts` | DB `Job` tracking + in-process `Promise.resolve()` async execution for 3 preset `google-sync` workflows. |

---

## 4. Database & OAuth Scope Summary (`prisma/schema.prisma`)

- **Core Entities (23 models):** `User`, `Tenant`, `Membership`, `Session`, `Project`, `Conversation`, `Message`, `FileRecord`, `FileChunk`, `Memory`, `ModelProvider`, `EncryptedSecret`, `ModelUsage`, `Integration`, `OAuthCredential`, `ToolPermission`, `ToolExecution`, `Approval`, `AuditLog`, `Evaluation`, `FollowupSuggestion`, `Feedback`, `Job`, `WaitlistEntry`, `CustomerInteraction`, `WorkflowFlow`, `WorkflowRun`, `WorkflowSheetRow` (28 Prisma models total).
- **OAuth Scope Inventory (`src/tools/gmail/oauth.ts`, secrets omitted):**
  - Identity: `userinfo.email` (`non_sensitive`)
  - Gmail: `gmail.readonly`, `gmail.modify` (`restricted`), `gmail.compose` (`sensitive`)
  - Calendar: `calendar.readonly`, `calendar.calendarlist.readonly`, `calendar.events` (`sensitive`)
  - Drive: `drive.file` (`non_sensitive`, preferred default), `drive.readonly` (`restricted`)
  - Sheets: `spreadsheets.readonly`, `spreadsheets` (`sensitive`)
- **Security Controls:** Server-only `assertTenantOwnership` on all data queries, AES-256-GCM encryption for `EncryptedSecret` & `OAuthCredential`, prompt-injection wrapping (`wrapUntrustedExternalData`) for email/calendar/drive/web outputs, rate limiting on auth/chat/tasks/webhooks, HMAC webhook secrets and signed file tokens.

---

## 5. Verification Baseline

Verified prior to enhancement rollout (`npm run evals`, `typecheck`, `lint`, `test`, `build`):
- `npm run evals`: `8/8` QA scenarios passed
- `npm run test`: `20/20` Vitest files, `80/80` tests passed
- `npm run typecheck` & `npm run lint`: clean (0 errors)
- `npm run build`: 64 routes built cleanly

---

## 6. Genuine Gaps & Risks Identified

1. **Approval Expiry & Argument Integrity (`EXISTS_BUT_NEEDS_FIX` — P0):** `Approval` lacked `expiresAt` and `payloadSha256`, meaning old approvals never expired and `approveAndExecuteAction` did not verify payload integrity against tampering.
2. **Tool Timeouts & Orchestrator Loop Idempotency (`PARTIALLY_IMPLEMENTED` — P1):** `MatrixTool` lacked `timeoutMs` enforcement and `idempotent` flags; `planner.ts`'s `WRITE_TOOLS` omitted newer write tools (`whatsapp_send`, `drive_create_file`, `drive_update_file`, `crm_interaction_save`), and identical tool calls within a turn lacked duplicate-guard caching.
3. **MCP Client & Server (`MISSING` — P1/P2):** No MCP client, server registry, SSRF allowlist, or MCP schema adapter exists.
4. **Durable User Tasks, Reminders & Cron Scheduler (`MISSING` — P2):** Only in-memory `Job` wrappers exist; no dedicated user `UserTask` or `Reminder` tables (with timezone/quiet hours/dedupe) or persistent cron loop exist, and Flow Studio lacks `trigger_schedule`.
5. **Memory TTL & Relationship Type (`PARTIALLY_IMPLEMENTED` — P2):** `Memory` lacks `expiresAt` expiration and `"relationship"` category.
6. **Resumable Chat Missions (`MISSING` — P3):** Ad-hoc multi-step chat tasks rely on `Conversation.taskStateJson` without structured resumable `Mission`/`MissionStep` state tracking.
