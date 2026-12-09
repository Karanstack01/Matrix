import { loadPromptFile } from "./prompt-loader";
import type { IntentClassification } from "../orchestrator/intent-classifier";

export interface PlannedStep {
  stepNumber: number;
  title: string;
  agent: string;
  tool?: string;
  requiresApproval: boolean;
  fallbackIfUnavailable: string;
}

export interface ExecutionPlan {
  objective: string;
  isMultiAgent: boolean;
  steps: PlannedStep[];
  promptVersion: string;
}

const WRITE_TOOLS = new Set([
  "gmail_send",
  "gmail_manage_labels",
  "gmail_mark_read_unread",
  "calendar_create",
  "calendar_update",
  "calendar_cancel",
  "drive_create_file",
  "drive_update_file",
  "drive_delete_file",
  "sheets_append_row",
  "sheets_create_spreadsheet",
  "crm_interaction_save",
  "whatsapp_web_send",
  "whatsapp_web_manage_chat",
]);

/**
 * Bounded task planner (Blueprint Section 9.2):
 * Uses a single specialist workflow for normal tasks; activates multi-stage pipeline
 * only when tasks are genuinely separable (e.g. deep competitor intelligence).
 */
export function buildExecutionPlan(
  userQuery: string,
  intent: IntentClassification,
): ExecutionPlan {
  const plannerPrompt = loadPromptFile("tasks/task-planner.md");

  if (intent.isSeparableMultiAgent && intent.specialistAgent === "research") {
    return {
      objective: userQuery.slice(0, 200),
      isMultiAgent: true,
      promptVersion: plannerPrompt.version,
      steps: [
        {
          stepNumber: 1,
          title: "Scope geography, industry, segment, and research period",
          agent: "research",
          requiresApproval: false,
          fallbackIfUnavailable: "Ask concise clarification for missing target region or industry",
        },
        {
          stepNumber: 2,
          title: "Collect candidate sources via authorized web search",
          agent: "research",
          tool: "web_search",
          requiresApproval: false,
          fallbackIfUnavailable: "Disclose missing web search configuration and avoid inventing competitors",
        },
        {
          stepNumber: 3,
          title: "Verify primary URLs, dates, and pricing facts",
          agent: "research",
          tool: "web_fetch",
          requiresApproval: false,
          fallbackIfUnavailable: "Mark pricing or positioning as unverified in retrieved snippet",
        },
        {
          stepNumber: 4,
          title: "Reconcile duplicates and synthesize grounded comparison",
          agent: "research",
          requiresApproval: false,
          fallbackIfUnavailable: "Report coverage gaps explicitly",
        },
      ],
    };
  }

  const steps: PlannedStep[] = intent.suggestedTools.slice(0, 5).map((tool, index) => ({
    stepNumber: index + 1,
    title: `Execute authorized tool: ${tool}`,
    agent: intent.specialistAgent,
    tool,
    requiresApproval: WRITE_TOOLS.has(tool),
    fallbackIfUnavailable: `Report unavailable capability "${tool}" honestly without inventing records.`,
  }));

  steps.push({
    stepNumber: steps.length + 1,
    title: `Synthesize ${intent.specialistAgent} deliverable and validate against quality gates`,
    agent: intent.specialistAgent,
    requiresApproval: false,
    fallbackIfUnavailable: "Provide structured checklist of missing inputs.",
  });

  return {
    objective: userQuery.slice(0, 200),
    isMultiAgent: false,
    promptVersion: plannerPrompt.version,
    steps,
  };
}
