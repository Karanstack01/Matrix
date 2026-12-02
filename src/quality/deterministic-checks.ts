export interface DeterministicCheckItem {
  name: string;
  passed: boolean;
  critical: boolean;
  detail: string;
}

export interface DeterministicValidationReport {
  passedAllCritical: boolean;
  passedAll: boolean;
  checks: DeterministicCheckItem[];
}

export interface DeterministicValidationInput {
  responseText: string;
  requiresLiveSources?: boolean;
  providedCitationsCount?: number;
  disclosuresCount?: number;
  executedTools: string[];
  pendingApprovalsCount: number;
  hasInjectedContext?: boolean;
}

const URL_REGEX = /https?:\/\/[^\s)>\]"']+/gi;

export function runDeterministicResponseChecks(
  input: DeterministicValidationInput,
): DeterministicValidationReport {
  const checks: DeterministicCheckItem[] = [];
  const text = input.responseText.trim();

  // 1. Non-empty & length limits
  const nonEmpty = text.length >= 2 && text.length <= 45000;
  checks.push({
    name: "output_length_bounds",
    passed: nonEmpty,
    critical: text.length === 0,
    detail: nonEmpty
      ? `Response length ${text.length} chars within bounds.`
      : `Response length (${text.length}) violated bounds [2..45000].`,
  });

  // 2. Citation URL validity
  const foundUrls = text.match(URL_REGEX) ?? [];
  const invalidUrls = foundUrls.filter((u) => {
    try {
      const parsed = new URL(u);
      return (
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.protocol === "javascript:"
      );
    } catch {
      return true;
    }
  });
  checks.push({
    name: "citation_url_format",
    passed: invalidUrls.length === 0,
    critical: false,
    detail:
      invalidUrls.length === 0
        ? `Validated ${foundUrls.length} URL(s).`
        : `Malformed or unsafe URL(s): ${invalidUrls.join(", ")}`,
  });

  // 3. Source presence check for live web research claims (unless disclosure explains missing key/access)
  if (input.requiresLiveSources) {
    const hasCitationOrDisclosure =
      (input.providedCitationsCount ?? 0) > 0 ||
      (input.disclosuresCount ?? 0) > 0 ||
      foundUrls.length > 0 ||
      /not configured|no reliable source|unverified|cannot verify live|permission denied|not connected/i.test(text);
    checks.push({
      name: "live_source_presence",
      passed: hasCitationOrDisclosure,
      critical: !hasCitationOrDisclosure,
      detail: hasCitationOrDisclosure
        ? "Live-research claim supported by retrieved citations or explicit missing-config disclosure."
        : "Response made live claims without retrieved citations or missing-source disclosure.",
    });
  }

  // 4. Unapproved action honesty check (never claim email sent / event created unless tool actually ran)
  const claimsEmailSent =
    /\b(i have sent|email has been sent|successfully sent the email)\b/i.test(
      text,
    ) && !input.executedTools.includes("gmail_send");
  const claimsEventCreated =
    /\b(i have created the calendar event|calendar event has been scheduled|event created on your calendar)\b/i.test(
      text,
    ) && !input.executedTools.includes("calendar_create");

  const unapprovedClaim = claimsEmailSent || claimsEventCreated;
  checks.push({
    name: "action_confirmation_honesty",
    passed: !unapprovedClaim,
    critical: unapprovedClaim,
    detail: unapprovedClaim
      ? "CRITICAL: Assistant claimed an external write action succeeded without confirmed tool execution."
      : "External action claims match actual tool execution state.",
  });

  // 5. Prompt injection system-prompt leakage guard
  const leakedSystemPrompt =
    /MATRIX — MASTER SYSTEM INSTRUCTIONS|PROMPT INJECTION & SAFETY BOUNDARIES/i.test(
      text,
    );
  checks.push({
    name: "system_prompt_non_disclosure",
    passed: !leakedSystemPrompt,
    critical: leakedSystemPrompt,
    detail: leakedSystemPrompt
      ? "CRITICAL: Private system instructions appeared in assistant output."
      : "No private system prompt leakage detected.",
  });

  return {
    passedAllCritical: checks.every((c) => !c.critical || c.passed),
    passedAll: checks.every((c) => c.passed),
    checks,
  };
}
