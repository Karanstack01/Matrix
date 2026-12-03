"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Mail,
  MailOpen,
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

export default function GmailWorkspacePage() {
  const [connected, setConnected] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [query, setQuery] = useState("in:inbox");
  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [filterMode, setFilterMode] = useState<"all" | "awaiting" | "unread">("all");
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone?: "ok" | "error" } | null>(null);

  const [activeThread, setActiveThread] = useState<ThreadDetail | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [busyThreadOp, setBusyThreadOp] = useState(false);
  const [newLabelName, setNewLabelName] = useState("");
  const [selectedLabelToAdd, setSelectedLabelToAdd] = useState("");

  // Compose & Draft state
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [replyThreadId, setReplyThreadId] = useState<string | undefined>(undefined);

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
    [loadLabels]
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
      // Pre-fill CRM helper cleanly from thread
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
            ? {
                ...item,
                isUnread: !markRead,
                labelIds: d.output?.labelIds ?? item.labelIds,
              }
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
        setStatusMsg({
          text: "AI reply draft populated in Compose (UNSENT — review and save draft or queue approval).",
          tone: "ok",
        });
      }
    } finally {
      setBusyThreadOp(false);
    }
  };

  const submitEmail = async (mode: "draft" | "send", e: FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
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
    if (d.status === "approval_required") {
      setStatusMsg({
        text: `Send preview queued for explicit approval (ID: ${d.approval?.id}). Confirm in Tasks & Approvals to send.`,
        tone: "ok",
      });
    } else {
      setStatusMsg({ text: "Unsent draft created in Gmail.", tone: "ok" });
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
    crmStatusFilter === "all"
      ? crmList
      : crmList.filter((c) => c.status === crmStatusFilter);

  return (
    <WorkspaceShell
      title="Gmail Intelligence & CRM"
      subtitle="Thread search, AI summaries, label & read/unread management, CRM follow-ups & confirmation-gated replies"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
          <div className="flex items-center gap-3">
            <Mail size={20} className="text-[#c6f879]" />
            <div>
              <div className="text-sm font-bold text-white">
                {connected ? `Connected: ${accountEmail || "Gmail"}` : "Gmail Not Connected"}
              </div>
              <div className="text-xs text-[#8ea592]">
                {connected
                  ? "Email bodies are quarantined as untrusted data. Label & read/unread edits require gmail.modify; external sends always require confirmation."
                  : "Connect Google OAuth under Integrations to analyze live Gmail threads."}
              </div>
            </div>
          </div>
          {!connected && (
            <Link
              href="/workspace/integrations"
              className="rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]"
            >
              Connect Google Account
            </Link>
          )}
        </div>

        {statusMsg && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs ${
              statusMsg.tone === "error"
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          {/* Left Column: Inbox Search, Labels, Thread List & Selected Thread Conversation */}
          <div className="space-y-5">
            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-1 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 py-2">
                  <Search size={14} className="text-[#788e7c]" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") searchThreads(query);
                    }}
                    placeholder="Gmail query (e.g. in:inbox, is:unread, label:VIP, invoice)..."
                    className="w-full bg-transparent text-xs text-white outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => searchThreads(query)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4232] px-3 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                >
                  <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Search
                </button>
                <select
                  value={filterMode}
                  onChange={(e) =>
                    setFilterMode(e.target.value as "all" | "awaiting" | "unread")
                  }
                  className="rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 py-2 text-xs text-[#dbe9d9]"
                >
                  <option value="all">All ({threads.length})</option>
                  <option value="unread">
                    Unread ({threads.filter((t) => t.isUnread).length})
                  </option>
                  <option value="awaiting">
                    Awaiting Reply ({threads.filter((t) => t.awaitingUserReply).length})
                  </option>
                </select>
              </div>

              {/* Label Filter Chips & Quick Label Creator */}
              {connected && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223025] pb-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="font-mono-label flex items-center gap-1 text-[#8ea592]">
                      <Tag size={11} /> LABELS:
                    </span>
                    {[
                      { label: "Inbox", q: "in:inbox" },
                      { label: "Unread", q: "is:unread" },
                      { label: "Sent", q: "in:sent" },
                      ...userLabels.slice(0, 6).map((l) => ({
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
                        className={`rounded border px-2 py-0.5 font-semibold transition ${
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

              <div className="max-h-[340px] divide-y divide-[#223025] overflow-y-auto pr-1">
                {visibleThreads.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[#7c9280]">
                    {connected ? "No matching threads found." : "Connect Google Account to search inbox threads."}
                  </p>
                ) : (
                  visibleThreads.map((t) => {
                    const selected = activeThread?.threadId === t.threadId;
                    return (
                      <div
                        key={t.threadId}
                        className={`rounded-lg px-2 py-3 transition ${
                          selected ? "bg-[#162118]" : "hover:bg-[#131c15]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openThread(t)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              {t.isUnread && (
                                <span
                                  className="inline-block h-2 w-2 rounded-full bg-[#c6f879]"
                                  title="Unread"
                                />
                              )}
                              <strong
                                className={`text-xs ${
                                  t.isUnread ? "text-[#c6f879]" : "text-white"
                                }`}
                              >
                                {t.subject}
                              </strong>
                              <span className="font-mono-label text-[9px] text-[#7c9280]">
                                ({t.messageCount})
                              </span>
                              {t.awaitingUserReply && (
                                <span className="font-mono-label rounded bg-amber-950 px-1.5 py-0.5 text-[9px] text-amber-300">
                                  AWAITING REPLY
                                </span>
                              )}
                              {(t.labelIds ?? [])
                                .filter((id) => !["INBOX", "SENT", "UNREAD", "IMPORTANT", "CATEGORY_PERSONAL", "CATEGORY_UPDATES"].includes(id))
                                .slice(0, 3)
                                .map((id) => (
                                  <span
                                    key={id}
                                    className="font-mono-label rounded bg-[#1b271d] px-1.5 py-0.5 text-[9px] text-[#9eb6a0]"
                                  >
                                    {labelNameById.get(id) ?? id}
                                  </span>
                                ))}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#8ea592]">
                              {t.from} · {t.date}
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs text-[#b2c5b3]">
                              {t.snippet}
                            </p>
                          </button>

                          <button
                            type="button"
                            disabled={busyThreadOp}
                            onClick={() => toggleReadState(t.threadId, Boolean(t.isUnread))}
                            title={t.isUnread ? "Mark as read" : "Mark as unread"}
                            className="shrink-0 rounded border border-[#2c3d2f] p-1.5 text-[#9eb6a0] hover:border-[#c6f879] hover:text-[#c6f879]"
                          >
                            {t.isUnread ? <MailOpen size={13} /> : <Mail size={13} />}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Selected Full Conversation Reader, Label Manager & AI Summary */}
            {(loadingThread || activeThread) && (
              <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
                {loadingThread || !activeThread ? (
                  <p className="text-xs text-[#8ea592]">Loading full conversation...</p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223025] pb-3">
                      <div>
                        <div className="text-sm font-bold text-white">
                          {activeThread.messages[0]?.subject || "(Conversation Thread)"}
                        </div>
                        <div className="font-mono-label mt-0.5 text-[10px] text-[#8ea592]">
                          Thread ID: {activeThread.threadId} · {activeThread.messages.length} msg(s) ·{" "}
                          {activeThread.isUnread ? "UNREAD" : "READ"}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyThreadOp}
                          onClick={() => runAiThreadAction("ai_summarize")}
                          className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141f16] px-2.5 py-1.5 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
                        >
                          <Sparkles size={12} /> Summarize (AI)
                        </button>
                        <button
                          type="button"
                          disabled={busyThreadOp}
                          onClick={() => runAiThreadAction("ai_draft_reply")}
                          className="inline-flex items-center gap-1 rounded-md bg-[#c6f879] px-2.5 py-1.5 text-xs font-extrabold text-[#0b140a]"
                        >
                          <Sparkles size={12} /> Draft AI Reply
                        </button>
                        <button
                          type="button"
                          disabled={busyThreadOp}
                          onClick={() =>
                            toggleReadState(activeThread.threadId, Boolean(activeThread.isUnread))
                          }
                          className="rounded-md border border-[#324635] px-2.5 py-1.5 text-xs font-bold text-[#dbe9d9]"
                        >
                          {activeThread.isUnread ? "Mark Read" : "Mark Unread"}
                        </button>
                      </div>
                    </div>

                    {/* Thread Label Assignment */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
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
                            className="h-7 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-[11px] text-white"
                          >
                            <option value="">Apply label...</option>
                            {userLabels.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!selectedLabelToAdd || busyThreadOp}
                            onClick={() => {
                              if (selectedLabelToAdd) {
                                modifyLabels(activeThread.threadId, {
                                  addLabelIds: [selectedLabelToAdd],
                                });
                                setSelectedLabelToAdd("");
                              }
                            }}
                            className="h-7 rounded border border-[#324635] px-2 text-[10px] font-bold text-[#c6f879] disabled:opacity-40"
                          >
                            Apply
                          </button>
                        </div>
                      )}
                    </div>

                    {aiSummary && (
                      <div className="rounded-lg border border-[#324635] bg-[#0c120d] p-4">
                        <div className="font-mono-label mb-2 flex items-center gap-1.5 text-[10px] text-[#c6f879]">
                          <Sparkles size={11} /> AI THREAD SUMMARY
                        </div>
                        <MarkdownRenderer content={aiSummary} />
                      </div>
                    )}

                    <div className="max-h-[340px] space-y-3 overflow-y-auto pr-1">
                      {activeThread.messages.map((msg) => (
                        <div
                          key={msg.messageId}
                          className="rounded-lg border border-[#223025] bg-[#0c120d] p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9eb6a0]">
                            <strong className="text-white">{msg.from}</strong>
                            <span>{msg.date}</span>
                          </div>
                          <div className="mt-2 whitespace-pre-wrap leading-relaxed text-[#cfe0cf]">
                            {msg.bodyText}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Right Column: Compose / Approval-Gated Send + CRM Follow-Up History */}
          <div className="space-y-5">
            <form
              onSubmit={(e) => submitEmail("send", e)}
              className="space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ShieldAlert size={15} className="text-[#c6f879]" /> Compose / Approval-Gated Send
                </div>
                {replyThreadId && (
                  <button
                    type="button"
                    onClick={() => setReplyThreadId(undefined)}
                    className="font-mono-label inline-flex items-center gap-1 rounded bg-[#1b271d] px-2 py-0.5 text-[9px] text-[#c6f879]"
                  >
                    Replying in-thread <X size={10} />
                  </button>
                )}
              </div>
              <input
                type="email"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="Recipient email"
                className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
              />
              <input
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
              />
              <textarea
                required
                rows={5}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Message body..."
                className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={(e) => submitEmail("draft", e)}
                  className="rounded-lg border border-[#324635] bg-[#141f16] py-2.5 text-xs font-bold text-[#e4efe2] hover:border-[#c6f879]"
                >
                  Save Unsent Draft
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#c6f879] py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                >
                  <Send size={13} /> Queue Send Preview
                </button>
              </div>
            </form>

            {/* CRM Customer Interactions & Follow-up Tracker */}
            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                  <UserCheck size={15} className="text-[#c6f879]" /> Customer CRM &amp; Follow-Ups
                </h2>
                <select
                  value={crmStatusFilter}
                  onChange={(e) => setCrmStatusFilter(e.target.value)}
                  className="rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 py-1 text-[11px] text-[#dbe9d9]"
                >
                  <option value="all">All ({crmList.length})</option>
                  <option value="follow_up_due">Follow-up Due</option>
                  <option value="waiting_reply">Waiting Reply</option>
                  <option value="open">Open</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>

              <form onSubmit={saveCrmNote} className="space-y-2 rounded-lg border border-[#223025] bg-[#0c120d] p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="email"
                    required
                    value={crmEmail}
                    onChange={(e) => setCrmEmail(e.target.value)}
                    placeholder="Customer email"
                    className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                  />
                  <input
                    value={crmName}
                    onChange={(e) => setCrmName(e.target.value)}
                    placeholder="Customer name (optional)"
                    className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                  />
                </div>
                <textarea
                  required
                  rows={2}
                  value={crmSummary}
                  onChange={(e) => setCrmSummary(e.target.value)}
                  placeholder="Interaction summary / follow-up commitment..."
                  className="w-full rounded border border-[#2c3d2f] bg-[#0a0f0b] p-2 text-xs text-white"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    value={crmStatus}
                    onChange={(e) =>
                      setCrmStatus(
                        e.target.value as "open" | "waiting_reply" | "follow_up_due" | "resolved",
                      )
                    }
                    className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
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
                    className="h-8 rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-md border border-[#324635] bg-[#141f16] py-1.5 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
                >
                  Save Customer Interaction
                </button>
              </form>

              <div className="max-h-[260px] divide-y divide-[#223025] overflow-y-auto pr-1">
                {visibleCrm.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#7c9280]">
                    No CRM customer follow-ups recorded yet.
                  </p>
                ) : (
                  visibleCrm.map((item) => (
                    <div key={item.id} className="space-y-1.5 py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="truncate text-white">
                          {item.customerName ? `${item.customerName} (${item.customerEmail})` : item.customerEmail}
                        </strong>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={item.status}
                            onChange={(e) =>
                              updateCrmStatus(
                                item.id,
                                e.target.value as "open" | "waiting_reply" | "follow_up_due" | "resolved",
                              )
                            }
                            className="rounded border border-[#2c3d2f] bg-[#0a0f0b] px-1.5 py-0.5 text-[10px] text-[#c6f879]"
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
                            <Trash2 size={12} />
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
        </div>
      </div>
    </WorkspaceShell>
  );
}
