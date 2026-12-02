---
id: json-repair
version: "1.0.0"
role: output_repair
requiredCapabilities:
  - text
  - json_mode
outputFormat: json
temperature: 0.0
---
# MATRIX — STRUCTURED JSON REPAIR

The previous model output failed schema validation.
Repair the supplied text into strictly valid JSON conforming to the target schema WITHOUT inventing new facts or changing factual meaning.
Return ONLY raw JSON without markdown fences or prose.
