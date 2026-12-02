import type { IntentClassification } from "./intent-classifier";

export interface FormatOptions {
  intent: IntentClassification;
  rawText: string;
  citations: Array<{
    title: string;
    sourceType: string;
    url?: string;
    date?: string;
  }>;
  pendingApprovals: Array<{
    id: string;
    previewTitle: string;
    previewSummary: string;
  }>;
  disclosures: string[];
}

/**
 * Enforces conditional output formatting rules:
 * - Simple/casual queries remain concise and natural (never forced into heavy 5-part executive scaffolding).
 * - Appends verified source citations, pending approval callouts, and honest missing-config disclosures cleanly.
 */
export function formatFinalAssistantResponse(opts: FormatOptions): string {
  const parts: string[] = [opts.rawText.trim()];

  if (opts.disclosures.length > 0) {
    parts.push(
      [
        "---",
        "### Verification & Coverage Notes",
        ...opts.disclosures.map((d) => `- ${d}`),
      ].join("\n"),
    );
  }

  if (opts.pendingApprovals.length > 0) {
    parts.push(
      [
        "---",
        "### Confirmation Required Before Execution",
        ...opts.pendingApprovals.map(
          (a) =>
            `- **${a.previewTitle}** — ${a.previewSummary} *(Awaiting explicit Approve / Reject confirmation — ID: \`${a.id}\`)*`,
        ),
      ].join("\n"),
    );
  }

  if (opts.citations.length > 0) {
    parts.push(
      [
        "---",
        "### Sources",
        ...opts.citations.map((c, idx) => {
          const dateSuffix = c.date ? ` *(date: ${c.date})*` : "";
          return c.url
            ? `${idx + 1}. [${c.title}](${c.url})${dateSuffix}`
            : `${idx + 1}. **${c.title}** (${c.sourceType})${dateSuffix}`;
        }),
      ].join("\n"),
    );
  }

  return parts.join("\n\n");
}
