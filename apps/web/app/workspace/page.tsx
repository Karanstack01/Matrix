"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  Copy,
  Download,
  FileUp,
  History,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { shouldShowExportOptions } from "@/lib/export-visibility";

interface FollowupSuggestion {
  id?: string;
  label: string;
  query: string;
  category: string;
  reason: string;
  relevanceScore?: number;
  relevance_score?: number;
}

interface ApprovalCard {
  id: string;
  toolName: string;
  previewTitle: string;
  previewSummary: string;
  status?: string;
  payload: Record<string, unknown>;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  agentId?: string | null;
  providerId?: string | null;
  modelId?: string | null;
  citations?: Array<{ title: string; sourceType: string; url?: string; date?: string }>;
  evaluation?: { totalScore: number; gate: string };
  followups?: FollowupSuggestion[];
  rating?: number | null;
}

export default function WorkspaceChatPage() {
  const {
    conversations,
    agents,
    models,
    projects,
    locationPermission,
    refreshMetadata,
  } = useWorkspace();

  const [searchTerm, setSearchTerm] = useState("");
  const [historyGroupBy, setHistoryGroupBy] = useState<"recent" | "agent" | "project">("recent");
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [selectedAgent, setSelectedAgent] = useState<string>("");
  const [selectedModelKey, setSelectedModelKey] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [attachedFileIds, setAttachedFileIds] = useState<string[]>([]);
  const [attachedFileNames, setAttachedFileNames] = useState<string[]>([]);

  const [prompt, setPrompt] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [toolActivities, setToolActivities] = useState<Array<{ toolName: string; status: string; summary?: string }>>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalCard[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reworkingMessageId, setReworkingMessageId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Sync live configured models & conversations whenever opening Workspace after Settings/Integrations edits
  useEffect(() => {
    refreshMetadata().catch(() => undefined);
  }, [refreshMetadata]);

  useEffect(() => {
    const el = promptTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [prompt]);

  useEffect(() => {
    if (!searchTerm) return;
    const t = setTimeout(() => {
      refreshMetadata(searchTerm).catch(() => undefined);
    }, 150);
    return () => clearTimeout(t);
  }, [searchTerm, refreshMetadata]);

  const filteredConversations = searchTerm
    ? conversations.filter((c) =>
        c.title.toLowerCase().includes(searchTerm.toLowerCase()),
      )
    : conversations;

  const loadMetadata = () => refreshMetadata(searchTerm);

  const loadConversation = async (id: string) => {
    setActiveConversationId(id);
    setPendingApprovals([]);
    setToolActivities([]);
    setErrorMsg(null);
    setReworkingMessageId(null);
    const res = await fetch(`/api/conversations/${id}`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      conversation: {
        messages: Array<{
          id: string;
          role: "user" | "assistant";
          content: string;
          agentId?: string | null;
          providerId?: string | null;
          modelId?: string | null;
          citationsJson?: string | null;
          evaluations?: Array<{ totalScore: number; gate: string }>;
          followups?: FollowupSuggestion[];
          feedbacks?: Array<{ rating: number }>;
        }>;
        approvals?: Array<{
          id: string;
          toolName: string;
          previewTitle: string;
          previewSummary: string;
          status: string;
          payloadJson: string;
        }>;
      };
    };

    const mapped: ChatMessage[] = (data.conversation.messages ?? []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      agentId: m.agentId,
      providerId: m.providerId,
      modelId: m.modelId,
      citations: m.citationsJson ? JSON.parse(m.citationsJson) : undefined,
      evaluation: m.evaluations?.[0],
      followups: m.followups,
      rating: m.feedbacks?.[0]?.rating ?? null,
    }));
    setMessages(mapped);

    const openApprovals = (data.conversation.approvals ?? [])
      .filter((a) => a.status === "pending")
      .map((a) => ({
        id: a.id,
        toolName: a.toolName,
        previewTitle: a.previewTitle,
        previewSummary: a.previewSummary,
        status: a.status,
        payload: JSON.parse(a.payloadJson) as Record<string, unknown>,
      }));
    setPendingApprovals(openApprovals);
  };

  const deleteConversation = async (id: string) => {
    await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (activeConversationId === id) {
      setActiveConversationId(null);
      setMessages([]);
    }
    loadMetadata().catch(() => undefined);
  };

  const uploadAttachment = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    if (selectedProjectId) fd.append("projectId", selectedProjectId);
    const res = await fetch("/api/files", { method: "POST", body: fd });
    const data = (await res.json()) as {
      file?: { id: string; originalName: string };
      error?: { message?: string };
    };
    if (!res.ok || !data.file) {
      setErrorMsg(data.error?.message || "Failed to upload file.");
      return;
    }
    setAttachedFileIds((prev) => [...prev, data.file!.id]);
    setAttachedFileNames((prev) => [...prev, data.file!.originalName]);
  };

  const sendMessage = async (
    textOverride?: string,
    retryTarget?: { messageId: string },
  ) => {
    const text = (textOverride ?? prompt).trim();
    if (!text || streaming) return;

    const effectiveRetryId =
      retryTarget?.messageId ?? (textOverride ? undefined : reworkingMessageId ?? undefined);

    setErrorMsg(null);
    if (!textOverride) {
      setPrompt("");
      setReworkingMessageId(null);
    }
    setStreaming(true);
    setStatusLine("Routing request...");
    setToolActivities([]);

    let activeUserMsgId = effectiveRetryId ?? `tmp_user_${Date.now()}`;
    const tempAsstId = `tmp_asst_${Date.now()}`;

    if (effectiveRetryId) {
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === effectiveRetryId);
        if (idx === -1) {
          return [
            ...prev,
            { id: activeUserMsgId, role: "user", content: text },
            { id: tempAsstId, role: "assistant", content: "" },
          ];
        }
        // Replace target prompt & drop any incomplete empty trailing assistant placeholder after it
        const sliced = prev.slice(0, idx + 1).map((m, i) =>
          i === idx ? { ...m, content: text } : m,
        );
        return [...sliced, { id: tempAsstId, role: "assistant", content: "" }];
      });
    } else {
      setMessages((prev) => [
        ...prev,
        { id: activeUserMsgId, role: "user", content: text },
        { id: tempAsstId, role: "assistant", content: "" },
      ]);
    }

    const [providerId, modelId] = selectedModelKey
      ? selectedModelKey.split("::")
      : [undefined, undefined];

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedContent = false;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          conversationId: activeConversationId ?? undefined,
          replaceUserMessageId:
            effectiveRetryId && !effectiveRetryId.startsWith("tmp_")
              ? effectiveRetryId
              : undefined,
          projectId: selectedProjectId || undefined,
          message: text,
          agentId: selectedAgent || undefined,
          providerId,
          modelId,
          attachedFileIds: attachedFileIds.length > 0 ? attachedFileIds : undefined,
          userLocation: locationPermission.permitted
            ? {
                permitted: true,
                lat: locationPermission.lat,
                lon: locationPermission.lon,
              }
            : { permitted: false },
          stream: true,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(errData.error?.message || "Failed to connect to chat endpoint.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;

          const evt = JSON.parse(payloadStr) as Record<string, unknown>;
          if (currentEvent === "turn_started") {
            const convId = evt.conversationId ? String(evt.conversationId) : "";
            const persistedUserId = evt.userMessageId ? String(evt.userMessageId) : "";
            if (convId) setActiveConversationId(convId);
            if (persistedUserId) {
              const oldId = activeUserMsgId;
              activeUserMsgId = persistedUserId;
              setMessages((prev) =>
                prev.map((m) => (m.id === oldId ? { ...m, id: persistedUserId } : m)),
              );
            }
          } else if (currentEvent === "status") {
            setStatusLine(String(evt.detail ?? ""));
          } else if (currentEvent === "tool_activity") {
            setToolActivities((prev) => [
              ...prev.filter((t) => t.toolName !== evt.toolName),
              {
                toolName: String(evt.toolName),
                status: String(evt.status),
                summary: evt.summary ? String(evt.summary) : undefined,
              },
            ]);
          } else if (currentEvent === "approval_required") {
            const apr = evt.approval as ApprovalCard;
            setPendingApprovals((prev) => [...prev, apr]);
          } else if (currentEvent === "token") {
            const chunk = String(evt.text ?? "");
            if (chunk) receivedContent = true;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId ? { ...m, content: m.content + chunk } : m,
              ),
            );
          } else if (currentEvent === "citations") {
            const cites = evt.citations as ChatMessage["citations"];
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAsstId ? { ...m, citations: cites } : m)),
            );
          } else if (currentEvent === "quality") {
            const evaluation = evt.evaluation as { totalScore: number; gate: string };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId ? { ...m, evaluation } : m,
              ),
            );
          } else if (currentEvent === "followups") {
            const suggestions = evt.suggestions as FollowupSuggestion[];
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId ? { ...m, followups: suggestions } : m,
              ),
            );
          } else if (currentEvent === "done") {
            const convId = String(evt.conversationId);
            const msgId = String(evt.messageId);
            const doneContent = String(evt.content ?? "");
            if (doneContent) receivedContent = true;
            setActiveConversationId(convId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId
                  ? {
                      ...m,
                      id: msgId,
                      content: doneContent || m.content,
                      providerId: evt.providerId ? String(evt.providerId) : undefined,
                      modelId: evt.modelId ? String(evt.modelId) : undefined,
                    }
                  : m,
              ),
            );
          } else if (currentEvent === "error") {
            setErrorMsg(String(evt.message ?? "Streaming failed."));
          }
        }
      }
      setAttachedFileIds([]);
      setAttachedFileNames([]);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Failed to generate response.");
      } else if (!receivedContent) {
        setErrorMsg("Generation stopped before completing.");
      }
    } finally {
      if (!receivedContent) {
        // Drop empty assistant placeholder so the unanswered user prompt surfaces Retry & Rework controls cleanly
        setMessages((prev) =>
          prev.filter((m) => !(m.id === tempAsstId && !m.content.trim())),
        );
      }
      setStreaming(false);
      setStatusLine(null);
      abortRef.current = null;
      loadMetadata().catch(() => undefined);
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handlePromptKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendMessage().catch(() => undefined);
    }
  };

  const startRework = (msg: ChatMessage) => {
    setReworkingMessageId(msg.id);
    setPrompt(msg.content);
    setErrorMsg(null);
    requestAnimationFrame(() => {
      const el = promptTextareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendMessage().catch(() => undefined);
  };

  const handleApprovalDecision = async (approvalId: string, approve: boolean) => {
    const endpoint = approve
      ? `/api/actions/${approvalId}/approve`
      : `/api/actions/${approvalId}/reject`;
    const res = await fetch(endpoint, { method: "POST" });
    const data = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setErrorMsg(data.error?.message || "Action decision failed.");
      return;
    }
    setPendingApprovals((prev) => prev.filter((a) => a.id !== approvalId));
    setStatusLine(approve ? "Approved action executed." : "Action rejected.");
  };

  const handleExport = async (
    content: string,
    format: "md" | "html" | "pdf" | "docx" | "xlsx" | "csv",
  ) => {
    const res = await fetch("/api/documents/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "MATRIX Deliverable",
        format,
        markdownContent: content,
      }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `matrix-deliverable.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sendFeedback = async (messageId: string, rating: 1 | -1) => {
    if (messageId.startsWith("tmp_")) return;
    await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId, rating }),
    });
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, rating } : m)),
    );
  };

  const configuredModels = models.filter((m) => m.configured);

  return (
    <WorkspaceShell
      fillHeight={true}
      title="MATRIX AI Workspace"
      subtitle="Multi-model orchestrator, specialist agents, deterministic tools & quality gates"
    >
      <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[270px_1fr]">
        {/* Conversation History Sidebar */}
        <div className="hidden min-h-0 flex-col border-r border-[#212e24] bg-[#0e1510] p-3 lg:flex">
          <button
            onClick={() => {
              setActiveConversationId(null);
              setMessages([]);
              setPendingApprovals([]);
            }}
            className="flex h-10 items-center justify-center gap-2 rounded-lg bg-[#c6f879] text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
          >
            <Plus size={15} /> New Conversation
          </button>

          <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#253328] bg-[#090e0a] px-2.5 py-1.5">
            <Search size={13} className="text-[#728876]" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search history..."
              className="w-full bg-transparent text-xs text-white outline-none placeholder:text-[#667a69]"
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 px-1">
            <span className="font-mono-label text-[9px] tracking-widest text-[#6f8573]">
              GROUP BY
            </span>
            <div className="flex rounded-md border border-[#243327] bg-[#0a0f0b] p-0.5 text-[10px]">
              {(["recent", "agent", "project"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setHistoryGroupBy(mode)}
                  className={`rounded px-2 py-0.5 font-semibold capitalize transition ${
                    historyGroupBy === mode
                      ? "bg-[#253527] text-[#c6f879]"
                      : "text-[#809684] hover:text-white"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 flex-1 space-y-3 overflow-y-auto">
            {filteredConversations.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-[#6f8373]">
                No saved conversations yet.
              </p>
            ) : (
              Object.entries(
                filteredConversations.reduce<Record<string, typeof filteredConversations>>(
                  (acc, c) => {
                    const key =
                      historyGroupBy === "agent"
                        ? c.activeAgent.toUpperCase()
                        : historyGroupBy === "project"
                          ? projects.find((p) => p.id === c.projectId)?.name || "PERSONAL"
                          : "RECENT";
                    (acc[key] ??= []).push(c);
                    return acc;
                  },
                  {},
                ),
              ).map(([groupName, groupItems]) => (
                <div key={groupName} className="space-y-1">
                  {historyGroupBy !== "recent" && (
                    <div className="font-mono-label px-2 pt-1 text-[9px] tracking-widest text-[#728876]">
                      {groupName} ({groupItems.length})
                    </div>
                  )}
                  {groupItems.map((c) => (
                    <div
                      key={c.id}
                      className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition ${
                        activeConversationId === c.id
                          ? "bg-[#213123] text-[#eef6ea]"
                          : "text-[#9bb09f] hover:bg-[#162018]"
                      }`}
                    >
                      <button
                        onClick={() => loadConversation(c.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate font-semibold">{c.title}</div>
                        <div className="font-mono-label mt-0.5 text-[9px] text-[#758d7a]">
                          {c.activeAgent} · {c._count?.messages ?? 0} msgs
                        </div>
                      </button>
                      <button
                        onClick={() => deleteConversation(c.id)}
                        className="ml-1 hidden rounded p-1 text-[#788e7c] hover:text-rose-400 group-hover:inline-flex"
                        title="Delete conversation"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Main Chat Column */}
        <div className="flex min-h-0 flex-col bg-[#0b110d]">
          {/* Selectors Toolbar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[#212e24] bg-[#0d140f] px-4 py-2.5 text-xs sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileHistoryOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3b2d] bg-[#121b14] px-2.5 py-1.5 text-xs font-semibold text-[#c6f879] lg:hidden"
            >
              <History size={13} /> History ({conversations.length})
            </button>
            <select
              aria-label="Specialist agent"
              value={selectedAgent}
              onChange={(e) => setSelectedAgent(e.target.value)}
              className="rounded-md border border-[#2a3b2d] bg-[#121b14] px-2.5 py-1.5 text-xs text-[#e4efe2] outline-none focus:border-[#c6f879]"
            >
              <option value="">Auto-route Specialist Agent</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Model provider"
              value={selectedModelKey}
              onChange={(e) => setSelectedModelKey(e.target.value)}
              className="rounded-md border border-[#2a3b2d] bg-[#121b14] px-2.5 py-1.5 text-xs text-[#e4efe2] outline-none focus:border-[#c6f879]"
            >
              <option value="">
                Auto Capability Router ({configuredModels.length} configured)
              </option>
              {models.map((m) => (
                <option
                  key={`${m.providerId}::${m.id}`}
                  value={`${m.providerId}::${m.id}`}
                  disabled={!m.configured}
                >
                  {m.displayName} {m.configured ? "" : "(Unconfigured)"}
                </option>
              ))}
            </select>

            <select
              aria-label="Project workspace"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-md border border-[#2a3b2d] bg-[#121b14] px-2.5 py-1.5 text-xs text-[#e4efe2] outline-none focus:border-[#c6f879]"
            >
              <option value="">Personal Scope (No Project)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  Project: {p.name}
                </option>
              ))}
            </select>

            {configuredModels.length === 0 && (
              <span className="font-mono-label ml-auto flex items-center gap-1.5 text-[10px] text-amber-300">
                <AlertTriangle size={12} /> No live LLM key configured (configure in Settings)
              </span>
            )}
          </div>

          {mobileHistoryOpen && (
            <div className="border-b border-[#212e24] bg-[#0e1510] p-3 lg:hidden">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono-label text-[10px] text-[#8ea592]">CONVERSATIONS</span>
                <button
                  onClick={() => {
                    setActiveConversationId(null);
                    setMessages([]);
                    setMobileHistoryOpen(false);
                  }}
                  className="rounded bg-[#c6f879] px-2.5 py-1 text-[11px] font-extrabold text-[#0b140a]"
                >
                  + New
                </button>
              </div>
              <div className="max-h-44 space-y-1 overflow-y-auto">
                {filteredConversations.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      loadConversation(c.id);
                      setMobileHistoryOpen(false);
                    }}
                    className="block w-full truncate rounded-md bg-[#141d16] px-2.5 py-1.5 text-left text-xs text-[#dce7da]"
                  >
                    {c.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Messages Stream */}
          <div className="flex-1 space-y-5 overflow-y-auto px-4 py-6 lg:px-8">
            {messages.length === 0 && (
              <div className="mx-auto mt-10 max-w-2xl rounded-2xl border border-[#243327] bg-[#101812] p-8">
                <div className="font-mono-label text-[10px] tracking-[0.14em] text-[#c6f879]">
                  MATRIX OPERATING SYSTEM READY
                </div>
                <h2 className="mt-2 text-2xl font-bold tracking-tight">
                  What would you like to analyze, draft, or execute?
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[#92a796]">
                  Requests are automatically classified across 12 specialists, protected by prompt-injection quarantine, validated by deterministic quality checks, and gated on write approvals.
                </p>
                <div className="mt-5 grid gap-2 sm:grid-cols-2">
                  {[
                    "Create a production SOP for textile manufacturing QA with escalation matrix",
                    "Bhai aaj ke 5 pending tasks ko urgency aur impact ke basis pe prioritize karo",
                    "Explain gross margin, net margin, and break-even revenue with concrete examples",
                    "Draft a client status update email (without sending) summarizing Q4 milestones",
                  ].map((sample) => (
                    <button
                      key={sample}
                      onClick={() => sendMessage(sample)}
                      className="rounded-lg border border-[#28392b] bg-[#141f16] p-3 text-left text-xs text-[#d6e4d5] transition hover:border-[#c6f879]"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, idx) => {
              const isLastTurn = idx === messages.length - 1;
              const isStuckUserTurn =
                m.role === "user" && isLastTurn && !streaming;
              const triggeringUserPrompt =
                m.role === "assistant" && idx > 0 && messages[idx - 1]?.role === "user"
                  ? messages[idx - 1]?.content
                  : undefined;
              const showExports =
                m.role === "assistant" &&
                shouldShowExportOptions({
                  assistantContent: m.content,
                  userPrompt: triggeringUserPrompt,
                  agentId: m.agentId,
                });

              return (
              <div
                key={m.id}
                className={`mx-auto max-w-4xl ${
                  m.role === "user" ? "flex flex-col items-end" : ""
                }`}
              >
                {m.role === "user" ? (
                  <>
                    <div className="max-w-[82%] whitespace-pre-wrap rounded-2xl rounded-br-sm border border-[#3e5543] bg-[#243627] px-4 py-3 text-sm font-medium text-[#eef6e9]">
                      {m.content}
                    </div>
                    {isStuckUserTurn && (
                      <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2 text-[11px]">
                        <span className="text-[#8ea592]">
                          No response yet — run again or edit your prompt:
                        </span>
                        <button
                          type="button"
                          onClick={() => sendMessage(m.content, { messageId: m.id })}
                          className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141d16] px-2.5 py-1 font-bold text-[#c6f879] transition hover:border-[#c6f879]"
                        >
                          <RotateCcw size={11} /> Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => startRework(m)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141d16] px-2.5 py-1 font-bold text-[#dbe9d9] transition hover:border-[#c6f879]"
                        >
                          <Pencil size={11} /> Rework
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#c6f879] text-[#112010]">
                      <Bot size={16} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3 rounded-2xl border border-[#233126] bg-[#101712] p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f2c22] pb-2">
                        <div className="font-mono-label flex items-center gap-2 text-[10px] text-[#9eb99e]">
                          <Sparkles size={11} className="text-[#c6f879]" />
                          <span>MATRIX</span>
                          {m.agentId && <span className="text-[#c6f879]">· {m.agentId}</span>}
                          {m.providerId && (
                            <span className="text-[#6e8473]">
                              ({m.providerId}/{m.modelId})
                            </span>
                          )}
                        </div>

                        {m.evaluation && (
                          <span
                            className={`font-mono-label rounded px-2 py-0.5 text-[10px] ${
                              m.evaluation.gate === "block"
                                ? "bg-rose-950 text-rose-300"
                                : m.evaluation.totalScore >= 80
                                  ? "bg-[#1e3121] text-[#c6f879]"
                                  : "bg-amber-950 text-amber-300"
                            }`}
                          >
                            QA {m.evaluation.totalScore}/100 ({m.evaluation.gate})
                          </span>
                        )}
                      </div>

                      {m.content ? (
                        <MarkdownRenderer content={m.content} />
                      ) : (
                        <p className="text-sm leading-[1.7] text-[#8ea592]">
                          {streaming && idx === messages.length - 1 ? "Thinking..." : ""}
                        </p>
                      )}

                      {m.citations && m.citations.length > 0 && (
                        <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                          <div className="font-mono-label mb-1.5 text-[10px] text-[#9bb39c]">
                            GROUNDED CITATIONS
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {m.citations.map((c, cIdx) => (
                              <span
                                key={`${c.title}-${cIdx}`}
                                className="rounded border border-[#2c3f30] bg-[#131d15] px-2 py-1 text-[11px] text-[#cfe0cf]"
                              >
                                {c.url ? (
                                  <a
                                    href={c.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline hover:text-[#c6f879]"
                                  >
                                    {c.title}
                                  </a>
                                ) : (
                                  c.title
                                )}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {m.content && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[#849b88]">
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(m.content);
                              setCopiedId(m.id);
                              setTimeout(() => setCopiedId(null), 1500);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#263529] px-2 py-1 hover:border-[#c6f879] hover:text-[#c6f879]"
                          >
                            {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                            {copiedId === m.id ? "Copied" : "Copy"}
                          </button>

                          {showExports &&
                            (["md", "html", "docx", "pdf"] as const).map((fmt) => (
                              <button
                                key={fmt}
                                onClick={() => handleExport(m.content, fmt)}
                                className="inline-flex items-center gap-1 rounded border border-[#263529] px-2 py-1 uppercase hover:border-[#c6f879] hover:text-[#c6f879]"
                              >
                                <Download size={11} /> {fmt}
                              </button>
                            ))}

                          <button
                            onClick={() => sendFeedback(m.id, 1)}
                            className={`rounded border px-2 py-1 ${
                              m.rating === 1
                                ? "border-[#c6f879] text-[#c6f879]"
                                : "border-[#263529] hover:text-[#c6f879]"
                            }`}
                            aria-label="Thumbs up"
                          >
                            <ThumbsUp size={12} />
                          </button>
                          <button
                            onClick={() => sendFeedback(m.id, -1)}
                            className={`rounded border px-2 py-1 ${
                              m.rating === -1
                                ? "border-rose-400 text-rose-300"
                                : "border-[#263529] hover:text-rose-300"
                            }`}
                            aria-label="Thumbs down"
                          >
                            <ThumbsDown size={12} />
                          </button>
                        </div>
                      )}

                      {m.followups && m.followups.length > 0 && (
                        <div className="border-t border-[#1f2c22] pt-3">
                          <div className="font-mono-label mb-2 text-[10px] text-[#9eb99e]">
                            CONTEXTUAL NEXT ACTIONS
                          </div>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {m.followups.map((f) => (
                              <button
                                key={f.label}
                                onClick={() => sendMessage(f.query)}
                                className="rounded-lg border border-[#2b3c2e] bg-[#141e16] p-2.5 text-left transition hover:border-[#c6f879]"
                              >
                                <div className="flex items-center justify-between text-xs font-bold text-[#e6f1e4]">
                                  <span>{f.label}</span>
                                  <ArrowUpRight size={13} className="text-[#c6f879]" />
                                </div>
                                <div className="mt-1 text-[10px] text-[#839a87]">{f.reason}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
              );
            })}

            {/* Pending Human Approvals */}
            {pendingApprovals.map((apr) => (
              <div
                key={apr.id}
                className="mx-auto max-w-4xl rounded-xl border border-amber-400/50 bg-amber-950/30 p-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="font-mono-label flex items-center gap-1.5 text-[10px] text-amber-300">
                      <ShieldAlert size={13} /> APPROVAL REQUIRED ({apr.toolName})
                    </div>
                    <h4 className="mt-1 text-sm font-bold text-white">{apr.previewTitle}</h4>
                    <p className="mt-0.5 text-xs text-amber-100/80">{apr.previewSummary}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleApprovalDecision(apr.id, true)}
                      className="rounded-md bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a]"
                    >
                      Approve & Execute
                    </button>
                    <button
                      onClick={() => handleApprovalDecision(apr.id, false)}
                      className="rounded-md border border-rose-400/50 px-3 py-1.5 text-xs font-bold text-rose-200"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {/* Live Tool Activity & Status */}
            {(statusLine || toolActivities.length > 0) && (
              <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 text-xs text-[#9cb39f]">
                {statusLine && (
                  <span className="inline-flex items-center gap-2 rounded-full border border-[#2a3b2d] bg-[#121b14] px-3 py-1">
                    <RefreshCw size={12} className="animate-spin text-[#c6f879]" />
                    {statusLine}
                  </span>
                )}
                {toolActivities.map((t) => (
                  <span
                    key={t.toolName}
                    className="font-mono-label rounded-full border border-[#2b3c2e] bg-[#101812] px-2.5 py-1 text-[10px]"
                  >
                    tool:{t.toolName} [{t.status}]
                  </span>
                ))}
              </div>
            )}

            {errorMsg && (
              <div className="mx-auto max-w-4xl rounded-lg border border-rose-500/40 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <div className="border-t border-[#212e24] bg-[#0d140f] px-4 py-3 lg:px-8">
            {reworkingMessageId && (
              <div className="mx-auto mb-2 flex max-w-4xl items-center justify-between gap-2 rounded-lg border border-[#324635] bg-[#141d16] px-3 py-1.5 text-xs text-[#c6f879]">
                <span className="flex items-center gap-1.5 font-medium">
                  <Pencil size={12} /> Reworking last prompt — update text below and press Enter to resend
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReworkingMessageId(null);
                    setPrompt("");
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#324635] px-2 py-0.5 text-[11px] text-[#dbe9d9] hover:border-[#c6f879]"
                >
                  <X size={11} /> Cancel
                </button>
              </div>
            )}
            {attachedFileNames.length > 0 && (
              <div className="mx-auto mb-2 flex max-w-4xl flex-wrap gap-1.5">
                {attachedFileNames.map((name, idx) => (
                  <span
                    key={`${name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded border border-[#314534] bg-[#162118] px-2 py-0.5 text-[11px] text-[#c6f879]"
                  >
                    {name}
                    <button
                      onClick={() => {
                        setAttachedFileNames((p) => p.filter((_, i) => i !== idx));
                        setAttachedFileIds((p) => p.filter((_, i) => i !== idx));
                      }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              autoComplete="off"
              className="mx-auto flex max-w-4xl items-end gap-2 rounded-xl border border-[#324635] bg-[#141d16] p-2 focus-within:border-[#c6f879]"
            >
              <label
                className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#8ea592] hover:bg-[#1e2a20] hover:text-[#c6f879]"
                title="Attach document (TXT, MD, CSV, JSON, XLSX, DOCX, PDF)"
              >
                <FileUp size={17} />
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadAttachment(f).catch(() => undefined);
                    e.target.value = "";
                  }}
                />
              </label>

              <textarea
                ref={promptTextareaRef}
                id="matrix-prompt-composer"
                name="matrix-prompt-composer"
                rows={1}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handlePromptKeyDown}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={true}
                aria-autocomplete="none"
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
                placeholder="Ask MATRIX anything — SOPs, financial modeling, procurement, research, email or calendar... (Shift+Enter for new line)"
                className="max-h-40 min-h-[36px] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-2 py-1.5 text-sm leading-5 text-[#eef7e9] outline-none placeholder:text-[#728776] focus:ring-0"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-950/60 px-3 text-xs font-bold text-rose-200"
                >
                  <Square size={12} fill="currentColor" /> Stop
                </button>
              ) : (
                <button
                  type="submit"
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                >
                  {reworkingMessageId ? "Resend" : "Send"} <ArrowUpRight size={15} />
                </button>
              )}
            </form>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
