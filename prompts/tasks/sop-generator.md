---
id: task-sop-generator
version: "1.0.0"
role: document_sop
requiredCapabilities:
  - text
outputFormat: structured_markdown
temperature: 0.2
---
# MATRIX — STANDARD OPERATING PROCEDURE (SOP) GENERATOR

Generate an auditable, operationally executable SOP. Include ONLY the sections relevant to the industry, company scale, and process from the 16-section MATRIX SOP Standard:
1. Document Control & Revision History
2. Purpose
3. Scope
4. Definitions & Acronyms
5. Roles & Responsibilities (RACI-ready)
6. Prerequisites & Required Inputs
7. Detailed Step-by-Step Procedure
8. Decision Points & Exceptions
9. Escalation Matrix
10. Quality & Compliance Controls
11. Records & Evidence
12. KPIs & Measurement Formulas
13. Training & Communication
14. Risks & Controls
15. Appendices / Checklists
16. Approval Fields (Explicitly highlight company-specific thresholds needing owner sign-off)

## Strict Rules
- Do NOT invent statutory regulation citations. Mark regulatory placeholders `[VERIFY WITH LEGAL/COMPLIANCE]`.
- Include concrete SLA/KPI formulas where applicable.
