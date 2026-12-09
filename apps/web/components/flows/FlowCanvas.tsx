"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  GitBranch,
  Globe,
  Link2,
  Mail,
  Maximize2,
  MessageCircle,
  Minus,
  Pencil,
  Play,
  Plus,
  Redo2,
  Save,
  Sparkles,
  StickyNote,
  Table2,
  Trash2,
  Undo2,
  Webhook,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import { MatrixOrb } from "@/components/Brand";
import type {
  FlowEdge,
  FlowNode,
  FlowNodeType,
  FlowStepTrace,
  FlowViewport,
} from "@matrix/flows/types";

export interface PaletteStepDefinition {
  type: FlowNodeType;
  label: string;
  subtitle: string;
  accentClass: string;
  chipClass: string;
  iconName:
    | "form"
    | "condition"
    | "webhook"
    | "schedule"
    | "email"
    | "whatsapp"
    | "delay"
    | "document"
    | "sheet"
    | "ai"
    | "http"
    | "note";
}

export const PALETTE_STEPS: PaletteStepDefinition[] = [
  {
    type: "trigger_form",
    label: "Form",
    subtitle: "Hosted form trigger",
    accentClass: "border-amber-400/50 text-amber-300",
    chipClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    iconName: "form",
  },
  {
    type: "logic_condition",
    label: "Depends on",
    subtitle: "Conditional branch",
    accentClass: "border-sky-400/50 text-sky-300",
    chipClass: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    iconName: "condition",
  },
  {
    type: "trigger_webhook",
    label: "Webhook",
    subtitle: "HTTP POST trigger",
    accentClass: "border-violet-400/50 text-violet-300",
    chipClass: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    iconName: "webhook",
  },
  {
    type: "trigger_schedule",
    label: "Schedule / Cron",
    subtitle: "Recurring DB timer",
    accentClass: "border-cyan-400/50 text-cyan-300",
    chipClass: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    iconName: "schedule",
  },
  {
    type: "action_email",
    label: "Message / Email",
    subtitle: "Gmail draft or send",
    accentClass: "border-orange-400/50 text-orange-300",
    chipClass: "bg-orange-500/15 text-orange-300 border-orange-500/30",
    iconName: "email",
  },
  {
    type: "action_whatsapp",
    label: "WhatsApp",
    subtitle: "WhatsApp Web Linked Device",
    accentClass: "border-emerald-400/50 text-emerald-300",
    chipClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    iconName: "whatsapp",
  },
  {
    type: "logic_delay",
    label: "Delay / Timer",
    subtitle: "Timed step pause",
    accentClass: "border-cyan-400/50 text-cyan-300",
    chipClass: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    iconName: "delay",
  },
  {
    type: "action_document",
    label: "Document",
    subtitle: "Generate deliverable",
    accentClass: "border-indigo-400/50 text-indigo-300",
    chipClass: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    iconName: "document",
  },
  {
    type: "action_google_sheet",
    label: "Google Sheet",
    subtitle: "Read or append rows",
    accentClass: "border-emerald-400/50 text-emerald-300",
    chipClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    iconName: "sheet",
  },
  {
    type: "ai_agent",
    label: "MATRIX AI",
    subtitle: "AI agent & personalize",
    accentClass: "border-[#c6f879]/60 text-[#c6f879]",
    chipClass: "bg-[#213123] text-[#c6f879] border-[#3d5642]",
    iconName: "ai",
  },
  {
    type: "action_http",
    label: "HTTP Request",
    subtitle: "Call external API",
    accentClass: "border-teal-400/50 text-teal-300",
    chipClass: "bg-teal-500/15 text-teal-300 border-teal-500/30",
    iconName: "http",
  },
  {
    type: "note",
    label: "Note",
    subtitle: "Canvas annotation",
    accentClass: "border-yellow-400/50 text-yellow-300",
    chipClass: "bg-yellow-500/15 text-yellow-300 border-yellow-500/30",
    iconName: "note",
  },
];

function StepIcon({ type, size = 15 }: { type: FlowNodeType; size?: number }) {
  switch (type) {
    case "trigger_form":
      return <FileText size={size} />;
    case "logic_condition":
      return <GitBranch size={size} />;
    case "trigger_webhook":
      return <Webhook size={size} />;
    case "trigger_schedule":
      return <Clock size={size} />;
    case "action_email":
      return <Mail size={size} />;
    case "action_whatsapp":
      return <MessageCircle size={size} />;
    case "logic_delay":
      return <Clock size={size} />;
    case "action_document":
      return <FileText size={size} />;
    case "action_google_sheet":
      return <Table2 size={size} />;
    case "ai_agent":
      return <MatrixOrb size={Math.max(18, size + 3)} />;
    case "action_http":
      return <Globe size={size} />;
    case "note":
      return <StickyNote size={size} />;
    default:
      return <Workflow size={size} />;
  }
}

export function createDefaultNode(type: FlowNodeType, x: number, y: number): FlowNode {
  const id = `node_${type}_${Date.now().toString(36).slice(-5)}`;
  switch (type) {
    case "trigger_form":
      return {
        id,
        type,
        label: "Intake Form",
        subtitle: "Hosted form trigger",
        position: { x, y },
        config: {
          formTitle: "Customer Form",
          formDescription: "Submit details to trigger this MATRIX workflow.",
          submitLabel: "Submit",
          fields: [
            { key: "name", label: "Full Name", type: "text", required: true, placeholder: "Alex Rivera" },
            { key: "email", label: "Email", type: "email", required: true, placeholder: "alex@company.com" },
            { key: "notes", label: "Notes", type: "textarea", required: false, placeholder: "Details..." },
          ],
          samplePayload: { name: "Alex Rivera", email: "alex@company.example", notes: "Interested in demo" },
        },
      };
    case "trigger_webhook":
      return {
        id,
        type,
        label: "Webhook Trigger",
        subtitle: "Incoming HTTP JSON",
        position: { x, y },
        config: {
          samplePayload: { name: "Webhook User", email: "user@company.example", event: "new_signup" },
        },
      };
    case "trigger_manual":
      return {
        id,
        type,
        label: "Start Stage",
        subtitle: "Manual / test trigger",
        position: { x, y },
        config: { samplePayload: { name: "User", email: "user@company.example" } },
      };
    case "trigger_schedule":
      return {
        id,
        type,
        label: "Scheduled Cron",
        subtitle: "Recurring flow trigger",
        position: { x, y },
        config: {
          scheduleEnabled: true,
          cronExpression: "0 9 * * *",
          scheduleTimezone: "Asia/Kolkata",
        },
      };
    case "action_google_sheet":
      return {
        id,
        type,
        label: "Google Sheet",
        subtitle: "Append response row",
        position: { x, y },
        config: {
          sheetMode: "both",
          sheetOperation: "append_row",
          sheetName: "Responses",
          range: "Responses!A:Z",
          includeTimestamp: true,
          columns: [
            { header: "Name", valueTemplate: "{{trigger.name}}" },
            { header: "Email", valueTemplate: "{{trigger.email}}" },
          ],
        },
      };
    case "ai_agent":
      return {
        id,
        type,
        label: "MATRIX AI Agent",
        subtitle: "Personalize & analyze",
        position: { x, y },
        config: {
          agentId: "email",
          modelPreference: "auto",
          temperature: 0.3,
          systemInstruction: "Craft a warm, concise, accurate personalized response from the trigger context.",
          promptTemplate: "Write a personalized email to {{trigger.name}} ({{trigger.email}}).",
          outputFields: [
            { key: "personalizedSubject", description: "Email subject line" },
            { key: "personalizedBody", description: "Personalized email body" },
          ],
        },
      };
    case "logic_condition":
      return {
        id,
        type,
        label: "Depends on",
        subtitle: "Add conditions & branch flow",
        position: { x, y },
        config: {
          fieldPath: "trigger.email",
          operator: "not_empty",
          compareValue: "",
          logicCombinator: "all",
          conditions: [
            {
              id: `cond_${Date.now().toString(36).slice(-4)}`,
              fieldPath: "trigger.email",
              operator: "not_empty",
              compareValue: "",
            },
          ],
          trueLabel: "True",
          falseLabel: "False",
          continueBothBranches: false,
        },
      };
    case "logic_delay":
      return {
        id,
        type,
        label: "Delay / Timer",
        subtitle: "Wait 1s",
        position: { x, y },
        config: { durationMs: 1000, timerLabel: "1 second delay" },
      };
    case "action_email":
      return {
        id,
        type,
        label: "Send Email",
        subtitle: "Gmail / Approval Queue",
        position: { x, y },
        config: {
          deliveryMode: "approval_queue",
          allowUnattendedSend: false,
          toTemplate: "{{trigger.email}}",
          subjectTemplate: "{{ai.personalizedSubject}}",
          bodyTemplate: "{{ai.personalizedBody}}",
        },
      };
    case "action_whatsapp":
      return {
        id,
        type,
        label: "Send WhatsApp",
        subtitle: "WhatsApp Web Linked Device",
        position: { x, y },
        config: {
          waMode: "text",
          waDeliveryMode: "approval_queue",
          waAllowUnattendedSend: false,
          waRecipientTemplate: "{{trigger.phone}}",
          waTextTemplate: "Hi {{trigger.name}}, your update is ready.",
        },
      };
    case "action_document":
      return {
        id,
        type,
        label: "Generate Document",
        subtitle: "Create real PDF / DOCX / Doc",
        position: { x, y },
        config: {
          docType: "process_workflow",
          docOutputFormat: "pdf",
          docGenerationMode: "ai_generate",
          saveToFiles: true,
          saveToGoogleDrive: false,
          titleTemplate: "Workflow Document — {{trigger.name}}",
          objectiveTemplate: "{{ai.personalizedBody}}{{ai.text}}",
          contentTemplate: "",
        },
      };
    case "action_http":
      return {
        id,
        type,
        label: "HTTP Request",
        subtitle: "POST external endpoint",
        position: { x, y },
        config: {
          httpMethod: "POST",
          httpUrl: "https://httpbin.org/post",
          httpBodyTemplate: JSON.stringify({ payload: "{{trigger.email}}" }, null, 2),
        },
      };
    case "note":
      return {
        id,
        type,
        label: "Workflow Note",
        subtitle: "Team annotation",
        position: { x, y },
        config: { noteText: "Explain business rules or escalation steps for this flow." },
      };
  }
}

const NODE_WIDTH = 264;
const PORT_IN_Y_STANDARD = 36;
const PORT_IN_Y_COMPACT = 30;
const PORT_COND_TRUE_Y_STANDARD = 28;
const PORT_COND_FALSE_Y_STANDARD = 60;
const PORT_COND_TRUE_Y_COMPACT = 22;
const PORT_COND_FALSE_Y_COMPACT = 48;

function getPortY(node: FlowNode, side: "in" | "out", handle: string, compact: boolean): number {
  if (side === "in") {
    return compact ? PORT_IN_Y_COMPACT : PORT_IN_Y_STANDARD;
  }
  if (node.type === "logic_condition") {
    if (handle === "false") {
      return compact ? PORT_COND_FALSE_Y_COMPACT : PORT_COND_FALSE_Y_STANDARD;
    }
    return compact ? PORT_COND_TRUE_Y_COMPACT : PORT_COND_TRUE_Y_STANDARD;
  }
  return compact ? PORT_IN_Y_COMPACT : PORT_IN_Y_STANDARD;
}

function getPortOffset(
  node: FlowNode,
  side: "in" | "out",
  handle: string,
  compact: boolean,
): { x: number; y: number } {
  const relY = getPortY(node, side, handle, compact);
  if (side === "in") {
    // Connects cleanly to outer left rim of the input handle circle (-left-2.5 => center x, radius 10px)
    return { x: node.position.x - 10, y: node.position.y + relY };
  }
  return { x: node.position.x + NODE_WIDTH + 9, y: node.position.y + relY };
}

function buildEdgeSvgPath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  edgeStyle: "step" | "bezier",
): { d: string; midX: number; midY: number } {
  const midX = Math.round((sx + tx) / 2);
  const midY = Math.round((sy + ty) / 2);
  if (edgeStyle === "bezier") {
    const dx = Math.max(60, Math.abs(tx - sx) * 0.5);
    return {
      d: `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`,
      midX,
      midY,
    };
  }

  // Orthogonal stepped routing similar to n8n / Dynamic FMS visual flows
  if (tx >= sx + 28) {
    const r = 8;
    const vDir = ty >= sy ? 1 : -1;
    const vDist = Math.abs(ty - sy);
    if (vDist < 4) {
      return { d: `M ${sx} ${sy} L ${tx} ${ty}`, midX, midY };
    }
    const radius = Math.min(r, vDist / 2, (midX - sx) / 2);
    return {
      d: [
        `M ${sx} ${sy}`,
        `L ${midX - radius} ${sy}`,
        `Q ${midX} ${sy} ${midX} ${sy + vDir * radius}`,
        `L ${midX} ${ty - vDir * radius}`,
        `Q ${midX} ${ty} ${midX + radius} ${ty}`,
        `L ${tx} ${ty}`,
      ].join(" "),
      midX,
      midY,
    };
  }

  const loopY = sy + 95;
  return {
    d: `M ${sx} ${sy} L ${sx + 24} ${sy} L ${sx + 24} ${loopY} L ${tx - 24} ${loopY} L ${tx - 24} ${ty} L ${tx} ${ty}`,
    midX,
    midY: loopY,
  };
}

interface FlowCanvasProps {
  flowName: string;
  flowStatus: "draft" | "active" | "paused";
  editorTab: "editor" | "form" | "sheet" | "runs";
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: FlowViewport;
  selectedNodeId: string | null;
  dirty: boolean;
  saving: boolean;
  running: boolean;
  canUndo: boolean;
  canRedo: boolean;
  stepTraces: Record<string, FlowStepTrace>;
  inspector?: ReactNode;
  onBack: () => void;
  onRename: (name: string) => void;
  onToggleStatus: (status: "draft" | "active" | "paused") => void;
  onChangeTab: (tab: "editor" | "form" | "sheet" | "runs") => void;
  onChangeViewport: (next: FlowViewport) => void;
  onSelectNode: (id: string | null) => void;
  onNodesChange: (nodes: FlowNode[], recordHistory?: boolean) => void;
  onEdgesChange: (edges: FlowEdge[], recordHistory?: boolean) => void;
  onAddNode: (type: FlowNodeType, x?: number, y?: number) => void;
  onQuickConnectNode?: (nodeId: string) => void;
  onDeleteNode: (id: string) => void;
  onAutoLayout: () => void;
  onOpenAiBuilder: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onRun: () => void;
}

export function FlowCanvas({
  flowName,
  flowStatus,
  editorTab,
  nodes,
  edges,
  viewport,
  selectedNodeId,
  dirty,
  saving,
  running,
  canUndo,
  canRedo,
  stepTraces,
  inspector,
  onBack,
  onRename,
  onToggleStatus,
  onChangeTab,
  onChangeViewport,
  onSelectNode,
  onNodesChange,
  onEdgesChange,
  onAddNode,
  onQuickConnectNode,
  onDeleteNode,
  onAutoLayout,
  onOpenAiBuilder,
  onUndo,
  onRedo,
  onSave,
  onRun,
}: FlowCanvasProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(flowName);
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [connectingFrom, setConnectingFrom] = useState<{
    nodeId: string;
    handle: string;
    x: number;
    y: number;
    startedAtX: number;
    startedAtY: number;
    sticky?: boolean;
  } | null>(null);
  const [pointerWorld, setPointerWorld] = useState<{ x: number; y: number } | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<
    | {
        kind: "node";
        nodeId: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        moved: boolean;
      }
    | {
        kind: "pan";
        startClientX: number;
        startClientY: number;
        origPanX: number;
        origPanY: number;
      }
    | null
  >(null);

  const compact = viewport.viewMode === "compact";

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 100, y: 120 };
      return {
        x: Math.round((clientX - rect.left - viewport.panX) / viewport.zoom),
        y: Math.round((clientY - rect.top - viewport.panY) / viewport.zoom),
      };
    },
    [viewport.panX, viewport.panY, viewport.zoom],
  );

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (drag?.kind === "node") {
      const dx = (e.clientX - drag.startClientX) / viewport.zoom;
      const dy = (e.clientY - drag.startClientY) / viewport.zoom;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        drag.moved = true;
      }
      const nextX = Math.round((drag.origX + dx) / 10) * 10;
      const nextY = Math.round((drag.origY + dy) / 10) * 10;
      onNodesChange(
        nodes.map((n) => (n.id === drag.nodeId ? { ...n, position: { x: nextX, y: nextY } } : n)),
        false,
      );
      return;
    }

    if (drag?.kind === "pan") {
      onChangeViewport({
        ...viewport,
        panX: drag.origPanX + (e.clientX - drag.startClientX),
        panY: drag.origPanY + (e.clientY - drag.startClientY),
      });
      return;
    }

    if (connectingFrom) {
      setPointerWorld(clientToWorld(e.clientX, e.clientY));
    }
  };

  const handleCanvasPointerUp = (e?: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (drag?.kind === "node" && drag.moved) {
      onNodesChange(nodes, true);
    }
    dragStateRef.current = null;
    if (connectingFrom) {
      if (e) {
        const dist = Math.hypot(
          e.clientX - connectingFrom.startedAtX,
          e.clientY - connectingFrom.startedAtY,
        );
        // Click without dragging toggles click-to-connect mode so trackpad/click users can simply click a target node
        if (dist <= 6 && !connectingFrom.sticky) {
          setConnectingFrom({ ...connectingFrom, sticky: true });
          return;
        }
      }
      setConnectingFrom(null);
      setPointerWorld(null);
    }
  };

  const completeConnection = (targetNodeId: string) => {
    if (!connectingFrom || connectingFrom.nodeId === targetNodeId) {
      return;
    }
    const sourceNode = nodes.find((n) => n.id === connectingFrom.nodeId);
    const alreadyExists = edges.some(
      (e) =>
        e.source === connectingFrom.nodeId &&
        e.sourceHandle === connectingFrom.handle &&
        e.target === targetNodeId,
    );
    if (!alreadyExists) {
      const label =
        connectingFrom.handle === "true"
          ? sourceNode?.config.trueLabel?.trim() || "True"
          : connectingFrom.handle === "false"
            ? sourceNode?.config.falseLabel?.trim() || "False"
            : undefined;
      onEdgesChange(
        [
          ...edges,
          {
            id: `edge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            source: connectingFrom.nodeId,
            sourceHandle: connectingFrom.handle,
            target: targetNodeId,
            targetHandle: "default",
            ...(label ? { label } : {}),
          },
        ],
        true,
      );
    }
    setConnectingFrom(null);
    setPointerWorld(null);
  };

  const renderNodeChips = useMemo(() => {
    return (node: FlowNode): Array<{ text: string; tone: string }> => {
      switch (node.type) {
        case "trigger_form":
          return (node.config.fields ?? []).slice(0, 4).map((f) => ({
            text: f.label,
            tone: "border-emerald-500/30 bg-emerald-500/10 text-[#dce7da]",
          }));
        case "action_google_sheet":
          return [
            {
              text: node.config.sheetOperation === "read_rows" ? "Read Rows" : "Append Row",
              tone: "border-emerald-500/35 bg-emerald-500/15 text-[#c6f879]",
            },
            {
              text: node.config.sheetName || "Responses",
              tone: "border-[#324635] bg-[#162018] text-[#9eb6a0]",
            },
            ...(node.config.columns ?? []).slice(0, 2).map((c) => ({
              text: c.header,
              tone: "border-sky-500/30 bg-sky-500/10 text-[#dce7da]",
            })),
          ];
        case "ai_agent":
          return [
            {
              text: `Agent: ${node.config.agentId || "general"}`,
              tone: "border-[#c6f879]/40 bg-[#213123] text-[#c6f879]",
            },
            ...(node.config.outputFields ?? []).slice(0, 2).map((f) => ({
              text: `{{ai.${f.key}}}`,
              tone: "border-violet-500/30 bg-violet-500/10 text-[#dce7da]",
            })),
          ];
        case "action_email":
          return [
            {
              text: node.config.toTemplate || "{{trigger.email}}",
              tone: "border-orange-500/30 bg-orange-500/10 text-[#dce7da]",
            },
            {
              text:
                node.config.deliveryMode === "auto_send" && node.config.allowUnattendedSend
                  ? "Auto-Send"
                  : node.config.deliveryMode === "gmail_draft"
                    ? "Gmail Draft"
                    : "Approval Gate",
              tone: "border-[#324635] bg-[#162018] text-[#c6f879]",
            },
          ];
        case "action_whatsapp":
          return [
            {
              text: node.config.waRecipientTemplate || "{{trigger.phone}}",
              tone: "border-emerald-500/30 bg-emerald-500/10 text-[#dce7da]",
            },
            {
              text:
                node.config.waMode === "document"
                  ? "PDF / Doc"
                  : "Text",
              tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
            },
            {
              text:
                node.config.waDeliveryMode === "auto_send" && node.config.waAllowUnattendedSend
                  ? "Auto-Send"
                  : "Approval Gate",
              tone: "border-[#324635] bg-[#162018] text-[#c6f879]",
            },
          ];
        case "trigger_schedule":
          return [
            {
              text: node.config.cronExpression || "0 9 * * *",
              tone: "border-cyan-500/30 bg-cyan-500/10 text-cyan-200",
            },
            {
              text: node.config.scheduleTimezone || "UTC",
              tone: "border-[#324635] bg-[#162018] text-[#c6f879]",
            },
          ];
        case "logic_condition": {
          const rules =
            node.config.conditions && node.config.conditions.length > 0
              ? node.config.conditions
              : [
                  {
                    id: "default",
                    fieldPath: node.config.fieldPath || "field",
                    operator: node.config.operator || "not_empty",
                    compareValue: node.config.compareValue || "",
                  },
                ];
          const primaryRule = rules[0]!;
          return [
            {
              text:
                rules.length > 1
                  ? `${rules.length} rules (${(node.config.logicCombinator ?? "all").toUpperCase()})`
                  : `${primaryRule.fieldPath} ${primaryRule.operator} ${primaryRule.compareValue || ""}`.trim(),
              tone: "border-sky-500/35 bg-sky-500/15 text-[#dce7da]",
            },
            ...(node.config.continueBothBranches
              ? [{ text: "Continue Both", tone: "border-[#c6f879]/40 bg-[#213123] text-[#c6f879]" }]
              : []),
          ];
        }
        case "action_document":
          return [
            {
              text: (node.config.docOutputFormat || "pdf").toUpperCase(),
              tone: "border-indigo-500/35 bg-indigo-500/15 text-indigo-300",
            },
            {
              text: node.config.docGenerationMode === "ai_generate" ? "AI Document" : "Template Doc",
              tone: "border-[#324635] bg-[#162018] text-[#c6f879]",
            },
            ...(node.config.saveToGoogleDrive
              ? [{ text: "+ Google Drive", tone: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" }]
              : []),
          ];
        case "trigger_webhook":
          return [
            { text: "POST JSON Hook", tone: "border-violet-500/35 bg-violet-500/15 text-[#dce7da]" },
          ];
        case "note":
          return [
            {
              text: (node.config.noteText || "Note").slice(0, 68),
              tone: "border-yellow-500/30 bg-yellow-500/10 text-[#dce7da]",
            },
          ];
        default:
          return [];
      }
    };
  }, []);

  return (
    <div
      className={
        editorTab === "editor"
          ? "flex h-full flex-col overflow-hidden"
          : "flex shrink-0 flex-col"
      }
    >
      {/* Top Studio Header Bar (matches Visual Flow Builder layout) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#243227] bg-[#0e150f] px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2c3d2f] bg-[#141d16] px-2.5 text-xs font-semibold text-[#dce7da] transition hover:border-[#c6f879]/60"
          >
            <ArrowLeft size={13} /> Back
          </button>

          {editingTitle ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (titleDraft.trim()) onRename(titleDraft.trim());
                setEditingTitle(false);
              }}
              className="flex items-center gap-1"
            >
              <input
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  if (titleDraft.trim()) onRename(titleDraft.trim());
                  setEditingTitle(false);
                }}
                className="h-8 w-52 rounded-lg border border-[#c6f879] bg-[#090e0a] px-2.5 text-xs font-bold text-white outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setTitleDraft(flowName);
                setEditingTitle(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#253328] bg-[#101812] px-3 text-xs font-bold text-white hover:border-[#c6f879]/60"
              title="Rename flow"
            >
              <span className="max-w-[180px] truncate">{flowName}</span>
              <Pencil size={11} className="text-[#8ea592]" />
            </button>
          )}

          <select
            aria-label="Flow Studio view mode"
            value={editorTab}
            onChange={(e) =>
              onChangeTab(e.target.value as "editor" | "form" | "sheet" | "runs")
            }
            className="h-8 rounded-lg border border-[#2c3d2f] bg-[#141d16] px-2.5 text-xs font-semibold text-[#dce7da] outline-none focus:border-[#c6f879]"
          >
            <option value="editor">Flow Editor</option>
            <option value="form">Hosted Form &amp; Webhook</option>
            <option value="sheet">Sheet Data Table</option>
            <option value="runs">Run History &amp; Logs</option>
          </select>

          <select
            aria-label="Workflow status"
            value={flowStatus}
            onChange={(e) =>
              onToggleStatus(e.target.value as "draft" | "active" | "paused")
            }
            className={`font-mono-label h-8 rounded-lg border px-2.5 text-[10px] font-bold uppercase outline-none ${
              flowStatus === "active"
                ? "border-[#c6f879]/50 bg-[#213123] text-[#c6f879]"
                : "border-[#2c3d2f] bg-[#141d16] text-[#9eb6a0]"
            }`}
          >
            <option value="draft">Draft</option>
            <option value="active">Active (Live)</option>
            <option value="paused">Paused</option>
          </select>
        </div>

        {/* Right Controls: Auto-Layout, AI Agent, View Mode, Edge Style, Zoom, Undo/Redo, Run, Save */}
        <div className="flex flex-wrap items-center gap-1.5">
          {editorTab === "editor" && (
            <>
              <button
                type="button"
                onClick={onAutoLayout}
                title="Arrange nodes cleanly left-to-right"
                className="hidden h-8 items-center gap-1.5 rounded-lg border border-[#2c3d2f] bg-[#141d16] px-2.5 text-xs font-semibold text-[#dce7da] transition hover:border-[#c6f879]/60 sm:inline-flex"
              >
                <GitBranch size={13} className="text-sky-300" /> Auto Layout
              </button>

              <button
                type="button"
                onClick={onOpenAiBuilder}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#3d5642] bg-[#1c291e] px-2.5 text-xs font-bold text-[#c6f879] transition hover:border-[#c6f879]"
                title="Generate or modify workflow steps using MATRIX AI"
              >
                <Sparkles size={13} /> AI Agent
              </button>

              <select
                aria-label="Card view density"
                value={viewport.viewMode}
                onChange={(e) =>
                  onChangeViewport({
                    ...viewport,
                    viewMode: e.target.value as "standard" | "compact",
                  })
                }
                className="hidden h-8 rounded-lg border border-[#2c3d2f] bg-[#141d16] px-2 text-xs font-semibold text-[#dce7da] outline-none md:block"
              >
                <option value="standard">Standard View</option>
                <option value="compact">Compact View</option>
              </select>

              <button
                type="button"
                onClick={() =>
                  onChangeViewport({
                    ...viewport,
                    edgeStyle: viewport.edgeStyle === "step" ? "bezier" : "step",
                  })
                }
                title="Toggle orthogonal step vs curved bezier wires"
                className="hidden h-8 items-center gap-1 rounded-lg border border-[#2c3d2f] bg-[#141d16] px-2 text-[11px] font-semibold text-[#9eb6a0] hover:border-[#c6f879]/60 lg:inline-flex"
              >
                <Link2 size={12} /> {viewport.edgeStyle === "step" ? "Step" : "Curve"}
              </button>

              <div className="hidden items-center rounded-lg border border-[#2c3d2f] bg-[#101812] xl:inline-flex">
                <button
                  type="button"
                  onClick={() =>
                    onChangeViewport({
                      ...viewport,
                      zoom: Math.max(0.5, Number((viewport.zoom - 0.1).toFixed(2))),
                    })
                  }
                  className="px-2 py-1.5 text-[#9eb6a0] hover:text-white"
                  title="Zoom out"
                >
                  <Minus size={12} />
                </button>
                <span className="font-mono-label px-1.5 text-[10px] text-[#dce7da]">
                  {Math.round(viewport.zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeViewport({
                      ...viewport,
                      zoom: Math.min(1.5, Number((viewport.zoom + 0.1).toFixed(2))),
                    })
                  }
                  className="px-2 py-1.5 text-[#9eb6a0] hover:text-white"
                  title="Zoom in"
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => onChangeViewport({ ...viewport, zoom: 1, panX: 0, panY: 0 })}
                  className="border-l border-[#253328] px-2 py-1.5 text-[#9eb6a0] hover:text-white"
                  title="Reset view"
                >
                  <Maximize2 size={12} />
                </button>
              </div>

              <div className="hidden items-center gap-1 sm:inline-flex">
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#2c3d2f] bg-[#141d16] text-[#dce7da] disabled:opacity-40"
                  title="Undo"
                >
                  <Undo2 size={13} />
                </button>
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#2c3d2f] bg-[#141d16] text-[#dce7da] disabled:opacity-40"
                  title="Redo"
                >
                  <Redo2 size={13} />
                </button>
              </div>
            </>
          )}

          <button
            type="button"
            onClick={onRun}
            disabled={running}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 text-xs font-bold text-[#dce7da] transition hover:border-[#c6f879] disabled:opacity-50"
          >
            <Play size={12} className="text-[#c6f879]" />
            {running ? "Running..." : "Test Run"}
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#c6f879] px-3.5 text-xs font-extrabold text-[#0b140a] transition hover:brightness-105 disabled:opacity-50"
          >
            {dirty ? <Save size={13} /> : <Check size={13} />}
            {saving ? "Saving..." : dirty ? "Save" : "Saved"}
          </button>
        </div>
      </div>

      {/* Main Visual Canvas Area */}
      {editorTab === "editor" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={canvasRef}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerDown={(e) => {
            if (e.target === canvasRef.current || (e.target as HTMLElement).dataset.canvasBg === "true") {
              if (connectingFrom) {
                setConnectingFrom(null);
                setPointerWorld(null);
                return;
              }
              onSelectNode(null);
              dragStateRef.current = {
                kind: "pan",
                startClientX: e.clientX,
                startClientY: e.clientY,
                origPanX: viewport.panX,
                origPanY: viewport.panY,
              };
            }
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const stepType = e.dataTransfer.getData("application/x-matrix-step") as FlowNodeType;
            if (stepType) {
              const pt = clientToWorld(e.clientX, e.clientY);
              onAddNode(stepType, Math.max(20, pt.x - 120), Math.max(20, pt.y - 40));
            }
          }}
          className="matrix-flow-canvas-grid relative flex-1 select-none overflow-hidden"
        >
          <div data-canvas-bg="true" className="absolute inset-0" />

          {connectingFrom && (
            <div className="pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded-full border border-[#c6f879]/60 bg-[#101812]/95 px-4 py-1.5 text-[11px] font-bold text-[#c6f879] shadow-lg">
              Click or drop onto any target step to connect ({connectingFrom.handle.toUpperCase()}) · Click empty canvas to cancel
            </div>
          )}

          {/* Floating Left Palette: Workflow Steps */}
          <div className="matrix-glass-card absolute left-3 top-3 z-20 w-[238px] rounded-2xl border border-[#263629]/80 bg-[#101812]/82 p-3.5 shadow-xl backdrop-blur-xl">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-extrabold text-white">Workflow Steps</div>
                {!paletteCollapsed && (
                  <p className="mt-0.5 text-[10px] leading-snug text-[#8ea592]">
                    Drag or click nodes to build your workflow
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPaletteCollapsed((v) => !v)}
                className="rounded-md p-1 text-[#8ea592] hover:bg-[#1a261c] hover:text-white"
                title={paletteCollapsed ? "Expand steps" : "Collapse steps"}
              >
                {paletteCollapsed ? <Plus size={14} /> : <X size={14} />}
              </button>
            </div>

            {!paletteCollapsed && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                {PALETTE_STEPS.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-matrix-step", item.type);
                    }}
                    onClick={() => onAddNode(item.type)}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl border bg-[#0c130e] px-2 py-2.5 text-center transition hover:border-[#c6f879] hover:bg-[#162018] ${item.accentClass}`}
                    title={item.subtitle}
                  >
                    <StepIcon type={item.type} size={15} />
                    <span className="text-[11px] font-bold text-[#dce7da]">{item.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Transformed Nodes & SVG Wires Layer */}
          <div
            data-canvas-bg="true"
            className="absolute inset-0 origin-top-left"
            style={{
              transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
            }}
          >
            {/* SVG Connections */}
            <svg
              className="pointer-events-none absolute left-0 top-0 h-[4000px] w-[4000px] overflow-visible"
            >
              <defs>
                <marker
                  id="matrix-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#7aa874" />
                </marker>
              </defs>

              {edges.map((edge) => {
                const src = nodes.find((n) => n.id === edge.source);
                const tgt = nodes.find((n) => n.id === edge.target);
                if (!src || !tgt) return null;
                const sPt = getPortOffset(src, "out", edge.sourceHandle, compact);
                const tPt = getPortOffset(tgt, "in", edge.targetHandle, compact);
                const { d, midX, midY } = buildEdgeSvgPath(
                  sPt.x,
                  sPt.y,
                  tPt.x,
                  tPt.y,
                  viewport.edgeStyle,
                );
                const isHovered = hoveredEdgeId === edge.id;

                return (
                  <g
                    key={edge.id}
                    className="pointer-events-auto cursor-pointer"
                    onMouseEnter={() => setHoveredEdgeId(edge.id)}
                    onMouseLeave={() => setHoveredEdgeId(null)}
                  >
                    <path d={d} stroke="transparent" strokeWidth={14} fill="none" />
                    <path
                      d={d}
                      stroke={isHovered ? "#c6f879" : "#67856a"}
                      strokeWidth={isHovered ? 2.5 : 1.8}
                      fill="none"
                      markerEnd="url(#matrix-arrow)"
                    />
                    {(edge.label || isHovered) && (
                      <foreignObject x={midX - 38} y={midY - 12} width={76} height={24}>
                        <div className="flex items-center justify-center gap-1">
                          {edge.label && (
                            <span className="font-mono-label rounded border border-[#324635] bg-[#101812] px-1.5 py-0.5 text-[9px] font-bold text-[#dce7da]">
                              {edge.label}
                            </span>
                          )}
                          {isHovered && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEdgesChange(
                                  edges.filter((item) => item.id !== edge.id),
                                  true,
                                );
                              }}
                              aria-label="Remove connection"
                              className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-rose-500/60 bg-rose-950 text-rose-200 shadow"
                            >
                              <X size={10} />
                            </button>
                          )}
                        </div>
                      </foreignObject>
                    )}
                  </g>
                );
              })}

              {connectingFrom && pointerWorld && (
                <path
                  d={
                    buildEdgeSvgPath(
                      connectingFrom.x,
                      connectingFrom.y,
                      pointerWorld.x,
                      pointerWorld.y,
                      viewport.edgeStyle,
                    ).d
                  }
                  stroke="#c6f879"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  fill="none"
                />
              )}
            </svg>

            {/* Draggable Nodes */}
            {nodes.map((node) => {
              const selected = selectedNodeId === node.id;
              const trace = stepTraces[node.id];
              const chips = renderNodeChips(node);
              const meta = PALETTE_STEPS.find((p) => p.type === node.type);
              const isDisconnected =
                !node.type.startsWith("trigger_") &&
                node.type !== "note" &&
                !edges.some((e) => e.target === node.id);

              return (
                <div
                  key={node.id}
                  style={{
                    left: `${node.position.x}px`,
                    top: `${node.position.y}px`,
                    width: `${NODE_WIDTH}px`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (connectingFrom && connectingFrom.nodeId !== node.id) {
                      completeConnection(node.id);
                      return;
                    }
                    onSelectNode(node.id);
                    dragStateRef.current = {
                      kind: "node",
                      nodeId: node.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: node.position.x,
                      origY: node.position.y,
                      moved: false,
                    };
                  }}
                  onPointerUp={(e) => {
                    if (connectingFrom && connectingFrom.nodeId !== node.id) {
                      e.stopPropagation();
                      dragStateRef.current = null;
                      completeConnection(node.id);
                    }
                  }}
                  className={`matrix-glass-card group absolute rounded-xl border bg-[#101812]/80 p-3 shadow-lg backdrop-blur-xl transition-all duration-200 ${
                    connectingFrom && connectingFrom.nodeId !== node.id && node.type !== "note"
                      ? "cursor-crosshair border-sky-400/70 hover:border-[#c6f879] hover:ring-2 hover:ring-[#c6f879]/35"
                      : selected
                        ? "border-[#c6f879] ring-2 ring-[#c6f879]/25"
                        : trace?.status === "failed"
                          ? "border-rose-500/70"
                          : trace?.status === "completed"
                            ? "border-emerald-500/60"
                            : isDisconnected
                              ? "border-amber-500/60"
                              : "border-[#2a3b2d]/85 hover:border-[#4b6950]"
                  }`}
                >
                  {/* Input Port Handle (left edge — exact pixel Y matches SVG edge path) */}
                  {node.type !== "note" && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        completeConnection(node.id);
                      }}
                      style={{ top: `${getPortY(node, "in", "default", compact)}px` }}
                      title="Drop or click to connect here"
                      className="matrix-flow-port absolute -left-2.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-[#3d5642] bg-[#0a0f0b] text-[#c6f879] shadow-sm transition-transform hover:scale-110 hover:border-[#c6f879]"
                    >
                      <span className="h-2 w-2 rounded-full bg-current" />
                    </button>
                  )}

                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                          meta?.chipClass ?? "border-[#324635] bg-[#162018] text-[#c6f879]"
                        }`}
                      >
                        <StepIcon type={node.type} size={14} />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-extrabold text-white">
                          {node.label}
                        </div>
                        <div className="truncate text-[10px] text-[#8ea592]">
                          {node.subtitle || meta?.subtitle || node.type}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteNode(node.id);
                      }}
                      className="rounded p-1 text-[#788e7c] opacity-0 transition hover:text-rose-400 group-hover:opacity-100"
                      title="Delete step"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  {/* Field Chips & Trace Status in Standard View */}
                  {!compact && (chips.length > 0 || isDisconnected) && (
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {isDisconnected && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickConnectNode?.(node.id);
                          }}
                          title="Auto-connect from previous step"
                          className="rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200 hover:border-[#c6f879] hover:text-[#c6f879]"
                        >
                          Unconnected · Connect ↗
                        </button>
                      )}
                      {chips.map((c, idx) => (
                        <span
                          key={idx}
                          className={`max-w-[115px] truncate rounded border px-1.5 py-0.5 text-[9px] font-semibold ${c.tone}`}
                        >
                          {c.text}
                        </span>
                      ))}
                    </div>
                  )}

                  {trace && (
                    <div className="mt-2 flex items-center justify-between border-t border-[#223025] pt-1.5 text-[10px]">
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          trace.status === "failed"
                            ? "text-rose-300"
                            : trace.status === "waiting_approval"
                              ? "text-amber-300"
                              : "text-[#c6f879]"
                        }`}
                      >
                        {trace.status === "failed" ? (
                          <XCircle size={11} />
                        ) : trace.status === "waiting_approval" ? (
                          <Clock size={11} />
                        ) : (
                          <CheckCircle2 size={11} />
                        )}
                        {trace.status === "waiting_approval"
                          ? "Approval Queued"
                          : trace.status === "failed"
                            ? "Failed"
                            : "Completed"}
                      </span>
                      <span className="font-mono-label text-[9px] text-[#8ea592]">
                        {trace.durationMs}ms
                      </span>
                    </div>
                  )}

                  {/* Output Port Handles (right edge — exact pixel Y matches SVG edge path) */}
                  {node.type !== "note" &&
                    (node.type === "logic_condition" ? (
                      <>
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            const pt = getPortOffset(node, "out", "true", compact);
                            setConnectingFrom({
                              nodeId: node.id,
                              handle: "true",
                              startedAtX: e.clientX,
                              startedAtY: e.clientY,
                              ...pt,
                            });
                            setPointerWorld(pt);
                          }}
                          style={{ top: `${getPortY(node, "out", "true", compact)}px` }}
                          title="Drag or click to connect True branch"
                          className="matrix-flow-port absolute -right-2.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-emerald-500/60 bg-[#0a0f0b] text-emerald-400 shadow-sm transition-transform hover:scale-110 hover:border-[#c6f879]"
                        >
                          <span className="h-2 w-2 rounded-full bg-current" />
                        </button>
                        <span
                          style={{ top: `${getPortY(node, "out", "true", compact)}px` }}
                          className="font-mono-label pointer-events-none absolute right-3.5 -translate-y-1/2 rounded bg-[#0a0f0b]/90 px-1 text-[8px] font-bold text-emerald-300"
                        >
                          {node.config.trueLabel || "IF"}
                        </span>
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            const pt = getPortOffset(node, "out", "false", compact);
                            setConnectingFrom({
                              nodeId: node.id,
                              handle: "false",
                              startedAtX: e.clientX,
                              startedAtY: e.clientY,
                              ...pt,
                            });
                            setPointerWorld(pt);
                          }}
                          style={{ top: `${getPortY(node, "out", "false", compact)}px` }}
                          title="Drag or click to connect False / Else branch"
                          className="matrix-flow-port absolute -right-2.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-amber-500/60 bg-[#0a0f0b] text-amber-400 shadow-sm transition-transform hover:scale-110 hover:border-[#c6f879]"
                        >
                          <span className="h-2 w-2 rounded-full bg-current" />
                        </button>
                        <span
                          style={{ top: `${getPortY(node, "out", "false", compact)}px` }}
                          className="font-mono-label pointer-events-none absolute right-3.5 -translate-y-1/2 rounded bg-[#0a0f0b]/90 px-1 text-[8px] font-bold text-amber-300"
                        >
                          {node.config.falseLabel || "ELSE"}
                        </span>
                      </>
                    ) : (
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const pt = getPortOffset(node, "out", "default", compact);
                          setConnectingFrom({
                            nodeId: node.id,
                            handle: "default",
                            startedAtX: e.clientX,
                            startedAtY: e.clientY,
                            ...pt,
                          });
                          setPointerWorld(pt);
                        }}
                        style={{ top: `${getPortY(node, "out", "default", compact)}px` }}
                        title="Drag or click to connect next step"
                        className="matrix-flow-port absolute -right-2.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-[#3d5642] bg-[#0a0f0b] text-[#c6f879] shadow-sm transition-transform hover:scale-110 hover:border-[#c6f879]"
                      >
                        <span className="h-2 w-2 rounded-full bg-current" />
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        </div>
        {inspector}
        </div>
      )}
    </div>
  );
}
