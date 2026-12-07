"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  ExternalLink,
  Inbox,
  Mail,
  MailOpen,
  Maximize2,
  Minimize2,
  PenSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface ThreadItem {
  threadId: string;
  subject: string;
  from: string;
  to?: string;
  date: string;
  snippet: string;
  messageCount: number;
  awaitingUserReply: boolean;
  labelIds?: string[];
  isUnread?: boolean;
}

interface ThreadDetailMessage {
  messageId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  labelIds?: string[];
  bodyText: string;
}

interface ThreadDetail {
  threadId: string;
  labelIds?: string[];
  isUnread?: boolean;
  messages: ThreadDetailMessage[];
}

interface GmailLabel {
  id: string;
  name: string;
  type: "system" | "user";
}

interface CrmInteraction {
  id: string;
  customerEmail: string;
  customerName?: string | null;
  company?: string | null;
  channel: string;
  threadId?: string | null;
  subject?: string | null;
  summary: string;
  status: "open" | "waiting_reply" | "follow_up_due" | "resolved";
  followUpDueAt?: string | null;
  updatedAt: string;
}

function parseEmailFromHeader(raw?: string): string {
  if (!raw) return "";
  const angle = raw.match(/<([^>]+@[^>]+)>/);
  if (angle?.[1]) return angle[1].trim();
  const bare = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return bare?.[0] ?? "";
}

function parseSenderName(raw?: string): string {
  if (!raw) return "Unknown sender";
  const idx = raw.indexOf("<");
  if (idx > 0) {
    const name = raw.slice(0, idx).replace(/^"|"$/g, "").trim();
    if (name) return name;
  }
  return raw.replace(/[<>]/g, "").trim();
}

function getInitials(raw?: string): string {
  const name = parseSenderName(raw);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || "?";
}

function formatCompactEmailDate(raw?: string): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 16);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function renderLineWithLinks(text: string): ReactNode[] {
  const urlPattern = /(https?:\/\/[^\s<>()]+[^\s<>().,;!?])/g;
  const parts = text.split(urlPattern);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={`${idx}-${part}`}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 break-all text-[#c6f879] underline hover:opacity-80"
        >
          {part}
          <ExternalLink size={10} className="inline shrink-0" />
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function EmailBodyViewer({ bodyText }: { bodyText: string }) {
  const [showQuoted, setShowQuoted] = useState(false);

  const lines = bodyText.replace(/\r\n?/g, "\n").split("\n");
  const mainLines: string[] = [];
  const quotedLines: string[] = [];
  let inQuoteBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (
      !inQuoteBlock &&
      (trimmed.startsWith(">") ||
        /^On\s+.+\s+wrote:\s*$/i.test(trimmed) ||
        /^-{4,}\s*Original Message\s*-{4,}/i.test(trimmed))
    ) {
      inQuoteBlock = true;
    }
    if (inQuoteBlock) {
      quotedLines.push(line);
    } else {
      mainLines.push(line);
    }
  }

  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-[#dbe9d9]">
      <div className="space-y-1.5">
        {mainLines.map((line, idx) => {
          const trimmed = line.trim();
          if (!trimmed) return <div key={idx} className="h-2" />;
          if (trimmed === "---") {
            return <hr key={idx} className="my-2 border-[#263629]" />;
          }
          if (trimmed.startsWith("• ")) {
            return (
              <div key={idx} className="flex gap-2 pl-2">
                <span className="text-[#c6f879]">•</span>
                <span className="flex-1">{renderLineWithLinks(trimmed.slice(2))}</span>
              </div>
            );
          }
          if (trimmed.includes(" | ")) {
            const cells = trimmed.split(" | ").map((c) => c.trim()).filter(Boolean);
            if (cells.length >= 2) {
              return (
                <div
                  key={idx}
                  className="grid gap-1.5 rounded-md border border-[#223025] bg-[#101812] px-2.5 py-1.5 text-xs sm:grid-flow-col sm:auto-cols-fr"
                >
                  {cells.map((cell, ci) => (
                    <div key={ci} className="min-w-0 break-words">
                      {renderLineWithLinks(cell)}
                    </div>
                  ))}
                </div>
              );
            }
          }
          return (
            <p key={idx} className="break-words">
              {renderLineWithLinks(line)}
            </p>
          );
        })}
      </div>

      {quotedLines.length > 0 && (
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowQuoted((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-[#2c3d2f] bg-[#141f16] px-2 py-0.5 text-[11px] font-semibold text-[#9eb6a0] hover:border-[#c6f879]"
          >
            {showQuoted ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            {showQuoted ? "Hide quoted message" : "Show quoted history"}
          </button>
          {showQuoted && (
            <div className="mt-2 whitespace-pre-wrap border-l-2 border-[#2c3d2f] pl-3 text-xs text-[#8ea592]">
              {quotedLines.join("\n")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function GmailWorkspacePage() {
  const [connected, setConnected] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"mail" | "crm">("mail");
  const [query, setQuery] = useState("in:inbox");
  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [filterMode, setFilterMode] = useState<"all" | "awaiting" | "unread">("all");
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone?: "ok" | "error" } | null>(null);

  // Reading Pane state
  const [activeThread, setActiveThread] = useState<ThreadDetail | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [collapsedMsgIds, setCollapsedMsgIds] = useState<Set<string>>(new Set());
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [busyThreadOp, setBusyThreadOp] = useState(false);
  const [newLabelName, setNewLabelName] = useState("");
  const [selectedLabelToAdd, setSelectedLabelToAdd] = useState("");

  // Email Compose Modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeExpanded, setComposeExpanded] = useState(false);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [replyThreadId, setReplyThreadId] = useState<string | undefined>(undefined);
  const [sendingEmail, setSendingEmail] = useState(false);

  // CRM follow-up history state
  const [crmList, setCrmList] = useState<CrmInteraction[]>([]);
  const [crmStatusFilter, setCrmStatusFilter] = useState<string>("all");
  const [crmEmail, setCrmEmail] = useState("");
  const [crmName, setCrmName] = useState("");
  const [crmSummary, setCrmSummary] = useState("");
  const [crmStatus, setCrmStatus] = useState<"open" | "waiting_reply" | "follow_up_due" | "resolved">("follow_up_due");
  const [crmDueDate, setCrmDueDate] = useState("");

  const loadLabels = useCallback(async () => {
    const res = await fetch("/api/tools/gmail?action=labels");
    if (res.ok) {
      const d = (await res.json()) as { connected?: boolean; labels?: GmailLabel[] };
      if (d.labels) setLabels(d.labels);
    }
  }, []);

  const loadCrm = useCallback(async () => {
    const res = await fetch("/api/tools/crm");
    if (res.ok) {
      const d = (await res.json()) as { interactions?: CrmInteraction[] };
      setCrmList(d.interactions ?? []);
    }
  }, []);

  const searchThreads = useCallback(
    async (q: string) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/tools/gmail?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const d = (await res.json()) as {
            connected: boolean;
            accountEmail?: string;
            threads?: ThreadItem[];
            message?: string;
          };
          setConnected(d.connected);
          setAccountEmail(d.accountEmail ?? null);
          setThreads(d.threads ?? []);
          if (!d.connected && d.message) {
            setStatusMsg({ text: d.message, tone: "ok" });
          } else if (d.connected) {
            loadLabels().catch(() => undefined);
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [loadLabels],
  );

  useEffect(() => {
    searchThreads("in:inbox").catch(() => undefined);
    loadCrm().catch(() => undefined);
  }, [searchThreads, loadCrm]);

  const openThread = async (t: ThreadItem) => {
    setLoadingThread(true);
    setAiSummary(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/tools/gmail?threadId=${encodeURIComponent(t.threadId)}`);
      const d = (await res.json()) as {
        thread?: ThreadDetail | null;
        error?: { message?: string };
      };
      if (!res.ok || !d.thread) {
        setStatusMsg({ text: d.error?.message || "Failed to load email conversation.", tone: "error" });
        return;
      }
      setActiveThread(d.thread);
      const msgs = d.thread.messages ?? [];
      if (msgs.length > 2) {
        setCollapsedMsgIds(new Set(msgs.slice(0, -1).map((m) => m.messageId)));
      } else {
        setCollapsedMsgIds(new Set());
      }
      const senderEmail = parseEmailFromHeader(t.from);
      if (senderEmail) setCrmEmail(senderEmail);
    } finally {
      setLoadingThread(false);
    }
  };

  const toggleReadState = async (threadId: string, markRead: boolean) => {
    setBusyThreadOp(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/tools/gmail", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_read", threadId, read: markRead }),
      });
      const d = (await res.json()) as {
        error?: { message?: string };
        output?: { labelIds?: string[]; isUnread?: boolean };
      };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Failed to update read status.", tone: "error" });
        return;
      }
      setThreads((prev) =>
        prev.map((item) =>
          item.threadId === threadId
            ? { ...item, isUnread: !markRead, labelIds: d.output?.labelIds ?? item.labelIds }
            : item,
        ),
      );
      setActiveThread((prev) =>
        prev && prev.threadId === threadId
          ? { ...prev, isUnread: !markRead, labelIds: d.output?.labelIds ?? prev.labelIds }
          : prev,
      );
      setStatusMsg({
        text: `Marked thread as ${markRead ? "read" : "unread"}.`,
        tone: "ok",
      });
    } finally {
      setBusyThreadOp(false);
    }
  };

  const modifyLabels = async (
    threadId: string,
    params: { addLabelIds?: string[]; removeLabelIds?: string[] },
  ) => {
    setBusyThreadOp(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/tools/gmail", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "modify_labels", threadId, ...params }),
      });
      const d = (await res.json()) as {
        error?: { message?: string };
        output?: { labelIds?: string[]; isUnread?: boolean };
      };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Failed to update labels.", tone: "error" });
        return;
      }
      const nextLabels = d.output?.labelIds;
      if (nextLabels) {
        setThreads((prev) =>
          prev.map((item) =>
            item.threadId === threadId
              ? { ...item, labelIds: nextLabels, isUnread: nextLabels.includes("UNREAD") }
              : item,
          ),
        );
        setActiveThread((prev) =>
          prev && prev.threadId === threadId
            ? { ...prev, labelIds: nextLabels, isUnread: nextLabels.includes("UNREAD") }
            : prev,
        );
      }
      setStatusMsg({ text: "Updated Gmail thread labels.", tone: "ok" });
    } finally {
      setBusyThreadOp(false);
    }
  };

  const createLabel = async (e: FormEvent) => {
    e.preventDefault();
    if (!newLabelName.trim()) return;
    setStatusMsg(null);
    const res = await fetch("/api/tools/gmail", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create_label", name: newLabelName.trim() }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setStatusMsg({ text: d.error?.message || "Failed to create Gmail label.", tone: "error" });
      return;
    }
    setNewLabelName("");
    setStatusMsg({ text: "Created Gmail label cleanly.", tone: "ok" });
    await loadLabels();
  };

  const openBlankCompose = () => {
    setReplyThreadId(undefined);
    setTo("");
    setSubject("");
    setBody("");
    setComposeOpen(true);
  };

  const openReplyCompose = () => {
    if (!activeThread) return;
    const latest = activeThread.messages[activeThread.messages.length - 1];
    const replyTo = parseEmailFromHeader(latest?.from);
    const subj = latest?.subject || activeThread.messages[0]?.subject || "";
    setTo(replyTo);
    setSubject(/^re:/i.test(subj) ? subj : `Re: ${subj}`);
    setBody("");
    setReplyThreadId(activeThread.threadId);
    setComposeOpen(true);
  };

  const runAiThreadAction = async (action: "ai_summarize" | "ai_draft_reply") => {
    if (!activeThread) return;
    setBusyThreadOp(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/tools/gmail", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, threadId: activeThread.threadId }),
      });
      const d = (await res.json()) as {
        summary?: string;
        draft?: { to: string; subject: string; body: string; threadId: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "AI Gmail request failed.", tone: "error" });
        return;
      }
      if (action === "ai_summarize" && d.summary) {
        setAiSummary(d.summary);
        setCrmSummary(d.summary.replace(/[#*`]/g, "").slice(0, 320));
      } else if (action === "ai_draft_reply" && d.draft) {
        setTo(d.draft.to);
        setSubject(d.draft.subject);
        setBody(d.draft.body);
        setReplyThreadId(d.draft.threadId);
        setComposeOpen(true);
        setStatusMsg({
          text: "AI reply draft opened in Compose (UNSENT — review and save draft or queue send preview).",
          tone: "ok",
        });
      }
    } finally {
      setBusyThreadOp(false);
    }
  };

  const submitEmail = async (mode: "draft" | "send", e: FormEvent) => {
    e.preventDefault();
    setSendingEmail(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/tools/gmail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, to, subject, body, threadId: replyThreadId }),
      });
      const d = (await res.json()) as {
        status?: string;
        approval?: { id: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Email action failed.", tone: "error" });
        return;
      }
      setComposeOpen(false);
      if (d.status === "approval_required") {
        setStatusMsg({
          text: `Send preview queued for explicit approval (ID: ${d.approval?.id}). Confirm in Tasks & Approvals to send.`,
          tone: "ok",
        });
      } else {
        setStatusMsg({ text: "Unsent draft created in Gmail.", tone: "ok" });
      }
    } finally {
      setSendingEmail(false);
    }
  };

  const saveCrmNote = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const res = await fetch("/api/tools/crm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerEmail: crmEmail,
        customerName: crmName || undefined,
        threadId: activeThread?.threadId,
        subject: activeThread?.messages[0]?.subject,
        summary: crmSummary,
        status: crmStatus,
        followUpDueAt: crmDueDate ? new Date(crmDueDate).toISOString() : "",
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setStatusMsg({ text: d.error?.message || "Failed to save CRM interaction.", tone: "error" });
      return;
    }
    setCrmSummary("");
    setStatusMsg({ text: "Saved CRM customer interaction & follow-up record.", tone: "ok" });
    await loadCrm();
  };

  const updateCrmStatus = async (
    id: string,
    status: "open" | "waiting_reply" | "follow_up_due" | "resolved",
  ) => {
    await fetch("/api/tools/crm", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    await loadCrm();
  };

  const deleteCrm = async (id: string) => {
    await fetch(`/api/tools/crm?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await loadCrm();
  };

  const labelNameById = new Map(labels.map((l) => [l.id, l.name]));
  const userLabels = labels.filter((l) => l.type === "user");

  const visibleThreads = threads.filter((t) => {
    if (filterMode === "awaiting") return t.awaitingUserReply;
    if (filterMode === "unread") return Boolean(t.isUnread);
    return true;
  });

  const visibleCrm =
    crmStatusFilter === "all" ? crmList : crmList.filter((c) => c.status === crmStatusFilter);

  return (
    <WorkspaceShell
      title="Gmail Intelligence & CRM"
      subtitle="Email-client inbox, formatted message reader, Compose composer & confirmation-gated sends"
    >
      <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
        {/* Top Mail Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#263629] bg-[#101812] p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Mail size={18} className="text-[#c6f879]" />
              <span className="text-sm font-bold text-white">
                {connected ? accountEmail || "Gmail Connected" : "Gmail Not Connected"}
              </span>
            </div>

            {/* Workspace View Switcher: Mail Client vs CRM Follow-Ups */}
            <div className="inline-flex items-center rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab("mail")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-bold transition ${
                  activeTab === "mail"
                    ? "bg-[#213123] text-[#c6f879]"
                    : "text-[#8ea592] hover:text-white"
                }`}
              >
                <Inbox size={13} /> Mail ({threads.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("crm")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-bold transition ${
                  activeTab === "crm"
                    ? "bg-[#213123] text-[#c6f879]"
                    : "text-[#8ea592] hover:text-white"
                }`}
              >
                <UserCheck size={13} /> CRM &amp; Follow-Ups ({crmList.length})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!connected ? (
              <Link
                href="/workspace/integrations"
                className="rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]"
              >
                Connect Google Account
              </Link>
            ) : (
              <button
                type="button"
                onClick={openBlankCompose}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
              >
                <PenSquare size={14} /> Compose
              </button>
            )}
          </div>
        </div>

        {/* Status Notification Bar */}
        {statusMsg && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-xs ${
              statusMsg.tone === "error"
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
            }`}
          >
            <span>{statusMsg.text}</span>
            <div className="flex items-center gap-2">
              {statusMsg.text.includes("Tasks & Approvals") && (
                <Link
                  href="/workspace/tasks"
                  className="rounded border border-[#c6f879]/50 px-2.5 py-1 text-[11px] font-bold text-[#c6f879] hover:bg-[#1e2d20]"
                >
                  Review in Tasks &amp; Approvals →
                </Link>
              )}
              <button
                type="button"
                onClick={() => setStatusMsg(null)}
                className="rounded p-0.5 text-[#8ea592] hover:text-white"
                aria-label="Dismiss notification"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {activeTab === "mail" ? (
          <div className="space-y-4">
            {/* Search & Gmail Folder/Label Bar */}
            <div className="space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex h-9 flex-1 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3">
                  <Search size={14} className="text-[#788e7c]" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") searchThreads(query);
                    }}
                    placeholder="Search mail (e.g. in:inbox, from:client, is:unread, label:VIP)..."
                    className="w-full bg-transparent text-xs text-white outline-none"
                  />
                </div>
                <select
                  value={filterMode}
                  onChange={(e) =>
                    setFilterMode(e.target.value as "all" | "awaiting" | "unread")
                  }
                  className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-[#dbe9d9]"
                >
                  <option value="all">All ({threads.length})</option>
                  <option value="unread">
                    Unread ({threads.filter((t) => t.isUnread).length})
                  </option>
                  <option value="awaiting">
                    Awaiting Reply ({threads.filter((t) => t.awaitingUserReply).length})
                  </option>
                </select>
                <button
                  type="button"
                  onClick={() => searchThreads(query)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2f4232] bg-[#141f16] px-3 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                >
                  <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
                </button>
              </div>

              {connected && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#223025] pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-mono-label flex items-center gap-1 text-[10px] text-[#8ea592]">
                      <Tag size={11} /> FOLDERS &amp; LABELS:
                    </span>
                    {[
                      { label: "Inbox", q: "in:inbox" },
                      { label: "Unread", q: "is:unread" },
                      { label: "Sent", q: "in:sent" },
                      ...userLabels.slice(0, 8).map((l) => ({
                        label: l.name,
                        q: `label:"${l.name}"`,
                      })),
                    ].map((chip) => (
                      <button
                        key={chip.q}
                        type="button"
                        onClick={() => {
                          setQuery(chip.q);
                          searchThreads(chip.q);
                        }}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                          query === chip.q
                            ? "border-[#c6f879] bg-[#213123] text-[#c6f879]"
                            : "border-[#2c3d2f] bg-[#0c120d] text-[#9eb6a0] hover:border-[#c6f879]"
                        }`}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                  <form onSubmit={createLabel} className="flex items-center gap-1.5">
                    <input
                      value={newLabelName}
                      onChange={(e) => setNewLabelName(e.target.value)}
                      placeholder="New label..."
                      className="h-7 w-28 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-7 items-center gap-1 rounded border border-[#324635] px-2 text-[10px] font-bold text-[#c6f879] hover:border-[#c6f879]"
                    >
                      <Plus size={11} /> Add
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* Split-Pane Email Client: Thread List Left + Reading Pane Right */}
            <div className="grid gap-4 lg:grid-cols-[410px_minmax(0,1fr)]">
              {/* Left Pane: Mail Thread List */}
              <div
                className={`overflow-hidden rounded-xl border border-[#263629] bg-[#101812] ${
                  activeThread ? "hidden lg:block" : "block"
                }`}
              >
                <div className="flex items-center justify-between border-b border-[#223025] bg-[#0c120d] px-4 py-2.5">
                  <span className="font-mono-label text-[10px] font-bold uppercase text-[#8ea592]">
                    Conversations ({visibleThreads.length})
                  </span>
                  <span className="text-[11px] text-[#788e7c]">Click thread to read</span>
                </div>

                <div className="max-h-[650px] divide-y divide-[#223025] overflow-y-auto">
                  {visibleThreads.length === 0 ? (
                    <p className="py-14 text-center text-xs text-[#7c9280]">
                      {connected
                        ? "No matching email threads found."
                        : "Connect Google Account to load your inbox."}
                    </p>
                  ) : (
                    visibleThreads.map((t) => {
                      const selected = activeThread?.threadId === t.threadId;
                      return (
                        <div
                          key={t.threadId}
                          className={`group flex items-start gap-2.5 px-3.5 py-3 transition ${
                            selected
                              ? "border-l-2 border-l-[#c6f879] bg-[#162118]"
                              : "hover:bg-[#131c15]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => openThread(t)}
                            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            <div
                              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-extrabold ${
                                t.isUnread
                                  ? "border-[#c6f879] bg-[#213123] text-[#c6f879]"
                                  : "border-[#2c3d2f] bg-[#141f16] text-[#9eb6a0]"
                              }`}
                            >
                              {getInitials(t.from)}
                            </div>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate text-xs ${
                                    t.isUnread ? "font-extrabold text-[#c6f879]" : "font-bold text-white"
                                  }`}
                                >
                                  {parseSenderName(t.from)}
                                </span>
                                <span className="font-mono-label shrink-0 text-[10px] text-[#788e7c]">
                                  {formatCompactEmailDate(t.date)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`truncate text-xs ${
                                    t.isUnread ? "font-bold text-white" : "font-medium text-[#dbe9d9]"
                                  }`}
                                >
                                  {t.subject}
                                </span>
                                {t.messageCount > 1 && (
                                  <span className="font-mono-label shrink-0 text-[10px] text-[#788e7c]">
                                    ({t.messageCount})
                                  </span>
                                )}
                              </div>
                              <p className="line-clamp-1 text-[11px] text-[#8ea592]">{t.snippet}</p>
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {t.awaitingUserReply && (
                                  <span className="font-mono-label rounded bg-amber-950/60 px-1.5 py-0.5 text-[9px] text-amber-300">
                                    AWAITING REPLY
                                  </span>
                                )}
                                {(t.labelIds ?? [])
                                  .filter(
                                    (id) =>
                                      ![
                                        "INBOX",
                                        "SENT",
                                        "UNREAD",
                                        "IMPORTANT",
                                        "CATEGORY_PERSONAL",
                                        "CATEGORY_UPDATES",
                                      ].includes(id),
                                  )
                                  .slice(0, 2)
                                  .map((id) => (
                                    <span
                                      key={id}
                                      className="font-mono-label rounded bg-[#1b271d] px-1.5 py-0.5 text-[9px] text-[#9eb6a0]"
                                    >
                                      {labelNameById.get(id) ?? id}
                                    </span>
                                  ))}
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            disabled={busyThreadOp}
                            onClick={() => toggleReadState(t.threadId, Boolean(t.isUnread))}
                            title={t.isUnread ? "Mark as read" : "Mark as unread"}
                            className="mt-1 shrink-0 rounded border border-transparent p-1.5 text-[#8ea592] opacity-75 hover:border-[#2c3d2f] hover:text-[#c6f879] group-hover:opacity-100"
                          >
                            {t.isUnread ? <MailOpen size={13} /> : <Mail size={13} />}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Pane: Formatted Email Conversation Reader */}
              <div
                className={`min-h-[540px] flex-col rounded-xl border border-[#263629] bg-[#101812] ${
                  activeThread || loadingThread ? "flex" : "hidden lg:flex"
                }`}
              >
                {loadingThread ? (
                  <div className="flex flex-1 items-center justify-center p-10 text-xs text-[#8ea592]">
                    Loading email conversation...
                  </div>
                ) : !activeThread ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#2c3d2f] bg-[#141f16] text-[#c6f879]">
                      <MailOpen size={22} />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-white">Select an email to read</h3>
                      <p className="max-w-xs text-xs text-[#8ea592]">
                        Click any conversation on the left to read formatted messages, summarize with AI, or draft an approval-gated reply.
                      </p>
                    </div>
                    {connected && (
                      <button
                        type="button"
                        onClick={openBlankCompose}
                        className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3.5 py-2 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
                      >
                        <PenSquare size={13} /> Compose New Email
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col">
                    {/* Reader Top Header */}
                    <div className="space-y-3 border-b border-[#223025] p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => setActiveThread(null)}
                            className="mt-0.5 rounded-lg border border-[#2c3d2f] p-1.5 text-[#dbe9d9] hover:border-[#c6f879] lg:hidden"
                            title="Back to list"
                          >
                            <ArrowLeft size={14} />
                          </button>
                          <div>
                            <h2 className="text-base font-extrabold text-white sm:text-lg">
                              {activeThread.messages[0]?.subject || "(No Subject)"}
                            </h2>
                            <div className="font-mono-label mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[#8ea592]">
                              <span>
                                {activeThread.messages.length} message
                                {activeThread.messages.length === 1 ? "" : "s"}
                              </span>
                              <span>·</span>
                              <span className={activeThread.isUnread ? "text-[#c6f879]" : ""}>
                                {activeThread.isUnread ? "UNREAD" : "READ"}
                              </span>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1 text-[#788e7c]">
                                <ShieldAlert size={11} /> Untrusted external data quarantined
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={openReplyCompose}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                          >
                            <CornerUpLeft size={12} /> Reply
                          </button>
                          <button
                            type="button"
                            disabled={busyThreadOp}
                            onClick={() => runAiThreadAction("ai_draft_reply")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#324635] bg-[#141f16] px-2.5 py-1.5 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
                          >
                            <Sparkles size={12} /> AI Draft
                          </button>
                          <button
                            type="button"
                            disabled={busyThreadOp}
                            onClick={() => runAiThreadAction("ai_summarize")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#324635] px-2.5 py-1.5 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                          >
                            <Sparkles size={12} /> Summarize
                          </button>
                          <button
                            type="button"
                            disabled={busyThreadOp}
                            onClick={() =>
                              toggleReadState(activeThread.threadId, Boolean(activeThread.isUnread))
                            }
                            className="rounded-lg border border-[#2c3d2f] px-2.5 py-1.5 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                          >
                            {activeThread.isUnread ? "Mark Read" : "Mark Unread"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveTab("crm")}
                            className="rounded-lg border border-[#2c3d2f] px-2.5 py-1.5 text-xs font-bold text-[#9eb6a0] hover:border-[#c6f879]"
                          >
                            Log CRM
                          </button>
                        </div>
                      </div>

                      {/* Labels Assignment Row */}
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-mono-label text-[10px] text-[#8ea592]">LABELS:</span>
                        {(activeThread.labelIds ?? []).map((lid) => (
                          <span
                            key={lid}
                            className="inline-flex items-center gap-1 rounded border border-[#2c3d2f] bg-[#141f16] px-2 py-0.5 text-[10px] text-[#cfe0cf]"
                          >
                            {labelNameById.get(lid) ?? lid}
                            {lid !== "SENT" && lid !== "DRAFT" && (
                              <button
                                type="button"
                                onClick={() =>
                                  modifyLabels(activeThread.threadId, { removeLabelIds: [lid] })
                                }
                                title="Remove label"
                              >
                                <X size={10} />
                              </button>
                            )}
                          </span>
                        ))}
                        {userLabels.length > 0 && (
                          <div className="inline-flex items-center gap-1">
                            <select
                              value={selectedLabelToAdd}
                              onChange={(e) => setSelectedLabelToAdd(e.target.value)}
                              className="h-6 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-1.5 text-[10px] text-white"
                            >
                              <option value="">+ Add label...</option>
                              {userLabels.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.name}
                                </option>
                              ))}
                            </select>
                            {selectedLabelToAdd && (
                              <button
                                type="button"
                                disabled={busyThreadOp}
                                onClick={() => {
                                  modifyLabels(activeThread.threadId, {
                                    addLabelIds: [selectedLabelToAdd],
                                  });
                                  setSelectedLabelToAdd("");
                                }}
                                className="h-6 rounded border border-[#324635] px-2 text-[10px] font-bold text-[#c6f879]"
                              >
                                Apply
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* AI Thread Summary Banner */}
                    {aiSummary && (
                      <div className="mx-5 mt-4 rounded-xl border border-[#324635] bg-[#0c120d] p-4">
                        <div className="font-mono-label mb-1.5 flex items-center justify-between text-[10px] text-[#c6f879]">
                          <span className="flex items-center gap-1.5">
                            <Sparkles size={11} /> AI THREAD SUMMARY
                          </span>
                          <button type="button" onClick={() => setAiSummary(null)}>
                            <X size={12} />
                          </button>
                        </div>
                        <MarkdownRenderer content={aiSummary} />
                      </div>
                    )}

                    {/* Formatted Email Messages Stream */}
                    <div className="flex-1 space-y-3 overflow-y-auto p-5">
                      {activeThread.messages.map((msg) => {
                        const isCollapsed = collapsedMsgIds.has(msg.messageId);
                        return (
                          <div
                            key={msg.messageId}
                            className="overflow-hidden rounded-xl border border-[#263629] bg-[#0c120d]"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedMsgIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(msg.messageId)) next.delete(msg.messageId);
                                  else next.add(msg.messageId);
                                  return next;
                                })
                              }
                              className="flex w-full items-center justify-between gap-3 border-b border-[#223025] bg-[#101812] px-4 py-3 text-left"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#2c3d2f] bg-[#162118] text-xs font-extrabold text-[#c6f879]">
                                  {getInitials(msg.from)}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-baseline gap-1.5">
                                    <strong className="text-xs text-white">
                                      {parseSenderName(msg.from)}
                                    </strong>
                                    <span className="truncate text-[11px] text-[#788e7c]">
                                      &lt;{parseEmailFromHeader(msg.from) || msg.from}&gt;
                                    </span>
                                  </div>
                                  <div className="truncate text-[11px] text-[#8ea592]">
                                    To: {msg.to || accountEmail || "me"}
                                  </div>
                                </div>
                              </div>
                              <div className="font-mono-label flex shrink-0 items-center gap-2 text-[10px] text-[#8ea592]">
                                <span>{formatCompactEmailDate(msg.date)}</span>
                                {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                              </div>
                            </button>

                            {!isCollapsed && (
                              <div className="p-4">
                                <EmailBodyViewer bodyText={msg.bodyText} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Bottom Quick Reply Action Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#223025] bg-[#0c120d] px-5 py-3">
                      <span className="text-xs text-[#8ea592]">
                        External sends always create an approval preview first.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={openReplyCompose}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3.5 py-1.5 text-xs font-bold text-white hover:border-[#c6f879]"
                        >
                          <CornerUpLeft size={12} /> Reply to Sender
                        </button>
                        <button
                          type="button"
                          disabled={busyThreadOp}
                          onClick={() => runAiThreadAction("ai_draft_reply")}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-3.5 py-1.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                        >
                          <Sparkles size={12} /> Draft AI Reply
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* CRM Customer Follow-Ups Tab */
          <div className="grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
            <form
              onSubmit={saveCrmNote}
              className="h-fit space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5"
            >
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <UserCheck size={16} className="text-[#c6f879]" /> Log Customer Interaction
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="email"
                  required
                  value={crmEmail}
                  onChange={(e) => setCrmEmail(e.target.value)}
                  placeholder="Customer email"
                  className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
                <input
                  value={crmName}
                  onChange={(e) => setCrmName(e.target.value)}
                  placeholder="Customer name (optional)"
                  className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
              </div>
              <textarea
                required
                rows={4}
                value={crmSummary}
                onChange={(e) => setCrmSummary(e.target.value)}
                placeholder="Interaction summary / follow-up commitment..."
                className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  value={crmStatus}
                  onChange={(e) =>
                    setCrmStatus(
                      e.target.value as "open" | "waiting_reply" | "follow_up_due" | "resolved",
                    )
                  }
                  className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                >
                  <option value="follow_up_due">Follow-up Due</option>
                  <option value="waiting_reply">Waiting Reply</option>
                  <option value="open">Open</option>
                  <option value="resolved">Resolved</option>
                </select>
                <input
                  type="date"
                  value={crmDueDate}
                  onChange={(e) => setCrmDueDate(e.target.value)}
                  className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-[#c6f879] py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
              >
                Save Customer Interaction
              </button>
            </form>

            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">
                  Tracked Customer Follow-Ups ({visibleCrm.length})
                </h2>
                <select
                  value={crmStatusFilter}
                  onChange={(e) => setCrmStatusFilter(e.target.value)}
                  className="h-8 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-[#dbe9d9]"
                >
                  <option value="all">All ({crmList.length})</option>
                  <option value="follow_up_due">Follow-up Due</option>
                  <option value="waiting_reply">Waiting Reply</option>
                  <option value="open">Open</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>

              <div className="max-h-[480px] divide-y divide-[#223025] overflow-y-auto pr-1">
                {visibleCrm.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#7c9280]">
                    No CRM customer follow-ups recorded yet.
                  </p>
                ) : (
                  visibleCrm.map((item) => (
                    <div key={item.id} className="space-y-1.5 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="truncate text-white">
                          {item.customerName
                            ? `${item.customerName} (${item.customerEmail})`
                            : item.customerEmail}
                        </strong>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={item.status}
                            onChange={(e) =>
                              updateCrmStatus(
                                item.id,
                                e.target.value as
                                  | "open"
                                  | "waiting_reply"
                                  | "follow_up_due"
                                  | "resolved",
                              )
                            }
                            className="rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 py-0.5 text-[10px] text-[#c6f879]"
                          >
                            <option value="open">open</option>
                            <option value="waiting_reply">waiting_reply</option>
                            <option value="follow_up_due">follow_up_due</option>
                            <option value="resolved">resolved</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => deleteCrm(item.id)}
                            className="text-[#788e7c] hover:text-rose-300"
                            title="Delete CRM record"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                      {item.subject && (
                        <div className="font-mono-label truncate text-[10px] text-[#8ea592]">
                          Re: {item.subject} {item.threadId ? `(${item.threadId})` : ""}
                        </div>
                      )}
                      <p className="text-[#cfe0cf]">{item.summary}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Gmail-Style Compose / Reply Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
          onClick={() => setComposeOpen(false)}
        >
          <form
            onSubmit={(e) => submitEmail("send", e)}
            onClick={(e) => e.stopPropagation()}
            className={`flex w-full flex-col overflow-hidden rounded-t-2xl border border-[#2c3d2f] bg-[#101812] shadow-2xl sm:rounded-2xl ${
              composeExpanded ? "max-w-4xl" : "max-w-xl"
            }`}
          >
            {/* Compose Header */}
            <div className="flex items-center justify-between border-b border-[#223025] bg-[#141f16] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <PenSquare size={15} className="text-[#c6f879]" />
                <span className="text-sm font-extrabold text-white">
                  {replyThreadId ? "Reply in Thread" : "New Message"}
                </span>
                {replyThreadId && (
                  <button
                    type="button"
                    onClick={() => setReplyThreadId(undefined)}
                    className="font-mono-label inline-flex items-center gap-1 rounded bg-[#213123] px-2 py-0.5 text-[10px] text-[#c6f879]"
                    title="Detach from thread"
                  >
                    Threaded <X size={10} />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setComposeExpanded((v) => !v)}
                  className="rounded-lg p-1.5 text-[#8ea592] hover:bg-[#1e2d20] hover:text-white"
                  title={composeExpanded ? "Default width" : "Expand composer"}
                >
                  {composeExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  className="rounded-lg p-1.5 text-[#8ea592] hover:bg-[#1e2d20] hover:text-white"
                  aria-label="Close composer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Structured Gmail Header Fields */}
            <div className="divide-y divide-[#223025] border-b border-[#223025] bg-[#0a0f0b]">
              <div className="flex items-center gap-3 px-5 py-2.5">
                <span className="w-14 shrink-0 text-xs font-semibold text-[#8ea592]">From</span>
                <span className="truncate text-xs text-[#dbe9d9]">
                  {accountEmail || "Connected Google Account"}
                </span>
              </div>
              <div className="flex items-center gap-3 px-5 py-1.5">
                <label className="w-14 shrink-0 text-xs font-semibold text-[#8ea592]">To</label>
                <input
                  type="email"
                  required
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="recipient@company.com"
                  className="h-8 w-full bg-transparent text-xs text-white outline-none"
                />
              </div>
              <div className="flex items-center gap-3 px-5 py-1.5">
                <label className="w-14 shrink-0 text-xs font-semibold text-[#8ea592]">Subject</label>
                <input
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Email subject line"
                  className="h-8 w-full bg-transparent text-xs text-white outline-none"
                />
              </div>
            </div>

            {/* Message Body Area */}
            <div className="p-5">
              <textarea
                required
                rows={composeExpanded ? 14 : 9}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write your message here..."
                className="w-full resize-y rounded-lg border border-[#2c3d2f] bg-[#0c120d] p-3.5 text-[13px] leading-relaxed text-white outline-none focus:border-[#c6f879]"
              />
              <div className="mt-2 flex items-center justify-between text-[11px] text-[#788e7c]">
                <span className="flex items-center gap-1">
                  <ShieldAlert size={11} className="text-[#c6f879]" /> Sending queues an approval preview in Tasks &amp; Approvals.
                </span>
                <span className="font-mono-label">{body.length} chars</span>
              </div>
            </div>

            {/* Footer Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#223025] bg-[#141f16] px-5 py-3">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="rounded-lg border border-[#2c3d2f] px-3.5 py-2 text-xs font-bold text-[#8ea592] hover:text-white"
              >
                Discard
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={sendingEmail || !to.trim() || !subject.trim() || !body.trim()}
                  onClick={(e) => submitEmail("draft", e)}
                  className="rounded-lg border border-[#324635] bg-[#101812] px-4 py-2 text-xs font-bold text-[#e4efe2] hover:border-[#c6f879] disabled:opacity-50"
                >
                  Save Unsent Draft
                </button>
                <button
                  type="submit"
                  disabled={sendingEmail}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#c6f879] px-5 py-2 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6] disabled:opacity-50"
                >
                  <Send size={13} /> {sendingEmail ? "Queueing..." : "Queue Send Preview"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </WorkspaceShell>
  );
}
