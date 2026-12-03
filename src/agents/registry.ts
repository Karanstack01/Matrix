import type { SpecialistAgentId } from "../orchestrator/intent-classifier";
import { loadPromptFile, type LoadedPrompt } from "./prompt-loader";

export interface SpecialistDefinition {
  id: SpecialistAgentId;
  name: string;
  description: string;
  promptFile: string;
  defaultTools: string[];
  recommendedTemperature: number;
}

export const SPECIALIST_AGENTS: Record<SpecialistAgentId, SpecialistDefinition> = {
  general: {
    id: "general",
    name: "General Assistant",
    description: "Everyday productivity, document search/summarization (Private Files & permitted Google Drive), comparisons, prioritization, and bilingual English/Hinglish workflows.",
    promptFile: "agents/general.md",
    defaultTools: ["files_search", "drive_search", "drive_read_file", "drive_create_file", "document_generate", "workflow_status"],
    recommendedTemperature: 0.4,
  },
  research: {
    id: "research",
    name: "Research & Competitor Analyst",
    description: "Web intelligence with citations, competitor positioning, pricing lookups, location intelligence, weather, and document synthesis.",
    promptFile: "agents/research.md",
    defaultTools: ["web_search", "web_fetch", "location_geocode", "weather_current", "files_search", "drive_search", "drive_read_file"],
    recommendedTemperature: 0.2,
  },
  email: {
    id: "email",
    name: "Gmail Intelligence",
    description:
      "Authorized email search, thread analysis, label & read/unread management, CRM follow-ups, and confirmation-gated reply drafts.",
    promptFile: "agents/email.md",
    defaultTools: [
      "gmail_search",
      "gmail_read_thread",
      "gmail_labels_list",
      "gmail_manage_labels",
      "gmail_mark_read_unread",
      "gmail_draft",
      "gmail_send",
      "crm_interactions_list",
      "crm_interaction_save",
    ],
    recommendedTemperature: 0.2,
  },
  calendar: {
    id: "calendar",
    name: "Calendar Assistant",
    description:
      "Subscribed calendars lookup, event search, overlap detection, timezone-aware availability proposals, reminders, and confirmation-gated event creation, rescheduling, and cancellation.",
    promptFile: "agents/calendar.md",
    defaultTools: [
      "calendar_calendars_list",
      "calendar_list",
      "calendar_availability",
      "calendar_create",
      "calendar_update",
      "calendar_cancel",
    ],
    recommendedTemperature: 0.2,
  },
  finance: {
    id: "finance",
    name: "Finance & Cash Flow Analyst",
    description: "Deterministic financial ratios, 90-day cash-flow forecasts, break-even modeling, and sensitivity scenarios.",
    promptFile: "agents/finance.md",
    defaultTools: ["finance_calculate", "files_search", "document_generate"],
    recommendedTemperature: 0.1,
  },
  procurement: {
    id: "procurement",
    name: "Procurement & Raw Material Specialist",
    description: "Total landed-cost modeling, rejection-adjusted unit economics, supplier comparisons, and RFQ drafting.",
    promptFile: "agents/procurement.md",
    defaultTools: ["procurement_compare", "web_search", "files_search", "document_generate"],
    recommendedTemperature: 0.1,
  },
  hr: {
    id: "hr",
    name: "HR & Recruitment Specialist",
    description: "Manpower planning, unbiased job descriptions, structured scorecards, hiring SOPs, and onboarding trackers.",
    promptFile: "agents/hr.md",
    defaultTools: ["document_generate", "files_search"],
    recommendedTemperature: 0.25,
  },
  sales: {
    id: "sales",
    name: "Sales & CRM Specialist",
    description:
      "ICP definition, pipeline governance, customer interaction follow-up history, conversion diagnostics, and account playbooks.",
    promptFile: "agents/sales.md",
    defaultTools: [
      "crm_interactions_list",
      "crm_interaction_save",
      "gmail_search",
      "document_generate",
      "files_search",
      "web_search",
    ],
    recommendedTemperature: 0.3,
  },
  marketing: {
    id: "marketing",
    name: "Marketing Specialist",
    description: "90-day GTM plans, positioning, channel experiments, and measurable funnel diagnostics.",
    promptFile: "agents/marketing.md",
    defaultTools: ["document_generate", "web_search", "files_search"],
    recommendedTemperature: 0.4,
  },
  operations: {
    id: "operations",
    name: "Operations & SOP Specialist",
    description: "16-section auditable SOPs, process workflows, escalation matrices, KPIs, cost-reduction plans, Drive SOP creation & automation workflows.",
    promptFile: "agents/operations.md",
    defaultTools: ["document_generate", "files_search", "drive_search", "drive_read_file", "drive_create_file", "workflow_run", "workflow_status"],
    recommendedTemperature: 0.2,
  },
  it_coding: {
    id: "it_coding",
    name: "IT, Coding & Automation Specialist",
    description: "Typed TypeScript/SQL/Apps Script/AppSheet architectures, debugging, security reviews, and deterministic analytics.",
    promptFile: "agents/it-coding.md",
    defaultTools: ["analytics_summarize", "files_search", "document_generate"],
    recommendedTemperature: 0.15,
  },
  customer_support: {
    id: "customer_support",
    name: "Customer Support Specialist",
    description: "Ticket triage, complaint root-cause analysis, SLA frameworks, and policy-safe customer communications.",
    promptFile: "agents/customer-support.md",
    defaultTools: ["analytics_summarize", "files_search", "document_generate"],
    recommendedTemperature: 0.2,
  },
};

export function loadCompositeSystemPrompt(agentId: SpecialistAgentId): {
  systemPrompt: string;
  masterPrompt: LoadedPrompt;
  safetyPrompt: LoadedPrompt;
  specialistPrompt: LoadedPrompt;
  definition: SpecialistDefinition;
} {
  const definition = SPECIALIST_AGENTS[agentId] ?? SPECIALIST_AGENTS.general;
  const masterPrompt = loadPromptFile("system/matrix-master.md");
  const safetyPrompt = loadPromptFile("system/safety-boundaries.md");
  const specialistPrompt = loadPromptFile(definition.promptFile);

  const systemPrompt = [
    masterPrompt.body,
    "",
    "---",
    "",
    safetyPrompt.body,
    "",
    "---",
    "",
    `## Active Specialist Role: ${definition.name} (v${specialistPrompt.version})`,
    specialistPrompt.body,
  ].join("\n");

  return {
    systemPrompt,
    masterPrompt,
    safetyPrompt,
    specialistPrompt,
    definition,
  };
}
