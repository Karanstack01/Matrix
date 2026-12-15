import { formatMarkdownForWhatsApp } from "../tools/whatsapp/web-policy";
import type { IntentClassification } from "./intent-classifier";

export interface FormatOptions {
  intent: IntentClassification;
  rawText: string;
  channel?: "web" | "whatsapp";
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

function inferIanaTimeZone(isoString: string | undefined, providedTz?: string): string {
  const tz = providedTz?.trim();
  if (tz && tz.toUpperCase() !== "UTC" && tz !== "Z") {
    try {
      Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    } catch {
      // fall through
    }
  }
  if (isoString && /\+05:30$/.test(isoString.trim())) {
    return "Asia/Kolkata";
  }
  if (tz && tz.toUpperCase() === "UTC") {
    return "UTC";
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

/**
 * Converts ISO timestamps into clean, human-readable local dates & 12-hour times
 * (e.g. "Tue, 15 Dec 2026, 12:30 PM – 1:00 PM IST") instead of leaking raw ISO or wrong "(UTC)".
 */
export function formatHumanDateTimeRange(
  startIso?: string,
  endIso?: string,
  timeZone?: string,
): string {
  if (!startIso) return "";
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return startIso;

  const tz = inferIanaTimeZone(startIso, timeZone);
  const dateFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timeFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });

  const startDateStr = dateFmt.format(start);
  const startTimeWithTz = timeFmt.format(start);
  const startTimeOnly = startTimeWithTz.replace(/\s+[A-Z]{2,5}(?:[+-]\d+(?::\d+)?)?$/, "");
  const tzLabel =
    tz === "Asia/Kolkata"
      ? "IST"
      : startTimeWithTz.match(/\b([A-Z]{2,5}(?:[+-]\d+(?::\d+)?)?)$/)?.[1] || tz;

  if (!endIso) {
    return `${startDateStr}, ${startTimeOnly} (${tzLabel})`;
  }
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) {
    return `${startDateStr}, ${startTimeOnly} (${tzLabel})`;
  }

  const endDateStr = dateFmt.format(end);
  const endTimeOnly = timeFmt
    .format(end)
    .replace(/\s+[A-Z]{2,5}(?:[+-]\d+(?::\d+)?)?$/, "");

  if (startDateStr === endDateStr) {
    return `${startDateStr}, ${startTimeOnly} – ${endTimeOnly} (${tzLabel})`;
  }
  return `${startDateStr}, ${startTimeOnly} to ${endDateStr}, ${endTimeOnly} (${tzLabel})`;
}

/**
 * Strips accidental backend artifacts from user-facing replies:
 * - Internal database IDs / parenthetical `(ID: cmx...)`
 * - Placeholder template brackets `[Insert Name]`, `[Date]`, `[Approval Required]` (preserving Markdown links `[title](https://...)`!)
 * - Raw ISO timestamps tagged misleadingly when human dates belong there
 */
export function sanitizePublicResponseText(raw: string): string {
  let out = raw.trim();

  // Remove internal parenthetical CUID / technical ID disclosures
  out = out.replace(
    /\s*\((?:ID|id|Approval ID|Thread ID|Event ID|File ID|Message ID|Request ID|Chat JID)\s*:\s*`?[A-Za-z0-9_@.:-]{6,}`?\)/g,
    "",
  );
  out = out.replace(
    /\b(?:Approval ID|Thread ID|Event ID|File ID|Request ID|Tool Name)\s*:\s*`?[A-Za-z0-9_.-]{8,}`?/gi,
    "",
  );

  // Strip leaked [Approval Required] markers or placeholder brackets `[Name]`, `[Phone Number]`
  // Negative lookahead `(?!\()` preserves valid Markdown links `[label](https://...)`.
  out = out.replace(/\[Approval Required\]\s*/gi, "");
  out = out.replace(
    /\[(?:Insert\s+)?(?:Your|User|Recipient|Contact|Client|Person|Phone|Mobile|Number|Email|Name|Title|Subject|Date|Time|Link|URL|Meeting Link|Agenda|Details|Placeholder|TBD|N\/A|Variable)[^\]]{0,40}\](?!\()/gi,
    "the requested details",
  );

  // Clean up duplicate trailing confirmation headings emitted by models when structured confirmations follow
  out = out.replace(/\n{3,}/g, "\n\n").trim();
  return out;
}

/**
 * Formats assistant output cleanly for the destination channel (`web` detailed vs `whatsapp` concise).
 * Never exposes internal database IDs, API keys, variable placeholders, or wrong "(UTC)" labels.
 */
export function formatFinalAssistantResponse(opts: FormatOptions): string {
  const channel = opts.channel ?? "web";
  const cleanedRaw = sanitizePublicResponseText(opts.rawText);
  const parts: string[] = [
    channel === "whatsapp" ? formatMarkdownForWhatsApp(cleanedRaw) : cleanedRaw,
  ];

  if (opts.disclosures.length > 0) {
    if (channel === "whatsapp") {
      parts.push(
        `*Note:*\n${opts.disclosures.map((d) => `• ${sanitizePublicResponseText(d)}`).join("\n")}`,
      );
    } else {
      parts.push(
        [
          "---",
          "### Verification & Coverage Notes",
          ...opts.disclosures.map((d) => `- ${sanitizePublicResponseText(d)}`),
        ].join("\n"),
      );
    }
  }

  if (opts.pendingApprovals.length > 0) {
    if (channel === "whatsapp") {
      const multi = opts.pendingApprovals.length > 1;
      parts.push(
        [
          "*Confirm Action*",
          ...opts.pendingApprovals.map((a, idx) =>
            multi
              ? `${idx + 1}. *${a.previewTitle}* — ${a.previewSummary}`
              : `• *${a.previewTitle}* (${a.previewSummary})`,
          ),
          multi
            ? "Reply *YES 1* / *YES 2* (or *YES* for latest) to confirm, or *NO* to cancel."
            : "Reply *YES* to confirm or *NO* to cancel.",
        ].join("\n"),
      );
    } else {
      parts.push(
        [
          "---",
          "### Confirmation Required Before Execution",
          ...opts.pendingApprovals.map(
            (a) =>
              `- **${a.previewTitle}** — ${a.previewSummary} *(Awaiting your confirmation)*`,
          ),
        ].join("\n"),
      );
    }
  }

  if (opts.citations.length > 0) {
    if (channel === "whatsapp") {
      const topCites = opts.citations.slice(0, 4);
      parts.push(
        [
          "*Sources*",
          ...topCites.map((c, idx) =>
            c.url
              ? `${idx + 1}. ${c.title}: ${c.url}`
              : `${idx + 1}. ${c.title}`,
          ),
        ].join("\n"),
      );
    } else {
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
  }

  return parts.filter(Boolean).join("\n\n");
}
