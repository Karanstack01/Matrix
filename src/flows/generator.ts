import { z } from "zod";
import type { AuthContext } from "../database/client";
import { generateViaGateway } from "../model-gateway/gateway";
import { FLOW_TEMPLATES } from "./templates";
import {
  FLOW_NODE_TYPES,
  FlowEdgeSchema,
  FlowNodeSchema,
  type FlowEdge,
  type FlowNode,
  type FlowViewport,
} from "./types";

const AiGeneratedFlowSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(400).optional(),
  nodes: z.array(FlowNodeSchema).min(1).max(25),
  edges: z.array(FlowEdgeSchema).max(50),
});

export interface GeneratedFlowOutput {
  name: string;
  description: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: FlowViewport;
  generatedBy: "matrix_ai" | "deterministic_synthesizer";
  providerId?: string;
  modelId?: string;
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return fenced?.[1] ? fenced[1].trim() : trimmed;
}

function synthesizeFlowFromKeywords(prompt: string): GeneratedFlowOutput {
  const lower = prompt.toLowerCase();
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  let cursorX = 60;
  const baseY = 160;
  let lastId: string | null = null;
  let stepCounter = 1;

  const pushNode = (
    node: Omit<FlowNode, "position">,
    opts?: { handleFrom?: string; label?: string; yOffset?: number },
  ) => {
    const built: FlowNode = {
      ...node,
      position: { x: cursorX, y: baseY + (opts?.yOffset ?? 0) },
    };
    nodes.push(built);
    if (lastId) {
      edges.push({
        id: `edge_synth_${stepCounter++}`,
        source: lastId,
        sourceHandle: opts?.handleFrom ?? "default",
        target: built.id,
        targetHandle: "default",
        ...(opts?.label ? { label: opts.label } : {}),
      });
    }
    lastId = built.id;
    cursorX += 340;
    return built;
  };

  if (lower.includes("webhook") && !lower.includes("form")) {
    pushNode({
      id: "node_trigger_1",
      type: "trigger_webhook",
      label: "Incoming Webhook",
      subtitle: "Receives JSON webhook events",
      config: {
        samplePayload: {
          name: "Customer Name",
          email: "customer@company.example",
          message: prompt.slice(0, 120),
        },
      },
    });
  } else if (lower.includes("form") || lower.includes("lead") || lower.includes("intake") || lower.includes("survey")) {
    pushNode({
      id: "node_form_1",
      type: "trigger_form",
      label: "Automation Intake Form",
      subtitle: "Hosted form capturing responses",
      config: {
        formTitle: "Submission Form",
        formDescription: "Complete the form below to trigger this MATRIX automation.",
        submitLabel: "Submit",
        fields: [
          { key: "name", label: "Full Name", type: "text", required: true, placeholder: "Aarav Mehta" },
          { key: "email", label: "Email Address", type: "email", required: true, placeholder: "aarav@company.com" },
          { key: "company", label: "Company", type: "text", required: false, placeholder: "Acme Industries" },
          { key: "details", label: "Details / Request", type: "textarea", required: true, placeholder: "Enter details..." },
        ],
        samplePayload: {
          name: "Aarav Mehta",
          email: "aarav@acme.example",
          company: "Acme Industries",
          details: "Interested in Q4 supply automation & onboarding.",
        },
      },
    });
  } else {
    pushNode({
      id: "node_manual_1",
      type: "trigger_manual",
      label: "Start Stage",
      subtitle: "Manual / scheduled flow trigger",
      config: {
        samplePayload: {
          name: "Operations Lead",
          email: "ops@company.example",
          topic: prompt.slice(0, 140),
        },
      },
    });
  }

  if (lower.includes("sheet") || lower.includes("excel") || lower.includes("spreadsheet") || lower.includes("table")) {
    const isRead = lower.includes("read") && !lower.includes("add") && !lower.includes("append") && !lower.includes("save");
    pushNode({
      id: "node_sheet_1",
      type: "action_google_sheet",
      label: isRead ? "Read Google Sheet" : "Append to Google Sheet",
      subtitle: isRead ? "Read sheet rows for MATRIX AI" : "Sync response into Google Sheet",
      config: {
        sheetMode: "both",
        sheetOperation: isRead ? "read_rows" : "append_row",
        sheetName: "Responses",
        range: isRead ? "Responses!A1:Z100" : "Responses!A:Z",
        includeTimestamp: true,
        columns: isRead
          ? []
          : [
              { header: "Name", valueTemplate: "{{trigger.name}}" },
              { header: "Email", valueTemplate: "{{trigger.email}}" },
              { header: "Company", valueTemplate: "{{trigger.company}}" },
              { header: "Details", valueTemplate: "{{trigger.details}}" },
            ],
      },
    });
  }

  if (lower.includes("ai") || lower.includes("matrix") || lower.includes("personal") || lower.includes("analy") || lower.includes("summar")) {
    pushNode({
      id: "node_ai_1",
      type: "ai_agent",
      label: "MATRIX AI Agent",
      subtitle: "Analyze input & craft personalized output",
      config: {
        agentId: lower.includes("email") || lower.includes("mail") ? "email" : "general",
        modelPreference: "auto",
        temperature: 0.3,
        systemInstruction:
          "Process the workflow input cleanly and produce personalized, accurate structured output aligned with MATRIX safety guidelines.",
        promptTemplate:
          `Goal: ${prompt.slice(0, 400)}\nSender: {{trigger.name}} ({{trigger.email}})\nCompany: {{trigger.company}}\nDetails: {{trigger.details}}\nSheet rows context: {{sheet.rowCount}}`,
        outputFields: [
          { key: "personalizedSubject", description: "Email or action subject line" },
          { key: "personalizedBody", description: "Tailored response text for the recipient" },
          { key: "summary", description: "Brief structured summary" },
        ],
      },
    });
  }

  if (lower.includes("if ") || lower.includes("condition") || lower.includes("depend") || lower.includes("branch")) {
    const condNode = pushNode({
      id: "node_cond_1",
      type: "logic_condition",
      label: "Depends on Check",
      subtitle: "Branch True & False conditions",
      config: {
        fieldPath: "trigger.email",
        operator: "not_empty",
        compareValue: "",
        logicCombinator: "all",
        conditions: [
          { id: "cond_1", fieldPath: "trigger.email", operator: "not_empty", compareValue: "" },
        ],
        trueLabel: "True",
        falseLabel: "False",
      },
    });
    lastId = condNode.id;
  }

  if (lower.includes("wait") || lower.includes("delay") || lower.includes("timer")) {
    pushNode({
      id: "node_delay_1",
      type: "logic_delay",
      label: "Timer Delay",
      subtitle: "Pause before next step",
      config: { durationMs: 1000, timerLabel: "1s safeguard pause" },
    });
  }

  if (lower.includes("doc") || lower.includes("pdf") || lower.includes("sop") || lower.includes("report")) {
    const condPrev = nodes.find((n) => n.type === "logic_condition");
    pushNode(
      {
        id: "node_doc_1",
        type: "action_document",
        label: "Generate Document",
        subtitle: "Export real PDF/DOCX & save to Files",
        config: {
          docType: lower.includes("sop") ? "sop" : "process_workflow",
          docOutputFormat: "pdf",
          docGenerationMode: "ai_generate",
          saveToFiles: true,
          titleTemplate: "Workflow Document — {{trigger.company}}",
          objectiveTemplate: "{{ai.summary}}",
        },
      },
      condPrev && lastId === condPrev.id ? { handleFrom: "true", label: "True", yOffset: -90 } : undefined,
    );
  }

  if (lower.includes("email") || lower.includes("gmail") || lower.includes("mail") || lower.includes("send")) {
    const condPrev = nodes.find((n) => n.type === "logic_condition");
    const branchFromCond = condPrev && !edges.some((e) => e.source === condPrev.id && e.sourceHandle === "false") && edges.some((e) => e.source === condPrev.id && e.sourceHandle === "true");
    if (branchFromCond && condPrev) {
      const built: FlowNode = {
        id: "node_email_1",
        type: "action_email",
        label: "Send Personalized Email",
        subtitle: "Queue approval or Gmail draft/send",
        position: { x: cursorX - 340, y: baseY + 110 },
        config: {
          deliveryMode: "approval_queue",
          allowUnattendedSend: false,
          toTemplate: "{{trigger.email}}",
          subjectTemplate: "{{ai.personalizedSubject}}",
          bodyTemplate: "{{ai.personalizedBody}}",
        },
      };
      nodes.push(built);
      edges.push({
        id: `edge_synth_${stepCounter++}`,
        source: condPrev.id,
        sourceHandle: "false",
        target: built.id,
        targetHandle: "default",
        label: "False",
      });
    } else if (!lower.includes("whatsapp")) {
      pushNode(
        {
          id: "node_email_1",
          type: "action_email",
          label: "Send Personalized Email",
          subtitle: "Queue approval or Gmail draft/send",
          config: {
            deliveryMode: "approval_queue",
            allowUnattendedSend: false,
            toTemplate: "{{trigger.email}}",
            subjectTemplate: "{{ai.personalizedSubject}}",
            bodyTemplate: "{{ai.personalizedBody}}",
          },
        },
        condPrev && lastId === condPrev.id ? { handleFrom: "true", label: "True" } : undefined,
      );
    }
  }

  if (lower.includes("whatsapp") || lower.includes("wa ")) {
    const docPrev = nodes.find((n) => n.type === "action_document");
    const condPrev = nodes.find((n) => n.type === "logic_condition");
    pushNode(
      {
        id: "node_whatsapp_1",
        type: "action_whatsapp",
        label: "Send WhatsApp Message",
        subtitle: "WhatsApp Web Linked Device",
        config: {
          waMode: docPrev ? "document" : "text",
          waDeliveryMode: "approval_queue",
          waAllowUnattendedSend: false,
          waRecipientTemplate: "{{trigger.phone}}",
          waTextTemplate: "Hi {{trigger.name}}, {{ai.summary}}",
          ...(docPrev ? { waFileUrlTemplate: "{{doc.publicDownloadUrl}}", waFilenameTemplate: "{{doc.filename}}" } : {}),
        },
      },
      condPrev && lastId === condPrev.id ? { handleFrom: "true", label: "True" } : undefined,
    );
  }

  if (lower.includes("http") || lower.includes("api") || lower.includes("slack") || lower.includes("webhook")) {
    if (nodes.every((n) => n.type !== "action_email") && nodes.length < 3) {
      pushNode({
        id: "node_http_1",
        type: "action_http",
        label: "HTTP Request",
        subtitle: "Notify external endpoint",
        config: {
          httpMethod: "POST",
          httpUrl: "https://httpbin.org/post",
          httpBodyTemplate: JSON.stringify({ summary: "{{ai.summary}}", from: "{{trigger.email}}" }, null, 2),
        },
      });
    }
  }

  if (nodes.length === 1) {
    const rec = FLOW_TEMPLATES[0]!;
    return {
      name: rec.name,
      description: rec.description,
      nodes: rec.nodes,
      edges: rec.edges,
      viewport: rec.viewport,
      generatedBy: "deterministic_synthesizer",
    };
  }

  const cleanTitle = prompt.trim().slice(0, 64).replace(/\s+/g, " ");
  return {
    name: cleanTitle.length >= 6 ? cleanTitle : "Custom MATRIX Automation Flow",
    description: `Generated workflow for: ${prompt.trim().slice(0, 220)}`,
    nodes,
    edges,
    viewport: { zoom: 1, panX: 0, panY: 0, edgeStyle: "step", viewMode: "standard" },
    generatedBy: "deterministic_synthesizer",
  };
}

export async function generateFlowGraphFromPrompt(
  ctx: AuthContext,
  requestId: string,
  prompt: string,
): Promise<GeneratedFlowOutput> {
  try {
    const gw = await generateViaGateway(
      {
        system: [
          "You design n8n / Make.com style multi-step automation graphs for MATRIX Flow Studio.",
          `Allowed node.type values strictly: ${FLOW_NODE_TYPES.join(", ")}.`,
          "Return ONLY raw valid JSON matching { name, description, nodes: [{ id, type, label, subtitle, position: {x, y}, config }], edges: [{ id, source, sourceHandle, target, targetHandle, label? }] }.",
          "Layout nodes left-to-right cleanly with ~340px horizontal spacing starting at x=60, y=150.",
          "Available template variables use double braces like {{trigger.email}}, {{trigger.phone}}, {{sheet.rowCount}}, {{ai.personalizedSubject}}, {{ai.personalizedBody}}, {{doc.publicDownloadUrl}}.",
          "For action_email ALWAYS set deliveryMode: 'approval_queue' and allowUnattendedSend: false, and for action_whatsapp ALWAYS set waDeliveryMode: 'approval_queue' and waAllowUnattendedSend: false by default for safety.",
        ].join("\n"),
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
        responseFormat: "json",
      },
      {
        auth: ctx,
        requestId,
        taskType: "automation",
        complexity: "moderate",
        requiredCapabilities: ["text"],
        allowFailover: true,
      },
    );

    if (
      gw.route.providerId !== "mock" &&
      gw.response.text &&
      !gw.response.text.includes("[SIMULATED LOCAL ADAPTER]")
    ) {
      const parsedJson = JSON.parse(stripJsonCodeFence(gw.response.text)) as unknown;
      const validated = AiGeneratedFlowSchema.safeParse(parsedJson);
      if (validated.success) {
        return {
          name: validated.data.name,
          description:
            validated.data.description ??
            `MATRIX AI workflow for: ${prompt.slice(0, 180)}`,
          nodes: validated.data.nodes,
          edges: validated.data.edges,
          viewport: { zoom: 1, panX: 0, panY: 0, edgeStyle: "step", viewMode: "standard" },
          generatedBy: "matrix_ai",
          providerId: gw.route.providerId,
          modelId: gw.route.modelId,
        };
      }
    }
  } catch {
    // Fallback deterministically when AI providers are unavailable or response fails validation
  }

  return synthesizeFlowFromKeywords(prompt);
}
