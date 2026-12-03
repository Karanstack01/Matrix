# MATRIX — Complete AI Operating System

MATRIX is a modular, multi-model, tool-using personal and business AI operating system combining the MATRIX visual brand system with full-stack server-side orchestration, encrypted provider adapters, specialist workflows, deterministic financial and procurement engines, scoped memory, quality auditing, and contextual follow-ups.

> **Important Note on Original Concept:** The original landing-page concept folder in `Landing page/` has been preserved intact. The unified full-stack application resides in `src/`, `prompts/`, `prisma/`, `apps/web/`, `tests/`, and `scripts/`.

## Key Capabilities

1. **Multi-Model Gateway & Failover (`src/model-gateway/`)**
   - Unified `ModelAdapter` contract with real implementations for **OpenAI**, **Google Gemini**, **Anthropic Claude**, **Groq**, **Mistral**, **DeepSeek**, and **Custom OpenAI-Compatible** endpoints, plus an explicit `[SIMULATED LOCAL ADAPTER]` (`MATRIX_ALLOW_MOCK_PROVIDER=true`) for testing.
   - Capability-first task routing (`text`, `vision`, `tool_calling`, `json_mode`, `streaming`, `embeddings`, `audio_input`).
   - Bounded exponential backoff, `Retry-After` handling, non-retryable auth errors, and non-idempotent safety guards.
2. **Structured & Versioned Prompt Library (`prompts/`)**
   - Master system instructions, prompt-injection quarantine rules, 12 specialist agent prompts, intent classifier, bounded planner, SOP/document generators, quality auditor, JSON repair, and contextual follow-up recommender.
3. **Orchestrator & 12 Specialist Agents (`src/orchestrator/`, `src/agents/`)**
   - General, Research & Competitor Intelligence, Gmail, Calendar, Finance, Procurement, HR, Sales, Marketing, Operations/SOP, IT/Coding, and Customer Support.
   - Adaptive formatting: concise replies for casual queries; 5-part executive deliverables for complex requests; explicit checklists when inputs are missing.
4. **Deterministic Engines & Multi-Format Exports (`src/finance/`, `src/procurement/`, `src/documents/`)**
   - Finance metrics (gross/operating/net margins, break-even revenue, current ratio, DSO, DPO, inventory days, cash conversion cycle) + multi-period reconciled cash-flow forecasts & sensitivity scenarios.
   - Procurement total landed cost & effective accepted-unit cost normalizer.
   - Export to validated `.md`, `.html`, `.csv` (formula-injection protected), `.json`, `.xlsx`, `.docx`, and `.pdf`.
5. **Multi-Tenant Google Workspace, CRM, Governance & Security (`src/tools/`, `src/auth/`, `src/memory/`)**
   - Multi-tenant Google OAuth 2.0 (Authorization Code + PKCE S256 + offline refresh), central backend credentials, AES-256-GCM token custody, live scope verification, and per-service status dashboard (`/workspace/integrations`).
   - Full Gmail (`gmail.modify` labels, read/unread, thread AI summary & unsent drafting), CRM customer follow-up tracking (`/api/tools/crm`), Google Calendar (`calendar.calendarlist.readonly` + `calendar.events` multi-calendar search, conflict detection, attendees, reminders, approval-gated create/reschedule/cancel), and Google Drive (`drive.file` upload, create, read/summarize, edit, approval-gated delete).
   - Background Google Workspace sync (`/api/integrations/google/sync`) and tracked automation workflows (`/api/tasks`, `/workspace/tasks`) with explicit confirmation gates (`gmail_send`, `calendar_create`, `calendar_update`, `calendar_cancel`, `drive_delete_file`).
   - Private file uploads with magic-byte checks, text extraction, and chunk retrieval, plus synchronized SQLite (`prisma/schema.prisma`) and PostgreSQL (`prisma/schema.postgres.prisma`) schemas.

## Quick Local Setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL="file:./dev.db"` (leave external API keys blank until ready, or set `MATRIX_ALLOW_MOCK_PROVIDER=true` only for local offline simulation).
2. Install dependencies and initialize SQLite schema:
   ```sh
   npm install
   npm run db:generate
   npx prisma db push --schema=prisma/schema.prisma
   npm run db:seed
   ```
3. Run verification suites:
   ```sh
   npm run check-env
   npm run typecheck
   npm run lint
   npm run test
   npm run evals
   npm run build
   ```
4. Launch the app:
   ```sh
   npm run dev
   ```
   Open `http://localhost:3000` (Landing Page) or `http://localhost:3000/workspace` (MATRIX Operating System). Seeded dev account: `alex@matrix.local` / `MatrixDemo!2026`.
