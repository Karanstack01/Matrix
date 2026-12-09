# MCP Integration Architecture (`Stage 3`)

**Modules:** `src/mcp/client.ts`, `src/mcp/server.ts`  
**API Endpoints:** `/api/integrations/mcp`, `/api/integrations/mcp/[id]`, `/api/integrations/mcp/[id]/sync`, `/api/mcp`  
**Prisma Models:** `McpServer`, `McpServerTool`

---

## 1. MCP Client Capability (`src/mcp/client.ts`)
- **Transport:** Streamable HTTP (`POST` JSON-RPC 2.0 `initialize`, `tools/list`, `tools/call`), supporting both `application/json` and `text/event-stream` SSE responses plus `Mcp-Session-Id` propagation. (`stdio` local process spawning is intentionally omitted on web runtime for host isolation.)
- **Encrypted Auth:** Optional Bearer or custom HTTP header tokens are encrypted at rest via `EncryptedSecret` (AES-256-GCM) and masked with `keyHint` in API responses.
- **SSRF Defense:** Both `endpointUrl` creation/updates and every outbound JSON-RPC call validate URLs through `assertSafeExternalUrl` (`src/tools/web/search.ts`), blocking `localhost`, `0.0.0.0`, `127.0.0.1`, `::1`, `.local`, `.internal`, `.localhost`, `metadata.google.internal`, private IPv4 ranges, link-local, and IPv4-mapped IPv6 addresses.
- **Zero-Trust Discovery & Allowlisting:** Newly discovered tools default to **`allowed: false`** and **`risk: "write"`**. An authenticated workspace owner/member must explicitly allow each tool and choose `"read"` vs `"write"` before `runMatrixOrchestrator` exposes it.
- **Runtime Boundary & Approval Integration:**
  - `write` MCP tools queue a SHA-256 locked, `24h` expiring `Approval` and execute only after confirmation via `approveAndExecuteAction` -> `findPermittedMcpToolByName`.
  - All remote outputs are quarantined inside `wrapUntrustedExternalData` (`src/agents/prompt-loader.ts`) and redacted (`redactString`).
  - Audited via `mcp.server.created`, `mcp.server.synced`, `mcp.tool_policy.updated`, `mcp.tool.called`, and `mcp.server.deleted`.

---

## 2. Authenticated MATRIX MCP Server (`POST /api/mcp`)
- Authenticated with `requireApiAuth(req)` + `assertTenantOwnership` + `60/min` rate limiting + `ToolPermission` checks.
- Exposes safe read-only operations (`readOnlyHint: true`):
  - `matrix_list_crm_leads`
  - `matrix_list_workflow_runs`
  - `matrix_list_jobs`
  - `matrix_search_files`
- Never exposes raw DB queries, shell access, secrets, or OAuth tokens.
