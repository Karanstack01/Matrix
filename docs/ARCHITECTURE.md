# MATRIX Architecture

MATRIX follows a modular monolith architecture separating UI, API boundary, orchestration, specialist prompts, deterministic calculation engines, permissioned tools, and model provider adapters:

```
apps/web (Next.js App Router UI + REST/SSE API Routes)
  ├── /api/auth/*          -> scrypt + HMAC HTTP-only cookie sessions
  ├── /api/chat            -> SSE streaming orchestrator endpoint
  ├── /api/providers/*     -> Encrypted BYOK secret vault & connection health checks
  ├── /api/integrations/*  -> Google OAuth 2.0 + PKCE + Gmail/Calendar connectors
  ├── /api/finance/*       -> Deterministic math & cash-flow scenarios
  ├── /api/procurement/*   -> Total landed cost & rejection-adjusted normalizer
  ├── /api/files/*         -> Magic-byte validated uploads + chunk indexing
  ├── /api/memory/*        -> User/project scoped memory with secret guard
  ├── /api/documents/export-> Validated MD, HTML, CSV, JSON, XLSX, DOCX, PDF
  └── /api/actions/*       -> Human-in-the-loop approval preview & execution
```

Core runtime layers live in `src/` and prompts in `prompts/`. Every user query enforces strict tenant & user ownership derived strictly from the server-verified session cookie.
