# MATRIX Provider, OAuth & Deployment Setup

## 1. Model Providers (`docs/PROVIDER_SETUP.md`)
Configure via environment variables (`.env`) or inside **Settings -> Providers**:
- **OpenAI:** `OPENAI_API_KEY`, default `gpt-4.1-mini` or `gpt-4.1`
- **Google Gemini:** `GOOGLE_GEMINI_API_KEY`, default `gemini-2.5-flash` or `gemini-2.5-pro`
- **Anthropic:** `ANTHROPIC_API_KEY`, default `claude-sonnet-4-20250514`
- **Groq / Mistral / DeepSeek / Custom OpenAI-Compatible:** requires matching `/v1/chat/completions` contract (`CUSTOM_LLM_BASE_URL` + `CUSTOM_LLM_API_KEY`)

## 2. Google OAuth (`docs/OAUTH_SETUP.md`)
1. Create a Google Cloud Project and configure the OAuth consent screen.
2. Enable **Gmail API** and **Google Calendar API**.
3. Create Web Application OAuth credentials with redirect URI:
   `http://localhost:3000/api/integrations/google/callback` (and production HTTPS callback).
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and least-privilege `GOOGLE_OAUTH_SCOPES`.

## 3. Production Deployment (`docs/DEPLOYMENT.md`)
1. Provision PostgreSQL with `pgvector` (`docker-compose.yml` provided as baseline) and switch to `prisma/schema.postgres.prisma`.
2. Set strong 32+ char `AUTH_SECRET` and `ENCRYPTION_KEY` in your secret manager.
3. Run `npx prisma migrate deploy --schema=prisma/schema.postgres.prisma`.
4. Build and start: `npm run build && npm run start` behind TLS reverse proxy.
5. Verify `/api/health` and run smoke tests before routing production traffic.
