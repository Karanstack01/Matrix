export type DocumentType =
  | "sop"
  | "policy"
  | "process_workflow"
  | "project_proposal"
  | "business_plan"
  | "meeting_minutes"
  | "management_report"
  | "hr_template"
  | "job_description"
  | "interview_scorecard"
  | "onboarding_checklist"
  | "procurement_scorecard"
  | "cash_flow_forecast"
  | "kpi_dashboard_spec"
  | "risk_register"
  | "business_case"
  | "email_draft";

export interface DocumentBuildInput {
  type: DocumentType;
  title: string;
  organization?: string;
  department?: string;
  owner?: string;
  objective: string;
  scope?: string;
  customSections?: Array<{ heading: string; content: string }>;
  tables?: Array<{
    title: string;
    headers: string[];
    rows: string[][];
  }>;
  assumptions?: string[];
  approvalsRequired?: string[];
}

export function buildStructuredMarkdownDocument(input: DocumentBuildInput): string {
  const org = input.organization || "[CONFIRM ORGANIZATION NAME]";
  const dept = input.department || "[CONFIRM DEPARTMENT]";
  const owner = input.owner || "[ASSIGN PROCESS OWNER]";
  const today = new Date().toISOString().slice(0, 10);

  if (input.type === "sop") {
    const sections: Array<[string, string]> = [
      [
        "1. Document Control & Revision History",
        `| Field | Value |\n|---|---|\n| Title | ${input.title} |\n| Organization | ${org} |\n| Department | ${dept} |\n| Process Owner | ${owner} |\n| Version | 1.0 (Draft for Approval) |\n| Effective Date | ${today} |`,
      ],
      ["2. Purpose", input.objective],
      [
        "3. Scope",
        input.scope ||
          `Applies to ${dept} teams at ${org}. Company-specific exceptions require Process Owner sign-off.`,
      ],
      [
        "4. Definitions",
        "- **SLA**: Service Level Agreement.\n- **Escalation Owner**: Designated lead accountable for resolving exceptions.",
      ],
      [
        "5. Roles & Responsibilities",
        `| Role | Accountability |\n|---|---|\n| Process Owner (${owner}) | Policy approval, KPI review, exception sign-off |\n| Execution Lead | Day-to-day execution and evidence logging |\n| QA / Reviewer | Compliance check and audit sampling |`,
      ],
      [
        "6. Prerequisites & Required Inputs",
        "- Validated request/order details\n- Authorized system access\n- Baseline threshold configuration `[CONFIRM THRESHOLDS]`",
      ],
      [
        "7. Detailed Procedure",
        "1. Receive and log request with unique tracking ID.\n2. Validate mandatory fields and authority limits.\n3. Execute core operational steps according to SLA.\n4. Verify output quality before sign-off.\n5. Archive supporting records.",
      ],
      [
        "8. Decision Points & Exceptions",
        "- If mandatory inputs are incomplete -> Pause and return checklist to requester.\n- If threshold exceeds standard approval -> Route to Escalation Matrix.",
      ],
      [
        "9. Escalation Matrix",
        `| Severity | Response SLA | Escalation Target |\n|---|---|---|\n| Sev-1 (Critical) | 15 mins [CONFIRM] | Department Head |\n| Sev-2 (High) | 2 hours [CONFIRM] | Operations Lead |\n| Sev-3 (Normal) | 1 business day [CONFIRM] | Team Supervisor |`,
      ],
      [
        "10. Quality & Compliance Controls",
        "- Mandatory peer/supervisor check for high-risk exceptions.\n- `[VERIFY WITH LEGAL/COMPLIANCE]` for applicable statutory rules.",
      ],
      [
        "11. Records & Evidence",
        "- Retain timestamped audit logs, approvals, and inspection records per company retention policy.",
      ],
      [
        "12. KPIs & Measurement Formulas",
        "- **On-Time Completion %** = `(Tasks Completed Within SLA / Total Tasks) * 100`\n- **Defect / Rejection Rate %** = `(Rejected Items / Total Inspected) * 100`",
      ],
      [
        "13. Training & Communication",
        "- Mandatory onboarding briefing for new staff; refresher whenever procedure is revised.",
      ],
      [
        "14. Risks & Controls",
        "- **Risk**: Unapproved bypasses. **Control**: System permission gate and monthly audit sampling.",
      ],
      [
        "15. Appendices / Templates",
        "- Operational sign-off checklist and exception request form.",
      ],
      [
        "16. Approval Fields",
        `| Role | Name | Signature / Date |\n|---|---|---|\n| Prepared By | ${owner} | Pending |\n| Reviewed By | [DEPARTMENT LEAD] | Pending |\n| Approved By | [EXECUTIVE SPONSOR] | Pending |`,
      ],
    ];

    const customPart = (input.customSections ?? [])
      .map((s) => `## ${s.heading}\n\n${s.content}`)
      .join("\n\n");

    const tablePart = (input.tables ?? [])
      .map((t) => formatMarkdownTable(t.title, t.headers, t.rows))
      .join("\n\n");

    return [
      `# ${input.title}`,
      "",
      ...sections.flatMap(([h, body]) => [`## ${h}`, "", body, ""]),
      customPart,
      tablePart,
    ]
      .filter(Boolean)
      .join("\n");
  }

  const blocks: string[] = [
    `# ${input.title}`,
    "",
    `- **Document Type:** ${input.type.replace(/_/g, " ").toUpperCase()}`,
    `- **Organization:** ${org}`,
    `- **Owner:** ${owner}`,
    `- **Generated:** ${today}`,
    "",
    `## Objective`,
    "",
    input.objective,
    "",
  ];

  if (input.scope) {
    blocks.push(`## Scope`, "", input.scope, "");
  }

  for (const sec of input.customSections ?? []) {
    blocks.push(`## ${sec.heading}`, "", sec.content, "");
  }

  for (const table of input.tables ?? []) {
    blocks.push(formatMarkdownTable(table.title, table.headers, table.rows), "");
  }

  if (input.assumptions && input.assumptions.length > 0) {
    blocks.push(
      `## Assumptions & Unverified Placeholders`,
      "",
      ...input.assumptions.map((a) => `- ${a}`),
      "",
    );
  }

  if (input.approvalsRequired && input.approvalsRequired.length > 0) {
    blocks.push(
      `## Required Approvals`,
      "",
      ...input.approvalsRequired.map((a) => `- [ ] ${a}`),
      "",
    );
  }

  return blocks.join("\n");
}

function formatMarkdownTable(
  title: string,
  headers: string[],
  rows: string[][],
): string {
  const safeHeaders = headers.map((h) => h.replace(/\|/g, "\\|"));
  const divider = safeHeaders.map(() => "---");
  const lines = [
    `### ${title}`,
    "",
    `| ${safeHeaders.join(" | ")} |`,
    `| ${divider.join(" | ")} |`,
    ...rows.map(
      (r) =>
        `| ${safeHeaders.map((_, idx) => (r[idx] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`,
    ),
  ];
  return lines.join("\n");
}
