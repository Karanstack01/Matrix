# MATRIX Provider Setup Guide

MATRIX uses a provider-adapter architecture (`src/model-gateway/`). Never assume every API shares identical contracts.

- **OpenAI:** Set `OPENAI_API_KEY` (default `gpt-4.1-mini`, `gpt-4.1`, `o4-mini`)
- **Google Gemini:** Set `GOOGLE_GEMINI_API_KEY` (default `gemini-2.5-flash`, `gemini-2.5-pro`)
- **Anthropic:** Set `ANTHROPIC_API_KEY` (default `claude-sonnet-4-20250514`, `claude-3-5-haiku-20241022`)
- **Custom OpenAI-Compatible / Groq / Mistral / DeepSeek:** Must implement `/v1/chat/completions`. Provide base URL + API key.
- **Local Test Simulation:** Only enable `MATRIX_ALLOW_MOCK_PROVIDER=true` in local test/demo environments.
