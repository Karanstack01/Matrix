# MATRIX Security & Threat Model

## Mandatory Controls Implemented
1. **Server-side credential custody:** Provider API keys and Google OAuth tokens are encrypted using `AES-256-GCM` (`src/config/crypto.ts`) and never returned in GET responses or frontend bundles.
2. **Tenant isolation:** All DB records (`Conversation`, `Message`, `Project`, `FileRecord`, `Memory`, `Approval`, `ModelProvider`, `Integration`) are scoped by `tenantId` and `userId` and enforced via `assertTenantOwnership()`.
3. **Prompt-injection quarantine:** Retrieved email bodies, web excerpts, and file chunks are wrapped in `<untrusted_external_data trust="untrusted">` boundaries (`src/agents/prompt-loader.ts`) and cannot authorize write actions.
4. **Human approval gate:** External mutations (`gmail_send`, `calendar_create`) create `Approval` preview rows with idempotency keys and reject unconfirmed execution.
5. **SSRF & CSV/Log safety:** `web_fetch` blocks localhost and private IPv4/IPv6 ranges; CSV exports neutralize leading formula characters; structured logs redact API keys and bearer/OAuth tokens automatically.
