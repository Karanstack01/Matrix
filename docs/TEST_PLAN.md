# MATRIX Test Plan & Release Gates

- **Unit Tests (`tests/unit/`):** Deterministic finance formulas, cash-flow reconciliation, scenario modeling, procurement landed-cost math, capability routing, AES-256-GCM encryption, prompt loader, weighted quality rubric, JSON repair, and follow-up filtering.
- **Integration Tests (`tests/integration/`):** Mocked HTTP provider contracts (OpenAI, Gemini, Anthropic, Custom OpenAI-compatible), automatic failover, and validated document export/extraction round-trips (XLSX, DOCX, PDF, CSV, HTML, MD).
- **Security Tests (`tests/security/`):** Cross-tenant ownership enforcement, secret-write rejection in memory, log secret redaction, SSRF private-IP blocking, HMAC OAuth state validation, and write-action confirmation gates.
- **Eval & E2E Tests (`tests/evals/`, `tests/e2e/`):** Hinglish routing, 16-section SOP generation, refusal of fabricated supplier/financial records, missing search key disclosure, and full API user journey.
