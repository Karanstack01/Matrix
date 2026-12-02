# MATRIX API Reference

All protected routes require a valid HTTP-only `matrix_session` cookie.

- `GET /api/health` — Database & capability status
- `POST /api/waitlist` — Landing page early-access registration
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `POST /api/chat` — SSE streaming or JSON orchestrator endpoint
- `GET/POST /api/conversations`, `GET/DELETE /api/conversations/:id`
- `GET/POST /api/projects`
- `GET /api/models`, `GET /api/agents`
- `GET/POST /api/providers`, `PATCH /api/providers/:id`, `POST /api/providers/:id/test`
- `GET /api/integrations`, `POST /api/integrations/google/connect`, `GET /api/integrations/google/callback`, `POST /api/integrations/:id/disconnect`
- `GET/POST /api/memory`, `PATCH/DELETE /api/memory/:id`
- `GET/POST /api/files`, `GET/DELETE /api/files/:id`
- `POST /api/documents/export` — Export MD/HTML/CSV/JSON/XLSX/DOCX/PDF
- `POST /api/finance/calculate`, `POST /api/finance/cashflow`, `POST /api/procurement/compare`
- `GET /api/tasks`, `GET /api/tasks/:id`, `GET /api/approvals`, `POST /api/actions/:id/approve`, `POST /api/actions/:id/reject`
- `POST /api/feedback`, `GET /api/usage`, `GET /api/admin/audit`, `GET/PATCH /api/settings/account`
