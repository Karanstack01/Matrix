import crypto from "node:crypto";
import {
  decryptSecret,
  encryptSecret,
  generateRandomToken,
  type EncryptedPayload,
} from "../config/crypto";
import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { recordAuditLog } from "../observability/audit";
import { extractFlowScheduleConfig } from "./schedule";
import { getFlowTemplate, FLOW_TEMPLATES } from "./templates";
import {
  extractFlowFormConfig,
  type CreateFlowSchema,
  type FlowEdge,
  type FlowNode,
  type FlowViewport,
} from "./types";
import type { z } from "zod";

export interface SanitizedFlowDTO {
  id: string;
  name: string;
  description: string | null;
  status: string;
  formSlug: string | null;
  hasWebhookSecret: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: FlowViewport;
  scheduleEnabled: boolean;
  scheduleCron: string | null;
  scheduleTimezone: string | null;
  nextScheduledRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_VIEWPORT: FlowViewport = {
  zoom: 1,
  panX: 0,
  panY: 0,
  edgeStyle: "step",
  viewMode: "standard",
};

export function sanitizeFlowRecord(flow: {
  id: string;
  name: string;
  description: string | null;
  status: string;
  formSlug: string | null;
  webhookSecretEncJson: string | null;
  nodesJson: string;
  edgesJson: string;
  viewportJson: string | null;
  scheduleEnabled?: boolean;
  scheduleCron?: string | null;
  scheduleTimezone?: string | null;
  nextScheduledRunAt?: Date | null;
  lastRunAt: Date | null;
  lastRunStatus: string | null;
  createdAt: Date;
  updatedAt: Date;
}): SanitizedFlowDTO {
  let nodes: FlowNode[] = [];
  let edges: FlowEdge[] = [];
  let viewport: FlowViewport = DEFAULT_VIEWPORT;

  try {
    nodes = JSON.parse(flow.nodesJson) as FlowNode[];
  } catch {
    nodes = [];
  }
  try {
    edges = JSON.parse(flow.edgesJson) as FlowEdge[];
  } catch {
    edges = [];
  }
  try {
    if (flow.viewportJson) {
      viewport = { ...DEFAULT_VIEWPORT, ...(JSON.parse(flow.viewportJson) as Partial<FlowViewport>) };
    }
  } catch {
    viewport = DEFAULT_VIEWPORT;
  }

  return {
    id: flow.id,
    name: flow.name,
    description: flow.description,
    status: flow.status,
    formSlug: flow.formSlug,
    hasWebhookSecret: Boolean(flow.webhookSecretEncJson),
    nodes,
    edges,
    viewport,
    scheduleEnabled: Boolean(flow.scheduleEnabled),
    scheduleCron: flow.scheduleCron ?? null,
    scheduleTimezone: flow.scheduleTimezone ?? null,
    nextScheduledRunAt: flow.nextScheduledRunAt ? flow.nextScheduledRunAt.toISOString() : null,
    lastRunAt: flow.lastRunAt ? flow.lastRunAt.toISOString() : null,
    lastRunStatus: flow.lastRunStatus,
    createdAt: flow.createdAt.toISOString(),
    updatedAt: flow.updatedAt.toISOString(),
  };
}

export function generateUniqueFormSlug(seedName: string): string {
  const clean = seedName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  const suffix = crypto.randomBytes(4).toString("hex");
  return `${clean || "form"}-${suffix}`;
}

export async function createAutomationFlow(
  auth: AuthContext,
  requestId: string,
  input: z.infer<typeof CreateFlowSchema>,
): Promise<SanitizedFlowDTO> {
  const prisma = getDb();
  const tpl = getFlowTemplate(input.templateId);

  const nodes: FlowNode[] =
    input.nodes && input.nodes.length > 0
      ? input.nodes
      : tpl?.nodes ?? [
          {
            id: "node_start_1",
            type: "trigger_manual",
            label: "Trigger Stage",
            subtitle: "Start automation run",
            position: { x: 80, y: 160 },
            config: { samplePayload: { email: "", name: "" } },
          },
        ];

  const edges: FlowEdge[] =
    input.edges && input.edges.length > 0 ? input.edges : tpl?.edges ?? [];
  const viewport: FlowViewport = input.viewport ?? tpl?.viewport ?? DEFAULT_VIEWPORT;
  const finalName = input.name !== "Untitled Automation Flow" || !tpl ? input.name : tpl.name;
  const finalDesc = input.description ?? tpl?.description ?? null;

  const hasForm = Boolean(extractFlowFormConfig(nodes));
  const formSlug = hasForm ? generateUniqueFormSlug(finalName) : null;
  const schedCfg = extractFlowScheduleConfig(nodes);
  const rawWebhookToken = generateRandomToken(24);
  const encryptedToken = JSON.stringify(encryptSecret(rawWebhookToken));

  const created = await prisma.workflowFlow.create({
    data: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      name: finalName,
      description: finalDesc,
      status: input.status ?? "draft",
      formSlug,
      webhookSecretEncJson: encryptedToken,
      nodesJson: JSON.stringify(nodes),
      edgesJson: JSON.stringify(edges),
      viewportJson: JSON.stringify(viewport),
      scheduleEnabled: schedCfg.scheduleEnabled,
      scheduleCron: schedCfg.scheduleCron,
      scheduleTimezone: schedCfg.scheduleTimezone,
      nextScheduledRunAt: schedCfg.nextScheduledRunAt,
    },
  });

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "flow.created",
    resource: `flow:${created.id}`,
    outcome: "success",
    detail: { name: finalName, nodeCount: nodes.length, templateId: input.templateId ?? null },
  });

  return sanitizeFlowRecord(created);
}

export async function getOwnedFlow(auth: AuthContext, flowId: string) {
  const found = await getDb().workflowFlow.findUnique({ where: { id: flowId } });
  return assertTenantOwnership(found, auth, "Flow");
}

export async function revealOrRotateFlowWebhookToken(
  auth: AuthContext,
  flowId: string,
  requestId: string,
  rotate = false,
): Promise<{ token: string; rotated: boolean }> {
  const flow = await getOwnedFlow(auth, flowId);
  let token = "";

  if (!rotate && flow.webhookSecretEncJson) {
    try {
      const payload = JSON.parse(flow.webhookSecretEncJson) as EncryptedPayload;
      token = decryptSecret(payload);
    } catch {
      token = "";
    }
  }

  if (!token || rotate) {
    token = generateRandomToken(24);
    const enc = JSON.stringify(encryptSecret(token));
    await getDb().workflowFlow.update({
      where: { id: flow.id },
      data: { webhookSecretEncJson: enc },
    });
    await recordAuditLog({
      tenantId: auth.tenantId,
      userId: auth.userId,
      requestId,
      action: rotate ? "flow.webhook_token.rotated" : "flow.webhook_token.initialized",
      resource: `flow:${flow.id}`,
      outcome: "success",
    });
    return { token, rotated: true };
  }

  return { token, rotated: false };
}

export function verifyFlowWebhookSecret(
  encryptedJson: string | null,
  suppliedToken: string | null | undefined,
): boolean {
  if (!encryptedJson || !suppliedToken) return false;
  try {
    const payload = JSON.parse(encryptedJson) as EncryptedPayload;
    const expected = decryptSecret(payload);
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(suppliedToken.trim(), "utf8");
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function getFlowTemplateCatalogSummary() {
  return FLOW_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category,
    badge: t.badge,
    description: t.description,
    nodeCount: t.nodes.length,
  }));
}
