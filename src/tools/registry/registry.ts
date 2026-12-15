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
import { formatHumanDateTimeRange } from "../../orchestrator/formatter";
import {
  evaluateProcurementQuotes,
  SupplierQuoteSchema,
} from "../../procurement/landed-cost";
import {
  extractFlowApprovalMetadata,
  syncWorkflowRunApprovalOutcome,
} from "../../flows/approval-sync";
import {
  extractMissionApprovalMetadata,
  syncMissionStepApprovalOutcome,
} from "../../missions/approval-sync";
import { MatrixError } from "../../shared/errors";
import { summarizeTabularData, AnalyticsDatasetSchema } from "../analytics/summarizer";
import {
  cancelConfirmedCalendarEvent,
  createConfirmedCalendarEvent,
  findAvailableSlots,
  listCalendarEvents,
  listUserCalendars,
  updateConfirmedCalendarEvent,
} from "../calendar/client";
import { searchUserFileChunks } from "../files/processor";
import {
  createGmailDraft,
  createGmailLabel,
  listGmailLabels,
  markGmailThreadReadStatus,
  modifyGmailThreadLabels,
  readGmailThread,
  searchGmailThreads,
  sendConfirmedGmailMessage,
} from "../gmail/client";
import {
  CustomerInteractionInputSchema,
  listCustomerInteractions,
  saveCustomerInteraction,
} from "../crm/service";
import {
  createGoogleDriveFile,
  deleteGoogleDriveFile,
  getGoogleDriveFileInfo,
  readGoogleDriveFile,
  searchGoogleDriveFiles,
  updateGoogleDriveFile,
} from "../drive/client";
import {
  appendGoogleSheetRow,
  createGoogleSpreadsheet,
  readGoogleSheetRange,
  SHEETS_READ_SCOPE,
  SHEETS_WRITE_SCOPE,
} from "../sheets/client";
import { getUserJob, listUserJobs, runTrackedJob } from "../../jobs/queue";
import { findPermittedMcpToolByName } from "../../mcp/client";
import {
  runAutomationWorkflow,
  WorkflowRunSchema,
} from "../integrations/google-sync";
import { geocodeLocation, getCurrentWeather } from "../location/services";
import { authorizeAndExecuteTool } from "../permissions/gateway";
import { inspectApprovalIntegrity } from "../permissions/approvals";
import { jidToPhone } from "../whatsapp/web-policy";
import type { MatrixTool, ToolContext } from "./types";
import { fetchWebPageSummary, runWebSearch } from "../web/search";
import { wrapUntrustedExternalData } from "../../agents/prompt-loader";
import {
  listWhatsAppWebChats,
  manageWhatsAppWebChat,
  readWhatsAppWebMessages,
  searchWhatsAppWebMessages,
  sendWhatsAppWebText,
} from "../whatsapp/web-gateway";
import {
  WhatsAppWebManageChatSchema,
  WhatsAppWebSendSchema,
} from "../whatsapp/web-policy";
import {
  CreateReminderSchema,
  CreateUserTaskSchema,
  REMINDER_CHANNELS,
  USER_TASK_PRIORITIES,
  USER_TASK_STATUSES,
  UpdateUserTaskSchema,
  confirmReminder,
  createReminder,
  createUserTask,
  listReminders,
  listUserTasks,
  updateUserTask,
} from "../../tasks/service";
import { detectAndProposeCommitments } from "../../tasks/commitments";
import {
  forgetMemoriesByMatch,
  listMemories,
  upsertMemory,
} from "../../memory/service";

export type ErasedMatrixTool = MatrixTool<unknown, unknown>;

function defineTool<TSchema extends z.ZodTypeAny, TOutput>(tool: {
  name: string;
  description: string;
  risk: ErasedMatrixTool["risk"];
  inputSchema: TSchema;
  jsonParametersSchema: Record<string, unknown>;
  requiredScopes: string[];
  requiredAnyScopes?: string[];
  timeoutMs?: number;
  idempotent?: boolean;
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
    requiredAnyScopes: tool.requiredAnyScopes,
    timeoutMs: tool.timeoutMs,
    idempotent: tool.idempotent,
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
    name: "gmail_labels_list",
    description: "List Gmail system and user labels for the connected account.",
    risk: "read",
    inputSchema: z.object({}),
    jsonParametersSchema: { type: "object", properties: {} },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    execute: async (_input, ctx) => listGmailLabels(ctx.auth),
  }),
  defineTool({
    name: "gmail_manage_labels",
    description: "Create a Gmail label or add/remove labels on a specific Gmail thread.",
    risk: "draft",
    inputSchema: z
      .object({
        threadId: z.string().min(1).optional(),
        addLabelIds: z.array(z.string().min(1)).optional(),
        removeLabelIds: z.array(z.string().min(1)).optional(),
        createLabelName: z.string().min(1).max(60).optional(),
      })
      .refine(
        (d) =>
          Boolean(d.createLabelName) ||
          (Boolean(d.threadId) &&
            (Boolean(d.addLabelIds?.length) || Boolean(d.removeLabelIds?.length))),
        {
          message: "Provide createLabelName or threadId with addLabelIds/removeLabelIds.",
        },
      ),
    jsonParametersSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        addLabelIds: { type: "array", items: { type: "string" } },
        removeLabelIds: { type: "array", items: { type: "string" } },
        createLabelName: { type: "string" },
      },
    },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.modify"],
    execute: async (input, ctx) => {
      if (input.createLabelName) {
        return createGmailLabel(ctx.auth, { name: input.createLabelName });
      }
      return modifyGmailThreadLabels(ctx.auth, {
        threadId: input.threadId!,
        addLabelIds: input.addLabelIds,
        removeLabelIds: input.removeLabelIds,
      });
    },
  }),
  defineTool({
    name: "gmail_mark_read_unread",
    description: "Mark a Gmail conversation thread as read or unread.",
    risk: "draft",
    inputSchema: z.object({
      threadId: z.string().min(1),
      read: z.boolean(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        read: { type: "boolean" },
      },
      required: ["threadId", "read"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/gmail.modify"],
    execute: async (input, ctx) => markGmailThreadReadStatus(ctx.auth, input),
  }),
  defineTool({
    name: "crm_interactions_list",
    description: "List tenant-isolated CRM customer interactions, linked Gmail threads, and follow-up statuses.",
    risk: "read",
    inputSchema: z.object({
      customerEmail: z.string().optional(),
      status: z.enum(["open", "waiting_reply", "follow_up_due", "resolved"]).optional(),
      threadId: z.string().optional(),
      q: z.string().optional(),
      limit: z.number().int().min(1).max(100).default(25),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        customerEmail: { type: "string" },
        status: { type: "string" },
        threadId: { type: "string" },
        q: { type: "string" },
        limit: { type: "integer" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      interactions: await listCustomerInteractions(ctx.auth, input),
    }),
  }),
  defineTool({
    name: "crm_interaction_save",
    description: "Create or update a CRM customer interaction and follow-up record.",
    risk: "draft",
    inputSchema: CustomerInteractionInputSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        customerEmail: { type: "string" },
        customerName: { type: "string" },
        company: { type: "string" },
        channel: { type: "string" },
        threadId: { type: "string" },
        subject: { type: "string" },
        summary: { type: "string" },
        status: { type: "string" },
        followUpDueAt: { type: "string" },
      },
      required: ["customerEmail", "summary"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      interaction: await saveCustomerInteraction(ctx.auth, ctx.requestId, input),
    }),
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
    name: "calendar_calendars_list",
    description: "List subscribed Google Calendars for the authenticated user.",
    risk: "read",
    inputSchema: z.object({}),
    jsonParametersSchema: {
      type: "object",
      properties: {},
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.calendarlist.readonly"],
    execute: async (_input, ctx) => listUserCalendars(ctx.auth),
  }),
  defineTool({
    name: "calendar_list",
    description: "List or search Google Calendar events and detect overlaps/missing agendas.",
    risk: "read",
    inputSchema: z.object({
      timeMin: z.string().min(1),
      timeMax: z.string().min(1),
      calendarId: z.string().optional(),
      calendarIds: z.array(z.string().min(1)).max(10).optional(),
      q: z.string().max(200).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        timeMin: { type: "string" },
        timeMax: { type: "string" },
        calendarId: { type: "string" },
        calendarIds: { type: "array", items: { type: "string" } },
        q: { type: "string" },
      },
      required: ["timeMin", "timeMax"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    execute: async (input, ctx) => listCalendarEvents(ctx.auth, input),
  }),
  defineTool({
    name: "calendar_availability",
    description: "Suggest available meeting slots between timeMin and timeMax across one or more calendars.",
    risk: "read",
    inputSchema: z.object({
      timeMin: z.string().min(1),
      timeMax: z.string().min(1),
      calendarId: z.string().optional(),
      calendarIds: z.array(z.string().min(1)).max(10).optional(),
      durationMinutes: z.number().int().min(15).max(240).default(30),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        timeMin: { type: "string" },
        timeMax: { type: "string" },
        calendarId: { type: "string" },
        calendarIds: { type: "array", items: { type: "string" } },
        durationMinutes: { type: "integer" },
      },
      required: ["timeMin", "timeMax"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    execute: async (input, ctx) => {
      const cal = await listCalendarEvents(ctx.auth, input);
      return {
        timeZone: cal.timeZone,
        calendarIds: cal.calendarIds,
        overlaps: cal.overlaps,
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
    description: "Create a Google Calendar event with optional attendees and reminders (ALWAYS requires explicit confirmation).",
    risk: "write",
    inputSchema: z.object({
      summary: z.string().min(1),
      startIso: z.string().min(1),
      endIso: z.string().min(1),
      timeZone: z.string().default("UTC"),
      calendarId: z.string().optional(),
      description: z.string().optional(),
      location: z.string().optional(),
      attendees: z.array(z.string().email()).optional(),
      reminders: z
        .array(
          z.object({
            method: z.enum(["email", "popup"]),
            minutes: z.number().int().min(0).max(40320),
          }),
        )
        .max(5)
        .optional(),
      sendUpdates: z.enum(["all", "externalOnly", "none"]).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        startIso: { type: "string" },
        endIso: { type: "string" },
        timeZone: { type: "string" },
        calendarId: { type: "string" },
        description: { type: "string" },
        location: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
        reminders: {
          type: "array",
          items: {
            type: "object",
            properties: {
              method: { type: "string" },
              minutes: { type: "integer" },
            },
          },
        },
        sendUpdates: { type: "string" },
      },
      required: ["summary", "startIso", "endIso"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.events"],
    buildPreview: (input) => {
      const formattedWindow = formatHumanDateTimeRange(
        input.startIso,
        input.endIso,
        input.timeZone,
      );
      return {
        title: `Create calendar event: ${input.summary}`,
        summary: formattedWindow,
        target: `${input.calendarId || "primary"}: ${input.summary}`,
        consequences: [
          `Creates "${input.summary}" on ${!input.calendarId || input.calendarId === "primary" ? "your Google Calendar" : `calendar "${input.calendarId}"`}.`,
          ...(input.attendees?.length
            ? [`Invitations will be sent to: ${input.attendees.join(", ")}`]
            : []),
          ...(input.reminders?.length
            ? [
                `Configures reminders: ${input.reminders
                  .map((r) => `${r.minutes}m ${r.method}`)
                  .join(", ")}`,
              ]
            : []),
        ],
        payload: input,
      };
    },
    execute: async (input, ctx) => createConfirmedCalendarEvent(ctx.auth, input),
  }),
  defineTool({
    name: "calendar_update",
    description: "Update, reschedule, or modify attendees/reminders on an existing Google Calendar event (ALWAYS requires explicit confirmation).",
    risk: "write",
    inputSchema: z
      .object({
        eventId: z.string().min(1),
        calendarId: z.string().optional(),
        summary: z.string().min(1).optional(),
        startIso: z.string().min(1).optional(),
        endIso: z.string().min(1).optional(),
        timeZone: z.string().default("UTC"),
        description: z.string().optional(),
        location: z.string().optional(),
        attendees: z.array(z.string().email()).optional(),
        reminders: z
          .array(
            z.object({
              method: z.enum(["email", "popup"]),
              minutes: z.number().int().min(0).max(40320),
            }),
          )
          .max(5)
          .optional(),
        sendUpdates: z.enum(["all", "externalOnly", "none"]).optional(),
      })
      .refine(
        (d) =>
          Boolean(
            d.summary ||
              d.startIso ||
              d.endIso ||
              d.description !== undefined ||
              d.location !== undefined ||
              d.attendees ||
              d.reminders,
          ),
        { message: "Specify at least one calendar field to update." },
      ),
    jsonParametersSchema: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        calendarId: { type: "string" },
        summary: { type: "string" },
        startIso: { type: "string" },
        endIso: { type: "string" },
        timeZone: { type: "string" },
        description: { type: "string" },
        location: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
        reminders: {
          type: "array",
          items: {
            type: "object",
            properties: {
              method: { type: "string" },
              minutes: { type: "integer" },
            },
          },
        },
        sendUpdates: { type: "string" },
      },
      required: ["eventId"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.events"],
    buildPreview: (input) => {
      const formattedWindow =
        input.startIso && input.endIso
          ? `Reschedule to ${formatHumanDateTimeRange(input.startIso, input.endIso, input.timeZone)}`
          : `Update details${input.summary ? ` for "${input.summary}"` : ""} on ${!input.calendarId || input.calendarId === "primary" ? "your Google Calendar" : input.calendarId}`;
      return {
        title: `Update calendar event${input.summary ? `: ${input.summary}` : ""}`,
        summary: formattedWindow,
        target: input.eventId,
        consequences: [
          `Updates event on ${!input.calendarId || input.calendarId === "primary" ? "your Google Calendar" : `calendar "${input.calendarId}"`}.`,
          ...(input.attendees?.length
            ? [`Updates attendees: ${input.attendees.join(", ")}`]
            : []),
          ...(input.reminders?.length
            ? [
                `Sets reminders: ${input.reminders
                  .map((r) => `${r.minutes}m ${r.method}`)
                  .join(", ")}`,
              ]
            : []),
        ],
        payload: input,
      };
    },
    execute: async (input, ctx) => updateConfirmedCalendarEvent(ctx.auth, input),
  }),
  defineTool({
    name: "calendar_cancel",
    description: "Cancel/delete a Google Calendar event (ALWAYS requires explicit confirmation).",
    risk: "destructive",
    inputSchema: z.object({
      eventId: z.string().min(1),
      calendarId: z.string().optional(),
      sendUpdates: z.enum(["all", "externalOnly", "none"]).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        calendarId: { type: "string" },
        sendUpdates: { type: "string" },
      },
      required: ["eventId"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/calendar.events"],
    buildPreview: (input) => ({
      title: "Cancel calendar event",
      summary: `Remove event from ${!input.calendarId || input.calendarId === "primary" ? "your Google Calendar" : input.calendarId}`,
      target: input.eventId,
      consequences: [
        `Permanently removes this event from ${!input.calendarId || input.calendarId === "primary" ? "your Google Calendar" : `calendar "${input.calendarId}"`}.`,
        input.sendUpdates === "none"
          ? "No attendee cancellation notifications will be sent."
          : "Attendees may receive cancellation notices.",
      ],
      payload: input,
    }),
    execute: async (input, ctx) => cancelConfirmedCalendarEvent(ctx.auth, input),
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
    description: "Search permitted Google Drive files read-only (works with drive.file app-permitted scope or broader drive.readonly).",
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
    requiredScopes: [],
    requiredAnyScopes: [
      "https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
    execute: async (input, ctx) =>
      searchGoogleDriveFiles(ctx.auth, input.query, input.maxResults),
  }),
  defineTool({
    name: "drive_read_file",
    description: "Read metadata or extracted text content of a permitted Google Drive document, sheet, or text file.",
    risk: "read",
    inputSchema: z.object({
      fileId: z.string().min(1),
      infoOnly: z.boolean().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
        infoOnly: { type: "boolean" },
      },
      required: ["fileId"],
    },
    requiredScopes: [],
    requiredAnyScopes: [
      "https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
    execute: async (input, ctx) =>
      input.infoOnly
        ? getGoogleDriveFileInfo(ctx.auth, input.fileId)
        : readGoogleDriveFile(ctx.auth, input.fileId),
  }),
  defineTool({
    name: "drive_create_file",
    description: "Create a new Google Doc, folder, or text/markdown/CSV file inside permitted Google Drive (drive.file).",
    risk: "draft",
    inputSchema: z.object({
      name: z.string().min(1).max(200),
      mimeType: z.string().default("text/plain"),
      content: z.string().max(100000).optional(),
      description: z.string().max(500).optional(),
      parentId: z.string().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        mimeType: { type: "string" },
        content: { type: "string" },
        description: { type: "string" },
        parentId: { type: "string" },
      },
      required: ["name"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/drive.file"],
    execute: async (input, ctx) => createGoogleDriveFile(ctx.auth, input),
  }),
  defineTool({
    name: "drive_update_file",
    description: "Rename, update description, or update plain-text content of an app-permitted Google Drive file.",
    risk: "draft",
    inputSchema: z
      .object({
        fileId: z.string().min(1),
        name: z.string().min(1).max(200).optional(),
        description: z.string().max(500).optional(),
        contentText: z.string().max(100000).optional(),
        mimeType: z.string().optional(),
      })
      .refine(
        (d) =>
          Boolean(
            d.name !== undefined ||
              d.description !== undefined ||
              d.contentText !== undefined,
          ),
        { message: "Provide name, description, or contentText to update." },
      ),
    jsonParametersSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        contentText: { type: "string" },
        mimeType: { type: "string" },
      },
      required: ["fileId"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/drive.file"],
    execute: async (input, ctx) => updateGoogleDriveFile(ctx.auth, input),
  }),
  defineTool({
    name: "drive_delete_file",
    description: "Trash or permanently delete a permitted Google Drive file (ALWAYS requires explicit confirmation).",
    risk: "destructive",
    inputSchema: z.object({
      fileId: z.string().min(1),
      permanent: z.boolean().default(false),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
        permanent: { type: "boolean" },
      },
      required: ["fileId"],
    },
    requiredScopes: ["https://www.googleapis.com/auth/drive.file"],
    buildPreview: (input) => ({
      title: `${input.permanent ? "Permanently delete" : "Move to Trash"} Google Drive file`,
      summary: `${input.permanent ? "Permanently deletes" : "Moves to Trash"} Drive file ID "${input.fileId}"`,
      target: input.fileId,
      consequences: [
        input.permanent
          ? `Permanently deletes Google Drive file ${input.fileId} (cannot be undone).`
          : `Moves Google Drive file ${input.fileId} into Google Drive Trash.`,
      ],
      payload: input,
    }),
    execute: async (input, ctx) => deleteGoogleDriveFile(ctx.auth, input),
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
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
            },
          },
        },
        groupByColumn: { type: "string" },
      },
      required: ["rows"],
    },
    requiredScopes: [],
    execute: async (input) => summarizeTabularData(input),
  }),
  defineTool({
    name: "workflow_run",
    description:
      "Execute a tracked MATRIX automation workflow (google_workspace_sync, crm_follow_up_sweep, or daily_executive_brief) and persist Job progress/output.",
    risk: "draft",
    inputSchema: WorkflowRunSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        workflow: {
          type: "string",
          enum: ["google_workspace_sync", "crm_follow_up_sweep", "daily_executive_brief"],
        },
        background: { type: "boolean" },
        customerEmail: { type: "string" },
      },
      required: ["workflow"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { task, output } = await runTrackedJob(
        ctx.auth,
        input.workflow,
        { customerEmail: input.customerEmail },
        async () => runAutomationWorkflow(ctx.auth, ctx.requestId, input),
      );
      return {
        jobId: task.id,
        status: task.status,
        workflow: input.workflow,
        ...output,
      };
    },
  }),
  defineTool({
    name: "sheets_read_range",
    description: "Read rows and headers from an authorized Google Sheet range.",
    risk: "read",
    inputSchema: z.object({
      spreadsheetId: z.string().min(4),
      range: z.string().default("Sheet1!A1:Z100"),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        spreadsheetId: { type: "string" },
        range: { type: "string" },
      },
      required: ["spreadsheetId"],
    },
    requiredScopes: [SHEETS_READ_SCOPE],
    execute: async (input, ctx) => readGoogleSheetRange(ctx.auth, input),
  }),
  defineTool({
    name: "sheets_append_row",
    description: "Append a structured row to an authorized Google Sheet.",
    risk: "draft",
    inputSchema: z.object({
      spreadsheetId: z.string().min(4),
      range: z.string().default("Sheet1!A:Z"),
      values: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
      rowObject: z.record(z.string(), z.unknown()).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        spreadsheetId: { type: "string" },
        range: { type: "string" },
        values: { type: "array", items: { type: "string" } },
        rowObject: {
          type: "object",
          properties: {
            column: { type: "string" },
          },
        },
      },
      required: ["spreadsheetId"],
    },
    requiredScopes: [SHEETS_WRITE_SCOPE],
    execute: async (input, ctx) => appendGoogleSheetRow(ctx.auth, input),
  }),
  defineTool({
    name: "sheets_create_spreadsheet",
    description: "Create a new Google Spreadsheet with optional column headers.",
    risk: "draft",
    inputSchema: z.object({
      title: z.string().min(1).max(160),
      sheetName: z.string().default("Responses"),
      headers: z.array(z.string()).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        sheetName: { type: "string" },
        headers: { type: "array", items: { type: "string" } },
      },
      required: ["title"],
    },
    requiredScopes: [SHEETS_WRITE_SCOPE],
    execute: async (input, ctx) => createGoogleSpreadsheet(ctx.auth, input),
  }),
  defineTool({
    name: "workflow_status",
    description: "Check recent automation job history or inspect the status and output of a specific background task by jobId.",
    risk: "read",
    inputSchema: z.object({
      jobId: z.string().min(1).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        jobId: { type: "string" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      if (input.jobId) {
        return { job: await getUserJob(ctx.auth, input.jobId) };
      }
      const jobs = await listUserJobs(ctx.auth);
      return {
        tasks: jobs.slice(0, 15).map((j) => ({
          id: j.id,
          type: j.type,
          status: j.status,
          progress: j.progress,
          error: j.error,
          createdAt: j.createdAt,
        })),
      };
    },
  }),
  defineTool({
    name: "whatsapp_web_list_chats",
    description:
      "List synced chats, direct contacts, and WhatsApp groups from the user's Perisclaw-style WhatsApp Web Linked Device session.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      query: z.string().max(120).optional(),
      filter: z.enum(["all", "unread", "groups", "archived"]).default("all"),
      limit: z.number().int().min(1).max(100).default(30),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        filter: { type: "string", enum: ["all", "unread", "groups", "archived"] },
        limit: { type: "number" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const chats = await listWhatsAppWebChats(ctx.auth, {
        query: input.query,
        filter: input.filter,
        limit: input.limit,
      });
      return {
        chats: chats.map((c) => ({
          jid: c.jid,
          name: wrapUntrustedExternalData(
            "tool_output",
            `whatsapp_chat_name:${c.jid}`,
            c.name || c.phoneNumber || c.jid,
          ),
          phoneNumber: c.phoneNumber,
          isGroup: c.isGroup,
          unreadCount: c.unreadCount,
          isPinned: c.isPinned,
          isArchived: c.isArchived,
          isMuted: c.isMuted,
          lastMessagePreview: c.lastMessageText
            ? wrapUntrustedExternalData("tool_output", `whatsapp_preview:${c.jid}`, c.lastMessageText)
            : null,
          lastDirection: c.lastDirection,
          lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
        })),
      };
    },
  }),
  defineTool({
    name: "whatsapp_web_read_chat",
    description:
      "Read recent synced message history for a WhatsApp Web chat (by JID or phone number). Incoming text is marked untrusted.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      chatJidOrPhone: z.string().min(3).max(120),
      limit: z.number().int().min(1).max(100).default(30),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        chatJidOrPhone: { type: "string" },
        limit: { type: "number" },
      },
      required: ["chatJidOrPhone"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const data = await readWhatsAppWebMessages(ctx.auth, input.chatJidOrPhone, {
        limit: input.limit,
      });
      return {
        chat: data.chat
          ? {
              jid: data.chat.jid,
              name: data.chat.name,
              isGroup: data.chat.isGroup,
              unreadCount: data.chat.unreadCount,
            }
          : null,
        messages: data.messages.map((m) => ({
          waMessageId: m.waMessageId,
          direction: m.direction,
          fromMe: m.fromMe,
          sender: m.senderName || m.senderJid || (m.fromMe ? "Owner" : "Contact"),
          messageType: m.messageType,
          body: m.fromMe
            ? m.bodyText
            : wrapUntrustedExternalData("tool_output", `whatsapp_message:${m.waMessageId}`, m.bodyText),
          timestamp: m.timestamp.toISOString(),
        })),
      };
    },
  }),
  defineTool({
    name: "whatsapp_web_search_messages",
    description:
      "Search across all synced WhatsApp Web messages by keyword or phrase.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      query: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const matches = await searchWhatsAppWebMessages(ctx.auth, input.query, input.limit);
      return {
        matches: matches.map((m) => ({
          chatJid: m.chatJid,
          waMessageId: m.waMessageId,
          direction: m.direction,
          sender: m.senderName || m.senderJid || (m.fromMe ? "Owner" : "Contact"),
          body: m.fromMe
            ? m.bodyText
            : wrapUntrustedExternalData("tool_output", `whatsapp_message:${m.waMessageId}`, m.bodyText),
          timestamp: m.timestamp.toISOString(),
        })),
      };
    },
  }),
  defineTool({
    name: "whatsapp_web_send",
    description:
      "Send a WhatsApp message directly from the user's paired WhatsApp Web Linked Device. Requires human confirmation before execution.",
    risk: "write",
    inputSchema: WhatsAppWebSendSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Target phone number or WhatsApp JID" },
        text: { type: "string", description: "Message body text" },
        quotedWaMessageId: { type: "string" },
      },
      required: ["to", "text"],
    },
    requiredScopes: [],
    buildPreview: (input) => {
      const targetPhone = jidToPhone(input.to);
      const displayTarget = targetPhone ? `+${targetPhone}` : input.to;
      return {
        target: `WhatsApp Web: ${displayTarget}`,
        title: `Send WhatsApp message to ${displayTarget}`,
        summary: input.text.slice(0, 220),
        payload: input,
        consequences: [
          `Sends message directly from your connected WhatsApp account to ${displayTarget}.`,
          "Cannot be unsent once delivered.",
        ],
      };
    },
    execute: async (input, ctx) => {
      return sendWhatsAppWebText(ctx.auth, input);
    },
  }),
  defineTool({
    name: "whatsapp_web_manage_chat",
    description:
      "Manage a connected WhatsApp Web chat: mark read, archive/unarchive, pin/unpin, or mute/unmute.",
    risk: "write",
    inputSchema: WhatsAppWebManageChatSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        jid: { type: "string" },
        action: {
          type: "string",
          enum: ["mark_read", "archive", "unarchive", "pin", "unpin", "mute", "unmute"],
        },
      },
      required: ["jid", "action"],
    },
    requiredScopes: [],
    buildPreview: (input) => {
      const targetPhone = jidToPhone(input.jid);
      const displayTarget = targetPhone ? `+${targetPhone}` : input.jid;
      return {
        target: `WhatsApp Chat: ${displayTarget}`,
        title: `${input.action.replace("_", " ")} WhatsApp chat ${displayTarget}`,
        summary: `${input.action.replace("_", " ")} conversation`,
        payload: input,
        consequences: [`Updates chat state (${input.action.replace("_", " ")}) on your connected WhatsApp account.`],
      };
    },
    execute: async (input, ctx) => {
      return manageWhatsAppWebChat(ctx.auth, input);
    },
  }),
  defineTool({
    name: "whatsapp_web_summarize_chat",
    description:
      "Summarize a WhatsApp DM or group chat thread, extracting key decisions, unresolved questions, and candidate tasks/commitments.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      chatJid: z.string().min(3).max(120),
      limit: z.number().int().min(5).max(150).default(40),
      proposeTasks: z.boolean().default(false),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        chatJid: { type: "string", description: "Target WhatsApp chat JID or phone number" },
        limit: { type: "integer" },
        proposeTasks: { type: "boolean" },
      },
      required: ["chatJid"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { summarizeWhatsAppChat } = await import("../whatsapp/intelligence");
      return summarizeWhatsAppChat(ctx.auth, {
        chatJid: input.chatJid,
        limit: input.limit,
        proposeTasks: input.proposeTasks,
        requestId: ctx.requestId,
      });
    },
  }),
  defineTool({
    name: "whatsapp_web_send_document",
    description:
      "Send an uploaded workspace file or freshly generated PDF/DOCX/MD document via your connected WhatsApp Web Linked Device (always approval-gated).",
    risk: "write",
    inputSchema: z.object({
      to: z.string().min(3).max(120),
      fileId: z.string().optional(),
      title: z.string().max(180).optional(),
      markdownContent: z.string().max(40000).optional(),
      format: z.enum(["pdf", "docx", "md"]).default("pdf"),
      caption: z.string().max(800).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        fileId: { type: "string" },
        title: { type: "string" },
        markdownContent: { type: "string" },
        format: { type: "string", enum: ["pdf", "docx", "md"] },
        caption: { type: "string" },
      },
      required: ["to"],
    },
    requiredScopes: [],
    buildPreview: (input) => {
      const targetPhone = jidToPhone(input.to);
      const displayTarget = targetPhone ? `+${targetPhone}` : input.to;
      return {
        target: `WhatsApp Web Document: ${displayTarget}`,
        title: `Send WhatsApp document to ${displayTarget}`,
        summary: input.fileId
          ? `Workspace attachment${input.caption ? ` — "${input.caption}"` : ""}`
          : `${input.title || "Document"} (${(input.format || "pdf").toUpperCase()})`,
        payload: input,
        consequences: [
          `Sends a document attachment via your connected WhatsApp account to ${displayTarget}.`,
        ],
      };
    },
    execute: async (input, ctx) => {
      const { sendDocumentOrFileViaWhatsApp } = await import("../whatsapp/intelligence");
      return sendDocumentOrFileViaWhatsApp(ctx.auth, input);
    },
  }),
  defineTool({
    name: "task_list",
    description: "List durable personal/business tasks and statuses for the authenticated user.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      status: z.enum(USER_TASK_STATUSES).optional(),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: [...USER_TASK_STATUSES] },
        limit: { type: "integer" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      tasks: await listUserTasks(ctx.auth, { status: input.status, limit: input.limit }),
    }),
  }),
  defineTool({
    name: "task_create",
    description: "Create a durable task with priority and optional due timestamp.",
    risk: "draft",
    idempotent: false,
    inputSchema: CreateUserTaskSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "string", enum: [...USER_TASK_PRIORITIES] },
        status: { type: "string", enum: [...USER_TASK_STATUSES] },
        dueAt: { type: "string" },
        timezone: { type: "string" },
      },
      required: ["title"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      task: await createUserTask(ctx.auth, input, ctx.requestId),
    }),
  }),
  defineTool({
    name: "task_update",
    description: "Update a task status (pending, in_progress, blocked, completed, cancelled) or priority.",
    risk: "draft",
    idempotent: false,
    inputSchema: z.object({
      taskId: z.string().min(1),
      patch: UpdateUserTaskSchema,
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        patch: {
          type: "object",
          properties: {
            status: { type: "string", enum: [...USER_TASK_STATUSES] },
            priority: { type: "string", enum: [...USER_TASK_PRIORITIES] },
            title: { type: "string" },
          },
        },
      },
      required: ["taskId", "patch"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      task: await updateUserTask(ctx.auth, input.taskId, input.patch, ctx.requestId),
    }),
  }),
  defineTool({
    name: "task_detect_commitments",
    description:
      "Scan recent chat turns, WhatsApp threads, CRM interactions, and authorized Gmail unread threads to propose pending tasks and reply-owed commitments with source evidence.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      includeGmail: z.boolean().default(true),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        includeGmail: { type: "boolean" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) =>
      detectAndProposeCommitments(ctx.auth, ctx.requestId, {
        includeGmail: input.includeGmail,
      }),
  }),
  defineTool({
    name: "reminder_list",
    description: "List scheduled reminders, recurrence cadence, and delivery status for the user.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      status: z.string().optional(),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        limit: { type: "integer" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      reminders: await listReminders(ctx.auth, { status: input.status, limit: input.limit }),
    }),
  }),
  defineTool({
    name: "reminder_schedule",
    description:
      "Schedule a durable timezone-aware reminder (in_app or whatsapp_self; supports quiet hours, recurrence, and repeatUntilConfirmed nudges).",
    risk: "draft",
    idempotent: false,
    inputSchema: CreateReminderSchema,
    jsonParametersSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        message: { type: "string" },
        scheduledFor: { type: "string", description: "ISO-8601 UTC datetime" },
        timezone: { type: "string", description: "IANA timezone e.g. Asia/Kolkata" },
        recurrence: { type: "string", enum: ["none", "daily", "weekly", "monthly"] },
        channel: { type: "string", enum: [...REMINDER_CHANNELS] },
        repeatUntilConfirmed: { type: "boolean" },
        repeatIntervalMinutes: { type: "integer" },
        taskId: { type: "string" },
        quietHoursRespect: { type: "boolean" },
      },
      required: ["title", "scheduledFor"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      reminder: await createReminder(ctx.auth, input, ctx.requestId),
    }),
  }),
  defineTool({
    name: "reminder_confirm",
    description: "Confirm and acknowledge a delivered or repeating reminder so repeat-until-confirmed nudges stop cleanly.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({ reminderId: z.string().min(1) }),
    jsonParametersSchema: {
      type: "object",
      properties: { reminderId: { type: "string" } },
      required: ["reminderId"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      reminder: await confirmReminder(ctx.auth, input.reminderId, ctx.requestId),
    }),
  }),
  defineTool({
    name: "memory_list",
    description: "List saved user preferences, shorthand rules, facts, project context, and relationship memories.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      projectId: z.string().optional(),
      includeDisabled: z.boolean().default(false),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        includeDisabled: { type: "boolean" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => ({
      memories: await listMemories(ctx.auth, {
        projectId: input.projectId,
        includeDisabled: input.includeDisabled,
      }),
    }),
  }),
  defineTool({
    name: "memory_save",
    description:
      "Save or update an explicit user preference, working-style rule, shorthand, project fact, or relationship note (automatically blocks secrets).",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      memoryType: z.enum(["preference", "project", "task_state", "fact", "relationship"]).default("preference"),
      key: z.string().trim().min(1).max(120),
      value: z.string().trim().min(1).max(2000),
      confirmed: z.boolean().default(true),
      ttlDays: z.number().int().min(1).max(3650).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        memoryType: { type: "string", enum: ["preference", "project", "task_state", "fact", "relationship"] },
        key: { type: "string" },
        value: { type: "string" },
        confirmed: { type: "boolean" },
        ttlDays: { type: "integer" },
      },
      required: ["key", "value"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const saved = await upsertMemory(ctx.auth, {
        ...input,
        source: "user_explicit",
      });
      await recordAuditLog({
        tenantId: ctx.auth.tenantId,
        userId: ctx.auth.userId,
        requestId: ctx.requestId,
        action: "memory.saved_via_tool",
        resource: `memory:${saved.id}`,
        outcome: "success",
        detail: { memoryType: saved.memoryType, key: saved.key, confirmed: saved.confirmed },
      });
      return { memory: saved };
    },
  }),
  defineTool({
    name: "memory_forget",
    description: "Remove a stored preference or memory matching a key, ID, or description.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      memoryId: z.string().optional(),
      key: z.string().optional(),
      query: z.string().optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        memoryId: { type: "string" },
        key: { type: "string" },
        query: { type: "string" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const removed = await forgetMemoriesByMatch(ctx.auth, input);
      await recordAuditLog({
        tenantId: ctx.auth.tenantId,
        userId: ctx.auth.userId,
        requestId: ctx.requestId,
        action: "memory.forgotten_via_tool",
        resource: `tenant:${ctx.auth.tenantId}`,
        outcome: "success",
        detail: { deletedCount: removed.deletedCount },
      });
      return removed;
    },
  }),
  defineTool({
    name: "mission_create",
    description:
      "Create a durable, resumable multi-step Mission from an objective (optionally starting execution cleanly).",
    risk: "draft",
    idempotent: false,
    inputSchema: z.object({
      title: z.string().min(2).max(200).optional(),
      goal: z.string().min(3).max(2000),
      autoStart: z.boolean().default(false),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        goal: { type: "string" },
        autoStart: { type: "boolean" },
      },
      required: ["goal"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { createMission } = await import("../../missions/service");
      return {
        mission: await createMission(
          ctx.auth,
          { ...input, conversationId: ctx.conversationId },
          ctx.requestId,
        ),
      };
    },
  }),
  defineTool({
    name: "mission_run",
    description: "Run or resume a persisted Mission from its next incomplete step.",
    risk: "draft",
    idempotent: false,
    inputSchema: z.object({ missionId: z.string().min(1) }),
    jsonParametersSchema: {
      type: "object",
      properties: { missionId: { type: "string" } },
      required: ["missionId"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { runOrResumeMission } = await import("../../missions/service");
      return { mission: await runOrResumeMission(ctx.auth, input.missionId, ctx.requestId) };
    },
  }),
  defineTool({
    name: "mission_status",
    description: "List or inspect persisted multi-step Missions, progress percentages, and step outcomes.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({ missionId: z.string().optional() }),
    jsonParametersSchema: {
      type: "object",
      properties: { missionId: { type: "string" } },
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { getMission, listMissions } = await import("../../missions/service");
      if (input.missionId) {
        return { mission: await getMission(ctx.auth, input.missionId) };
      }
      return { missions: await listMissions(ctx.auth) };
    },
  }),
  defineTool({
    name: "search_everything",
    description:
      "Search across all permitted workspace sources at once: past conversations, saved memory, files, tasks, missions, CRM interactions, synced WhatsApp messages, and connected Gmail, Calendar & Drive.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      query: z.string().trim().min(2).max(300),
      includeGoogle: z.boolean().default(true),
      limitPerSource: z.number().int().min(1).max(8).default(4),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        includeGoogle: { type: "boolean" },
        limitPerSource: { type: "integer" },
      },
      required: ["query"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { searchAcrossWorkspace } = await import("../../retrieval/unified-search");
      return searchAcrossWorkspace(ctx.auth, input.query, {
        includeGoogle: input.includeGoogle,
        limitPerSource: input.limitPerSource,
        requestId: ctx.requestId,
      });
    },
  }),
  defineTool({
    name: "today_briefing",
    description:
      "Assemble a structured executive summary of today's tasks, proposed commitments, pending reminders, pending approvals, active missions, unread WhatsApp chats, and upcoming meetings.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({}),
    jsonParametersSchema: { type: "object", properties: {} },
    requiredScopes: [],
    execute: async (_input, ctx) => {
      const { buildTodayBriefingSummary } = await import("../../tasks/briefings");
      return buildTodayBriefingSummary(ctx.auth);
    },
  }),
  defineTool({
    name: "meeting_brief",
    description:
      "Prepare an evidence-grounded pre-meeting brief for an upcoming calendar event, joining attendees, emails, CRM history, tasks, and WhatsApp chats.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({
      query: z.string().max(200).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { prepareMeetingBrief } = await import("../../tasks/briefings");
      return prepareMeetingBrief(ctx.auth, {
        query: input.query,
        requestId: ctx.requestId,
      });
    },
  }),
  defineTool({
    name: "skill_list",
    description: "List user-defined custom Playbooks / Skills with trigger phrases and steps.",
    risk: "read",
    idempotent: true,
    inputSchema: z.object({}),
    jsonParametersSchema: { type: "object", properties: {} },
    requiredScopes: [],
    execute: async (_input, ctx) => {
      const { listSkills } = await import("../../skills/service");
      return { skills: await listSkills(ctx.auth) };
    },
  }),
  defineTool({
    name: "skill_save",
    description:
      "Save a repeatable custom Skill / Playbook (procedure, trigger phrases, steps, output format). Revisions are tracked automatically; cannot override system security policies.",
    risk: "draft",
    idempotent: false,
    inputSchema: z.object({
      name: z.string().trim().min(2).max(120),
      purpose: z.string().trim().min(3).max(500),
      triggerPhrases: z.array(z.string().trim().min(2).max(120)).min(1).max(20),
      steps: z.array(z.string().trim().min(2).max(400)).min(1).max(25),
      outputFormat: z.string().trim().max(400).optional(),
      restrictions: z.string().trim().max(400).optional(),
    }),
    jsonParametersSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        purpose: { type: "string" },
        triggerPhrases: { type: "array", items: { type: "string" } },
        steps: { type: "array", items: { type: "string" } },
        outputFormat: { type: "string" },
        restrictions: { type: "string" },
      },
      required: ["name", "purpose", "triggerPhrases", "steps"],
    },
    requiredScopes: [],
    execute: async (input, ctx) => {
      const { createSkill } = await import("../../skills/service");
      return { skill: await createSkill(ctx.auth, input, ctx.requestId) };
    },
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

  if (record.status !== "pending" && record.status !== "failed") {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Approval "${approvalId}" cannot be approved because status is "${record.status}".`,
    });
  }
  const isRetry = record.status === "failed";

  const tool =
    getRegisteredTool(record.toolName) ??
    (await findPermittedMcpToolByName(ctx, record.toolName));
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
  const flowMeta = extractFlowApprovalMetadata(record.payloadJson);
  const missionMeta = extractMissionApprovalMetadata(record.payloadJson);

  // Verify expiry and argument-hash integrity BEFORE claiming the approval
  const integrity = inspectApprovalIntegrity(record);
  if (!integrity.valid) {
    if (integrity.reason === "expired") {
      await prisma.approval.updateMany({
        where: {
          id: record.id,
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          status: { in: ["pending", "failed"] },
        },
        data: { status: "expired", decidedAt: new Date() },
      });
      if (flowMeta?.flowRunId) {
        await syncWorkflowRunApprovalOutcome({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          flowRunId: flowMeta.flowRunId,
          flowId: flowMeta.flowId,
          flowNodeId: flowMeta.flowNodeId,
          approvalId: record.id,
          outcome: "rejected",
          error: integrity.message,
        });
      }
      if (missionMeta?.missionId && missionMeta?.missionStepId) {
        await syncMissionStepApprovalOutcome({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          missionId: missionMeta.missionId,
          missionStepId: missionMeta.missionStepId,
          approvalId: record.id,
          outcome: "rejected",
          error: integrity.message,
        });
      }
      await recordAuditLog({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        requestId,
        action: "approval.expired",
        resource: `approval:${record.id}`,
        outcome: "blocked",
        detail: { toolName: record.toolName },
      });
      throw new MatrixError({
        code: "VALIDATION_ERROR",
        statusCode: 410,
        message: integrity.message,
      });
    }

    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "approval.tampered",
      resource: `approval:${record.id}`,
      outcome: "blocked",
      detail: { toolName: record.toolName },
    });
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: integrity.message,
    });
  }

  // Atomically claim the approval so concurrent requests cannot double-execute it
  const claimed = await prisma.approval.updateMany({
    where: {
      id: record.id,
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      status: { in: ["pending", "failed"] },
    },
    data: { status: "approved", decidedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      statusCode: 409,
      message: `Approval "${approvalId}" has already been claimed or decided.`,
    });
  }
  if (isRetry) {
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "approval.retried",
      resource: `approval:${record.id}`,
      outcome: "success",
      detail: { toolName: record.toolName },
    });
  }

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
    if (flowMeta?.flowRunId) {
      await syncWorkflowRunApprovalOutcome({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        flowRunId: flowMeta.flowRunId,
        flowId: flowMeta.flowId,
        flowNodeId: flowMeta.flowNodeId,
        approvalId: record.id,
        outcome: "executed",
        result: result.output,
      });
    }
    if (missionMeta?.missionId && missionMeta?.missionStepId) {
      await syncMissionStepApprovalOutcome({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        missionId: missionMeta.missionId,
        missionStepId: missionMeta.missionStepId,
        approvalId: record.id,
        outcome: "executed",
        result: result.output,
      });
    }
    return { approval: updated, result };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Execution failed";
    await prisma.approval.update({
      where: { id: record.id },
      data: {
        status: "failed",
        resultJson: JSON.stringify({
          error: errMsg,
        }),
      },
    });
    if (flowMeta?.flowRunId) {
      await syncWorkflowRunApprovalOutcome({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        flowRunId: flowMeta.flowRunId,
        flowId: flowMeta.flowId,
        flowNodeId: flowMeta.flowNodeId,
        approvalId: record.id,
        outcome: "failed",
        error: errMsg,
      });
    }
    if (missionMeta?.missionId && missionMeta?.missionStepId) {
      await syncMissionStepApprovalOutcome({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        missionId: missionMeta.missionId,
        missionStepId: missionMeta.missionStepId,
        approvalId: record.id,
        outcome: "failed",
        error: errMsg,
      });
    }
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "approval.execution_failed",
      resource: `approval:${record.id}`,
      outcome: "failure",
      detail: {
        toolName: record.toolName,
        error: errMsg,
      },
    });
    throw err;
  }
}
