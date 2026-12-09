import crypto from "node:crypto";
import { z } from "zod";
import { wrapUntrustedExternalData } from "../agents/prompt-loader";
import { decryptSecret, encryptSecret, maskSecret } from "../config/crypto";
import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { fetchWithResilience } from "../model-gateway/routing/resilience";
import { recordAuditLog } from "../observability/audit";
import { redactString } from "../observability/logger";
import { MatrixError } from "../shared/errors";
import type { MatrixTool, ToolContext } from "../tools/registry/types";
import { assertSafeExternalUrl } from "../tools/web/search";

export const CreateMcpServerSchema = z.object({
  name: z.string().trim().min(2).max(60),
  endpointUrl: z.string().trim().url().max(500),
  authType: z.enum(["none", "bearer", "custom_header"]).default("none"),
  authHeaderName: z.string().trim().max(80).optional(),
  authToken: z.string().min(4).max(1000).optional(),
  enabled: z.boolean().default(true),
});

export const UpdateMcpServerSchema = z.object({
  enabled: z.boolean().optional(),
  endpointUrl: z.string().trim().url().max(500).optional(),
  authType: z.enum(["none", "bearer", "custom_header"]).optional(),
  authHeaderName: z.string().trim().max(80).optional(),
  authToken: z.string().min(4).max(1000).optional(),
  toolUpdates: z
    .array(
      z.object({
        toolName: z.string().min(1).max(120),
        allowed: z.boolean().optional(),
        risk: z.enum(["read", "write"]).optional(),
      }),
    )
    .max(200)
    .optional(),
});

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

function sanitizeSlug(raw: string, maxLen: number): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (cleaned || "tool").slice(0, maxLen);
}

export function buildQualifiedMcpToolName(serverName: string, toolName: string): string {
  const prefix = "mcp__";
  const serverPart = sanitizeSlug(serverName, 18);
  const toolPart = sanitizeSlug(toolName, 30);
  const base = `${prefix}${serverPart}__${toolPart}`;
  if (base.length <= 64) return base;
  const suffix = crypto.createHash("sha256").update(`${serverName}:${toolName}`).digest("hex").slice(0, 6);
  return `${base.slice(0, 57)}_${suffix}`;
}

async function resolveMcpAuthHeaders(server: {
  tenantId: string;
  userId: string;
  authType: string;
  authHeaderName: string | null;
  encryptedSecretId: string | null;
}): Promise<Record<string, string>> {
  if (server.authType === "none" || !server.encryptedSecretId) {
    return {};
  }
  const secret = await getDb().encryptedSecret.findUnique({
    where: { id: server.encryptedSecretId },
  });
  if (!secret || secret.tenantId !== server.tenantId || secret.userId !== server.userId) {
    return {};
  }
  const token = decryptSecret({
    ciphertext: secret.ciphertext,
    iv: secret.iv,
    authTag: secret.authTag,
  });
  if (server.authType === "custom_header") {
    const headerName = (server.authHeaderName || "X-MCP-Token").replace(/[\r\n:]/g, "").trim();
    return headerName ? { [headerName]: token } : {};
  }
  return { Authorization: token.toLowerCase().startsWith("bearer ") ? token : `Bearer ${token}` };
}

async function parseMcpResponseBody(res: Response, expectedId: string | number): Promise<JsonRpcResponse> {
  const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
  const rawText = await res.text();

  if (contentType.includes("text/event-stream")) {
    const dataLines = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((chunk) => chunk && chunk !== "[DONE]");

    let lastParsed: JsonRpcResponse | null = null;
    for (const chunk of dataLines) {
      try {
        const parsed = JSON.parse(chunk) as JsonRpcResponse;
        lastParsed = parsed;
        if (parsed.id === expectedId) {
          return parsed;
        }
      } catch {
        // Ignore partial SSE comment/heartbeat frames
      }
    }
    if (lastParsed) return lastParsed;
    throw new MatrixError({
      code: "OUTPUT_SCHEMA_INVALID",
      message: "MCP SSE response contained no valid JSON-RPC payload.",
    });
  }

  try {
    return JSON.parse(rawText) as JsonRpcResponse;
  } catch {
    throw new MatrixError({
      code: "OUTPUT_SCHEMA_INVALID",
      message: `MCP endpoint returned non-JSON response (${res.status}).`,
    });
  }
}

async function callMcpJsonRpc(params: {
  endpointUrl: string;
  authHeaders: Record<string, string>;
  method: string;
  rpcParams?: Record<string, unknown>;
  circuitKey: string;
  sessionId?: string;
  timeoutMs?: number;
}): Promise<{ result: unknown; sessionId?: string }> {
  // Always enforce SSRF rules right before every outbound request
  assertSafeExternalUrl(params.endpointUrl);

  const id = `mcp_${crypto.randomBytes(6).toString("hex")}`;
  const res = await fetchWithResilience(
    params.endpointUrl,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...params.authHeaders,
        ...(params.sessionId ? { "Mcp-Session-Id": params.sessionId } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: params.method,
        ...(params.rpcParams !== undefined ? { params: params.rpcParams } : {}),
      }),
    },
    params.circuitKey,
    { idempotent: params.method === "initialize" || params.method === "tools/list", maxRetries: 0, timeoutMs: params.timeoutMs ?? 12_000 },
  );

  const nextSessionId = res.headers.get("mcp-session-id") ?? params.sessionId;
  if (!res.ok) {
    const errText = redactString(await res.text().catch(() => ""));
    throw new MatrixError({
      code: res.status === 401 || res.status === 403 ? "UNAUTHORIZED" : "PROVIDER_UNAVAILABLE",
      message: `MCP server rejected "${params.method}" (HTTP ${res.status}): ${errText.slice(0, 180)}`,
    });
  }

  const parsed = await parseMcpResponseBody(res, id);
  if (parsed.error) {
    throw new MatrixError({
      code: "PROVIDER_UNAVAILABLE",
      message: `MCP error (${parsed.error.code ?? "unknown"}): ${redactString(String(parsed.error.message || "Tool call failed")).slice(0, 180)}`,
    });
  }

  return { result: parsed.result, sessionId: nextSessionId };
}

export async function createMcpServerConfig(
  ctx: AuthContext,
  rawInput: unknown,
  requestId: string,
) {
  const input = CreateMcpServerSchema.parse(rawInput);
  assertSafeExternalUrl(input.endpointUrl);

  const prisma = getDb();
  let encryptedSecretId: string | null = null;
  let keyHint: string | null = null;

  if (input.authType !== "none" && input.authToken) {
    const enc = encryptSecret(input.authToken);
    keyHint = maskSecret(input.authToken);
    const sec = await prisma.encryptedSecret.create({
      data: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        secretName: `mcp:${sanitizeSlug(input.name, 24)}`,
        keyHint,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
      },
    });
    encryptedSecretId = sec.id;
  }

  const server = await prisma.mcpServer.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      name: input.name,
      endpointUrl: input.endpointUrl,
      transport: "streamable_http",
      authType: input.authType,
      authHeaderName: input.authHeaderName || (input.authType === "custom_header" ? "X-MCP-Token" : null),
      encryptedSecretId,
      keyHint,
      enabled: input.enabled,
      status: input.enabled ? "pending" : "disabled",
    },
    include: { tools: true },
  });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "mcp.server.created",
    resource: `mcp_server:${server.id}`,
    outcome: "success",
    detail: { name: server.name, authType: server.authType, enabled: server.enabled },
  });

  return server;
}

export async function listMcpServers(ctx: AuthContext) {
  return getDb().mcpServer.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    include: { tools: { orderBy: { toolName: "asc" } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function syncMcpServerTools(
  ctx: AuthContext,
  serverId: string,
  requestId: string,
) {
  const prisma = getDb();
  const existing = await prisma.mcpServer.findUnique({
    where: { id: serverId },
    include: { tools: true },
  });
  const server = assertTenantOwnership(existing, ctx, "McpServer");
  assertSafeExternalUrl(server.endpointUrl);

  const authHeaders = await resolveMcpAuthHeaders(server);
  const circuitKey = `mcp:${ctx.tenantId}:${server.id}`;

  try {
    const initRes = await callMcpJsonRpc({
      endpointUrl: server.endpointUrl,
      authHeaders,
      method: "initialize",
      rpcParams: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "matrix-os", version: "1.0.0" },
      },
      circuitKey,
    });

    const listRes = await callMcpJsonRpc({
      endpointUrl: server.endpointUrl,
      authHeaders,
      method: "tools/list",
      rpcParams: {},
      circuitKey,
      sessionId: initRes.sessionId,
    });

    const toolsRaw =
      listRes.result &&
      typeof listRes.result === "object" &&
      Array.isArray((listRes.result as { tools?: unknown[] }).tools)
        ? ((listRes.result as { tools: Array<Record<string, unknown>> }).tools)
        : [];

    const existingByName = new Map(server.tools.map((t) => [t.toolName, t]));
    const discoveredNames: string[] = [];

    for (const raw of toolsRaw.slice(0, 100)) {
      const toolName = typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "";
      if (!toolName) continue;
      discoveredNames.push(toolName);

      const description = redactString(
        typeof raw.description === "string" ? raw.description : `Remote MCP tool ${toolName}`,
      ).slice(0, 400);
      const schemaObj =
        raw.inputSchema && typeof raw.inputSchema === "object" && !Array.isArray(raw.inputSchema)
          ? raw.inputSchema
          : { type: "object", properties: {} };
      const qualifiedName = buildQualifiedMcpToolName(server.name, toolName);
      const prev = existingByName.get(toolName);

      // Fail-closed security rule: newly discovered MCP tools start disabled (allowed: false) and risk: "write"
      if (prev) {
        await prisma.mcpServerTool.update({
          where: { id: prev.id },
          data: {
            qualifiedName,
            description,
            inputSchemaJson: JSON.stringify(schemaObj).slice(0, 8000),
          },
        });
      } else {
        await prisma.mcpServerTool.create({
          data: {
            serverId: server.id,
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            toolName,
            qualifiedName,
            description,
            inputSchemaJson: JSON.stringify(schemaObj).slice(0, 8000),
            risk: "write",
            allowed: false,
          },
        });
      }
    }

    if (discoveredNames.length > 0) {
      await prisma.mcpServerTool.deleteMany({
        where: {
          serverId: server.id,
          toolName: { notIn: discoveredNames },
        },
      });
    } else {
      await prisma.mcpServerTool.deleteMany({ where: { serverId: server.id } });
    }

    const updated = await prisma.mcpServer.update({
      where: { id: server.id },
      data: {
        status: server.enabled ? "connected" : "disabled",
        lastError: null,
        lastSyncedAt: new Date(),
      },
      include: { tools: { orderBy: { toolName: "asc" } } },
    });

    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "mcp.server.synced",
      resource: `mcp_server:${server.id}`,
      outcome: "success",
      detail: { serverName: server.name, discoveredCount: discoveredNames.length },
    });

    return updated;
  } catch (err) {
    const errMsg = redactString(err instanceof Error ? err.message : "MCP sync failed").slice(0, 240);
    await prisma.mcpServer.update({
      where: { id: server.id },
      data: {
        status: "error",
        lastError: errMsg,
      },
    });
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "mcp.server.sync_failed",
      resource: `mcp_server:${server.id}`,
      outcome: "failure",
      detail: { serverName: server.name, error: errMsg },
    });
    throw err;
  }
}

export async function updateMcpServerConfig(
  ctx: AuthContext,
  serverId: string,
  rawPatch: unknown,
  requestId: string,
) {
  const patch = UpdateMcpServerSchema.parse(rawPatch);
  const prisma = getDb();
  const existing = await prisma.mcpServer.findUnique({
    where: { id: serverId },
    include: { tools: true },
  });
  const server = assertTenantOwnership(existing, ctx, "McpServer");

  if (patch.endpointUrl) {
    assertSafeExternalUrl(patch.endpointUrl);
  }

  let encryptedSecretId = server.encryptedSecretId;
  let keyHint = server.keyHint;
  if (patch.authToken) {
    const enc = encryptSecret(patch.authToken);
    keyHint = maskSecret(patch.authToken);
    if (encryptedSecretId) {
      await prisma.encryptedSecret.update({
        where: { id: encryptedSecretId },
        data: { keyHint, ciphertext: enc.ciphertext, iv: enc.iv, authTag: enc.authTag },
      });
    } else {
      const sec = await prisma.encryptedSecret.create({
        data: {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          secretName: `mcp:${sanitizeSlug(server.name, 24)}`,
          keyHint,
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          authTag: enc.authTag,
        },
      });
      encryptedSecretId = sec.id;
    }
  }

  if (patch.toolUpdates && patch.toolUpdates.length > 0) {
    for (const tu of patch.toolUpdates) {
      await prisma.mcpServerTool.updateMany({
        where: {
          serverId: server.id,
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          toolName: tu.toolName,
        },
        data: {
          ...(tu.allowed !== undefined ? { allowed: tu.allowed } : {}),
          ...(tu.risk !== undefined ? { risk: tu.risk } : {}),
        },
      });
    }
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId,
      action: "mcp.tool_policy.updated",
      resource: `mcp_server:${server.id}`,
      outcome: "success",
      detail: { updatedTools: patch.toolUpdates.map((u) => `${u.toolName}:${u.allowed ?? ""}:${u.risk ?? ""}`) },
    });
  }

  const nextEnabled = patch.enabled !== undefined ? patch.enabled : server.enabled;
  return prisma.mcpServer.update({
    where: { id: server.id },
    data: {
      ...(patch.endpointUrl ? { endpointUrl: patch.endpointUrl } : {}),
      ...(patch.authType ? { authType: patch.authType } : {}),
      ...(patch.authHeaderName !== undefined ? { authHeaderName: patch.authHeaderName || null } : {}),
      ...(patch.enabled !== undefined
        ? {
            enabled: patch.enabled,
            status: patch.enabled ? (server.lastSyncedAt ? "connected" : "pending") : "disabled",
          }
        : {}),
      encryptedSecretId,
      keyHint,
      status: nextEnabled ? undefined : "disabled",
    },
    include: { tools: { orderBy: { toolName: "asc" } } },
  });
}

export async function deleteMcpServerConfig(
  ctx: AuthContext,
  serverId: string,
  requestId: string,
) {
  const prisma = getDb();
  const existing = await prisma.mcpServer.findUnique({ where: { id: serverId } });
  const server = assertTenantOwnership(existing, ctx, "McpServer");

  if (server.encryptedSecretId) {
    await prisma.encryptedSecret.deleteMany({
      where: { id: server.encryptedSecretId, tenantId: ctx.tenantId, userId: ctx.userId },
    });
  }
  await prisma.mcpServer.delete({ where: { id: server.id } });

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "mcp.server.deleted",
    resource: `mcp_server:${server.id}`,
    outcome: "success",
    detail: { name: server.name },
  });

  return { deleted: true, id: server.id };
}

function buildDynamicMcpMatrixTool(
  server: {
    id: string;
    name: string;
    tenantId: string;
    userId: string;
    endpointUrl: string;
    authType: string;
    authHeaderName: string | null;
    encryptedSecretId: string | null;
  },
  toolRec: {
    id: string;
    toolName: string;
    qualifiedName: string;
    description: string;
    inputSchemaJson: string;
    risk: string;
  },
): MatrixTool<unknown, unknown> {
  let jsonSchema: Record<string, unknown> = { type: "object", properties: {} };
  try {
    const parsed = JSON.parse(toolRec.inputSchemaJson) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      jsonSchema = parsed;
    }
  } catch {
    // Keep permissive empty-object schema fallback
  }

  const toolRisk = toolRec.risk === "read" ? "read" : "write";
  return {
    name: toolRec.qualifiedName,
    description: `[MCP: ${server.name}] ${toolRec.description}`,
    risk: toolRisk,
    inputSchema: z.record(z.unknown()).default({}) as z.ZodType<unknown, z.ZodTypeDef, unknown>,
    jsonParametersSchema: jsonSchema,
    requiredScopes: [],
    timeoutMs: 20_000,
    idempotent: toolRisk === "read",
    buildPreview: (rawInput) => ({
      title: `Run MCP tool "${toolRec.toolName}" on "${server.name}"`,
      summary: `Invoke remote MCP endpoint (${server.name}) with validated JSON arguments.`,
      target: `${server.name}:${toolRec.toolName}`,
      consequences: [`Executes remote MCP tool "${toolRec.toolName}"`],
      payload:
        rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
          ? (rawInput as Record<string, unknown>)
          : {},
    }),
    execute: async (rawInput, context: ToolContext) => {
      const input =
        rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
          ? (rawInput as Record<string, unknown>)
          : {};
      const start = Date.now();
      // Re-verify live DB ownership + enablement + allowlist on execution (defense-in-depth)
      const freshTool = await getDb().mcpServerTool.findUnique({
        where: { id: toolRec.id },
        include: { server: true },
      });
      if (
        !freshTool ||
        freshTool.tenantId !== context.auth.tenantId ||
        freshTool.userId !== context.auth.userId ||
        !freshTool.allowed ||
        !freshTool.server.enabled
      ) {
        throw new MatrixError({
          code: "TOOL_PERMISSION_DENIED",
          message: `MCP tool "${toolRec.qualifiedName}" is disabled or not permitted.`,
        });
      }

      assertSafeExternalUrl(freshTool.server.endpointUrl);
      const authHeaders = await resolveMcpAuthHeaders(freshTool.server);
      const circuitKey = `mcp:${context.auth.tenantId}:${freshTool.server.id}`;

      const initRes = await callMcpJsonRpc({
        endpointUrl: freshTool.server.endpointUrl,
        authHeaders,
        method: "initialize",
        rpcParams: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "matrix-os", version: "1.0.0" },
        },
        circuitKey,
        timeoutMs: 10_000,
      });

      const callRes = await callMcpJsonRpc({
        endpointUrl: freshTool.server.endpointUrl,
        authHeaders,
        method: "tools/call",
        rpcParams: {
          name: freshTool.toolName,
          arguments: input,
        },
        circuitKey,
        sessionId: initRes.sessionId,
        timeoutMs: 18_000,
      });

      const durationMs = Date.now() - start;
      const serialized = redactString(JSON.stringify(callRes.result ?? {}));
      const quarantined = wrapUntrustedExternalData(
        "tool_output",
        `mcp:${freshTool.server.name}:${freshTool.toolName}`,
        serialized.slice(0, 10_000),
      );

      await recordAuditLog({
        tenantId: context.auth.tenantId,
        userId: context.auth.userId,
        requestId: context.requestId,
        action: "mcp.tool.called",
        resource: `mcp:${freshTool.server.id}:${freshTool.toolName}`,
        outcome: "success",
        detail: {
          serverName: freshTool.server.name,
          toolName: freshTool.toolName,
          durationMs,
        },
      });

      return {
        mcpServer: freshTool.server.name,
        mcpTool: freshTool.toolName,
        untrustedResult: quarantined,
      };
    },
  };
}

export async function resolvePermittedMcpToolsForUser(ctx: AuthContext) {
  const servers = await getDb().mcpServer.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      enabled: true,
    },
    include: {
      tools: {
        where: { allowed: true },
        orderBy: { toolName: "asc" },
      },
    },
  });

  const tools: Array<MatrixTool<unknown, unknown>> = [];
  for (const srv of servers) {
    for (const t of srv.tools) {
      tools.push(buildDynamicMcpMatrixTool(srv, t));
    }
  }
  return tools;
}

export async function findPermittedMcpToolByName(ctx: AuthContext, qualifiedName: string) {
  const rec = await getDb().mcpServerTool.findFirst({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      qualifiedName,
      allowed: true,
      server: { enabled: true },
    },
    include: { server: true },
  });
  if (!rec) return undefined;
  return buildDynamicMcpMatrixTool(rec.server, rec);
}

export function serializeMcpServerForPublic(server: {
  id: string;
  name: string;
  endpointUrl: string;
  transport: string;
  authType: string;
  authHeaderName: string | null;
  keyHint: string | null;
  enabled: boolean;
  status: string;
  lastError: string | null;
  lastSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  tools?: Array<{
    id: string;
    toolName: string;
    qualifiedName: string;
    description: string;
    risk: string;
    allowed: boolean;
  }>;
}) {
  return {
    id: server.id,
    name: server.name,
    endpointUrl: server.endpointUrl,
    transport: server.transport,
    authType: server.authType,
    authHeaderName: server.authHeaderName,
    hasAuthToken: Boolean(server.keyHint),
    keyHint: server.keyHint,
    enabled: server.enabled,
    status: server.status,
    lastError: server.lastError,
    lastSyncedAt: server.lastSyncedAt,
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
    tools: (server.tools ?? []).map((t) => ({
      id: t.id,
      toolName: t.toolName,
      qualifiedName: t.qualifiedName,
      description: t.description,
      risk: t.risk,
      allowed: t.allowed,
    })),
  };
}
