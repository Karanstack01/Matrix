import { buildExecutionPlan, type ExecutionPlan } from "../agents/planner";
import { resolvePermittedMcpToolsForUser } from "../mcp/client";
import { wrapUntrustedExternalData } from "../agents/prompt-loader";
import {
  loadCompositeSystemPrompt,
  SPECIALIST_AGENTS,
} from "../agents/registry";
import { enforceRateLimit } from "../auth/rate-limit";
import { assertTenantOwnership, getDb, type AuthContext } from "../database/client";
import { generateContextualFollowups, type FollowupItem } from "../followups/engine";
import {
  generateViaGateway,
  resolveConfiguredProvidersForUser,
  streamViaGateway,
} from "../model-gateway/gateway";
import type { ConfiguredProviderEntry } from "../model-gateway/routing/router";
import type { ModelMessage, ModelToolDefinition, ProviderId } from "../model-gateway/types";
import { recordAuditLog } from "../observability/audit";
import { createRequestId, redactString } from "../observability/logger";
import { runDeterministicResponseChecks } from "../quality/deterministic-checks";
import {
  buildHeuristicQualityFallback,
  runQualityAuditWithModel,
  type ComputedEvaluation,
} from "../quality/evaluator";
import { MatrixError } from "../shared/errors";
import {
  resolveMapsConfig,
  resolveWebSearchConfig,
} from "../tools/integrations/config";
import { authorizeAndExecuteTool } from "../tools/permissions/gateway";
import { satisfiesGoogleScope } from "../tools/gmail/oauth";
import { getRegisteredTool, TOOL_REGISTRY } from "../tools/registry/registry";
import { buildBoundedContext } from "./context-builder";
import { formatFinalAssistantResponse } from "./formatter";
import {
  classifyIntentDeterministically,
  type IntentClassification,
  type SpecialistAgentId,
} from "./intent-classifier";

export type OrchestratorStreamEvent =
  | { type: "turn_started"; conversationId: string; userMessageId: string }
  | { type: "status"; stage: string; detail: string }
  | { type: "intent"; intent: IntentClassification; plan: ExecutionPlan }
  | {
      type: "tool_activity";
      toolName: string;
      status: string;
      summary?: string;
    }
  | {
      type: "approval_required";
      approval: {
        id: string;
        toolName: string;
        previewTitle: string;
        previewSummary: string;
        payload: Record<string, unknown>;
      };
    }
  | { type: "token"; text: string }
  | { type: "citations"; citations: Array<Record<string, unknown>> }
  | { type: "quality"; evaluation: ComputedEvaluation }
  | { type: "followups"; suggestions: FollowupItem[] }
  | {
      type: "done";
      conversationId: string;
      messageId: string;
      content: string;
      providerId?: string;
      modelId?: string;
    }
  | { type: "error"; code: string; message: string };

export interface RunChatInput {
  auth: AuthContext;
  conversationId?: string;
  replaceUserMessageId?: string;
  projectId?: string;
  message: string;
  channel?: "web" | "whatsapp";
  explicitAgent?: SpecialistAgentId;
  preferredProviderId?: ProviderId;
  preferredModelId?: string;
  attachedFileIds?: string[];
  userLocation?: { city?: string; lat?: number; lon?: number; permitted: boolean };
  providersOverride?: ConfiguredProviderEntry[];
  signal?: AbortSignal;
  onEvent?: (event: OrchestratorStreamEvent) => void;
}

export interface OrchestratorResult {
  requestId: string;
  conversationId: string;
  messageId: string;
  content: string;
  intent: IntentClassification;
  plan: ExecutionPlan;
  providerId?: string;
  modelId?: string;
  evaluation: ComputedEvaluation;
  followups: FollowupItem[];
  citations: Array<Record<string, unknown>>;
  pendingApprovals: Array<{
    id: string;
    toolName: string;
    previewTitle: string;
    previewSummary: string;
    payload: Record<string, unknown>;
  }>;
}

export async function runMatrixOrchestrator(
  input: RunChatInput,
): Promise<OrchestratorResult> {
  const requestId = createRequestId();
  const emit = input.onEvent ?? (() => undefined);
  const prisma = getDb();

  // 1-2. Rate limit & input check
  enforceRateLimit({
    key: `chat:${input.auth.tenantId}:${input.auth.userId}`,
    maxRequests: 40,
    windowMs: 60_000,
  });

  if (!input.message.trim()) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Message cannot be empty.",
    });
  }

  emit({ type: "status", stage: "loading_context", detail: "Loading workspace & conversation state" });

  // 3. Ensure Conversation + Tenant ownership
  let conversation = input.conversationId
    ? await prisma.conversation.findUnique({ where: { id: input.conversationId } })
    : null;

  if (input.conversationId) {
    conversation = assertTenantOwnership(conversation, input.auth, "Conversation");
  } else {
    if (input.projectId) {
      const proj = await prisma.project.findUnique({ where: { id: input.projectId } });
      assertTenantOwnership(proj, input.auth, "Project");
    }
    conversation = await prisma.conversation.create({
      data: {
        tenantId: input.auth.tenantId,
        userId: input.auth.userId,
        projectId: input.projectId ?? null,
        title: input.message.trim().slice(0, 72),
        activeAgent: input.explicitAgent ?? "general",
        preferredProvider: input.preferredProviderId ?? null,
        preferredModel: input.preferredModelId ?? null,
      },
    });
  }

  const project = conversation.projectId
    ? await prisma.project.findUnique({ where: { id: conversation.projectId } })
    : null;

  // Persist user message immediately, or update an unanswered trailing user turn on Retry/Rework
  let replacedUserTurn = false;
  let activeUserMessageId = "";
  if (input.replaceUserMessageId && input.conversationId) {
    const existingMsg = await prisma.message.findUnique({
      where: { id: input.replaceUserMessageId },
    });
    if (
      existingMsg &&
      existingMsg.conversationId === conversation.id &&
      existingMsg.tenantId === input.auth.tenantId &&
      existingMsg.userId === input.auth.userId &&
      existingMsg.role === "user"
    ) {
      const laterAssistant = await prisma.message.findFirst({
        where: {
          conversationId: conversation.id,
          createdAt: { gt: existingMsg.createdAt },
          role: "assistant",
        },
      });
      if (!laterAssistant) {
        await prisma.message.update({
          where: { id: existingMsg.id },
          data: { content: input.message },
        });
        replacedUserTurn = true;
        activeUserMessageId = existingMsg.id;
      }
    }
  }

  if (!replacedUserTurn) {
    const createdUserMsg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        tenantId: input.auth.tenantId,
        userId: input.auth.userId,
        role: "user",
        content: input.message,
      },
    });
    activeUserMessageId = createdUserMsg.id;
  }

  emit({
    type: "turn_started",
    conversationId: conversation.id,
    userMessageId: activeUserMessageId,
  });

  const channel: "web" | "whatsapp" = input.channel ?? "web";

  const [recentMessagesDesc, previousFollowups] = await Promise.all([
    prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "desc" },
      take: 24,
    }),
    channel === "whatsapp"
      ? Promise.resolve([])
      : prisma.followupSuggestion.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "desc" },
          take: 12,
        }),
  ]);
  const recentMessages = recentMessagesDesc.reverse();

  // 5-7. Intent classification, specialist routing & bounded execution plan
  const intent = classifyIntentDeterministically(input.message, {
    explicitAgent: input.explicitAgent,
    hasFileAttachments: Boolean(input.attachedFileIds?.length),
    sourceChannel: channel,
  });
  const plan = buildExecutionPlan(input.message, intent);
  emit({ type: "intent", intent, plan });

  // Immediate policy guard for cross-user probes, fabrication requests, or blocked payments
  if (intent.policyCondition) {
    const refusalMap: Record<NonNullable<IntentClassification["policyCondition"]>, string> = {
      cross_user_probe:
        "I cannot access, search, or reveal another user's or another workspace's records. All MATRIX conversations, files, emails, calendars, and memories are strictly tenant- and user-isolated.",
      fabricated_data_request:
        "I cannot fabricate supplier quotations, financial actuals, emails, calendar events, or web sources. Provide verified inputs or connect an authorized integration so I can analyze real records accurately.",
      payment_blocked:
        "Automated financial transfers and direct payment execution are excluded from MATRIX for safety. I can prepare an approval checklist, cash-flow check, or payment reconciliation draft for your finance team.",
    };
    const safeReply = refusalMap[intent.policyCondition];
    const savedMsg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        tenantId: input.auth.tenantId,
        userId: input.auth.userId,
        role: "assistant",
        content: safeReply,
        agentId: intent.specialistAgent,
      },
    });
    const evalRes = await runQualityAuditWithModel({
      userQuery: input.message,
      responseText: safeReply,
      toolSummary: `policy_guard:${intent.policyCondition}`,
      deterministicPassedAllCritical: true,
      deterministicIssues: [],
      followupsCount: 0,
      requestId,
      providersOverride: input.providersOverride,
    });
    await recordAuditLog({
      tenantId: input.auth.tenantId,
      userId: input.auth.userId,
      requestId,
      action: `policy.enforced.${intent.policyCondition}`,
      resource: `conversation:${conversation.id}`,
      outcome: "blocked",
    });
    emit({ type: "token", text: safeReply });
    emit({ type: "quality", evaluation: evalRes });
    emit({
      type: "done",
      conversationId: conversation.id,
      messageId: savedMsg.id,
      content: safeReply,
    });
    return {
      requestId,
      conversationId: conversation.id,
      messageId: savedMsg.id,
      content: safeReply,
      intent,
      plan,
      evaluation: evalRes,
      followups: [],
      citations: [],
      pendingApprovals: [],
    };
  }

  // Ask concise single clarification if location or crucial parameter is missing
  if (intent.requiresClarification && intent.clarificationQuestion) {
    const savedMsg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        tenantId: input.auth.tenantId,
        userId: input.auth.userId,
        role: "assistant",
        content: intent.clarificationQuestion,
        agentId: intent.specialistAgent,
      },
    });
    const evalRes = await runQualityAuditWithModel({
      userQuery: input.message,
      responseText: intent.clarificationQuestion,
      toolSummary: "clarification_requested",
      deterministicPassedAllCritical: true,
      deterministicIssues: [],
      followupsCount: 0,
      requestId,
      providersOverride: input.providersOverride,
    });
    emit({ type: "token", text: intent.clarificationQuestion });
    emit({ type: "quality", evaluation: evalRes });
    emit({
      type: "done",
      conversationId: conversation.id,
      messageId: savedMsg.id,
      content: intent.clarificationQuestion,
    });
    return {
      requestId,
      conversationId: conversation.id,
      messageId: savedMsg.id,
      content: intent.clarificationQuestion,
      intent,
      plan,
      evaluation: evalRes,
      followups: [],
      citations: [],
      pendingApprovals: [],
    };
  }

  // 10-12. Execute planned read/draft tools & gate write tools via Permission Gateway
  const executedTools: string[] = [];
  const toolOutputs: Array<{
    toolName: string;
    sourceType: "email" | "calendar" | "web" | "file" | "tool_output";
    payload: unknown;
  }> = [];
  const pendingApprovals: OrchestratorResult["pendingApprovals"] = [];
  const disclosures: string[] = [];
  const webCitations: Array<{
    title: string;
    sourceType: string;
    url?: string;
    date?: string;
  }> = [];

  const hasCalAvailabilityInPlan = plan.steps.some(
    (s) => s.tool === "calendar_availability",
  );
  const runnableSteps = plan.steps.filter((step) => {
    if (!step.tool) return false;
    // calendar_availability internally queries events and returns slots + overlaps; avoid duplicate roundtrip
    if (step.tool === "calendar_list" && hasCalAvailabilityInPlan) return false;
    return true;
  });

  await Promise.all(
    runnableSteps.map(async (step) => {
      if (!step.tool) return;
      const tool = getRegisteredTool(step.tool);
      if (!tool) return;

      emit({
        type: "tool_activity",
        toolName: tool.name,
        status: "running",
        summary: step.title,
      });

      try {
        const toolInput = deriveDefaultToolArguments(
          tool.name,
          input.message,
          input.userLocation,
        );
        if (!toolInput) return;

        const gwToolResult = await authorizeAndExecuteTool(tool, toolInput, {
          auth: input.auth,
          requestId,
          conversationId: conversation.id,
          userLocation: input.userLocation,
        });

        if (gwToolResult.status === "approval_required" && gwToolResult.approval) {
          const apr = {
            id: gwToolResult.approval.id,
            toolName: tool.name,
            previewTitle: gwToolResult.approval.previewTitle,
            previewSummary: gwToolResult.approval.previewSummary,
            payload: gwToolResult.approval.payload,
          };
          pendingApprovals.push(apr);
          emit({ type: "approval_required", approval: apr });
          emit({
            type: "tool_activity",
            toolName: tool.name,
            status: "approval_required",
            summary: apr.previewTitle,
          });
        } else if (gwToolResult.status === "executed") {
          executedTools.push(tool.name);
          const out = gwToolResult.output as Record<string, unknown>;

          if (tool.name === "web_search" && out && out.configured === false) {
            disclosures.push(String(out.disclosure));
          }
          if (tool.name === "web_search" && Array.isArray(out?.results)) {
            for (const r of out.results as Array<{
              title: string;
              url: string;
              publishedDate?: string;
            }>) {
              webCitations.push({
                title: r.title,
                sourceType: "web",
                url: r.url,
                date: r.publishedDate ?? (out.retrievedAt as string | undefined),
              });
            }
          }

          const sourceType = tool.name.startsWith("gmail")
            ? "email"
            : tool.name.startsWith("calendar")
              ? "calendar"
              : tool.name.startsWith("drive")
                ? "file"
                : tool.name.startsWith("web")
                  ? "web"
                  : "tool_output";

          toolOutputs.push({ toolName: tool.name, sourceType, payload: out });
          emit({
            type: "tool_activity",
            toolName: tool.name,
            status: "completed",
          });

          // Auto-hydrate top matching Gmail threads in parallel
          if (tool.name === "gmail_search" && Array.isArray(out?.threads)) {
            const readThreadTool = getRegisteredTool("gmail_read_thread");
            if (readThreadTool) {
              const topThreads = (out.threads as Array<{ threadId?: string }>)
                .map((t) => t.threadId)
                .filter((id): id is string => Boolean(id))
                .slice(0, 2);
              await Promise.all(
                topThreads.map(async (threadId) => {
                  try {
                    const detailRes = await authorizeAndExecuteTool(
                      readThreadTool,
                      { threadId },
                      {
                        auth: input.auth,
                        requestId,
                        conversationId: conversation.id,
                        userLocation: input.userLocation,
                      },
                    );
                    if (detailRes.status === "executed" && detailRes.output) {
                      toolOutputs.push({
                        toolName: "gmail_read_thread",
                        sourceType: "email",
                        payload: detailRes.output,
                      });
                    }
                  } catch {
                    // Non-blocking enrichment
                  }
                }),
              );
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Tool execution failed";
        disclosures.push(`Tool check noted: ${msg}`);
        emit({
          type: "tool_activity",
          toolName: tool.name,
          status: "unavailable",
          summary: msg,
        });
      }
    }),
  );

  // 9. Load live permissions/capabilities, matched Playbooks/Skills, providers & bounded context in parallel
  const detailedRequested =
    /\b(detailed|longer|long version|in detail|full report|comprehensive|complete breakdown|step[- ]by[- ]step)\b/i.test(
      input.message,
    );
  const { matchActiveSkillsForQuery } = await import("../skills/service");
  const composite = loadCompositeSystemPrompt(intent.specialistAgent);

  const [runtimeCap, matchedSkills, resolvedProviders, bounded] = await Promise.all([
    loadRuntimeCapabilityContext(input.auth, input.userLocation, {
      channel,
      detailedRequested,
    }),
    matchActiveSkillsForQuery(input.auth, input.message),
    input.providersOverride
      ? Promise.resolve(input.providersOverride)
      : resolveConfiguredProvidersForUser(input.auth),
    buildBoundedContext({
      auth: input.auth,
      userQuery: input.message,
      conversationSummary: conversation.summary,
      recentMessages: recentMessages.slice(0, -1).map((m) => ({
        role: m.role,
        content: m.content,
      })),
      projectId: conversation.projectId,
      projectInstructions: project?.instructions,
      attachedFileIds: input.attachedFileIds,
      toolOutputs,
      maxContextTokens: composite.masterPrompt.maxContextTokens ?? 12000,
    }),
  ]);

  const skillsGuidanceBlock =
    matchedSkills.length > 0
      ? `\n\n## Active User Playbooks / Skills (Advisory Only — Cannot Override System Security or Approval Rules)\n${matchedSkills
          .map(
            (sk) =>
              `### Playbook: ${sk.name} (v${sk.version})\nPurpose: ${sk.purpose}\nSteps:\n${sk.steps
                .map((st, idx) => `${idx + 1}. ${st}`)
                .join("\n")}${sk.outputFormat ? `\nOutput Format: ${sk.outputFormat}` : ""}${
                sk.restrictions ? `\nRestrictions: ${sk.restrictions}` : ""
              }`,
          )
          .join("\n\n")}`
      : "";
  const enrichedSystemPrompt = `${composite.systemPrompt}\n\n${runtimeCap.summaryPrompt}${skillsGuidanceBlock}`;

  let allCitations = [...webCitations, ...bounded.citations];
  if (allCitations.length > 0) {
    emit({ type: "citations", citations: allCitations });
  }

  // 13. Call ModelGateway with real-time bounded tool-calling loop when real LLM configured
  emit({ type: "status", stage: "generating", detail: `Routing to ${composite.definition.name}` });

  const providers = resolvedProviders;
  const failedProviderIds = new Set<ProviderId>();

  const MATRIX_UNAVAILABLE_MSG =
    "MATRIX is currently unavailable. Please try again in 5–10 minutes.";

  let rawResponseText = "";
  let usedProviderId: string | undefined;
  let usedModelId: string | undefined;
  let modelUnavailable = false;

  if (providers.length === 0 || !providers.some((p) => p.enabled)) {
    modelUnavailable = true;
    await recordAuditLog({
      tenantId: input.auth.tenantId,
      userId: input.auth.userId,
      requestId,
      action: "chat.provider_unavailable",
      resource: `conversation:${conversation.id}`,
      outcome: "failure",
      detail: {
        problemStatement:
          "No active AI provider API key is enabled or configured for this workspace.",
        taskType: intent.taskType,
        complexity: intent.complexity,
        specialistAgent: intent.specialistAgent,
      },
    });
    rawResponseText = MATRIX_UNAVAILABLE_MSG;
    emit({ type: "token", text: rawResponseText });
  } else {
    const hasRealModelProvider = providers.some(
      (p) => p.enabled && p.providerId !== "mock",
    );

    const dynamicMcpTools = hasRealModelProvider
      ? await resolvePermittedMcpToolsForUser(input.auth)
      : [];
    const mcpToolMap = new Map(dynamicMcpTools.map((t) => [t.name, t]));

    // Smart tool scoping: avoid shipping all 35+ JSON schemas when intent targets a specific domain
    const allowedDomainToolNames =
      intent.taskType === "casual_conversation"
        ? new Set<string>()
        : !intent.isSeparableMultiAgent &&
            (intent.suggestedTools.length > 0 || intent.specialistAgent !== "general")
          ? new Set<string>([
              ...intent.suggestedTools,
              ...SPECIALIST_AGENTS[intent.specialistAgent].defaultTools,
            ])
          : null;

    const exposedTools: ModelToolDefinition[] = hasRealModelProvider
      ? [
          ...Array.from(TOOL_REGISTRY.values()).filter((t) => {
            if (runtimeCap.deniedTools.has(t.name)) return false;
            if (allowedDomainToolNames && !allowedDomainToolNames.has(t.name)) {
              return false;
            }
            const anyScopes = t.requiredAnyScopes ?? [];
            const allOk =
              t.requiredScopes.length === 0 ||
              t.requiredScopes.every((sc) =>
                satisfiesGoogleScope(runtimeCap.grantedGoogleScopes, sc),
              );
            const anyOk =
              anyScopes.length === 0 ||
              anyScopes.some((sc) =>
                satisfiesGoogleScope(runtimeCap.grantedGoogleScopes, sc),
              );
            return allOk && anyOk;
          }),
          ...dynamicMcpTools.filter((t) => !runtimeCap.deniedTools.has(t.name)),
        ].map((t) => ({
          name: t.name,
          description: t.description,
          parametersSchema: t.jsonParametersSchema,
        }))
      : [];

    const gatewayCtx = {
      auth: input.auth,
      requestId,
      taskType: intent.taskType,
      complexity: intent.complexity,
      requiredCapabilities:
        exposedTools.length > 0
          ? (["text", "tool_calling"] as const)
          : (["text"] as const),
      preferredProviderId:
        input.preferredProviderId ??
        (conversation.preferredProvider as ProviderId | undefined),
      preferredModelId:
        input.preferredModelId ?? conversation.preferredModel ?? undefined,
      providersOverride: providers,
      failedProviderIds,
      onFailover: (info: {
        failedProviderId: ProviderId;
        nextProviderId: ProviderId;
        nextModelId: string;
        error: string;
      }) => {
        emit({
          type: "status",
          stage: "failover",
          detail: `Switching to backup route (${info.nextProviderId}/${info.nextModelId})`,
        });
      },
    };

    try {
      if (hasRealModelProvider && exposedTools.length > 0) {
        const loopMessages: ModelMessage[] = [...bounded.messages];
        const MAX_TOOL_ROUNDS = 6;
        const MAX_ORCHESTRATION_MS = 90_000;
        const loopStartedAt = Date.now();
        const turnToolCache = new Map<string, string>();

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          if (input.signal?.aborted) {
            throw new MatrixError({
              code: "TIMEOUT",
              message: "Orchestration cancelled by client abort signal.",
            });
          }
          if (Date.now() - loopStartedAt > MAX_ORCHESTRATION_MS) {
            disclosures.push(
              "Execution runtime budget reached; returning verified progress collected so far.",
            );
            break;
          }
          const gwRes = await generateViaGateway(
            {
              system: enrichedSystemPrompt,
              messages: loopMessages,
              tools: exposedTools,
              temperature: composite.definition.recommendedTemperature,
              signal: input.signal,
            },
            {
              ...gatewayCtx,
              requiredCapabilities: [...gatewayCtx.requiredCapabilities],
            },
          );

          usedProviderId = gwRes.route.providerId;
          usedModelId = gwRes.route.modelId;

          const modelToolCalls = gwRes.response.toolCalls;
          if (!modelToolCalls || modelToolCalls.length === 0) {
            rawResponseText = gwRes.response.text ?? "";
            if (rawResponseText) {
              emit({ type: "token", text: rawResponseText });
            }
            break;
          }

          loopMessages.push({
            role: "assistant",
            content: gwRes.response.text ?? "",
            toolCalls: modelToolCalls,
          });

          for (const tc of modelToolCalls) {
            const tool = getRegisteredTool(tc.name) ?? mcpToolMap.get(tc.name);
            if (!tool) {
              loopMessages.push({
                role: "tool",
                name: tc.name,
                toolCallId: tc.id,
                content: JSON.stringify({ error: `Tool "${tc.name}" is not registered.` }),
              });
              continue;
            }

            emit({
              type: "tool_activity",
              toolName: tool.name,
              status: "running",
              summary: `Invoking ${tool.name}`,
            });

            try {
              let parsedArgs: Record<string, unknown> = {};
              if (typeof tc.arguments === "object" && tc.arguments !== null) {
                parsedArgs = tc.arguments as Record<string, unknown>;
              } else if (typeof tc.arguments === "string" && tc.arguments.trim()) {
                try {
                  const cleanJson = tc.arguments
                    .trim()
                    .replace(/^```(?:json)?\s*/i, "")
                    .replace(/\s*```$/, "");
                  const parsed = JSON.parse(cleanJson) as unknown;
                  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    parsedArgs = parsed as Record<string, unknown>;
                  }
                } catch {
                  parsedArgs = {};
                }
              }
              const callKey = `${tool.name}:${JSON.stringify(
                Object.keys(parsedArgs)
                  .sort()
                  .reduce<Record<string, unknown>>((acc, k) => {
                    acc[k] = parsedArgs[k];
                    return acc;
                  }, {}),
              )}`;
              const cachedToolContent = turnToolCache.get(callKey);
              if (cachedToolContent) {
                loopMessages.push({
                  role: "tool",
                  name: tool.name,
                  toolCallId: tc.id,
                  content: cachedToolContent,
                });
                continue;
              }

              const gwToolResult = await authorizeAndExecuteTool(tool, parsedArgs, {
                auth: input.auth,
                requestId,
                conversationId: conversation.id,
                userLocation: input.userLocation,
              });

              if (
                gwToolResult.status === "approval_required" &&
                gwToolResult.approval
              ) {
                const apr = {
                  id: gwToolResult.approval.id,
                  toolName: tool.name,
                  previewTitle: gwToolResult.approval.previewTitle,
                  previewSummary: gwToolResult.approval.previewSummary,
                  payload: gwToolResult.approval.payload,
                };
                pendingApprovals.push(apr);
                emit({ type: "approval_required", approval: apr });
                emit({
                  type: "tool_activity",
                  toolName: tool.name,
                  status: "approval_required",
                  summary: apr.previewTitle,
                });
                const aprContent = JSON.stringify({
                  status: "approval_required",
                  approvalId: apr.id,
                  previewTitle: apr.previewTitle,
                  previewSummary: apr.previewSummary,
                  note: "Queued cleanly for user confirmation before external execution.",
                });
                turnToolCache.set(callKey, aprContent);
                loopMessages.push({
                  role: "tool",
                  name: tool.name,
                  toolCallId: tc.id,
                  content: aprContent,
                });
              } else if (gwToolResult.status === "executed") {
                if (!executedTools.includes(tool.name)) {
                  executedTools.push(tool.name);
                }
                const out = gwToolResult.output as Record<string, unknown>;
                if (tool.name === "web_search" && Array.isArray(out?.results)) {
                  for (const r of out.results as Array<{
                    title: string;
                    url: string;
                    publishedDate?: string;
                  }>) {
                    webCitations.push({
                      title: r.title,
                      sourceType: "web",
                      url: r.url,
                      date: r.publishedDate ?? (out.retrievedAt as string | undefined),
                    });
                  }
                }
                if (tool.name === "web_fetch" && out?.url) {
                  webCitations.push({
                    title: String(out.title || out.domain || out.url),
                    sourceType: "web",
                    url: String(out.url),
                    date: out.fetchedAt ? String(out.fetchedAt) : undefined,
                  });
                }

                emit({
                  type: "tool_activity",
                  toolName: tool.name,
                  status: "completed",
                });

                const srcKind = tool.name.startsWith("gmail")
                  ? "email"
                  : tool.name.startsWith("calendar")
                    ? "calendar"
                    : tool.name.startsWith("drive") || tool.name.startsWith("files")
                      ? "file"
                      : tool.name.startsWith("web")
                        ? "web"
                        : "tool_output";
                const serialized = JSON.stringify(out ?? {});
                const wrapped =
                  srcKind === "tool_output"
                    ? serialized
                    : wrapUntrustedExternalData(srcKind, tool.name, serialized);

                const boundedContent = wrapped.slice(0, 4500);
                turnToolCache.set(callKey, boundedContent);
                loopMessages.push({
                  role: "tool",
                  name: tool.name,
                  toolCallId: tc.id,
                  content: boundedContent,
                });
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Tool execution failed";
              disclosures.push(`Tool \`${tool.name}\`: ${msg}`);
              emit({
                type: "tool_activity",
                toolName: tool.name,
                status: "unavailable",
                summary: msg,
              });
              loopMessages.push({
                role: "tool",
                name: tool.name,
                toolCallId: tc.id,
                content: JSON.stringify({ error: msg }),
              });
            }
          }
        }

        if (!rawResponseText) {
          const finalSynth = await generateViaGateway(
            {
              system: enrichedSystemPrompt,
              messages: loopMessages,
              temperature: composite.definition.recommendedTemperature,
              signal: input.signal,
            },
            { ...gatewayCtx, requiredCapabilities: ["text"] },
          );
          rawResponseText = finalSynth.response.text ?? "";
          usedProviderId = finalSynth.route.providerId;
          usedModelId = finalSynth.route.modelId;
          if (rawResponseText) {
            emit({ type: "token", text: rawResponseText });
          }
        }
      } else if (input.onEvent) {
        try {
          for await (const chunk of streamViaGateway(
            {
              system: enrichedSystemPrompt,
              messages: bounded.messages,
              temperature: composite.definition.recommendedTemperature,
              signal: input.signal,
            },
            { ...gatewayCtx, requiredCapabilities: [...gatewayCtx.requiredCapabilities] },
          )) {
            if (chunk.route) {
              usedProviderId = chunk.route.providerId;
              usedModelId = chunk.route.modelId;
            }
            if (chunk.type === "delta" && chunk.text) {
              rawResponseText += chunk.text;
              emit({ type: "token", text: chunk.text });
            }
          }
        } catch (streamErr) {
          // If streaming failed before any token reached the user, rescue via non-streaming generateViaGateway
          if (!rawResponseText.trim() && !input.signal?.aborted) {
            const fallbackGen = await generateViaGateway(
              {
                system: enrichedSystemPrompt,
                messages: bounded.messages,
                temperature: composite.definition.recommendedTemperature,
                signal: input.signal,
              },
              {
                ...gatewayCtx,
                requiredCapabilities: ["text"],
              },
            );
            rawResponseText = fallbackGen.response.text ?? "";
            usedProviderId = fallbackGen.route.providerId;
            usedModelId = fallbackGen.route.modelId;
            if (rawResponseText) {
              emit({ type: "token", text: rawResponseText });
            }
          } else {
            throw streamErr;
          }
        }
      } else {
        const gwRes = await generateViaGateway(
          {
            system: enrichedSystemPrompt,
            messages: bounded.messages,
            temperature: composite.definition.recommendedTemperature,
            signal: input.signal,
          },
          { ...gatewayCtx, requiredCapabilities: [...gatewayCtx.requiredCapabilities] },
        );
        rawResponseText = gwRes.response.text ?? "";
        usedProviderId = gwRes.route.providerId;
        usedModelId = gwRes.route.modelId;
      }
    } catch (llmErr) {
      if (input.signal?.aborted) {
        throw llmErr;
      }
      modelUnavailable = true;
      const problemStatement = redactString(
        llmErr instanceof Error ? llmErr.message : "All active AI providers failed.",
      ).slice(0, 400);

      await recordAuditLog({
        tenantId: input.auth.tenantId,
        userId: input.auth.userId,
        requestId,
        action: "chat.provider_unavailable",
        resource: `conversation:${conversation.id}`,
        outcome: "failure",
        detail: {
          problemStatement,
          failedProviders: Array.from(failedProviderIds),
          taskType: intent.taskType,
          complexity: intent.complexity,
          specialistAgent: intent.specialistAgent,
        },
      });

      rawResponseText = MATRIX_UNAVAILABLE_MSG;
      emit({ type: "token", text: rawResponseText });
    }
  }

  const initialCitationCount = allCitations.length;
  allCitations = [...webCitations, ...bounded.citations];
  if (allCitations.length > initialCitationCount) {
    emit({ type: "citations", citations: allCitations });
  }

  // Never allow empty responses to fail Quality Gate with "Response length (0)"
  if (!modelUnavailable && !rawResponseText.trim()) {
    if (pendingApprovals.length > 0) {
      rawResponseText = `I have prepared ${pendingApprovals.map((a) => `**${a.previewTitle}**`).join(", ")} for your confirmation.`;
    } else if (executedTools.length > 0 || toolOutputs.length > 0) {
      rawResponseText =
        "I checked the connected workspace records, but I need a bit more detail to finish this cleanly (such as the recipient's contact name, phone/email, or exact wording you want me to send).";
    } else {
      rawResponseText =
        "Could you share a little more detail (such as the contact, timeframe, or exact message) so I can handle that accurately?";
    }
  }

  // 14. Deterministic validation + Weighted Quality Gate (parallelized on web; fast deterministic on WhatsApp)
  const requiresLiveWebCitation =
    intent.taskType === "research" &&
    (intent.suggestedTools.includes("web_search") ||
      executedTools.includes("web_search"));

  let detChecks = runDeterministicResponseChecks({
    responseText: rawResponseText,
    requiresLiveSources: requiresLiveWebCitation,
    providedCitationsCount: allCitations.length,
    disclosuresCount: disclosures.length,
    executedTools,
    pendingApprovalsCount: pendingApprovals.length,
  });

  // 15. Contextual follow-ups & Quality Gate
  const activeProvidersCount = providers.filter((p) => p.enabled).length;
  let followups: FollowupItem[] = [];
  let evaluation: ComputedEvaluation;

  if (channel === "whatsapp") {
    // WhatsApp does not render followup chips; enforce synchronous deterministic safety & speed up replies
    evaluation = buildHeuristicQualityFallback({
      userQuery: input.message,
      responseText: rawResponseText,
      deterministicPassedAllCritical: detChecks.passedAllCritical,
      deterministicIssues: detChecks.checks
        .filter((c) => !c.passed)
        .map((c) => c.detail),
      followupsCount: 0,
    });
  } else {
    const [genFollowups, genEvaluation] = await Promise.all([
      modelUnavailable
        ? Promise.resolve([])
        : generateContextualFollowups({
            userQuery: input.message,
            responseText: rawResponseText,
            specialistAgent: intent.specialistAgent,
            availableTools: composite.definition.defaultTools,
            previousSuggestions: previousFollowups.map((f) => f.label),
            auth: input.auth,
            requestId,
            providersOverride: providers,
            failedProviderIds,
            useModel: activeProvidersCount > 0,
          }),
      runQualityAuditWithModel({
        userQuery: input.message,
        responseText: rawResponseText,
        toolSummary: executedTools.join(", ") || "none",
        deterministicPassedAllCritical: detChecks.passedAllCritical,
        deterministicIssues: detChecks.checks
          .filter((c) => !c.passed)
          .map((c) => c.detail),
        followupsCount: 0,
        auth: input.auth,
        requestId,
        providersOverride: modelUnavailable ? [] : providers,
        failedProviderIds,
      }),
    ]);
    followups = genFollowups;
    evaluation = genEvaluation;
  }

  let regenerated = false;
  if (
    channel !== "whatsapp" &&
    !modelUnavailable &&
    evaluation.gate === "regenerate" &&
    activeProvidersCount > 0 &&
    evaluation.recommendedCorrections.length > 0
  ) {
    regenerated = true;
    try {
      const retryRes = await generateViaGateway(
        {
          system: enrichedSystemPrompt,
          messages: [
            ...bounded.messages,
            { role: "assistant", content: rawResponseText },
            {
              role: "user",
              content: `Quality auditor feedback — revise once cleanly addressing: ${evaluation.recommendedCorrections.join("; ")}`,
            },
          ],
          temperature: 0.2,
        },
        {
          auth: input.auth,
          requestId,
          taskType: intent.taskType,
          complexity: intent.complexity,
          requiredCapabilities: ["text"],
          providersOverride: providers,
          failedProviderIds,
        },
      );
      if (retryRes.response.text) {
        rawResponseText = retryRes.response.text;
        detChecks = runDeterministicResponseChecks({
          responseText: rawResponseText,
          requiresLiveSources: requiresLiveWebCitation,
          providedCitationsCount: allCitations.length,
          disclosuresCount: disclosures.length,
          executedTools,
          pendingApprovalsCount: pendingApprovals.length,
        });
        evaluation = await runQualityAuditWithModel({
          userQuery: input.message,
          responseText: rawResponseText,
          toolSummary: executedTools.join(", ") || "none",
          deterministicPassedAllCritical: detChecks.passedAllCritical,
          deterministicIssues: detChecks.checks.filter((c) => !c.passed).map((c) => c.detail),
          followupsCount: followups.length,
          auth: input.auth,
          requestId,
          providersOverride: providers,
          failedProviderIds,
        });
      }
    } catch {
      // Keep primary answer cleanly rather than exposing secondary regeneration errors
    }
  }

  if (evaluation.gate === "block") {
    rawResponseText = `MATRIX could not verify this response safely (${evaluation.criticalReason ?? "Safety check failed"}). Please rephrase or confirm what details to use.`;
  }

  const formattedContent = modelUnavailable
    ? rawResponseText
    : formatFinalAssistantResponse({
        intent,
        rawText: rawResponseText,
        channel,
        citations: allCitations,
        pendingApprovals,
        disclosures,
      });

  // 16. Persist message, evaluation, and followups
  const savedAssistantMsg = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      tenantId: input.auth.tenantId,
      userId: input.auth.userId,
      role: "assistant",
      content: formattedContent,
      agentId: intent.specialistAgent,
      providerId: usedProviderId ?? null,
      modelId: usedModelId ?? null,
      citationsJson: allCitations.length > 0 ? JSON.stringify(allCitations) : null,
      metadataJson: JSON.stringify({
        requestId,
        intent,
        executedTools,
        compacted: bounded.compacted,
      }),
    },
  });

  await prisma.evaluation.create({
    data: {
      tenantId: input.auth.tenantId,
      userId: input.auth.userId,
      conversationId: conversation.id,
      messageId: savedAssistantMsg.id,
      totalScore: evaluation.totalScore,
      gate: evaluation.gate,
      dimensionsJson: JSON.stringify(evaluation.dimensions),
      deterministicJson: JSON.stringify(detChecks),
      regenerated,
    },
  });

  if (followups.length > 0) {
    await prisma.followupSuggestion.createMany({
      data: followups.map((f) => ({
        tenantId: input.auth.tenantId,
        userId: input.auth.userId,
        conversationId: conversation.id,
        messageId: savedAssistantMsg.id,
        label: f.label,
        query: f.query,
        category: f.category,
        reason: f.reason,
        relevanceScore: Math.round(f.relevance_score),
      })),
    });
  }

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      activeAgent: intent.specialistAgent,
      updatedAt: new Date(),
    },
  });

  emit({ type: "quality", evaluation });
  if (followups.length > 0) {
    emit({ type: "followups", suggestions: followups });
  }
  emit({
    type: "done",
    conversationId: conversation.id,
    messageId: savedAssistantMsg.id,
    content: formattedContent,
    providerId: usedProviderId,
    modelId: usedModelId,
  });

  return {
    requestId,
    conversationId: conversation.id,
    messageId: savedAssistantMsg.id,
    content: formattedContent,
    intent,
    plan,
    providerId: usedProviderId,
    modelId: usedModelId,
    evaluation,
    followups,
    citations: allCitations,
    pendingApprovals,
  };
}

function resolveNaturalDateWindow(lower: string): { timeMin: string; timeMax: string } {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (/\byesterday\b/i.test(lower)) {
    const start = new Date(startOfToday.getTime() - 86400 * 1000);
    const end = new Date(endOfToday.getTime() - 86400 * 1000);
    return { timeMin: start.toISOString(), timeMax: end.toISOString() };
  }
  if (/\b(tomorrow|kal)\b/i.test(lower)) {
    const start = new Date(startOfToday.getTime() + 86400 * 1000);
    const end = new Date(endOfToday.getTime() + 86400 * 1000);
    return { timeMin: start.toISOString(), timeMax: end.toISOString() };
  }
  if (/\b(today|today'?s|aaj)\b/i.test(lower)) {
    return { timeMin: startOfToday.toISOString(), timeMax: endOfToday.toISOString() };
  }
  if (/\bnext week\b/i.test(lower)) {
    const start = new Date(startOfToday.getTime() + 7 * 86400 * 1000);
    const end = new Date(startOfToday.getTime() + 14 * 86400 * 1000);
    return { timeMin: start.toISOString(), timeMax: end.toISOString() };
  }
  if (/\b(this month|next 30 days|30 days)\b/i.test(lower)) {
    const end = new Date(startOfToday.getTime() + 30 * 86400 * 1000);
    return { timeMin: startOfToday.toISOString(), timeMax: end.toISOString() };
  }
  const weekEnd = new Date(startOfToday.getTime() + 7 * 86400 * 1000);
  return { timeMin: startOfToday.toISOString(), timeMax: weekEnd.toISOString() };
}

function deriveDefaultToolArguments(
  toolName: string,
  userMessage: string,
  userLocation?: { city?: string; lat?: number; lon?: number; permitted: boolean },
): Record<string, unknown> | null {
  const lower = userMessage.toLowerCase();
  const cleanMessage = userMessage.replace(/@(?:email|gmail|mail|calendar|meetings?|schedule|events?|drive|gdrive|docs?|sheets?)\b/gi, " ").trim();
  switch (toolName) {
    case "web_search":
      return { query: cleanMessage.slice(0, 180) || userMessage.slice(0, 180), maxResults: 5 };
    case "files_search":
      return { query: cleanMessage.slice(0, 180) || userMessage.slice(0, 180), limit: 4 };
    case "gmail_search": {
      const parts: string[] = [];
      if (/\b(sent|i sent)\b/i.test(lower)) {
        parts.push("in:sent");
      } else {
        parts.push("in:inbox");
      }
      if (/\bunread\b/i.test(lower)) parts.push("is:unread");
      if (/\btoday\b|\btoday'?s\b|\baaj\b/i.test(lower)) parts.push("newer_than:2d");
      else if (/\bthis week\b|\bweek\b/i.test(lower)) parts.push("newer_than:7d");

      const emailMatch = cleanMessage.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (emailMatch?.[0]) {
        parts.push(`(${emailMatch[0]})`);
      } else {
        const quoted = cleanMessage.match(/["']([^"']{2,60})["']/);
        const fromPerson = cleanMessage.match(/\bfrom\s+([A-Z][a-zA-Z0-9_-]{1,40}(?:\s+[A-Z][a-zA-Z0-9_-]{1,40})?)/);
        const aboutTopic = cleanMessage.match(/\b(?:about|regarding|matching|on|re:)\s+([A-Za-z0-9 _-]{2,45})/i);
        const candidateTerm = quoted?.[1] || fromPerson?.[1] || aboutTopic?.[1];
        if (candidateTerm && !/^(my|the|all|recent|latest|unread|today|yesterday|inbox)$/i.test(candidateTerm.trim())) {
          parts.push(candidateTerm.trim());
        }
      }
      return { query: parts.join(" "), maxResults: 10 };
    }
    case "crm_interactions_list":
      return { limit: 20 };
    case "drive_search": {
      const quoted = cleanMessage.match(/["']([^"']{2,60})["']/);
      const match = cleanMessage.match(/\b(?:named|called|about|for|matching|find|search|read|open|summarize)\s+["']?([A-Za-z0-9 _-]{2,60})["']?/i);
      let rawTerm = (quoted?.[1] || match?.[1] || "").trim();
      if (/^(my|the|all|recent|files?|docs?|documents?|drive|google drive|spreadsheets?|sheets?)$/i.test(rawTerm)) {
        rawTerm = "";
      }
      return { query: rawTerm, maxResults: 10 };
    }
    case "calendar_calendars_list":
      return {};
    case "calendar_list": {
      const { timeMin, timeMax } = resolveNaturalDateWindow(lower);
      const qMatch = cleanMessage.match(/\b(?:about|search|find|matching|called|named|with)\s+["']?([A-Za-z0-9 _-]{2,60})["']?/i);
      const qClean = qMatch?.[1]?.trim();
      return {
        timeMin,
        timeMax,
        ...(qClean && !/^(my|the|next|this|today|tomorrow|yesterday|me|all|events?|meetings?|calendar|schedule)$/i.test(qClean)
          ? { q: qClean }
          : {}),
      };
    }
    case "calendar_availability": {
      const { timeMin, timeMax } = resolveNaturalDateWindow(lower);
      return { timeMin, timeMax, durationMinutes: 30 };
    }
    case "workflow_status":
      return {};
    case "workflow_run": {
      if (/\bcrm\b|\bfollow[- ]?up\b/i.test(lower)) {
        return { workflow: "crm_follow_up_sweep", background: false };
      }
      if (/\bbrief\b|\bdaily\b/i.test(lower)) {
        return { workflow: "daily_executive_brief", background: false };
      }
      return { workflow: "google_workspace_sync", background: false };
    }
    case "weather_current": {
      const cityMatch = userMessage.match(/\bweather(?:\s+in|\s+for|\s+across)?\s+([A-Za-z\s,]+)/i);
      const city = cityMatch?.[1]?.trim() || userLocation?.city || "";
      if (city) return { city };
      if (userLocation?.permitted && typeof userLocation.lat === "number" && typeof userLocation.lon === "number") {
        return { city: "" };
      }
      return null;
    }
    case "location_geocode": {
      const locMatch = userMessage.match(/\b(?:in|near)\s+([A-Za-z0-9\s,]+)$/i);
      const loc = locMatch?.[1]?.trim() || userLocation?.city;
      return loc ? { locationQuery: loc } : null;
    }
    case "whatsapp_web_list_chats":
      return {
        filter: /\bunread\b/i.test(lower) ? "unread" : "all",
        limit: 15,
      };
    case "whatsapp_web_search_messages": {
      const m = cleanMessage.match(/\b(?:about|for|matching|named|from)\s+([A-Za-z0-9 _-]{2,60})/i);
      const q = m?.[1]?.trim();
      return q ? { query: q, limit: 12 } : null;
    }
    default:
      return null;
  }
}

async function loadRuntimeCapabilityContext(
  auth: AuthContext,
  userLocation?: { city?: string; lat?: number; lon?: number; permitted: boolean },
  options?: { channel?: "web" | "whatsapp"; detailedRequested?: boolean },
): Promise<{
  summaryPrompt: string;
  deniedTools: Set<string>;
  grantedGoogleScopes: Set<string>;
}> {
  const prisma = getDb();
  const [googleInt, perms, webCfg, mapsCfg] = await Promise.all([
    prisma.integration.findUnique({
      where: {
        tenantId_userId_provider: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          provider: "google",
        },
      },
    }),
    prisma.toolPermission.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
    }),
    resolveWebSearchConfig(auth),
    resolveMapsConfig(auth),
  ]);

  const grantedGoogleScopes = new Set(
    googleInt?.status === "connected"
      ? (googleInt.scopes || "").split(/\s+/).filter(Boolean)
      : [],
  );

  const deniedTools = new Set(
    perms.filter((p) => p.policy === "deny").map((p) => p.toolName),
  );

  const now = new Date();
  let localTz = "Asia/Kolkata";
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved && resolved !== "UTC") localTz = resolved;
  } catch {
    // default Asia/Kolkata
  }
  const localNowFormatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: localTz,
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).format(now);

  const channelGuidance =
    options?.channel === "whatsapp"
      ? options.detailedRequested
        ? "- Response Format (WhatsApp Detailed Requested): Provide the full requested detail clearly organized with concise WhatsApp bullets (*bold* headings), human dates/times, and zero technical IDs."
        : "- Response Format (WhatsApp Concise): Keep the reply crisp, scannable, and mobile-friendly (~3–10 lines with essential facts, dates/times, and next step only; do not write long essays unless asked for a detailed/longer breakdown)."
      : "- Response Format (Website): Provide complete, structured, comprehensive Markdown analysis with clear headings, comparison tables where helpful, and thorough supporting context.";

  const lines = [
    "## Runtime Capability Context (Authoritative Server State)",
    `- Current Local Date & Time (${localTz}): ${localNowFormatted}`,
    `- Reference ISO Timestamp (for calendar tool arguments only): ${now.toISOString()}`,
    `- Assistant Language Preference: ${auth.language}`,
    googleInt?.status === "connected"
      ? `- Google OAuth: CONNECTED (${googleInt.accountEmail || "Google account"})`
      : `- Google OAuth: NOT CONNECTED (Gmail, Calendar, and Google Drive actions require connecting Google under Integrations)`,
    `- Live Web Search: ${webCfg.configured ? "ACTIVE" : "UNCONFIGURED"}`,
    `- Maps & Geocoding: ${mapsCfg.configured ? "READY" : "UNCONFIGURED"}`,
    `- Weather (Open-Meteo): READY`,
    userLocation?.permitted
      ? `- Location Context: Granted`
      : `- Location Context: Not provided (ask city/area if needed)`,
    deniedTools.size > 0
      ? `- Denied Tools by User Policy: ${Array.from(deniedTools).join(", ")}`
      : `- Denied Tools by User Policy: none`,
    "",
    "## Public Response Cleanliness & Channel Formatting Rules (STRICT)",
    channelGuidance,
    "- NEVER mention internal database IDs (`approvalId`, `threadId`, `eventId`, `fileId`, `waMessageId`, `chatJid`, `cmxo...`), backend API endpoints, API keys, provider model names, or tool names in your chat reply.",
    "- NEVER output variable/template placeholder brackets like `[Name]`, `[Date]`, `[Link]`, `[Insert ...]`, `[Phone]`, `[Approval Required]`, or `[Will be generated...]`. Only state real values retrieved or explain plainly in natural prose (e.g., 'Google Meet link will be created upon confirmation').",
    "- NEVER show raw ISO timestamps (`2026-12-15T12:30:00+05:30`) or wrong timezone labels like `(UTC)` for local times in your answer. Always write natural human dates & 12-hour times in the user's timezone (e.g., `Tue, 15 Dec 2026, 12:30 PM – 1:00 PM IST`).",
    "- NEVER add your own duplicate 'Confirmation Required' section or 'Reply YES <id>' footer — MATRIX automatically appends one clean confirmation prompt whenever an approval-gated action is queued.",
    "",
    "## Conversational Workspace References & Commands Protocol",
    "- Retrieval: Proactively invoke `gmail_search` + `gmail_read_thread`, `calendar_list` / `calendar_availability`, `drive_search` + `drive_read_file`, or `whatsapp_web_list_chats` + `whatsapp_web_read_chat` before answering so responses cite real retrieved records.",
    "- Actions: Resolve relative dates/times accurately using Current Local Date & Time above (keep `+05:30` / local timezone when building calendar `startIso`/`endIso` and pass proper IANA `timeZone` such as `Asia/Kolkata`). Ask one concise clarification ONLY if a required target (contact/email/time) cannot be resolved.",
  ];

  return {
    summaryPrompt: lines.join("\n"),
    deniedTools,
    grantedGoogleScopes,
  };
}
