import { wrapUntrustedExternalData } from "../agents/prompt-loader";
import type { AuthContext } from "../database/client";
import { retrieveRelevantMemories } from "../memory/service";
import type { ModelMessage } from "../model-gateway/types";
import { searchUserFileChunks } from "../tools/files/processor";

export interface BoundedContextPackage {
  messages: ModelMessage[];
  memoriesUsedCount: number;
  fileChunksUsedCount: number;
  compacted: boolean;
  estimatedTokens: number;
  citations: Array<{
    title: string;
    sourceType: "file" | "web" | "gmail" | "calendar" | "weather";
    url?: string;
    date?: string;
    snippet?: string;
  }>;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Assembles bounded, tenant-scoped conversation context with prompt-injection
 * quarantine for untrusted files and retrieved tool outputs.
 */
export async function buildBoundedContext(params: {
  auth: AuthContext;
  userQuery: string;
  conversationSummary?: string | null;
  recentMessages: Array<{ role: string; content: string }>;
  projectId?: string | null;
  projectInstructions?: string | null;
  attachedFileIds?: string[];
  toolOutputs: Array<{
    toolName: string;
    sourceType: "email" | "calendar" | "web" | "file" | "tool_output";
    payload: unknown;
  }>;
  maxContextTokens?: number;
}): Promise<BoundedContextPackage> {
  const budgetTokens = params.maxContextTokens ?? 12000;
  const citations: BoundedContextPackage["citations"] = [];

  const [memories, fileChunks] = await Promise.all([
    retrieveRelevantMemories(
      params.auth,
      params.userQuery,
      params.projectId,
      6,
    ),
    searchUserFileChunks(params.auth, params.userQuery, {
      projectId: params.projectId ?? undefined,
      fileIds: params.attachedFileIds,
      limit: 4,
    }),
  ]);

  for (const fc of fileChunks) {
    citations.push({
      title: `${fc.fileName} (chunk ${fc.chunkIndex + 1})`,
      sourceType: "file",
      snippet: fc.content.slice(0, 180),
    });
  }

  const contextSections: string[] = [];

  if (params.projectInstructions) {
    contextSections.push(`## Project Context\n${params.projectInstructions}`);
  }
  if (params.conversationSummary) {
    contextSections.push(`## Conversation Summary\n${params.conversationSummary}`);
  }
  if (memories.length > 0) {
    contextSections.push(
      `## Approved User/Project Memory\n${memories
        .map(
          (m) =>
            `- [${m.memoryType}${m.confirmed ? "" : " (unconfirmed estimate)"}] ${m.key}: ${m.value}`,
        )
        .join("\n")}`,
    );
  }
  if (fileChunks.length > 0) {
    const fileBlock = fileChunks
      .map((fc) =>
        wrapUntrustedExternalData(
          "file",
          `${fc.fileName}#chunk-${fc.chunkIndex + 1}`,
          fc.content,
        ),
      )
      .join("\n\n");
    contextSections.push(`## Retrieved Private Files (Untrusted Data)\n${fileBlock}`);
  }
  if (params.toolOutputs.length > 0) {
    const toolBlock = params.toolOutputs
      .map((t) => {
        const serialized =
          typeof t.payload === "string"
            ? t.payload
            : JSON.stringify(t.payload, null, 2);
        return wrapUntrustedExternalData(t.sourceType, t.toolName, serialized);
      })
      .join("\n\n");
    contextSections.push(`## Tool Results (Structured & Untrusted Data)\n${toolBlock}`);
  }

  const assembledContext = contextSections.join("\n\n");
  let usedTokens = estimateTokens(assembledContext) + estimateTokens(params.userQuery);
  let compacted = false;

  // Fill recent turns within remaining token budget (newest-first preservation)
  const historyMessages: ModelMessage[] = [];
  for (let i = params.recentMessages.length - 1; i >= 0; i--) {
    const m = params.recentMessages[i]!;
    const msgTokens = estimateTokens(m.content);
    if (usedTokens + msgTokens > budgetTokens) {
      compacted = true;
      break;
    }
    usedTokens += msgTokens;
    historyMessages.unshift({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    });
  }

  const finalUserContent = assembledContext
    ? `${assembledContext}\n\n---\n\n## Current User Request\n${params.userQuery}`
    : params.userQuery;

  return {
    messages: [...historyMessages, { role: "user", content: finalUserContent }],
    memoriesUsedCount: memories.length,
    fileChunksUsedCount: fileChunks.length,
    compacted,
    estimatedTokens: usedTokens,
    citations,
  };
}
