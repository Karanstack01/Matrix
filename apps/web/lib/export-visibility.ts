const EXPLICIT_EXPORT_OR_DOCUMENT_REQUEST_RE =
  /\b(export|download|save as|pdf|docx|word doc|html|markdown|csv|excel|xlsx|spreadsheet|sop|standard operating procedure|proposal|business plan|escalation matrix|scorecard|comparison table|matrix|checklist|template|minutes|agenda|invoice|job description|jd|90-day|playbook|report|format as|convert to|generate a document)\b/i;

const NON_DELIVERABLE_PREFIXES = [
  "### MATRIX Configuration Notice",
  "MATRIX is currently unavailable",
  "MATRIX Quality Gate blocked",
  "Which city, neighborhood, or postal code",
  "I cannot access, search, or reveal another user",
  "I cannot fabricate supplier quotations",
  "Automated financial transfers and direct payment execution are excluded",
];

/**
 * Decides intelligently whether document export controls (MD / HTML / DOCX / PDF)
 * should appear on an assistant message. Avoids cluttering casual greetings,
 * short Q&A, clarifications, or configuration notices, while showing exports for
 * structured deliverables or whenever the user explicitly asks to export/generate one.
 */
export function shouldShowExportOptions(params: {
  assistantContent: string;
  userPrompt?: string;
  agentId?: string | null;
}): boolean {
  const content = params.assistantContent.trim();
  if (!content) return false;

  if (NON_DELIVERABLE_PREFIXES.some((prefix) => content.startsWith(prefix))) {
    return false;
  }

  const userPrompt = (params.userPrompt ?? "").trim();

  // Always show export controls if user explicitly asks to export, download, or produce a formal deliverable
  if (userPrompt && EXPLICIT_EXPORT_OR_DOCUMENT_REQUEST_RE.test(userPrompt)) {
    // Unless assistant only replied with a tiny 1-line refusal/clarification (< 160 chars & no structure)
    if (content.length >= 160 || /^#{1,4}\s+/m.test(content) || /^\|.+\|/m.test(content)) {
      return true;
    }
  }

  // Never clutter short casual replies or brief conversational greetings
  if (content.length < 240 && !/^#{1,4}\s+/m.test(content) && !/^\|.+\|/m.test(content)) {
    return false;
  }

  // GFM table anywhere in output -> clear export value (DOCX/HTML/PDF/MD)
  const hasTable =
    /^\|.+\|\s*$/m.test(content) && /^\|(?:\s*:?-{2,}:?\s*\|)+/m.test(content);
  if (hasTable) return true;

  // Multiple section headings -> multi-section brief/report/analysis
  const headingCount = (content.match(/^#{1,4}\s+\S/gm) ?? []).length;
  if (headingCount >= 2) return true;

  // Single heading paired with substantial structured content or action items
  const listItemCount = (content.match(/^(?:[-*]|\d+\.)\s+\S/gm) ?? []).length;
  if (headingCount >= 1 && (content.length >= 360 || listItemCount >= 3)) {
    return true;
  }

  // Long structured write-up / playbook / technical spec
  if (content.length >= 750 && (listItemCount >= 3 || /```[\s\S]+?```/.test(content))) {
    return true;
  }

  return false;
}
