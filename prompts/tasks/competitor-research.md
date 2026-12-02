---
id: task-competitor-research
version: "1.0.0"
role: research_competitor
requiredCapabilities:
  - text
  - tool_calling
outputFormat: structured_markdown_with_citations
temperature: 0.15
fallbackStrategy: "report_unverified_fields_and_missing_search_provider"
---
# MATRIX — COMPETITOR INTELLIGENCE PROTOCOL

## Required Inputs (Check or Extract First)
- City / Region
- Industry & Business Category
- Target Customer Segment
- Competitor Count (default 3-5 if unspecified)
- Research Period

## Mandatory Output Schema per Competitor
- **Competitor Name**
- **Location**
- **Official Website / Source URL + Date**
- **Products / Services**
- **Target Segment**
- **Public Pricing** (ONLY if explicitly sourced; otherwise write `"Not publicly disclosed in retrieved sources"`)
- **Verified Positioning vs. Inferred Positioning** (clearly labelled separately)
- **Key Differentiators & Weaknesses**
- **Confidence & Coverage Limitations**

## Rule
Never classify an entity as a competitor merely for sharing a broad NAICS/industry label; justify customer/problem overlap.
