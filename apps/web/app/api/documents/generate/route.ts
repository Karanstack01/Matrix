import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { buildStructuredMarkdownDocument } from "@matrix/documents/templates";

const GenerateDocSchema = z.object({
  type: z.enum([
    "sop",
    "policy",
    "process_workflow",
    "project_proposal",
    "business_plan",
    "meeting_minutes",
    "management_report",
    "hr_template",
    "job_description",
    "interview_scorecard",
    "onboarding_checklist",
    "procurement_scorecard",
    "cash_flow_forecast",
    "kpi_dashboard_spec",
    "risk_register",
    "business_case",
    "email_draft",
  ]),
  title: z.string().min(2).max(160),
  organization: z.string().max(120).optional(),
  department: z.string().max(120).optional(),
  owner: z.string().max(120).optional(),
  objective: z.string().min(4).max(2000),
  scope: z.string().max(1000).optional(),
});

export const POST = withApiHandler(async (req) => {
  await requireApiAuth(req);
  const body = await parseValidatedBody(req, GenerateDocSchema);
  const markdown = buildStructuredMarkdownDocument(body);
  return NextResponse.json({ markdown });
});
