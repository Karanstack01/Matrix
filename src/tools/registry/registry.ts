import { z } from "zod";
import { assertTenantOwnership, getDb, type AuthContext } from "../../database/client";
import {
  buildStructuredMarkdownDocument,
} from "../../documents/templates";
import {
  calculateCashFlowForecast,
  calculateFinancialMetrics,
  CashFlowForecastInputSchema,
  FinancialMetricsInputSchema,
} from "../../finance/calculator";
import { recordAuditLog } from "../../observability/audit";
import {
  evaluateProcurementQuotes,
  SupplierQuoteSchema,
} from "../../procurement/landed-cost";
import { MatrixError } from "../../shared/errors";
import { summarizeTabularData, AnalyticsDatasetSchema } from "../analytics/summarizer";
import {
  createConfirmedCalendarEvent,
  findAvailableSlots,
  listCalendarEvents,
} from "../calendar/client";
import { searchUserFileChunks } from "../files/processor";
import {
  createGmailDraft,
  readGmailThread,
  searchGmailThreads,
  sendConfirmedGmailMessage,
} from "../gmail/client";
import { readGoogleDriveFile, searchGoogleDriveFiles } from "../drive/client";
import { geocodeLocation, getCurrentWeather } from "../location/services";
import { authorizeAndExecuteTool } from "../permissions/gateway";
import type { MatrixTool, ToolContext } from "./types";
import { fetchWebPageSummary, runWebSearch } from "../web/search";

export type ErasedMatrixTool = MatrixTool<unknown, unknown>;

function defineTool<TSchema extends z.ZodTypeAny, TOutput>(tool: {
  name: string;
  description: string;
  risk: ErasedMatrixTool["risk"];
  inputSchema: TSchema;
  jsonParametersSchema: Record<string, unknown>;
  requiredScopes: string[];
  buildPreview?: (input: z.infer<TSchema>) => ReturnType<NonNullable<ErasedMatrixTool["buildPreview"]>>;
  execute: (input: z.infer<TSchema>, context: ToolContext) => Promise<TOutput>;
}): ErasedMatrixTool {
  return {
    name: tool.name,
    description: tool.description,
    risk: tool.risk,
    inputSchema: tool.inputSchema as z.ZodType<unknown, z.ZodTypeDef, unknown>,
    jsonParametersSchema: tool.jsonParametersSchema,
    requiredScopes: tool.requiredScopes,
    buildPreview: tool.buildPreview
      ? (input: unknown) => tool.buildPreview!(input as z.infer<TSchema>)
      : undefined,
    execute: (input: unknown, context: ToolContext) =>
      tool.execute(input as z.infer<TSchema>, context),
  };
}

const toolsList: ErasedMatrixTool[] = [
  defineTool({
    name: "web_search",
    description: "Search live web sources with citations and timestamps.",
    risk: "read",
    inputSchema: z.object({
      query: z.string().min(2),
      maxResults: z.number().int().min(1).max(10).default(5),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "integer" },
      },
      required: ["query"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => runWebSearch(input.query, input.maxResults, ctx.auth),
  }),
  defineTool({
    name: "web_fetch",
    description: "Fetch and sanitize text content from a public external URL.",
    risk: "read",
    inputSchema: z.object({ url: z.string().url() }),
    jsonParametersSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
    requiredScopes: [],
    execute: async (input) => fetchWebPageSummary(input.url),
  }),
  defineTool({
    name: "gmail_search",
    description: "Search the authenticated user's Gmail threads.",
    risk: "read",
    inputSchema: z.object({
      query: z.string().default("in:inbox"),
      maxResults: z.number().int().min(1).max(20).default(10),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "integer" },
      },
    },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    execute: async (input, ctx) =>
      searchGmailThreads(ctx.auth, input.query, input.maxResults),
  }),
  defineTool({
    name: "gmail_read_thread",
    description: "Read full thread context from the authenticated user's Gmail.",
    risk: "read",
    inputSchema: z.object({ threadId: z.string().min(1) }),
    jsonParametersSchema: {
      type: "object",
      properties: { threadId: { type: "string" } },
      required: ["threadId"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    execute: async (input, ctx) => readGmailThread(ctx.auth, input.threadId),
  }),
  defineTool({
    name: "gmail_draft",
    description: "Create an unsent email draft in Gmail.",
    risk: "draft",
    inputSchema: z.object({
      to: z.string().email(),
      subject: z.string().min(1),
      body: z.string().min(1),
      threadId: z.string().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
        threadId: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.compose"],
    execute: async (input, ctx) => createGmailDraft(ctx.auth, input),
  }),
  defineTool({
    name: "gmail_send",
    description: "Send an email via Gmail (ALWAYS requires explicit user confirmation).",
    risk: "write",
    inputSchema: z.object({
      to: z.string().email(),
      subject: z.string().min(1),
      body: z.string().min(1),
      threadId: z.string().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
        threadId: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.compose"],
    buildPreview: (input) => ({
      title: `Send email to ${input.to}`,
      summary: `Subject: "${input.subject}"`,
      target: input.to,
      consequences: [
        `An external email will be sent from your connected Google account to ${input.to}.`,
        "This action cannot be undone once sent.",
      ],
      payload: input,
    }),
    execute: async (input, ctx) => sendConfirmedGmailMessage(ctx.auth, input),
  }),
  defineTool({
    name: "calendar_list",
    description: "List Google Calendar events and detect overlaps/missing agendas.",
    risk: "read",
    inputSchema: z.object({
      timeMin: z.string().min(1),
      timeMax: z.string().min(1),
      calendarId: z.string().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        timeMin: { type: "string" },
        timeMax: { type: "string" },
        calendarId: { type: "string" },
      },
      required: ["timeMin", "timeMax"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    execute: async (input, ctx) => listCalendarEvents(ctx.auth, input),
  }),
  defineTool({
    name: "calendar_availability",
    description: "Suggest available meeting slots between timeMin and timeMax.",
    risk: "read",
    inputSchema: z.object({
      timeMin: z.string().min(1),
      timeMax: z.string().min(1),
      durationMinutes: z.number().int().min(15).max(240).default(30),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        timeMin: { type: "string" },
        timeMax: { type: "string" },
        durationMinutes: { type: "integer" },
      },
      required: ["timeMin", "timeMax"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    execute: async (input, ctx) => {
      const cal = await listCalendarEvents(ctx.auth, input);
      return {
        timeZone: cal.timeZone,
        slots: findAvailableSlots(
          cal.events,
          input.timeMin,
          input.timeMax,
          input.durationMinutes,
        ),
      };
    },
  }),
  defineTool({
    name: "calendar_create",
    description: "Create a Google Calendar event (ALWAYS requires explicit confirmation).",
    risk: "write",
    inputSchema: z.object({
      summary: z.string().min(1),
      startIso: z.string().min(1),
      endIso: z.string().min(1),
      timeZone: z.string().default("UTC"),
      description: z.string().optional(),
      attendees: z.array(z.string().email()).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        startIso: { type: "string" },
        endIso: { type: "string" },
        timeZone: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "startIso", "endIso"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.events"],
    buildPreview: (input) => ({
      title: `Create calendar event: ${input.summary}`,
      summary: `${input.startIso} to ${input.endIso} (${input.timeZone})`,
      target: input.summary,
      consequences: [
        "Creates an event on your primary Google Calendar.",
        ...(input.attendees?.length
          ? [`Invitations may be sent to: ${input.attendees.join(", ")}`]
          : []),
      ],
      payload: input,
    }),
    execute: async (input, ctx) => createConfirmedCalendarEvent(ctx.auth, input),
  }),
  defineTool({
    name: "files_search",
    description: "Search private uploaded documents scoped to the authenticated user.",
    risk: "read",
    inputSchema: z.object({
      query: z.string().min(1),
      projectId: z.string().optional(),
      fileIds: z.array(z.string()).optional(),
      limit: z.number().int().min(1).max(10).default(5),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        projectId: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => searchUserFileChunks(ctx.auth, input.query, input),
  }),
  defineTool({
    name: "finance_calculate",
    description: "Execute deterministic financial profitability and working-capital formulas.",
    risk: "read",
    inputSchema: FinancialMetricsInputSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        currency: { type: "string" },
        periodLabel: { type: "string" },
        revenue: { type: "number" },
        cogs: { type: "number" },
        operatingExpenses: { type: "number" },
        variableCosts: { type: "number" },
        fixedCosts: { type: "number" },
      },
      required: ["periodLabel", "revenue", "cogs", "operatingExpenses"],
    },
    requiredScopes: [],
    execute: async (input) => calculateFinancialMetrics(input),
  }),
  defineTool({
    name: "cashflow_forecast",
    description: "Compute deterministic multi-period cash-flow forecast and reconciliation.",
    risk: "read",
    inputSchema: CashFlowForecastInputSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        currency: { type: "string" },
        openingCash: { type: "number" },
        periods: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              inflows: { type: "number" },
              outflows: { type: "number" },
            },
            required: ["label", "inflows", "outflows"],
          },
        },
      },
      required: ["openingCash", "periods"],
    },
    requiredScopes: [],
    execute: async (input) => calculateCashFlowForecast(input),
  }),
  defineTool({
    name: "procurement_compare",
    description: "Normalize supplier quotations and compute total landed and effective accepted-unit costs.",
    risk: "read",
    inputSchema: z.object({ quotes: z.array(SupplierQuoteSchema).min(1) }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        quotes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              supplierName: { type: "string" },
              materialSpec: { type: "string" },
              quantity: { type: "number" },
              unit: { type: "string" },
              unitPrice: { type: "number" },
            },
            required: ["supplierName", "materialSpec", "quantity", "unit", "unitPrice"],
          },
        },
      },
      required: ["quotes"],
    },
    requiredScopes: [],
    execute: async (input) => evaluateProcurementQuotes(input.quotes),
  }),
  defineTool({
    name: "document_generate",
    description: "Build structured SOP, proposal, report, scorecard, or workflow Markdown.",
    risk: "draft",
    inputSchema: z.object({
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
      title: z.string().min(1),
      organization: z.string().optional(),
      department: z.string().optional(),
      owner: z.string().optional(),
      objective: z.string().min(1),
      scope: z.string().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        type: { type: "string" },
        title: { type: "string" },
        organization: { type: "string" },
        department: { type: "string" },
        owner: { type: "string" },
        objective: { type: "string" },
        scope: { type: "string" },
      },
      required: ["type", "title", "objective"],
    },
    requiredScopes: [],
    execute: async (input) => ({
      markdown: buildStructuredMarkdownDocument(input),
    }),
  }),
  defineTool({
    name: "drive_search",
    description: "Search the authenticated user's authorized Google Drive files read-only.",
    risk: "read",
    inputSchema: z.object({
      query: z.string().default(""),
      maxResults: z.number().int().min(1).max(25).default(10),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "integer" },
      },
    },
    requiredScopes: ["https://www.googleapis.com/auth/drive.readonly"],
    execute: async (input, ctx) =>
      searchGoogleDriveFiles(ctx.auth, input.query, input.maxResults),
  }),
  defineTool({
    name: "drive_read_file",
    description: "Read the text content of an authorized Google Drive document, sheet, or text file read-only.",
    risk: "read",
    inputSchema: z.object({
      fileId: z.string().min(1),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
      },
      required: ["fileId"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/drive.readonly"],
    execute: async (input, ctx) => readGoogleDriveFile(ctx.auth, input.fileId),
  }),
  defineTool({
    name: "location_geocode",
    description: "Resolve city/area coordinates only when permitted or manually entered.",
    risk: "read",
    inputSchema: z.object({ locationQuery: z.string().default("") }),
    jsonParametersSchema: {
      type: "object",
      properties: { locationQuery: { type: "string" } },
    },
    requiredScopes: [],
    execute: async (input, ctx) =>
      geocodeLocation(
        input.locationQuery,
        ctx.userLocation?.permitted ?? false,
        ctx.auth,
      ),
  }),
  defineTool({
    name: "weather_current",
    description: "Fetch live weather observations from Open-Meteo for a given city or permitted location.",
    risk: "read",
    inputSchema: z.object({ city: z.string().default("") }),
    jsonParametersSchema: {
      type: "object",
      properties: { city: { type: "string" } },
    },
    requiredScopes: [],
    execute: async (input, ctx) =>
      getCurrentWeather(
        input.city,
        ctx.auth,
        ctx.userLocation?.permitted &&
          typeof ctx.userLocation.lat === "number" &&
          typeof ctx.userLocation.lon === "number"
          ? {
              lat: ctx.userLocation.lat,
              lon: ctx.userLocation.lon,
              label: ctx.userLocation.city,
            }
          : undefined,
      ),
  }),
  defineTool({
    name: "analytics_summarize",
    description: "Compute deterministic column statistics and group counts on tabular records.",
    risk: "read",
    inputSchema: AnalyticsDatasetSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        rows: {
          type: "array",
          items: { type: "object" },
        },
        groupByColumn: { type: "string" },
      },
      required: ["rows"],
    },
    requiredScopes: [],
    execute: async (input) => summarizeTabularData(input),
  }),
];

export const TOOL_REGISTRY = new Map<string, ErasedMatrixTool>(
  toolsList.map((t) => [t.name, t]),
);

export function getRegisteredTool(name: string): ErasedMatrixTool | undefined {
  return TOOL_REGISTRY.get(name);
}

export async function approveAndExecuteAction(
  ctx: AuthContext,
  approvalId: string,
  requestId: string,
) {
  const prisma = getDb();
  const existing = await prisma.approval.findUnique({ where: { id: approvalId } });
  const record = assertTenantOwnership(existing, ctx, "Approval");

  if (record.status !== "pending") {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Approval "${approvalId}" cannot be approved because status is "${record.status}".`,
    });
  }

  const tool = getRegisteredTool(record.toolName);
  if (!tool) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: `Registered tool "${record.toolName}" not found.`,
    });
  }

  const previewPayload = JSON.parse(record.payloadJson) as {
    payload?: unknown;
  };
  const toolInput = previewPayload.payload ?? previewPayload;

  // Mark approved before execution to prevent race double-execution
  await prisma.approval.update({
    where: { id: record.id },
    data: { status: "approved", decidedAt: new Date() },
  });

  const toolCtx: ToolContext = {
    auth: ctx,
    requestId,
    conversationId: record.conversationId ?? undefined,
    approvedActionId: record.id,
    confirmedByUser: true,
  };

  try {
    const result = await authorizeAndExecuteTool(tool, toolInput, toolCtx);
    const updated = await prisma.approval.update({
      where: { id: record.id },
      data: {
        status: "executed",
        resultJson: JSON.stringify(result.output ?? {}),
      },
    });
    return { approval: updated, result };
  } catch (err) {
    await prisma.approval.update({
      where: { id: record.id },
      data: {
        status: "failed",
        resultJson: JSON.stringify({
          error: err instanceof Error ? err.message : "Execution failed",
        }),
      },
    });
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "approval.execution_failed",
      resource: `approval:${record.id}`,
      outcome: "failure",
      detail: {
        toolName: record.toolName,
        error: err instanceof Error ? err.message : "unknown",
      },
    });
    throw err;
  }
}
