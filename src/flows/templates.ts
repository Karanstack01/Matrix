import type { FlowEdge, FlowNode, FlowViewport } from "./types";

export interface FlowTemplateDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  badge: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: FlowViewport;
}

export const FLOW_TEMPLATES: FlowTemplateDefinition[] = [
  {
    id: "form-sheet-ai-email",
    name: "Form → Google Sheet → MATRIX AI Personalized Email",
    category: "Lead & CRM Automation",
    badge: "RECOMMENDED",
    description:
      "Captures responses from a live hosted Form, appends each submission to a Google Sheet / MATRIX Table, asks MATRIX AI to draft a personalized reply, and emails or queues approval for the recipient.",
    viewport: { zoom: 1, panX: 0, panY: 0, edgeStyle: "step", viewMode: "standard" },
    nodes: [
      {
        id: "node_form_1",
        type: "trigger_form",
        label: "Customer Inquiry Form",
        subtitle: "Public hosted form & sample test trigger",
        position: { x: 60, y: 150 },
        config: {
          formTitle: "Request a Personalized MATRIX Consultation",
          formDescription:
            "Submit your details below. MATRIX logs your response to Google Sheets and sends a tailored response.",
          submitLabel: "Submit Inquiry",
          fields: [
            {
              key: "name",
              label: "Full Name",
              type: "text",
              required: true,
              placeholder: "Aarav Sharma",
            },
            {
              key: "email",
              label: "Work Email",
              type: "email",
              required: true,
              placeholder: "aarav@company.com",
            },
            {
              key: "company",
              label: "Company Name",
              type: "text",
              required: false,
              placeholder: "Apex Textiles Pvt Ltd",
            },
            {
              key: "inquiry",
              label: "How can we help?",
              type: "textarea",
              required: true,
              placeholder: "Looking to automate vendor onboarding and monthly ops reporting...",
            },
          ],
          samplePayload: {
            name: "Aarav Sharma",
            email: "aarav@apextextiles.example",
            company: "Apex Textiles Pvt Ltd",
            inquiry: "Need to automate supplier quote comparison and dispatch SOP reporting.",
          },
        },
      },
      {
        id: "node_sheet_1",
        type: "action_google_sheet",
        label: "Append to Google Sheet",
        subtitle: "Store response in MATRIX Sheet + Google Sheets",
        position: { x: 400, y: 80 },
        config: {
          sheetMode: "both",
          sheetOperation: "append_row",
          sheetName: "Form Responses",
          range: "Form Responses!A:Z",
          spreadsheetId: "",
          includeTimestamp: true,
          columns: [
            { header: "Name", valueTemplate: "{{trigger.name}}" },
            { header: "Email", valueTemplate: "{{trigger.email}}" },
            { header: "Company", valueTemplate: "{{trigger.company}}" },
            { header: "Inquiry", valueTemplate: "{{trigger.inquiry}}" },
          ],
        },
      },
      {
        id: "node_ai_1",
        type: "ai_agent",
        label: "MATRIX AI Personalizer",
        subtitle: "Draft tailored email from form + sheet context",
        position: { x: 750, y: 170 },
        config: {
          agentId: "email",
          modelPreference: "auto",
          temperature: 0.3,
          systemInstruction:
            "You are MATRIX Executive Communications Specialist. Analyze the form submission and craft a warm, concise, actionable response tailored to the sender's company and specific request. Never invent fake prices or unverified commitments.",
          promptTemplate:
            "Create a personalized email reply for {{trigger.name}} ({{trigger.email}}) from {{trigger.company}}.\nTheir inquiry: {{trigger.inquiry}}\nTotal logged submissions in sheet: {{sheet.rowCount}}.\nReturn clear subject and email body addressing their needs and proposing concrete next steps.",
          outputFields: [
            { key: "personalizedSubject", description: "Concise email subject line" },
            { key: "personalizedBody", description: "Complete personalized plain-text email body" },
            { key: "priority", description: "Lead priority level: high | medium | normal" },
          ],
        },
      },
      {
        id: "node_email_1",
        type: "action_email",
        label: "Send Personalized Email",
        subtitle: "Gmail / Approval Queue to Form Recipient",
        position: { x: 1110, y: 170 },
        config: {
          deliveryMode: "approval_queue",
          allowUnattendedSend: false,
          toTemplate: "{{trigger.email}}",
          subjectTemplate: "{{ai.personalizedSubject}}",
          bodyTemplate: "{{ai.personalizedBody}}",
        },
      },
    ],
    edges: [
      { id: "e_form_sheet", source: "node_form_1", sourceHandle: "default", target: "node_sheet_1", targetHandle: "default" },
      { id: "e_sheet_ai", source: "node_sheet_1", sourceHandle: "default", target: "node_ai_1", targetHandle: "default" },
      { id: "e_ai_email", source: "node_ai_1", sourceHandle: "default", target: "node_email_1", targetHandle: "default" },
    ],
  },
  {
    id: "sheet-ai-outreach",
    name: "Google Sheet Reader → MATRIX AI Insights → Gmail Draft",
    category: "Google Sheets & Gmail",
    badge: "SHEETS SYNC",
    description:
      "Reads lead or vendor rows from a Google Sheet / MATRIX Sheet, summarizes anomalies and follow-ups using MATRIX AI, and generates Gmail drafts.",
    viewport: { zoom: 1, panX: 0, panY: 0, edgeStyle: "step", viewMode: "standard" },
    nodes: [
      {
        id: "node_start_1",
        type: "trigger_manual",
        label: "Sheet Sync Trigger",
        subtitle: "Run manually or via scheduled trigger",
        position: { x: 60, y: 150 },
        config: {
          samplePayload: {
            recipientEmail: "ops-lead@company.example",
            batchFocus: "Q4 Open Vendor Quotes",
          },
        },
      },
      {
        id: "node_sheet_read",
        type: "action_google_sheet",
        label: "Read Google Sheet Rows",
        subtitle: "Pull structured table records",
        position: { x: 390, y: 150 },
        config: {
          sheetMode: "both",
          sheetOperation: "read_rows",
          sheetName: "Form Responses",
          range: "Form Responses!A1:Z50",
          spreadsheetId: "",
          includeTimestamp: true,
          columns: [],
        },
      },
      {
        id: "node_ai_summary",
        type: "ai_agent",
        label: "MATRIX Sheet Analyst",
        subtitle: "Analyze rows & generate executive digest",
        position: { x: 730, y: 150 },
        config: {
          agentId: "ops",
          modelPreference: "auto",
          temperature: 0.25,
          systemInstruction:
            "Analyze the attached spreadsheet records deterministically. Highlight key counts, open requests, urgent items, and clean next steps.",
          promptTemplate:
            "Focus: {{trigger.batchFocus}}\nRow count: {{sheet.rowCount}}\nRows JSON: {{sheet.rowsJson}}\nDraft a concise briefing email summarizing insights and recommended follow-ups.",
          outputFields: [
            { key: "personalizedSubject", description: "Digest subject" },
            { key: "personalizedBody", description: "Digest body" },
          ],
        },
      },
      {
        id: "node_draft_1",
        type: "action_email",
        label: "Queue / Draft Digest Email",
        subtitle: "Prepares Gmail draft or approval item",
        position: { x: 1080, y: 150 },
        config: {
          deliveryMode: "approval_queue",
          allowUnattendedSend: false,
          toTemplate: "{{trigger.recipientEmail}}",
          subjectTemplate: "{{ai.personalizedSubject}}",
          bodyTemplate: "{{ai.personalizedBody}}",
        },
      },
    ],
    edges: [
      { id: "e_1", source: "node_start_1", sourceHandle: "default", target: "node_sheet_read", targetHandle: "default" },
      { id: "e_2", source: "node_sheet_read", sourceHandle: "default", target: "node_ai_summary", targetHandle: "default" },
      { id: "e_3", source: "node_ai_summary", sourceHandle: "default", target: "node_draft_1", targetHandle: "default" },
    ],
  },
  {
    id: "webhook-ai-router",
    name: "Webhook → MATRIX AI Triage → Conditional Branching",
    category: "Event Routing & Alerts",
    badge: "BRANCHING",
    description:
      "Accepts external webhook payloads (CRM, Typeform, Tally, ERP), classifies urgency with MATRIX AI, and branches between urgent outreach or SOP archival.",
    viewport: { zoom: 1, panX: 0, panY: 0, edgeStyle: "step", viewMode: "standard" },
    nodes: [
      {
        id: "node_hook_1",
        type: "trigger_webhook",
        label: "Incoming Webhook",
        subtitle: "POST JSON to flow webhook endpoint",
        position: { x: 50, y: 170 },
        config: {
          samplePayload: {
            customerName: "Priya Nair",
            email: "priya@meridian.example",
            ticketText: "Urgent: production line PO shipment delayed by 48 hours",
          },
        },
      },
      {
        id: "node_ai_triage",
        type: "ai_agent",
        label: "MATRIX AI Triage",
        subtitle: "Classify severity & generate response",
        position: { x: 370, y: 170 },
        config: {
          agentId: "ops",
          modelPreference: "auto",
          temperature: 0.2,
          systemInstruction:
            "Classify the incoming webhook ticket severity ('urgent' or 'standard') and write a tailored response.",
          promptTemplate:
            "Customer: {{trigger.customerName}} ({{trigger.email}})\nTicket: {{trigger.ticketText}}",
          outputFields: [
            { key: "severity", description: "urgent or standard" },
            { key: "personalizedSubject", description: "Reply email subject" },
            { key: "personalizedBody", description: "Draft reply email" },
          ],
        },
      },
      {
        id: "node_cond_1",
        type: "logic_condition",
        label: "Is Urgent?",
        subtitle: "Depends on ai.severity == urgent",
        position: { x: 700, y: 170 },
        config: {
          fieldPath: "ai.severity",
          operator: "contains",
          compareValue: "urgent",
        },
      },
      {
        id: "node_email_urgent",
        type: "action_email",
        label: "Priority Response Queue",
        subtitle: "Queue immediate client acknowledgment",
        position: { x: 1050, y: 80 },
        config: {
          deliveryMode: "approval_queue",
          allowUnattendedSend: false,
          toTemplate: "{{trigger.email}}",
          subjectTemplate: "[URGENT] {{ai.personalizedSubject}}",
          bodyTemplate: "{{ai.personalizedBody}}",
        },
      },
      {
        id: "node_sheet_log",
        type: "action_google_sheet",
        label: "Log Standard Ticket",
        subtitle: "Append to MATRIX / Google Sheet",
        position: { x: 1050, y: 270 },
        config: {
          sheetMode: "matrix_sheet",
          sheetOperation: "append_row",
          sheetName: "Triage Log",
          includeTimestamp: true,
          columns: [
            { header: "Customer", valueTemplate: "{{trigger.customerName}}" },
            { header: "Email", valueTemplate: "{{trigger.email}}" },
            { header: "Severity", valueTemplate: "{{ai.severity}}" },
          ],
        },
      },
    ],
    edges: [
      { id: "ew_1", source: "node_hook_1", sourceHandle: "default", target: "node_ai_triage", targetHandle: "default" },
      { id: "ew_2", source: "node_ai_triage", sourceHandle: "default", target: "node_cond_1", targetHandle: "default" },
      { id: "ew_true", source: "node_cond_1", sourceHandle: "true", target: "node_email_urgent", targetHandle: "default", label: "Urgent" },
      { id: "ew_false", source: "node_cond_1", sourceHandle: "false", target: "node_sheet_log", targetHandle: "default", label: "Standard" },
    ],
  },
  {
    id: "form-doc-whatsapp",
    name: "Form → PDF Document → WhatsApp Web Notification",
    category: "WhatsApp & Document Automation",
    badge: "WHATSAPP",
    description:
      "Captures customer Name & WhatsApp Mobile via hosted Form, generates a signed downloadable PDF proposal/receipt, and sends or queues a WhatsApp Web message via your paired Linked Device.",
    viewport: { zoom: 1, panX: 0, panY: 0, edgeStyle: "step", viewMode: "standard" },
    nodes: [
      {
        id: "node_wa_form_1",
        type: "trigger_form",
        label: "Customer Inquiry & WhatsApp Form",
        subtitle: "Collects name, phone & quote request",
        position: { x: 50, y: 150 },
        config: {
          formTitle: "Request Instant Proposal on WhatsApp",
          formDescription:
            "Enter your mobile number to receive a structured PDF summary directly on WhatsApp.",
          submitLabel: "Generate & Send",
          fields: [
            { key: "name", label: "Full Name", type: "text", required: true, placeholder: "Aarav Sharma" },
            { key: "phone", label: "WhatsApp Mobile", type: "tel", required: true, placeholder: "9876543210" },
            { key: "company", label: "Company Name", type: "text", required: false, placeholder: "Apex Textiles" },
            { key: "details", label: "Request Summary", type: "textarea", required: true, placeholder: "Need monthly supply quote & delivery terms" },
          ],
          samplePayload: {
            name: "Aarav Sharma",
            phone: "9876543210",
            company: "Apex Textiles",
            details: "Automated quote & dispatch SOP pack",
          },
        },
      },
      {
        id: "node_wa_doc_1",
        type: "action_document",
        label: "Generate PDF Proposal",
        subtitle: "Creates signed downloadable PDF",
        position: { x: 400, y: 150 },
        config: {
          docType: "project_proposal",
          docOutputFormat: "pdf",
          docGenerationMode: "structured_template",
          saveToFiles: true,
          titleTemplate: "Proposal — {{trigger.company}}",
          objectiveTemplate: "Prepared for {{trigger.name}}: {{trigger.details}}",
        },
      },
      {
        id: "node_wa_send_1",
        type: "action_whatsapp",
        label: "Send via WhatsApp Web",
        subtitle: "Paired Linked Device + PDF link",
        position: { x: 750, y: 150 },
        config: {
          waMode: "document",
          waDeliveryMode: "approval_queue",
          waAllowUnattendedSend: false,
          waRecipientTemplate: "{{trigger.phone}}",
          waTextTemplate: "Hi {{trigger.name}}, your {{doc.title}} PDF is ready.",
          waFileUrlTemplate: "{{doc.publicDownloadUrl}}",
          waFilenameTemplate: "{{doc.filename}}",
        },
      },
    ],
    edges: [
      { id: "ew_doc_1", source: "node_wa_form_1", sourceHandle: "default", target: "node_wa_doc_1", targetHandle: "default" },
      { id: "ew_doc_2", source: "node_wa_doc_1", sourceHandle: "default", target: "node_wa_send_1", targetHandle: "default" },
    ],
  },
];

export function getFlowTemplate(templateId?: string): FlowTemplateDefinition | undefined {
  if (!templateId) return undefined;
  return FLOW_TEMPLATES.find((t) => t.id === templateId);
}
