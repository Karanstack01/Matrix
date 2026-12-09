# Approval, Permission & Security Architecture

**Core Modules:** `src/tools/permissions/gateway.ts`, `src/tools/permissions/approvals.ts`, `src/tools/registry/registry.ts`, `src/auth/session.ts`, `src/config/crypto.ts`

---

## 1. Server-Side Tool Execution Boundary (`authorizeAndExecuteTool`)
1. **Hard-Blocked Tools:** `financial_transfer`, `bank_payment`, and `execute_shell` are blocked unconditionally (`POLICY_BLOCKED`).
2. **Strict Schema Validation:** Every tool input is parsed via Zod `inputSchema.safeParse` before execution.
3. **Permission Override & Write Lock:**
   - Read tools default to `allow` (configurable to `ask` or `deny` via `ToolPermission`).
   - Draft / low-risk personal write tools (`task_create`, `task_update`, `reminder_schedule`, `mission_create`, `mission_run`, `gmail_draft`, `crm_interaction_save`) follow `ToolPermission` (`allow` | `ask` | `deny`).
   - External communication & destructive tools (`gmail_send`, `calendar_create`, `calendar_update`, `calendar_cancel`, `drive_delete_file`, `whatsapp_send`, `write` MCP tools) **always enforce `ask`** unless explicitly pre-approved.
4. **Timeout Enforcement:** `runToolWithTimeout` enforces per-tool `timeoutMs` (`30_000ms` default) and logs `TIMEOUT` failures into `ToolExecution`.
5. **OAuth Scope Verification:** Google tools verify granted scopes on the server before execution and raise `OAUTH_EXPIRED` or `MISSING_SCOPE` cleanly when missing.

---

## 2. Approval Integrity, Expiry & Concurrency (`Approval`)
- **Creation (`createPendingApproval`):**
  - Assigns a unique `idempotencyKey`.
  - Computes SHA-256 `payloadSha256` over `payloadJson`.
  - Assigns `expiresAt` (`24 hours` default).
- **Pre-Execution Verification (`inspectApprovalIntegrity` & `approveAndExecuteAction`):**
  - Verifies `expiresAt` has not elapsed; expired approvals flip cleanly to `status: "expired"`, sync any linked `WorkflowRun` or `MissionStep`, record `approval.expired` in `AuditLog`, and return HTTP `410`.
  - Uses `crypto.timingSafeEqual` against `payloadSha256` to reject modified arguments after confirmation (`POLICY_BLOCKED`, `approval.tampered`).
  - Claims approvals atomically (`updateMany` where `status in ["pending", "failed"]`) to prevent double execution on concurrent requests (`409` conflict for loser).

---

## 3. Data Protection, SSRF & Prompt-Injection Controls
- **Tenant Isolation:** Every route and service calls `requireApiAuth` + `assertTenantOwnership` (`tenantId` + `userId`).
- **Encryption at Rest:** API keys, OAuth tokens, webhook tokens, and MCP auth credentials use AES-256-GCM (`EncryptedSecret`, `OAuthCredential`); plaintext secrets are never returned in API responses or logs (`redactString`).
- **SSRF Guard (`assertSafeExternalUrl`):** Blocks non-HTTP(S) schemes, `localhost`, `0.0.0.0`, `127.0.0.1`, `::1`, `.local`, `.internal`, `.localhost`, `metadata.google.internal`, RFC-1918 private subnets, link-local `169.254.*`, and `::ffff:` IPv4-mapped addresses for web fetch and MCP endpoints.
- **Prompt Injection Quarantine:** External email, calendar, drive, web, and MCP outputs are wrapped in `<untrusted_external_data trust="untrusted">` via `wrapUntrustedExternalData`.
