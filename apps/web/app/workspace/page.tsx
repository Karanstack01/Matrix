"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  Check,
  Copy,
  Download,
  FileUp,
  History,
  Mic2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Slash,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { MatrixOrb } from "@/components/Brand";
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

type PromptMenuMode = "mention" | "slash" | null;

interface PromptCommandOption {
  id: string;
  group: string;
  label: string;
  description: string;
  disabled?: boolean;
  active?: boolean;
  onSelect: () => void;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  [index: number]: { transcript?: string };
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

type ScrollCueDirection = "up" | "down" | null;

function formatLastUsedTimestamp(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86400000);
  const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (dayDiff === 0) return `Today, ${timeStr}`;
  if (dayDiff === 1) return `Yesterday, ${timeStr}`;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })} · ${timeStr}`;
}

function getRecentBucketLabel(iso?: string): string {
  if (!iso) return "EARLIER";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "EARLIER";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86400000);
  if (dayDiff === 0) return "TODAY";
  if (dayDiff === 1) return "YESTERDAY";
  if (dayDiff <= 7) return "PREVIOUS 7 DAYS";
  return "EARLIER";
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

  const [menuMode, setMenuMode] = useState<PromptMenuMode>(null);
  const [menuQuery, setMenuQuery] = useState("");
  const [menuIndex, setMenuIndex] = useState(0);
  const [triggerRange, setTriggerRange] = useState<{ start: number; end: number } | null>(null);
  const [listening, setListening] = useState(false);
  const [scrollCue, setScrollCue] = useState<ScrollCueDirection>(null);
  const [todayCounts, setTodayCounts] = useState<{
    openTasks: number;
    proposedCommitments: number;
    pendingReminders: number;
    pendingApprovals: number;
    activeMissions: number;
    unreadWhatsAppChats: number;
    upcomingMeetings: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const didMountSearchRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const scrollIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    if (programmaticScrollRef.current) {
      lastScrollTopRef.current = el.scrollTop;
      return;
    }

    const currentTop = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    const delta = currentTop - lastScrollTopRef.current;
    lastScrollTopRef.current = currentTop;

    if (delta < -2 && currentTop > 28) {
      setScrollCue("up");
    } else if (delta > 2 && distanceFromBottom > 28) {
      setScrollCue("down");
    }

    if (currentTop <= 16 && delta <= 0) {
      setScrollCue(null);
      return;
    }
    if (distanceFromBottom <= 16 && delta >= 0) {
      setScrollCue(null);
      return;
    }

    if (Math.abs(delta) > 2) {
      if (scrollIdleTimerRef.current) clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = setTimeout(() => {
        setScrollCue(null);
      }, 2200);
    }
  };

  const scrollToTop = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    setScrollCue(null);
    el.scrollTo({ top: 0, behavior: "smooth" });
  };

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = messagesContainerRef.current;
    setScrollCue(null);
    if (el) {
      programmaticScrollRef.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior });
      lastScrollTopRef.current = el.scrollHeight;
      setTimeout(() => {
        if (messagesContainerRef.current) {
          lastScrollTopRef.current = messagesContainerRef.current.scrollTop;
        }
        programmaticScrollRef.current = false;
      }, behavior === "auto" ? 60 : 350);
    } else {
      bottomRef.current?.scrollIntoView({ behavior });
    }
  };

  // Sync live configured models & conversations whenever opening Workspace after Settings/Integrations edits
  useEffect(() => {
    refreshMetadata().catch(() => undefined);
    fetch("/api/briefing")
      .then((res) => (res.ok ? res.json() : null))
      .then((d: { counts?: typeof todayCounts } | null) => {
        if (d?.counts) setTodayCounts(d.counts);
      })
      .catch(() => undefined);
  }, [refreshMetadata]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (
        menuMode &&
        composerContainerRef.current &&
        !composerContainerRef.current.contains(e.target as Node)
      ) {
        setMenuMode(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuMode]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (scrollIdleTimerRef.current) clearTimeout(scrollIdleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const el = promptTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [prompt]);

  useEffect(() => {
    if (!didMountSearchRef.current) {
      didMountSearchRef.current = true;
      return;
    }
    const t = setTimeout(() => {
      refreshMetadata(searchTerm).catch(() => undefined);
    }, 180);
    return () => clearTimeout(t);
  }, [searchTerm, refreshMetadata]);

  const trimmedHistoryQuery = searchTerm.trim().toLowerCase();
  const filteredConversations = trimmedHistoryQuery
    ? conversations.filter((c) => {
        const projName = projects.find((p) => p.id === c.projectId)?.name ?? "";
        const agentName = agents.find((a) => a.id === c.activeAgent)?.name ?? "";
        return (
          c.title.toLowerCase().includes(trimmedHistoryQuery) ||
          c.activeAgent.toLowerCase().includes(trimmedHistoryQuery) ||
          agentName.toLowerCase().includes(trimmedHistoryQuery) ||
          projName.toLowerCase().includes(trimmedHistoryQuery)
        );
      })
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

    const safeJson = <T,>(raw: string | null | undefined, fallback: T): T => {
      if (!raw) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };

    const mapped: ChatMessage[] = (data.conversation.messages ?? []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      agentId: m.agentId,
      providerId: m.providerId,
      modelId: m.modelId,
      citations: m.citationsJson ? safeJson(m.citationsJson, undefined) : undefined,
      evaluation: m.evaluations?.[0],
      followups: m.followups,
      rating: m.feedbacks?.[0]?.rating ?? null,
    }));
    setMessages(mapped);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollToBottom("auto");
      });
    });
    setTimeout(() => {
      scrollToBottom("auto");
    }, 80);

    const openApprovals = (data.conversation.approvals ?? [])
      .filter((a) => a.status === "pending")
      .map((a) => ({
        id: a.id,
        toolName: a.toolName,
        previewTitle: a.previewTitle,
        previewSummary: a.previewSummary,
        status: a.status,
        payload: safeJson<Record<string, unknown>>(a.payloadJson, {}),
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
            setErrorMsg("MATRIX is currently unavailable. Please try again in 5–10 minutes.");
          }
        }
      }
      setAttachedFileIds([]);
      setAttachedFileNames([]);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setErrorMsg("MATRIX is currently unavailable. Please try again in 5–10 minutes.");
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

  const configuredModels = models.filter((m) => m.configured);

  const stripTriggerToken = (current: string, range: { start: number; end: number } | null) => {
    if (!range) return current;
    const before = current.slice(0, range.start).replace(/\s+$/, "");
    const after = current.slice(range.end).replace(/^\s+/, "");
    return [before, after].filter(Boolean).join(before && after ? " " : "");
  };

  const applySettingSelection = (applyFn: () => void, presetText?: string) => {
    applyFn();
    if (presetText !== undefined) {
      setPrompt(presetText);
    } else if (triggerRange) {
      setPrompt((prev) => stripTriggerToken(prev, triggerRange));
    }
    setMenuMode(null);
    setMenuQuery("");
    setMenuIndex(0);
    setTriggerRange(null);
    requestAnimationFrame(() => {
      promptTextareaRef.current?.focus();
    });
  };

  const insertWorkspaceReference = (refToken: string) => {
    setPrompt((prev) => {
      if (triggerRange) {
        const before = prev.slice(0, triggerRange.start);
        const after = prev.slice(triggerRange.end).replace(/^\s+/, "");
        const needsLeadSpace = before.length > 0 && !/\s$/.test(before);
        return `${before}${needsLeadSpace ? " " : ""}${refToken} ${after}`;
      }
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed} ${refToken} ` : `${refToken} `;
    });
    setMenuMode(null);
    setMenuQuery("");
    setMenuIndex(0);
    setTriggerRange(null);
    requestAnimationFrame(() => {
      promptTextareaRef.current?.focus();
    });
  };

  const buildMenuOptions = (): PromptCommandOption[] => {
    const q = menuQuery.trim().toLowerCase();
    const matches = (...fields: string[]) =>
      !q || fields.some((f) => f.toLowerCase().includes(q));

    if (menuMode === "mention") {
      const items: PromptCommandOption[] = [];
      const workspaceRefs = [
        {
          id: "ref:email",
          token: "@email",
          label: "@email · Reference & Act on Gmail Emails",
          desc: "Search, read threads, summarize, draft, or queue email replies",
          keys: ["email", "gmail", "mail", "inbox", "reply", "send"],
        },
        {
          id: "ref:calendar",
          token: "@calendar",
          label: "@calendar · Reference & Act on Calendar",
          desc: "Check availability, list events, create, reschedule, or cancel meetings",
          keys: ["calendar", "schedule", "slot", "availability", "event"],
        },
        {
          id: "ref:meetings",
          token: "@meetings",
          label: "@meetings · Upcoming Meetings & Prep",
          desc: "Inspect today/upcoming meetings, overlaps, agendas, and book follow-ups",
          keys: ["meetings", "meeting", "call", "sync", "agenda"],
        },
        {
          id: "ref:drive",
          token: "@drive",
          label: "@drive · Reference & Create Drive Files",
          desc: "Search permitted Drive docs/sheets, summarize contents, or save notes",
          keys: ["drive", "gdrive", "docs", "sheets", "files"],
        },
      ];
      for (const wr of workspaceRefs) {
        if (matches(...wr.keys)) {
          items.push({
            id: wr.id,
            group: "WORKSPACE CONTEXT",
            label: wr.label,
            description: wr.desc,
            active: prompt.toLowerCase().includes(wr.token),
            onSelect: () => insertWorkspaceReference(wr.token),
          });
        }
      }
      if (matches("auto", "auto-route", "default", "specialist")) {
        items.push({
          id: "agent:auto",
          group: "SPECIALIST AGENT",
          label: "@auto · Auto-route Specialist Agent",
          description: "Automatically route each prompt to the best specialist",
          active: selectedAgent === "",
          onSelect: () => applySettingSelection(() => setSelectedAgent("")),
        });
      }
      for (const a of agents) {
        if (matches(a.id, a.name, "agent", "specialist")) {
          items.push({
            id: `agent:${a.id}`,
            group: "SPECIALIST AGENT",
            label: `@${a.id} · ${a.name}`,
            description: a.description,
            active: selectedAgent === a.id,
            onSelect: () => applySettingSelection(() => setSelectedAgent(a.id)),
          });
        }
      }
      if (matches("personal", "scope", "no project")) {
        items.push({
          id: "project:personal",
          group: "PROJECT SCOPE",
          label: "@personal · Personal Scope (No Project)",
          description: "Private memory & files outside specific project workspaces",
          active: selectedProjectId === "",
          onSelect: () => applySettingSelection(() => setSelectedProjectId("")),
        });
      }
      for (const p of projects) {
        if (matches(p.name, "project", "scope")) {
          items.push({
            id: `project:${p.id}`,
            group: "PROJECT SCOPE",
            label: `@${p.name}`,
            description: "Scope retrieved files & memory to this project",
            active: selectedProjectId === p.id,
            onSelect: () => applySettingSelection(() => setSelectedProjectId(p.id)),
          });
        }
      }
      return items;
    }

    if (menuMode === "slash") {
      const items: PromptCommandOption[] = [];
      if (matches("auto", "reset", "default", "automatic")) {
        items.push({
          id: "cmd:auto",
          group: "AUTOMATIC DEFAULTS",
          label: "/auto · Use Automatic Settings",
          description: "Auto-route Agent + Auto Capability Router + Personal Scope",
          active: !selectedAgent && !selectedModelKey && !selectedProjectId,
          onSelect: () =>
            applySettingSelection(() => {
              setSelectedAgent("");
              setSelectedModelKey("");
              setSelectedProjectId("");
            }),
        });
      }
      if (matches("router", "model", "capability", "auto")) {
        items.push({
          id: "model:auto",
          group: "MODEL & CAPABILITY ROUTER",
          label: `/router · Auto Capability Router (${configuredModels.length} configured)`,
          description:
            configuredModels.length > 0
              ? "Selects healthiest configured provider with automatic failover"
              : "No live LLM key configured yet — add keys in Settings -> Providers",
          active: selectedModelKey === "",
          onSelect: () => applySettingSelection(() => setSelectedModelKey("")),
        });
      }
      for (const m of models) {
        const key = `${m.providerId}::${m.id}`;
        if (matches(m.id, m.displayName, m.providerId, "model", "provider")) {
          items.push({
            id: `model:${key}`,
            group: "MODEL & CAPABILITY ROUTER",
            label: `/model ${m.displayName}`,
            description: m.configured
              ? `Pin responses to ${m.providerId} (${m.id})`
              : "Unconfigured — enable API key under Settings -> Providers",
            disabled: !m.configured,
            active: selectedModelKey === key,
            onSelect: () => applySettingSelection(() => setSelectedModelKey(key)),
          });
        }
      }
      if (matches("brief", "executive", "daily", "workflow")) {
        items.push({
          id: "wf:brief",
          group: "QUICK COMMANDS",
          label: "/brief · Daily Executive Brief",
          description: "Synthesize unread inbox, schedule & CRM follow-ups",
          onSelect: () =>
            applySettingSelection(
              () => setSelectedAgent("operations"),
              "Run daily executive brief for my workspace",
            ),
        });
      }
      if (matches("sync", "google", "workspace", "workflow")) {
        items.push({
          id: "wf:sync",
          group: "QUICK COMMANDS",
          label: "/sync · Sync Google Workspace",
          description: "Check OAuth health & scan Gmail, Calendar and Drive",
          onSelect: () =>
            applySettingSelection(
              () => setSelectedAgent("operations"),
              "Sync my Google Workspace health and permissions",
            ),
        });
      }
      if (matches("crm", "follow", "customer", "sales")) {
        items.push({
          id: "wf:crm",
          group: "QUICK COMMANDS",
          label: "/crm · CRM Follow-Up Sweep",
          description: "Review open & overdue customer follow-up interactions",
          onSelect: () =>
            applySettingSelection(
              () => setSelectedAgent("sales"),
              "Show customer CRM follow-up history due this week",
            ),
        });
      }
      if (matches("sop", "operations", "document")) {
        items.push({
          id: "wf:sop",
          group: "QUICK COMMANDS",
          label: "/sop · Create Production SOP",
          description: "Draft a 16-section SOP with escalation matrix",
          onSelect: () =>
            applySettingSelection(
              () => setSelectedAgent("operations"),
              "Create a production SOP with escalation matrix for ",
            ),
        });
      }
      if (q) {
        for (const a of agents) {
          if (matches(a.id, a.name, "agent")) {
            items.push({
              id: `slash-agent:${a.id}`,
              group: "SPECIALIST AGENT",
              label: `/agent ${a.name}`,
              description: a.description,
              active: selectedAgent === a.id,
              onSelect: () => applySettingSelection(() => setSelectedAgent(a.id)),
            });
          }
        }
        for (const p of projects) {
          if (matches(p.name, "project", "scope")) {
            items.push({
              id: `slash-project:${p.id}`,
              group: "PROJECT SCOPE",
              label: `/project ${p.name}`,
              description: "Scope prompt to this workspace project",
              active: selectedProjectId === p.id,
              onSelect: () => applySettingSelection(() => setSelectedProjectId(p.id)),
            });
          }
        }
      }
      return items;
    }

    return [];
  };

  const promptMenuOptions = buildMenuOptions();

  const openMenuButton = (mode: Exclude<PromptMenuMode, null>) => {
    setMenuQuery("");
    setMenuIndex(0);
    setTriggerRange(null);
    setMenuMode((prev) => (prev === mode ? null : mode));
    requestAnimationFrame(() => {
      promptTextareaRef.current?.focus();
    });
  };

  const handlePromptChange = (nextVal: string, cursorPos: number | null) => {
    setPrompt(nextVal);
    const caret = cursorPos ?? nextVal.length;
    const prefix = nextVal.slice(0, caret);
    const match = prefix.match(/(?:^|\s)([@/][^\s@/]*)$/);
    if (match?.[1]) {
      const token = match[1];
      const start = caret - token.length;
      setTriggerRange({ start, end: caret });
      setMenuMode(token[0] === "@" ? "mention" : "slash");
      setMenuQuery(token.slice(1));
      setMenuIndex(0);
    } else if (triggerRange !== null) {
      setMenuMode(null);
      setMenuQuery("");
      setTriggerRange(null);
    }
  };

  const toggleVoiceInput = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setErrorMsg("Voice dictation is unavailable in this browser; type your prompt below.");
      return;
    }
    setErrorMsg(null);
    const recognition = new Rec();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.continuous = true;
    recognition.onresult = (event) => {
      const results = event.results;
      const startIdx = event.resultIndex ?? 0;
      const chunks: string[] = [];
      if (results) {
        for (let i = startIdx; i < results.length; i++) {
          const item = results[i];
          if (item?.isFinal === false) continue;
          const t = item?.[0]?.transcript?.trim();
          if (t) chunks.push(t);
        }
      }
      const spoken = chunks.join(" ").trim();
      if (spoken) {
        setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
      }
    };
    recognition.onerror = () => {
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
    };
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const handlePromptKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuMode && promptMenuOptions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMenuIndex((prev) => (prev + 1) % promptMenuOptions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMenuIndex((prev) => (prev - 1 + promptMenuOptions.length) % promptMenuOptions.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuMode(null);
        setTriggerRange(null);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent.isComposing) {
        const chosen = promptMenuOptions[menuIndex] ?? promptMenuOptions[0];
        if (chosen && !chosen.disabled) {
          e.preventDefault();
          chosen.onSelect();
          return;
        }
      }
    }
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

  const selectedAgentLabel = agents.find((a) => a.id === selectedAgent)?.name;
  const selectedModelLabel = models.find(
    (m) => `${m.providerId}::${m.id}` === selectedModelKey,
  )?.displayName;
  const selectedProjectLabel = projects.find((p) => p.id === selectedProjectId)?.name;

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
            <Search size={13} className="shrink-0 text-[#728876]" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Search conversation history"
              placeholder="Search history..."
              className="w-full bg-transparent text-xs text-white outline-none placeholder:text-[#667a69]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                aria-label="Clear search"
                title="Clear search"
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[#788e7c] transition hover:text-white"
              >
                <X size={12} />
              </button>
            )}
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

          <div className="mt-3 flex-1 space-y-3 overflow-y-auto pr-0.5">
            {filteredConversations.length === 0 ? (
              <div className="rounded-xl border border-[#223025] bg-[#0c130e] px-3 py-6 text-center text-xs text-[#809684]">
                {searchTerm.trim()
                  ? `No conversations matching "${searchTerm.trim()}".`
                  : "No saved conversations yet."}
              </div>
            ) : (
              Object.entries(
                filteredConversations.reduce<Record<string, typeof filteredConversations>>(
                  (acc, c) => {
                    const key =
                      historyGroupBy === "agent"
                        ? (agents.find((a) => a.id === c.activeAgent)?.name || c.activeAgent).toUpperCase()
                        : historyGroupBy === "project"
                          ? projects.find((p) => p.id === c.projectId)?.name || "PERSONAL WORKSPACE"
                          : getRecentBucketLabel(c.updatedAt);
                    (acc[key] ??= []).push(c);
                    return acc;
                  },
                  {},
                ),
              ).map(([groupName, groupItems]) => (
                <div
                  key={groupName}
                  className="rounded-xl border border-[#223025] bg-[#0c130e] p-2"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-[#1c281f] px-1 pb-1.5">
                    <span className="font-mono-label text-[9px] font-semibold tracking-widest text-[#8ea592]">
                      {groupName}
                    </span>
                    <span className="font-mono-label text-[9px] text-[#728876]">
                      {groupItems.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {groupItems.map((c) => (
                      <div
                        key={c.id}
                        className={`group flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition ${
                          activeConversationId === c.id
                            ? "border-[#c6f879] bg-[#213123] text-[#eef6ea]"
                            : "border-[#263629] bg-[#101812] text-[#dce7da] hover:border-[#3d5642] hover:bg-[#162018]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => loadConversation(c.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate font-semibold">{c.title}</div>
                          <div className="font-mono-label mt-1 flex items-center justify-between gap-2 text-[9px] text-[#839a87]">
                            <span className="truncate">
                              {c.activeAgent} · {c._count?.messages ?? 0} msgs
                            </span>
                            {c.updatedAt && (
                              <span className="shrink-0 text-[#97ad9a]" title={c.updatedAt}>
                                {formatLastUsedTimestamp(c.updatedAt)}
                              </span>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteConversation(c.id)}
                          className="ml-1.5 hidden rounded p-1 text-[#788e7c] hover:text-rose-400 group-hover:inline-flex"
                          title="Delete conversation"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Main Chat Column */}
        <div className="flex min-h-0 flex-col bg-[#0b110d]">
          {/* Mobile-only History toggle (desktop top header dropdown strip intentionally removed) */}
          <div className="flex items-center justify-between border-b border-[#212e24] bg-[#0d140f] px-4 py-2 text-xs lg:hidden">
            <button
              type="button"
              onClick={() => setMobileHistoryOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3b2d] bg-[#121b14] px-2.5 py-1.5 text-xs font-semibold text-[#c6f879]"
            >
              <History size={13} /> History ({conversations.length})
            </button>
            <span className="font-mono-label text-[10px] text-[#8ea592]">
              {selectedAgentLabel || "Auto"} · {selectedModelLabel || "Auto Router"}
            </span>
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
              <div className="max-h-52 space-y-1.5 overflow-y-auto">
                {filteredConversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      loadConversation(c.id);
                      setMobileHistoryOpen(false);
                    }}
                    className={`block w-full rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                      activeConversationId === c.id
                        ? "border-[#c6f879] bg-[#213123] text-[#eef6ea]"
                        : "border-[#263629] bg-[#141d16] text-[#dce7da]"
                    }`}
                  >
                    <div className="truncate font-semibold">{c.title}</div>
                    <div className="font-mono-label mt-0.5 flex items-center justify-between gap-2 text-[9px] text-[#839a87]">
                      <span>{c.activeAgent} · {c._count?.messages ?? 0} msgs</span>
                      {c.updatedAt && <span>{formatLastUsedTimestamp(c.updatedAt)}</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Messages Stream */}
          <div
            ref={messagesContainerRef}
            onScroll={handleMessagesScroll}
            className="flex-1 space-y-5 overflow-y-auto px-4 py-6 lg:px-8"
          >
            {messages.length === 0 && (
              <div className="matrix-glass-card mx-auto mt-10 max-w-2xl rounded-2xl border border-[#243327]/80 bg-[#101812]/72 p-8 backdrop-blur-xl transition-all duration-300">
                <div className="flex items-center gap-3.5">
                  <MatrixOrb size={44} active />
                  <div>
                    <div className="font-mono-label text-[10px] tracking-[0.14em] text-[#c6f879]">
                      MATRIX OPERATING SYSTEM READY
                    </div>
                    <h2 className="mt-1 text-2xl font-bold tracking-tight">
                      What would you like to analyze, draft, or execute?
                    </h2>
                  </div>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#92a796]">
                  Requests are automatically classified across 12 specialists, protected by prompt-injection quarantine, validated by deterministic quality checks, and gated on write approvals.
                </p>
                <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                  {[
                    "Prepare my morning briefing",
                    "What do I need to reply to today?",
                    "Create a production SOP for textile manufacturing QA with escalation matrix",
                    "Compare Supplier A vs Supplier B landed cost and run a 90-day cash forecast",
                  ].map((sample) => (
                    <button
                      key={sample}
                      onClick={() => sendMessage(sample)}
                      className="rounded-xl border border-[#28392b]/80 bg-[#141f16]/75 p-3 text-left text-xs text-[#d6e4d5] backdrop-blur-md transition-all duration-200 hover:-translate-y-[1px] hover:border-[#c6f879]"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
                {todayCounts && (
                  <div className="mt-5 rounded-xl border border-[#243427] bg-[#0b110c]/85 p-3.5">
                    <div className="font-mono-label mb-2 flex items-center justify-between text-[9px] tracking-[0.14em] text-[#9eb6a0]">
                      <span>TODAY ATTENTION DIGEST</span>
                      <Link href="/workspace/tasks" className="text-[#c6f879] hover:underline">
                        Open Work Queue →
                      </Link>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                      <Link
                        href="/workspace/tasks"
                        className="rounded-lg border border-[#243427] bg-[#101812] px-2.5 py-1.5 hover:border-[#c6f879]"
                      >
                        <div className="font-mono-label text-[9px] text-[#839a87]">OPEN TASKS</div>
                        <div className="text-sm font-extrabold text-white">
                          {todayCounts.openTasks}
                          {todayCounts.proposedCommitments > 0
                            ? ` (+${todayCounts.proposedCommitments} new)`
                            : ""}
                        </div>
                      </Link>
                      <Link
                        href="/workspace/tasks"
                        className="rounded-lg border border-[#243427] bg-[#101812] px-2.5 py-1.5 hover:border-[#c6f879]"
                      >
                        <div className="font-mono-label text-[9px] text-[#839a87]">APPROVALS</div>
                        <div className="text-sm font-extrabold text-[#c6f879]">
                          {todayCounts.pendingApprovals}
                        </div>
                      </Link>
                      <Link
                        href="/workspace/whatsapp"
                        className="rounded-lg border border-[#243427] bg-[#101812] px-2.5 py-1.5 hover:border-[#c6f879]"
                      >
                        <div className="font-mono-label text-[9px] text-[#839a87]">WA UNREAD</div>
                        <div className="text-sm font-extrabold text-white">
                          {todayCounts.unreadWhatsAppChats}
                        </div>
                      </Link>
                      <Link
                        href="/workspace/calendar"
                        className="rounded-lg border border-[#243427] bg-[#101812] px-2.5 py-1.5 hover:border-[#c6f879]"
                      >
                        <div className="font-mono-label text-[9px] text-[#839a87]">MEETINGS</div>
                        <div className="text-sm font-extrabold text-white">
                          {todayCounts.upcomingMeetings}
                        </div>
                      </Link>
                    </div>
                  </div>
                )}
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
                  <div className="flex items-start gap-3">
                    <MatrixOrb
                      size={34}
                      active={streaming && idx === messages.length - 1}
                    />
                    <div className="matrix-glass-card min-w-0 flex-1 space-y-3 rounded-2xl border border-[#233126]/80 bg-[#101712]/72 p-5 backdrop-blur-xl">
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
          <div className="bg-[#0b110d] px-4 pb-4 pt-2 lg:px-8">
            <div ref={composerContainerRef} className="relative mx-auto max-w-4xl">
              {messages.length > 0 && scrollCue && !menuMode && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-3 -translate-x-1/2">
                  {scrollCue === "up" ? (
                    <button
                      type="button"
                      onClick={scrollToTop}
                      aria-label="Scroll to top of conversation"
                      title="Scroll to first question"
                      className="pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#324635] bg-[#101812] text-[#dce7da] shadow-lg transition hover:border-[#c6f879] hover:text-[#c6f879]"
                    >
                      <ArrowUp size={16} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => scrollToBottom("smooth")}
                      aria-label="Scroll to bottom of conversation"
                      title="Scroll to latest message"
                      className="pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#324635] bg-[#101812] text-[#c6f879] shadow-lg transition hover:border-[#c6f879]"
                    >
                      <ArrowDown size={16} />
                    </button>
                  )}
                </div>
              )}
              {menuMode && (
                <div
                  role="listbox"
                  aria-label="Prompt settings and commands"
                  className="matrix-popover-enter absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-xl border border-[#324635] bg-[#101812] shadow-2xl"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223025] bg-[#0e1510] px-3 py-2 text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuMode("mention");
                          setMenuQuery("");
                          setMenuIndex(0);
                        }}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-bold ${
                          menuMode === "mention"
                            ? "bg-[#253527] text-[#c6f879]"
                            : "text-[#8ea592] hover:bg-[#162118]"
                        }`}
                      >
                        <AtSign size={11} /> Specialists &amp; Scope
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuMode("slash");
                          setMenuQuery("");
                          setMenuIndex(0);
                        }}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-bold ${
                          menuMode === "slash"
                            ? "bg-[#253527] text-[#c6f879]"
                            : "text-[#8ea592] hover:bg-[#162118]"
                        }`}
                      >
                        <Slash size={11} /> Model, Router &amp; Commands
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      {(selectedAgent || selectedModelKey || selectedProjectId) && (
                        <button
                          type="button"
                          onClick={() =>
                            applySettingSelection(() => {
                              setSelectedAgent("");
                              setSelectedModelKey("");
                              setSelectedProjectId("");
                            })
                          }
                          className="rounded border border-[#2f4232] px-2 py-0.5 text-[10px] font-semibold text-[#c6f879] hover:border-[#c6f879]"
                        >
                          Reset to Auto
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setMenuMode(null)}
                        aria-label="Close command menu"
                        className="rounded p-0.5 text-[#8ea592] hover:text-white"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="max-h-64 divide-y divide-[#1b271d] overflow-y-auto p-1.5">
                    {promptMenuOptions.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-[#7c9280]">
                        No matching settings or commands for &quot;{menuQuery}&quot;.
                      </div>
                    ) : (
                      promptMenuOptions.map((opt, idx) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={opt.disabled}
                          onMouseEnter={() => setMenuIndex(idx)}
                          onClick={() => !opt.disabled && opt.onSelect()}
                          className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition ${
                            idx === menuIndex
                              ? "bg-[#1a281d] text-[#eef7e9]"
                              : "text-[#cad8ca] hover:bg-[#141d16]"
                          } ${opt.disabled ? "cursor-not-allowed opacity-45" : ""}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 font-semibold">
                              <span className="truncate">{opt.label}</span>
                              {opt.active && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-[#253527] px-1.5 py-0.5 text-[9px] font-bold text-[#c6f879]">
                                  <Check size={9} /> Active
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[10px] text-[#839a87]">
                              {opt.description}
                            </div>
                          </div>
                          <span className="font-mono-label shrink-0 text-[9px] tracking-wider text-[#728776]">
                            {opt.group}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              {reworkingMessageId && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[#324635] bg-[#141d16] px-3 py-1.5 text-xs text-[#c6f879]">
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

              {(attachedFileNames.length > 0 ||
                selectedAgentLabel ||
                selectedModelLabel ||
                selectedProjectLabel) && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {selectedAgentLabel && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141d16] px-2 py-0.5 text-[11px] text-[#c6f879]">
                      @{selectedAgentLabel}
                      <button
                        type="button"
                        aria-label="Reset specialist agent to automatic"
                        onClick={() => setSelectedAgent("")}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  {selectedModelLabel && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141d16] px-2 py-0.5 text-[11px] text-[#c6f879]">
                      /{selectedModelLabel}
                      <button
                        type="button"
                        aria-label="Reset model to Auto Capability Router"
                        onClick={() => setSelectedModelKey("")}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  {selectedProjectLabel && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141d16] px-2 py-0.5 text-[11px] text-[#c6f879]">
                      @{selectedProjectLabel}
                      <button
                        type="button"
                        aria-label="Reset project scope to personal"
                        onClick={() => setSelectedProjectId("")}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  {attachedFileNames.map((name, idx) => (
                    <span
                      key={`${name}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#314534] bg-[#162118] px-2 py-0.5 text-[11px] text-[#c6f879]"
                    >
                      {name}
                      <button
                        type="button"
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
                className="matrix-glass-card flex min-h-[48px] items-end gap-1.5 rounded-xl border border-[#324635]/80 bg-[#1a281d]/75 py-1.5 pl-2 pr-1.5 backdrop-blur-xl transition-all duration-200 focus-within:border-[#c6f879]"
              >
                <label
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#8ea592] transition hover:bg-[#141d16] hover:text-[#c6f879]"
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
                  onChange={(e) =>
                    handlePromptChange(e.target.value, e.target.selectionStart)
                  }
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
                  placeholder={
                    configuredModels.length === 0
                      ? "Ask naturally or use @email, @calendar, @meetings, @drive (type / for model & commands)..."
                      : "Command or ask anything — use @email, @calendar, @meetings, @drive, or / for model & commands..."
                  }
                  className="max-h-40 min-h-[36px] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-1.5 py-1.5 text-sm leading-5 text-[#eef7e9] outline-none placeholder:text-[#819584] focus:ring-0"
                />

                <button
                  type="button"
                  onClick={() => openMenuButton("mention")}
                  aria-label="Open @ specialist and scope picker"
                  title="@ Specialist Agent & Project Scope"
                  className={`inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-md transition ${
                    menuMode === "mention" || selectedAgent || selectedProjectId
                      ? "text-[#c6f879]"
                      : "text-[#849b88] hover:text-[#eef7e9]"
                  }`}
                >
                  <AtSign size={15} />
                </button>

                <button
                  type="button"
                  onClick={() => openMenuButton("slash")}
                  aria-label="Open / model router and commands picker"
                  title="/ Model, Capability Router & Commands"
                  className={`inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-md transition ${
                    menuMode === "slash" || selectedModelKey
                      ? "text-[#c6f879]"
                      : "text-[#849b88] hover:text-[#eef7e9]"
                  }`}
                >
                  <Slash size={14} />
                </button>

                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  aria-label={listening ? "Pause voice dictation" : "Start voice dictation"}
                  title={listening ? "Mic active — click to pause" : "Start voice dictation"}
                  className={`inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-md transition ${
                    listening
                      ? "matrix-mic-glow"
                      : "text-[#849b88] hover:text-[#eef7e9]"
                  }`}
                >
                  <Mic2 size={16} />
                </button>

                {streaming ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    aria-label="Stop generation"
                    title="Stop generation"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-rose-400/50 bg-rose-950/60 text-rose-200"
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    aria-label={reworkingMessageId ? "Resend prompt" : "Send prompt"}
                    title={reworkingMessageId ? "Resend prompt" : "Send prompt"}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#c6f879] text-[#0b140a] transition hover:bg-[#dcffa6]"
                  >
                    <ArrowUpRight size={16} />
                  </button>
                )}
              </form>
            </div>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
