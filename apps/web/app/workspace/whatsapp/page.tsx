"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  Archive,
  BellOff,
  BookOpen,
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  Cpu,
  FileText,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  Paperclip,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface WaWebPolicy {
  dmPolicy: "off" | "self_only" | "prefix_command" | "allowlist" | "all_dms";
  groupPolicy: "off" | "prefix_command" | "allowlist";
  replyMode: "draft_approval" | "auto_reply";
  allowSelfChatCommands: boolean;
  commandPrefix: string;
  allowlistNumbers: string[];
  autoReconnect: boolean;
}

interface WaWebSessionStatus {
  status: string;
  socketActive: boolean;
  hasSavedAuth: boolean;
  phoneJid?: string | null;
  phoneLid?: string | null;
  phoneNumber?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  qrDataUrl?: string | null;
  qrText?: string | null;
  pairingCode?: string | null;
  lastError?: string | null;
  lastConnectedAt?: string | null;
  lastSyncedAt?: string | null;
  welcomeSentAt?: string | null;
  stats: {
    chats: number;
    unreadMessages: number;
    syncedMessages: number;
  };
  policy: WaWebPolicy;
}

interface WaChatItem {
  id: string;
  jid: string;
  name?: string | null;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
  isGroup: boolean;
  unreadCount: number;
  isPinned: boolean;
  isArchived: boolean;
  isMuted: boolean;
  participantCount?: number | null;
  lastMessageText?: string | null;
  lastDirection?: string | null;
  lastMessageAt?: string | null;
}

interface WaMessageItem {
  id: string;
  chatJid: string;
  waMessageId: string;
  senderJid?: string | null;
  senderName?: string | null;
  fromMe: boolean;
  direction: string;
  messageType: string;
  bodyText: string;
  quotedBodyText?: string | null;
  status: string;
  aiHandled: boolean;
  timestamp: string;
}

interface PendingWaApproval {
  id: string;
  toolName: string;
  previewTitle: string;
  previewSummary: string;
  createdAt: string;
}

interface WaSummaryResult {
  chatJid: string;
  chatName: string;
  messageCount: number;
  summary: string;
  keyDecisions: string[];
  unresolvedQuestions: string[];
  extractedCommitments: Array<{
    title: string;
    dueText?: string;
    owner: "self" | "counterparty";
  }>;
  proposedTaskIds: string[];
}

interface WorkspaceFileOption {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

const AVATAR_PALETTE = [
  "#00a884",
  "#0284c7",
  "#7c3aed",
  "#db2777",
  "#d97706",
  "#059669",
  "#4f46e5",
];

function getAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length] ?? "#00a884";
}

function formatChatDisplayName(
  chat: Pick<WaChatItem, "jid" | "name" | "phoneNumber" | "isGroup" | "participantCount">,
  session?: WaWebSessionStatus | null,
): { title: string; subtitle: string; isSelfChat: boolean } {
  const bareId = chat.jid.split("@")[0] ?? "";
  const isLid = chat.jid.endsWith("@lid");
  const isSelfChat = Boolean(
    session &&
      ((session.phoneJid && chat.jid === session.phoneJid) ||
        (session.phoneLid && chat.jid === session.phoneLid) ||
        (session.phoneNumber && chat.phoneNumber === session.phoneNumber)),
  );

  const validPhone =
    chat.phoneNumber && (!isLid || chat.phoneNumber !== bareId)
      ? chat.phoneNumber
      : !isLid && !chat.isGroup && /^\d{7,15}$/.test(bareId)
        ? bareId
        : null;

  const rawName = chat.name?.trim();
  const nameLooksLikeFakeLid = Boolean(
    isLid && rawName && (rawName === `+${bareId}` || rawName === chat.jid),
  );

  const cleanName = !nameLooksLikeFakeLid ? rawName : undefined;
  const title = isSelfChat
    ? `${cleanName || session?.displayName || "You"} (You)`
    : cleanName ||
      (validPhone ? `+${validPhone}` : chat.isGroup ? "WhatsApp Group" : "WhatsApp Contact");

  const subtitle = isSelfChat
    ? "Message yourself · MATRIX AI Self-Chat"
    : validPhone
      ? `+${validPhone}`
      : chat.isGroup
        ? chat.participantCount
          ? `${chat.participantCount} participants`
          : "Group chat"
        : isLid
          ? "WhatsApp Contact"
          : chat.jid;

  return { title, subtitle, isSelfChat };
}

function getInitials(label: string): string {
  const clean = label.replace(/[^a-zA-Z0-9\s]/g, " ").trim();
  if (!clean) return "WA";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function formatChatTimestamp(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function WhatsAppAvatar({
  avatarUrl,
  label,
  seed,
  isGroup,
  isSelfChat,
  size = "md",
}: {
  avatarUrl?: string | null;
  label: string;
  seed: string;
  isGroup?: boolean;
  isSelfChat?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const dimClass =
    size === "sm"
      ? "h-8 w-8 text-[11px]"
      : size === "lg"
        ? "h-11 w-11 text-sm"
        : "h-11 w-11 text-xs";

  if (avatarUrl && !imgFailed) {
    return (
      <img
        src={avatarUrl}
        alt={label}
        onError={() => setImgFailed(true)}
        className={`${dimClass} shrink-0 rounded-full object-cover shadow-sm`}
      />
    );
  }

  return (
    <div
      className={`${dimClass} flex shrink-0 items-center justify-center rounded-full font-bold text-white shadow-sm`}
      style={{ backgroundColor: isSelfChat ? "#00a884" : getAvatarColor(seed) }}
    >
      {isGroup ? (
        <Users size={size === "sm" ? 14 : 18} />
      ) : isSelfChat ? (
        <Sparkles size={size === "sm" ? 13 : 17} />
      ) : (
        getInitials(label)
      )}
    </div>
  );
}

function MessageTickIcon({ status }: { status?: string }) {
  if (status === "read") {
    return <CheckCheck size={14} className="wa-tick-read shrink-0" />;
  }
  if (status === "delivered") {
    return (
      <CheckCheck
        size={14}
        className="shrink-0"
        style={{ color: "var(--wa-bubble-meta)" }}
      />
    );
  }
  return (
    <Check
      size={14}
      className="shrink-0"
      style={{ color: "var(--wa-bubble-meta)" }}
    />
  );
}

export default function WhatsAppWebWorkspacePage() {
  const [session, setSession] = useState<WaWebSessionStatus | null>(null);
  const [chats, setChats] = useState<WaChatItem[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingWaApproval[]>([]);
  const [selectedJid, setSelectedJid] = useState<string>("");
  const [selectedChat, setSelectedChat] = useState<WaChatItem | null>(null);
  const [messages, setMessages] = useState<WaMessageItem[]>([]);
  const [filter, setFilter] = useState<"all" | "unread" | "groups" | "archived">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [composerText, setComposerText] = useState("");
  const [pairingPhone, setPairingPhone] = useState("");
  const [newChatTarget, setNewChatTarget] = useState("");
  const [showNewChatInput, setShowNewChatInput] = useState(false);
  const [showPolicyPanel, setShowPolicyPanel] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    tone: "ok" | "error";
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);
  const [replyTarget, setReplyTarget] = useState<WaMessageItem | null>(null);
  const [summaryData, setSummaryData] = useState<WaSummaryResult | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [showFilePicker, setShowFilePicker] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileOption[]>([]);
  const [selectedFileId, setSelectedFileId] = useState("");
  const [fileCaption, setFileCaption] = useState("");
  const [sendingFile, setSendingFile] = useState(false);

  const [dmPolicy, setDmPolicy] = useState<WaWebPolicy["dmPolicy"]>("self_only");
  const [groupPolicy, setGroupPolicy] = useState<WaWebPolicy["groupPolicy"]>("off");
  const [replyMode, setReplyMode] = useState<WaWebPolicy["replyMode"]>("draft_approval");
  const [allowSelfChat, setAllowSelfChat] = useState(true);
  const [commandPrefix, setCommandPrefix] = useState("/matrix");
  const [allowlistText, setAllowlistText] = useState("");
  const [autoReconnect, setAutoReconnect] = useState(true);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedJidRef = useRef(selectedJid);
  selectedJidRef.current = selectedJid;
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const threadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingChatsRef = useRef(false);

  const isConnected = session?.status === "connected" && session.socketActive;
  const isReconnecting =
    !isConnected && session?.status === "reconnecting" && Boolean(session?.hasSavedAuth);
  const showWorkspaceShell = isConnected || (isReconnecting && chats.length > 0);

  const loadSessionAndChats = useCallback(async () => {
    if (loadingChatsRef.current) return;
    loadingChatsRef.current = true;
    try {
      const sRes = await fetch("/api/whatsapp/web/session", { cache: "no-store" });
      if (!sRes.ok) return;
      const sData = (await sRes.json()) as WaWebSessionStatus;
      setSession(sData);
      setDmPolicy(sData.policy.dmPolicy);
      setGroupPolicy(sData.policy.groupPolicy);
      setReplyMode(sData.policy.replyMode);
      setAllowSelfChat(sData.policy.allowSelfChatCommands);
      setCommandPrefix(sData.policy.commandPrefix);
      setAllowlistText(sData.policy.allowlistNumbers.join(", "));
      setAutoReconnect(sData.policy.autoReconnect);

      const active = sData.status === "connected" && sData.socketActive;
      const reconnectingSaved = sData.status === "reconnecting" && sData.hasSavedAuth;

      if (!active && !reconnectingSaved) {
        // Security & UX rule: when logged out / disconnected, no chat stays open
        setChats([]);
        setSelectedJid("");
        setSelectedChat(null);
        setMessages([]);
        setPendingApprovals([]);
        return;
      }

      if (!active && reconnectingSaved) {
        // Keep previously rendered workspace stable while socket finishes reconnecting in background
        return;
      }

      const params = new URLSearchParams({ filter });
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      const cRes = await fetch(`/api/whatsapp/web/chats?${params.toString()}`, {
        cache: "no-store",
      });
      if (cRes.ok) {
        const cData = (await cRes.json()) as {
          chats?: WaChatItem[];
          pendingApprovals?: PendingWaApproval[];
        };
        const nextChats = cData.chats ?? [];
        setChats(nextChats);
        setPendingApprovals(cData.pendingApprovals ?? []);
        if (!selectedJidRef.current && nextChats.length > 0 && nextChats[0]) {
          setSelectedJid(nextChats[0].jid);
        }
      }
    } finally {
      loadingChatsRef.current = false;
    }
  }, [filter, searchQuery]);

  const loadThread = useCallback(async (jid: string) => {
    if (!jid) return;
    const res = await fetch(
      `/api/whatsapp/web/chats?jid=${encodeURIComponent(jid)}`,
      { cache: "no-store" },
    );
    if (res.ok) {
      const d = (await res.json()) as {
        chat: WaChatItem | null;
        messages: WaMessageItem[];
      };
      setSelectedChat(d.chat);
      setMessages(d.messages ?? []);
    }
  }, []);

  useEffect(() => {
    loadSessionAndChats().catch(() => undefined);
  }, [loadSessionAndChats]);

  useEffect(() => {
    setReplyTarget(null);
    setSummaryData(null);
    setShowFilePicker(false);
  }, [selectedJid]);

  useEffect(() => {
    if (isConnected && selectedJid) {
      loadThread(selectedJid).catch(() => undefined);
    }
  }, [isConnected, selectedJid, loadThread]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [selectedJid, messages.length]);

  // Real-time SSE stream with trailing debounce so sync bursts never flicker the UI
  useEffect(() => {
    const es = new EventSource("/api/whatsapp/web/stream");

    const scheduleChatsRefresh = (delayMs = 450) => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        loadSessionAndChats().catch(() => undefined);
      }, delayMs);
    };

    const scheduleThreadRefresh = (jid: string, delayMs = 200) => {
      if (threadTimerRef.current) clearTimeout(threadTimerRef.current);
      threadTimerRef.current = setTimeout(() => {
        threadTimerRef.current = null;
        if (jid === selectedJidRef.current) {
          loadThread(jid).catch(() => undefined);
        }
      }, delayMs);
    };

    const onSession = () => {
      scheduleChatsRefresh(150);
    };
    const onMessage = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(String(ev.data)) as { chatJid?: string };
        scheduleChatsRefresh(500);
        if (payload.chatJid && payload.chatJid === selectedJidRef.current) {
          scheduleThreadRefresh(payload.chatJid, 180);
        }
      } catch {
        scheduleChatsRefresh(500);
      }
    };
    const onReceipt = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(String(ev.data)) as {
          chatJid?: string;
          waMessageId?: string;
          status?: string;
        };
        if (payload.chatJid === selectedJidRef.current && payload.waMessageId && payload.status) {
          setMessages((prev) =>
            prev.map((m) =>
              m.waMessageId === payload.waMessageId
                ? { ...m, status: payload.status! }
                : m,
            ),
          );
        }
      } catch {
        // Ignore parse failure
      }
    };
    const onChat = () => {
      scheduleChatsRefresh(600);
    };

    es.addEventListener("session", onSession);
    es.addEventListener("message", onMessage);
    es.addEventListener("receipt", onReceipt);
    es.addEventListener("chat", onChat);

    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      if (threadTimerRef.current) clearTimeout(threadTimerRef.current);
      es.close();
    };
  }, [loadSessionAndChats, loadThread]);

  // Fallback poll only while awaiting QR pairing or brief auto-reconnect
  useEffect(() => {
    if (
      session?.status !== "connecting" &&
      session?.status !== "qr_ready" &&
      session?.status !== "reconnecting"
    ) {
      return;
    }
    const intervalMs = session?.status === "reconnecting" ? 4500 : 3000;
    const t = setInterval(() => {
      loadSessionAndChats().catch(() => undefined);
    }, intervalMs);
    return () => clearInterval(t);
  }, [session?.status, loadSessionAndChats]);

  const runSessionAction = async (
    action: "connect" | "disconnect" | "logout" | "sync" | "send_welcome",
    extra?: Record<string, unknown>,
  ) => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/whatsapp/web/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(extra ?? {}) }),
      });
      const d = (await res.json()) as WaWebSessionStatus & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setStatusBanner({
          text: d.error?.message || `Failed WhatsApp Web ${action}.`,
          tone: "error",
        });
        return;
      }
      setSession(d);
      if (action === "logout" || action === "disconnect") {
        setChats([]);
        setSelectedJid("");
        setSelectedChat(null);
        setMessages([]);
      }
      setStatusBanner({
        text:
          action === "connect"
            ? "WhatsApp Web QR session initialized — scan using Linked Devices on your phone."
            : action === "send_welcome"
              ? "Connection & MATRIX capabilities guide sent to your own WhatsApp number."
              : action === "logout"
                ? "Logged out and wiped synced chats & device keys cleanly."
                : action === "sync"
                  ? "Contacts, profile pictures, groups & phone numbers synced."
                  : "Disconnected WhatsApp Web session.",
        tone: "ok",
      });
      await loadSessionAndChats();
    } finally {
      setBusy(false);
    }
  };

  const savePolicy = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      const allowlistNumbers = allowlistText
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      const res = await fetch("/api/whatsapp/web/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_policy",
          policy: {
            dmPolicy,
            groupPolicy,
            replyMode,
            allowSelfChatCommands: allowSelfChat,
            commandPrefix: commandPrefix.trim() || "/matrix",
            allowlistNumbers,
            autoReconnect,
          },
        }),
      });
      const d = (await res.json()) as WaWebSessionStatus & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setStatusBanner({
          text: d.error?.message || "Failed to update Perisclaw WhatsApp policy.",
          tone: "error",
        });
        return;
      }
      setSession(d);
      setStatusBanner({ text: "AI Auto-Pilot rules saved.", tone: "ok" });
      setShowPolicyPanel(false);
    } finally {
      setBusy(false);
    }
  };

  const sendMessageText = async (target: string, textToSend: string) => {
    if (!target || !textToSend.trim()) return;
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/whatsapp/web/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "send",
          to: target,
          text: textToSend.trim(),
          quotedWaMessageId:
            replyTarget && replyTarget.chatJid === target
              ? replyTarget.waMessageId
              : undefined,
          confirmSend: true,
        }),
      });
      const d = (await res.json()) as {
        success?: boolean;
        chatJid?: string;
        error?: { message?: string };
      };
      if (!res.ok || !d.success) {
        setStatusBanner({
          text: d.error?.message || "Failed to send WhatsApp message.",
          tone: "error",
        });
        return;
      }
      setComposerText("");
      setReplyTarget(null);
      setShowNewChatInput(false);
      if (d.chatJid) setSelectedJid(d.chatJid);
      await Promise.all([
        loadSessionAndChats(),
        loadThread(d.chatJid || target),
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    const target = selectedJid || newChatTarget.trim();
    await sendMessageText(target, composerText);
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const target = selectedJid || newChatTarget.trim();
      void sendMessageText(target, composerText);
    }
  };

  const handleAiDraft = async () => {
    if (!selectedJid) return;
    setDraftingAi(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/whatsapp/web/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "ai_draft",
          chatJid: selectedJid,
        }),
      });
      const d = (await res.json()) as {
        draftText?: string;
        error?: { message?: string };
      };
      if (!res.ok || !d.draftText) {
        setStatusBanner({
          text: d.error?.message || "Failed to draft reply with MATRIX AI.",
          tone: "error",
        });
        return;
      }
      setComposerText(d.draftText);
    } finally {
      setDraftingAi(false);
    }
  };

  const handleSummarizeChat = async () => {
    if (!selectedJid) return;
    setSummarizing(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/whatsapp/web/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "ai_summarize",
          chatJid: selectedJid,
          limit: 60,
          proposeTasks: true,
        }),
      });
      const d = (await res.json()) as WaSummaryResult & {
        error?: { message?: string };
      };
      if (!res.ok || !d.summary) {
        setStatusBanner({
          text: d.error?.message || "Failed to summarize WhatsApp thread.",
          tone: "error",
        });
        return;
      }
      setSummaryData(d);
    } finally {
      setSummarizing(false);
    }
  };

  const handleToggleFilePicker = async () => {
    const nextOpen = !showFilePicker;
    setShowFilePicker(nextOpen);
    if (!nextOpen) return;
    try {
      const res = await fetch("/api/files", { cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json()) as { files?: WorkspaceFileOption[] };
      const list = d.files ?? [];
      setWorkspaceFiles(list);
      if (list.length > 0 && !selectedFileId) {
        setSelectedFileId(list[0]!.id);
      }
    } catch {
      // ignore fetch error; user sees empty state
    }
  };

  const handleSendSelectedFile = async () => {
    const target = selectedJid || newChatTarget.trim();
    if (!target || !selectedFileId) return;
    setSendingFile(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/whatsapp/web/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "send_document",
          to: target,
          fileId: selectedFileId,
          caption: fileCaption.trim() || undefined,
          confirmSend: true,
        }),
      });
      const d = (await res.json()) as {
        success?: boolean;
        chatJid?: string;
        fileName?: string;
        error?: { message?: string };
      };
      if (!res.ok || !d.success) {
        setStatusBanner({
          text: d.error?.message || "Failed to send workspace file.",
          tone: "error",
        });
        return;
      }
      setShowFilePicker(false);
      setFileCaption("");
      setStatusBanner({
        text: `Sent "${d.fileName || "document"}" via WhatsApp.`,
        tone: "ok",
      });
      await Promise.all([
        loadSessionAndChats(),
        loadThread(d.chatJid || target),
      ]);
    } finally {
      setSendingFile(false);
    }
  };

  const handleManageChat = async (
    action: "mark_read" | "archive" | "unarchive" | "pin" | "unpin" | "mute" | "unmute",
  ) => {
    if (!selectedJid) return;
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp/web/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "manage",
          jid: selectedJid,
          action,
        }),
      });
      if (res.ok) {
        await Promise.all([loadSessionAndChats(), loadThread(selectedJid)]);
      }
    } finally {
      setBusy(false);
    }
  };

  const decideApproval = async (approvalId: string, decision: "approve" | "reject") => {
    setBusy(true);
    try {
      const res = await fetch(`/api/actions/${approvalId}/${decision}`, {
        method: "POST",
      });
      if (res.ok) {
        setStatusBanner({
          text:
            decision === "approve"
              ? "Approved & dispatched WhatsApp action."
              : "Rejected queued WhatsApp draft.",
          tone: "ok",
        });
        await loadSessionAndChats();
        if (selectedJid) await loadThread(selectedJid);
      }
    } finally {
      setBusy(false);
    }
  };

  const activeChatDisplay = useMemo(() => {
    if (!selectedChat) {
      return selectedJid
        ? formatChatDisplayName(
            { jid: selectedJid, isGroup: selectedJid.endsWith("@g.us") },
            session,
          )
        : null;
    }
    return formatChatDisplayName(selectedChat, session);
  }, [selectedChat, selectedJid, session]);

  return (
    <WorkspaceShell
      title="WhatsApp Web"
      subtitle="MATRIX WhatsApp Web Linked Device & AI Operator"
      fillHeight
    >
      <div className="wa-shell flex h-full min-h-0 flex-col overflow-hidden">
        {/* Compact Responsive WhatsApp Top Bar */}
        <div className="wa-topbar flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {isConnected || isReconnecting ? (
              <WhatsAppAvatar
                avatarUrl={session?.avatarUrl}
                label={session?.displayName || "WhatsApp"}
                seed={session?.phoneJid || "owner"}
                size="sm"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white shadow-sm">
                <MessageCircle size={16} />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-bold">
                  {isConnected || isReconnecting
                    ? session?.displayName || `+${session?.phoneNumber || ""}`
                    : "WhatsApp Web"}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    isConnected
                      ? "bg-[#00a884]/15 text-[#00a884]"
                      : session?.status === "qr_ready" ||
                          session?.status === "connecting" ||
                          isReconnecting
                        ? "bg-amber-500/15 text-amber-500"
                        : "bg-slate-500/15 text-slate-400"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isConnected
                        ? "bg-[#00a884]"
                        : session?.status === "qr_ready" ||
                            session?.status === "connecting" ||
                            isReconnecting
                          ? "animate-pulse bg-amber-500"
                          : "bg-slate-400"
                    }`}
                  />
                  {isConnected
                    ? `+${session?.phoneNumber || "Linked"}`
                    : isReconnecting
                      ? "Reconnecting..."
                      : session?.status || "disconnected"}
                </span>
              </div>
              {isConnected && session && (
                <div className="truncate text-[11px]" style={{ color: "var(--wa-muted)" }}>
                  {session.stats.chats} chats · {session.stats.unreadMessages} unread · Live Sync Active
                </div>
              )}
              {isReconnecting && (
                <div className="truncate text-[11px] text-amber-500">
                  Restoring WhatsApp Linked Device socket...
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isConnected && session?.phoneJid && (
              <button
                type="button"
                onClick={() => setSelectedJid(session.phoneJid!)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#00a884] px-3 text-xs font-bold text-white shadow-sm hover:opacity-90"
              >
                <Sparkles size={12} /> Self-Chat AI
              </button>
            )}
            {(isConnected || isReconnecting) && (
              <>
                <button
                  type="button"
                  disabled={busy || !isConnected}
                  onClick={() => runSessionAction("send_welcome")}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold hover:opacity-85 disabled:opacity-45"
                  style={{ borderColor: "var(--wa-border)" }}
                >
                  <BookOpen size={12} /> Send Guide
                </button>
                <button
                  type="button"
                  disabled={busy || !isConnected}
                  onClick={() => runSessionAction("sync")}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold hover:opacity-85 disabled:opacity-45"
                  style={{ borderColor: "var(--wa-border)" }}
                >
                  <RefreshCw size={12} /> Sync
                </button>
                <button
                  type="button"
                  onClick={() => setShowPolicyPanel((p) => !p)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold hover:opacity-85"
                  style={{ borderColor: "var(--wa-border)" }}
                >
                  <Cpu size={12} /> Auto-Pilot
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runSessionAction("logout")}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-500 hover:bg-rose-500/20 disabled:opacity-45"
                >
                  <LogOut size={12} /> Logout
                </button>
              </>
            )}
            {!isConnected && !isReconnecting && (
              <button
                type="button"
                disabled={busy}
                onClick={() => runSessionAction("connect")}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#00a884] px-3.5 text-xs font-bold text-white shadow-sm hover:opacity-90 disabled:opacity-45"
              >
                <QrCode size={13} /> Connect QR
              </button>
            )}
          </div>
        </div>

        {/* Status Toast Strip */}
        {(statusBanner || session?.lastError) && (
          <div
            className="flex items-center justify-between gap-3 border-b px-4 py-2 text-xs"
            style={{
              borderColor: "var(--wa-border)",
              backgroundColor:
                statusBanner?.tone === "error" || session?.lastError
                  ? "rgba(239, 68, 68, 0.12)"
                  : "rgba(0, 168, 132, 0.12)",
            }}
          >
            <span>{statusBanner?.text || session?.lastError}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* AI Auto-Pilot Rules Drawer */}
        {isConnected && showPolicyPanel && (
          <form
            onSubmit={savePolicy}
            className="border-b px-4 py-3.5"
            style={{ borderColor: "var(--wa-border)", backgroundColor: "var(--wa-bg)" }}
          >
            <div className="mx-auto max-w-6xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold">
                  <ShieldCheck size={15} className="text-[#00a884]" />
                  AI Auto-Pilot &amp; GWS / Web Access Policy
                </div>
                <button
                  type="button"
                  onClick={() => setShowPolicyPanel(false)}
                  className="rounded p-1 opacity-70 hover:opacity-100"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs">
                  <span style={{ color: "var(--wa-muted)" }}>DM Policy</span>
                  <select
                    value={dmPolicy}
                    onChange={(e) => setDmPolicy(e.target.value as WaWebPolicy["dmPolicy"])}
                    className="wa-search-input mt-1 h-8 w-full rounded-lg px-2 text-xs"
                  >
                    <option value="self_only">Self-Chat Commands Only (Safest)</option>
                    <option value="prefix_command">Prefix Command (/matrix) Only</option>
                    <option value="allowlist">Allowlisted Numbers Only</option>
                    <option value="all_dms">All External DMs</option>
                    <option value="off">Off (Sync &amp; Manual Only)</option>
                  </select>
                </label>
                <label className="text-xs">
                  <span style={{ color: "var(--wa-muted)" }}>Group Policy</span>
                  <select
                    value={groupPolicy}
                    onChange={(e) =>
                      setGroupPolicy(e.target.value as WaWebPolicy["groupPolicy"])
                    }
                    className="wa-search-input mt-1 h-8 w-full rounded-lg px-2 text-xs"
                  >
                    <option value="off">Off</option>
                    <option value="prefix_command">Only with /matrix prefix</option>
                    <option value="allowlist">Allowlisted Groups Only</option>
                  </select>
                </label>
                <label className="text-xs">
                  <span style={{ color: "var(--wa-muted)" }}>External Reply Mode</span>
                  <select
                    value={replyMode}
                    onChange={(e) => setReplyMode(e.target.value as WaWebPolicy["replyMode"])}
                    className="wa-search-input mt-1 h-8 w-full rounded-lg px-2 text-xs"
                  >
                    <option value="draft_approval">Queue AI Draft for Approval</option>
                    <option value="auto_reply">Auto-Reply Immediately</option>
                  </select>
                </label>
                <label className="text-xs">
                  <span style={{ color: "var(--wa-muted)" }}>Command Prefix</span>
                  <input
                    value={commandPrefix}
                    onChange={(e) => setCommandPrefix(e.target.value)}
                    className="wa-search-input mt-1 h-8 w-full rounded-lg px-2 text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <input
                    value={allowlistText}
                    onChange={(e) => setAllowlistText(e.target.value)}
                    placeholder="Allowlist numbers/JIDs (comma separated)"
                    className="wa-search-input h-8 w-64 rounded-lg px-2.5 text-xs"
                  />
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={allowSelfChat}
                      onChange={(e) => setAllowSelfChat(e.target.checked)}
                    />
                    Owner Self-Chat MATRIX Commands
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={autoReconnect}
                      onChange={(e) => setAutoReconnect(e.target.checked)}
                    />
                    Auto-Reconnect
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00a884] px-4 text-xs font-bold text-white"
                >
                  <CheckCircle2 size={13} /> Save Rules
                </button>
              </div>
            </div>
          </form>
        )}

        {/* WHEN NOT CONNECTED: Show Reconnecting status when paired, OR clean QR Onboarding when logged out/unlinked */}
        {!showWorkspaceShell ? (
          <div className="wa-wallpaper flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
            {isReconnecting ? (
              <div
                className="w-full max-w-md space-y-4 rounded-2xl border p-8 text-center shadow-xl"
                style={{
                  borderColor: "var(--wa-border)",
                  backgroundColor: "var(--wa-bg)",
                }}
              >
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-500">
                  <RefreshCw size={24} className="animate-spin" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold">Reconnecting Linked WhatsApp</h2>
                  <p className="text-xs" style={{ color: "var(--wa-muted)" }}>
                    Your paired WhatsApp session ({session?.displayName || `+${session?.phoneNumber || ""}`}) is resuming in the background. Chats will appear automatically as soon as the socket opens.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runSessionAction("connect")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#00a884] px-4 text-xs font-bold text-white shadow hover:opacity-90 disabled:opacity-50"
                  >
                    <RefreshCw size={13} /> Retry Now
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runSessionAction("logout")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-4 text-xs font-semibold text-rose-500 hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    <LogOut size={13} /> Unlink Device
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="w-full max-w-3xl rounded-2xl border p-6 shadow-xl sm:p-8"
                style={{
                  borderColor: "var(--wa-border)",
                  backgroundColor: "var(--wa-bg)",
                }}
              >
              <div className="grid gap-8 md:grid-cols-[1fr_240px] md:items-center">
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#00a884] text-white shadow">
                      <MessageCircle size={22} />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold">Log into MATRIX WhatsApp Web</h2>
                      <p className="text-xs" style={{ color: "var(--wa-muted)" }}>
                        Control your WhatsApp chats &amp; run Gmail, Calendar, Drive, and Web Search right from WhatsApp.
                      </p>
                    </div>
                  </div>

                  <ol
                    className="list-decimal space-y-2 pl-5 text-xs leading-relaxed"
                    style={{ color: "var(--wa-ink)" }}
                  >
                    <li>Open <strong>WhatsApp</strong> on your phone.</li>
                    <li>
                      Tap <strong>Menu</strong> or <strong>Settings</strong> and select{" "}
                      <strong>Linked Devices -&gt; Link a Device</strong>.
                    </li>
                    <li>
                      Point your phone at the QR code to connect. Once paired, your phone immediately receives a confirmation &amp; MATRIX features guide.
                    </li>
                  </ol>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runSessionAction("connect")}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#00a884] px-5 text-xs font-bold text-white shadow hover:opacity-90 disabled:opacity-50"
                    >
                      <QrCode size={14} />{" "}
                      {session?.status === "qr_ready" || session?.status === "connecting"
                        ? "Refresh QR Code"
                        : "Connect via QR Code"}
                    </button>
                  </div>

                  {session?.pairingCode && (
                    <div className="rounded-xl border border-[#00a884]/35 bg-[#00a884]/10 p-3">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#00a884]">
                        8-Character Phone Pairing Code
                      </div>
                      <div className="font-mono mt-1 text-xl font-black tracking-[0.22em]">
                        {session.pairingCode}
                      </div>
                    </div>
                  )}

                  <div
                    className="flex flex-wrap items-center gap-2 border-t pt-3"
                    style={{ borderColor: "var(--wa-border)" }}
                  >
                    <KeyRound size={14} className="text-[#00a884]" />
                    <input
                      value={pairingPhone}
                      onChange={(e) => setPairingPhone(e.target.value)}
                      placeholder="Or link with phone number e.g. 919876543210"
                      className="wa-search-input h-8 flex-1 rounded-full px-3 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !pairingPhone.trim()}
                      onClick={() =>
                        runSessionAction("connect", {
                          pairingPhoneNumber: pairingPhone.trim(),
                        })
                      }
                      className="h-8 rounded-full bg-[#00a884] px-3.5 text-xs font-bold text-white disabled:opacity-45"
                    >
                      Pair Phone
                    </button>
                  </div>

                  <div
                    className="flex items-center gap-1.5 text-[11px]"
                    style={{ color: "var(--wa-muted)" }}
                  >
                    <Lock size={12} className="text-[#00a884]" />
                    End-to-end Signal credentials encrypted with AES-256-GCM; logging out clears all synced chats.
                  </div>
                </div>

                {/* QR Box */}
                <div className="flex flex-col items-center justify-center rounded-2xl border bg-white p-4 shadow-sm">
                  {session?.qrDataUrl ? (
                    <img
                      src={session.qrDataUrl}
                      alt="WhatsApp Web QR"
                      className="h-52 w-52 object-contain"
                    />
                  ) : session?.status === "connecting" ? (
                    <div className="flex h-52 w-52 flex-col items-center justify-center text-center text-xs text-slate-600">
                      <RefreshCw size={24} className="mb-2 animate-spin text-[#00a884]" />
                      Generating live QR...
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runSessionAction("connect")}
                      className="flex h-52 w-52 flex-col items-center justify-center rounded-xl border-2 border-dashed border-emerald-500/40 text-center text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      <QrCode size={38} className="mb-2 text-[#00a884]" />
                      Click to Generate QR Code
                    </button>
                  )}
                </div>
              </div>
            </div>
            )}
          </div>
        ) : (
          /* CONNECTED AUTHENTIC WHATSAPP WEB SPLIT PANE */
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[360px_1fr]">
            {/* Left Sidebar: Synced Chats */}
            <div className="wa-sidebar flex min-h-0 flex-col border-r">
              <div
                className="space-y-2 border-b p-2.5"
                style={{ borderColor: "var(--wa-border)" }}
              >
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search
                      size={14}
                      className="pointer-events-none absolute left-3 top-2.5"
                      style={{ color: "var(--wa-muted)" }}
                    />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search or start a new chat"
                      className="wa-search-input h-9 w-full rounded-full pl-9 pr-3 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewChatInput((v) => !v)}
                    title="New chat by phone number"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white hover:opacity-90"
                  >
                    <Plus size={16} />
                  </button>
                </div>

                {showNewChatInput && (
                  <div className="flex items-center gap-1.5">
                    <input
                      value={newChatTarget}
                      onChange={(e) => setNewChatTarget(e.target.value)}
                      placeholder="Phone e.g. 9876543210 or JID"
                      className="wa-search-input h-8 flex-1 rounded-full px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newChatTarget.trim()) return;
                        setSelectedJid(newChatTarget.trim());
                        setShowNewChatInput(false);
                      }}
                      className="h-8 rounded-full bg-[#00a884] px-3 text-xs font-bold text-white"
                    >
                      Chat
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  {(["all", "unread", "groups", "archived"] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize transition ${
                        filter === tab
                          ? "bg-[#00a884]/15 text-[#00a884]"
                          : "opacity-75 hover:opacity-100"
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                {chats.length === 0 ? (
                  <div
                    className="p-8 text-center text-xs"
                    style={{ color: "var(--wa-muted)" }}
                  >
                    Syncing WhatsApp messages... Send a message or click <strong>+</strong> to message any number.
                  </div>
                ) : (
                  chats.map((chat) => {
                    const active = selectedJid === chat.jid;
                    const meta = formatChatDisplayName(chat, session);
                    return (
                      <button
                        key={chat.id}
                        type="button"
                        onClick={() => setSelectedJid(chat.jid)}
                        className={`wa-chat-row flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition ${
                          active ? "wa-chat-row-active" : ""
                        }`}
                      >
                        <WhatsAppAvatar
                          avatarUrl={chat.avatarUrl}
                          label={meta.title}
                          seed={chat.jid}
                          isGroup={chat.isGroup}
                          isSelfChat={meta.isSelfChat}
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-semibold">
                              {meta.title}
                            </span>
                            <span
                              className="shrink-0 text-[10px]"
                              style={{
                                color:
                                  chat.unreadCount > 0 ? "#00a884" : "var(--wa-muted)",
                              }}
                            >
                              {formatChatTimestamp(chat.lastMessageAt)}
                            </span>
                          </div>

                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <div
                              className="flex min-w-0 items-center gap-1 text-[12px]"
                              style={{ color: "var(--wa-muted)" }}
                            >
                              {chat.lastDirection === "outbound" && (
                                <CheckCheck size={13} className="wa-tick-read shrink-0" />
                              )}
                              <span className="truncate">
                                {chat.lastMessageText || meta.subtitle}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {chat.isPinned && (
                                <Pin size={11} style={{ color: "var(--wa-muted)" }} />
                              )}
                              {chat.unreadCount > 0 && (
                                <span className="wa-unread-pill flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold">
                                  {chat.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Pane: Conversation Timeline */}
            <div className="flex min-h-0 flex-col overflow-hidden">
              {selectedJid && activeChatDisplay ? (
                <>
                  <div className="wa-topbar flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
                    <div className="flex items-center gap-3">
                      <WhatsAppAvatar
                        avatarUrl={selectedChat?.avatarUrl}
                        label={activeChatDisplay.title}
                        seed={selectedJid}
                        isGroup={selectedChat?.isGroup}
                        isSelfChat={activeChatDisplay.isSelfChat}
                      />
                      <div>
                        <div className="text-sm font-bold">{activeChatDisplay.title}</div>
                        <div className="text-[11px]" style={{ color: "var(--wa-muted)" }}>
                          {activeChatDisplay.subtitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSummarizeChat}
                        disabled={busy || summarizing}
                        title="Summarize thread, extract decisions, open questions & save proposed tasks"
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-[#00a884]/40 bg-[#00a884]/10 px-2.5 text-[11px] font-semibold text-[#00a884] hover:opacity-85 disabled:opacity-45"
                      >
                        <FileText size={12} />{" "}
                        {summarizing ? "Summarizing..." : "AI Summary"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleManageChat("mark_read")}
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <CheckCheck size={12} /> Read
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleManageChat(selectedChat?.isPinned ? "unpin" : "pin")
                        }
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <Pin size={12} /> {selectedChat?.isPinned ? "Unpin" : "Pin"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleManageChat(
                            selectedChat?.isArchived ? "unarchive" : "archive",
                          )
                        }
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <Archive size={12} />{" "}
                        {selectedChat?.isArchived ? "Unarchive" : "Archive"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleManageChat(selectedChat?.isMuted ? "unmute" : "mute")
                        }
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <BellOff size={12} />{" "}
                        {selectedChat?.isMuted ? "Unmute" : "Mute"}
                      </button>
                    </div>
                  </div>

                  {pendingApprovals.length > 0 && (
                    <div
                      className="border-b px-4 py-2 text-xs"
                      style={{
                        borderColor: "var(--wa-border)",
                        backgroundColor: "rgba(245, 158, 11, 0.12)",
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">
                          {pendingApprovals.length} pending WhatsApp reply approval(s)
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {pendingApprovals.slice(0, 2).map((ap) => (
                            <div key={ap.id} className="flex items-center gap-1.5">
                              <span className="max-w-[220px] truncate">{ap.previewTitle}</span>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => decideApproval(ap.id, "approve")}
                                className="inline-flex h-6 items-center gap-1 rounded bg-[#00a884] px-2 text-[11px] font-bold text-white"
                              >
                                <Check size={11} /> Send
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => decideApproval(ap.id, "reject")}
                                className="inline-flex h-6 items-center rounded border px-1.5 text-[11px]"
                                style={{ borderColor: "var(--wa-border)" }}
                              >
                                <X size={11} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {summaryData && summaryData.chatJid === selectedJid && (
                    <div
                      className="wa-topbar border-b px-4 py-3 text-xs"
                      style={{ borderColor: "var(--wa-border)" }}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-1.5 font-bold text-[#00a884]">
                          <FileText size={14} />
                          <span>
                            MATRIX Thread Intelligence ({summaryData.messageCount}{" "}
                            messages)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSummaryData(null)}
                          className="rounded p-0.5 hover:opacity-75"
                          title="Close summary"
                        >
                          <X size={14} />
                        </button>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-relaxed">
                        {summaryData.summary}
                      </p>
                      {(summaryData.keyDecisions.length > 0 ||
                        summaryData.unresolvedQuestions.length > 0 ||
                        summaryData.extractedCommitments.length > 0) && (
                        <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                          {summaryData.keyDecisions.length > 0 && (
                            <div
                              className="rounded-lg border p-2"
                              style={{ borderColor: "var(--wa-border)" }}
                            >
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#00a884]">
                                Decisions ({summaryData.keyDecisions.length})
                              </div>
                              <ul className="space-y-1 text-[11px]">
                                {summaryData.keyDecisions.slice(0, 4).map((d, idx) => (
                                  <li key={idx} className="truncate" title={d}>
                                    • {d}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {summaryData.unresolvedQuestions.length > 0 && (
                            <div
                              className="rounded-lg border p-2"
                              style={{ borderColor: "var(--wa-border)" }}
                            >
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-amber-500">
                                Open Questions (
                                {summaryData.unresolvedQuestions.length})
                              </div>
                              <ul className="space-y-1 text-[11px]">
                                {summaryData.unresolvedQuestions
                                  .slice(0, 4)
                                  .map((q, idx) => (
                                    <li key={idx} className="truncate" title={q}>
                                      ? {q}
                                    </li>
                                  ))}
                              </ul>
                            </div>
                          )}
                          {summaryData.extractedCommitments.length > 0 && (
                            <div
                              className="rounded-lg border p-2"
                              style={{ borderColor: "var(--wa-border)" }}
                            >
                              <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#00a884]">
                                <CheckSquare size={11} /> Commitments (
                                {summaryData.extractedCommitments.length})
                              </div>
                              <ul className="space-y-1 text-[11px]">
                                {summaryData.extractedCommitments
                                  .slice(0, 4)
                                  .map((c, idx) => (
                                    <li key={idx} className="truncate" title={c.title}>
                                      [{c.owner}] {c.title}
                                      {c.dueText ? ` (${c.dueText})` : ""}
                                    </li>
                                  ))}
                              </ul>
                              {summaryData.proposedTaskIds.length > 0 && (
                                <div
                                  className="mt-1 text-[10px]"
                                  style={{ color: "var(--wa-muted)" }}
                                >
                                  {summaryData.proposedTaskIds.length} saved as
                                  proposed tasks
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="wa-wallpaper min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-4 sm:px-8">
                    {messages.length === 0 ? (
                      <div className="wa-bubble-in mx-auto my-12 max-w-md rounded-xl p-4 text-center text-xs shadow-sm">
                        No synced messages in this chat yet. Send a message below to start!
                      </div>
                    ) : (
                      messages.map((m) => (
                        <div
                          key={m.id}
                          className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`relative max-w-[78%] rounded-xl px-3 py-2 text-[13px] leading-relaxed ${
                              m.fromMe
                                ? "wa-bubble-out rounded-tr-none"
                                : "wa-bubble-in rounded-tl-none"
                            }`}
                          >
                            {!m.fromMe && (
                              <div className="mb-0.5 text-[11px] font-bold text-[#00a884]">
                                {m.senderName || m.senderJid || "Contact"}
                              </div>
                            )}
                            {m.quotedBodyText && (
                              <div
                                className="mb-1.5 rounded-lg border-l-4 border-[#00a884] px-2.5 py-1 text-[11px]"
                                style={{ backgroundColor: "var(--wa-quote-bg)" }}
                              >
                                {m.quotedBodyText}
                              </div>
                            )}
                            <div className="whitespace-pre-wrap break-words">
                              {m.bodyText}
                            </div>
                            <div
                              className="mt-1 flex items-center justify-end gap-1.5 text-[10px]"
                              style={{ color: "var(--wa-bubble-meta)" }}
                            >
                              <button
                                type="button"
                                onClick={() => setReplyTarget(m)}
                                title="Quote reply to this message"
                                className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 opacity-70 hover:bg-[#00a884]/15 hover:text-[#00a884] hover:opacity-100"
                              >
                                <Reply size={11} />
                                <span>Reply</span>
                              </button>
                              {m.aiHandled && (
                                <span className="rounded bg-[#00a884]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#00a884]">
                                  MATRIX AI
                                </span>
                              )}
                              <span>
                                {new Date(m.timestamp).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              {m.fromMe && <MessageTickIcon status={m.status} />}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  {activeChatDisplay.isSelfChat && (
                    <div
                      className="wa-topbar flex flex-wrap items-center gap-1.5 border-t px-4 py-1.5 text-[11px]"
                      style={{ borderColor: "var(--wa-border)" }}
                    >
                      <span className="font-semibold" style={{ color: "var(--wa-muted)" }}>
                        Quick Ask MATRIX:
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendMessageText(selectedJid, "Check my unread important emails")
                        }
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <Mail size={11} className="text-[#00a884]" /> Unread Gmail
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendMessageText(
                            selectedJid,
                            "What meetings are on my calendar today?",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <CalendarDays size={11} className="text-[#00a884]" /> Today&apos;s
                        Calendar
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendMessageText(
                            selectedJid,
                            "Search latest AI productivity tools 2026",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <Globe size={11} className="text-[#00a884]" /> Search Web
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendMessageText(
                            selectedJid,
                            "Give me my morning executive briefing across unread important emails, today's calendar events, and pending tasks",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <Sparkles size={11} className="text-[#00a884]" /> Morning
                        Briefing
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendMessageText(
                            selectedJid,
                            "Summarize unread WhatsApp chats and tell me who is waiting for my reply",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:opacity-80"
                        style={{ borderColor: "var(--wa-border)" }}
                      >
                        <CheckSquare size={11} className="text-[#00a884]" /> Pending
                        Replies
                      </button>
                    </div>
                  )}

                  {replyTarget && replyTarget.chatJid === selectedJid && (
                    <div
                      className="wa-topbar flex items-center justify-between gap-2 border-t px-4 py-1.5 text-xs"
                      style={{ borderColor: "var(--wa-border)" }}
                    >
                      <div className="min-w-0 flex-1 border-l-4 border-[#00a884] pl-2.5">
                        <div className="text-[10px] font-bold text-[#00a884]">
                          Replying to{" "}
                          {replyTarget.fromMe
                            ? "Yourself"
                            : replyTarget.senderName ||
                              replyTarget.senderJid ||
                              "Contact"}
                        </div>
                        <div
                          className="truncate text-[11px]"
                          style={{ color: "var(--wa-muted)" }}
                        >
                          {replyTarget.bodyText}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyTarget(null)}
                        className="rounded p-1 hover:opacity-75"
                        title="Cancel reply"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}

                  {showFilePicker && (
                    <div
                      className="wa-topbar flex flex-wrap items-center gap-2 border-t px-4 py-2 text-xs"
                      style={{ borderColor: "var(--wa-border)" }}
                    >
                      <FileText size={14} className="shrink-0 text-[#00a884]" />
                      {workspaceFiles.length === 0 ? (
                        <span
                          className="flex-1 text-[11px]"
                          style={{ color: "var(--wa-muted)" }}
                        >
                          No uploaded files in MATRIX Files yet. Ask MATRIX in
                          Self-Chat or upload a file in Workspace Files first.
                        </span>
                      ) : (
                        <>
                          <select
                            value={selectedFileId}
                            onChange={(e) => setSelectedFileId(e.target.value)}
                            className="wa-composer-input h-8 max-w-xs rounded-lg px-2.5 text-xs"
                          >
                            {workspaceFiles.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.originalName} ({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={fileCaption}
                            onChange={(e) => setFileCaption(e.target.value)}
                            placeholder="Optional caption..."
                            className="wa-composer-input h-8 min-w-[140px] flex-1 rounded-lg px-2.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={sendingFile || !selectedFileId}
                            onClick={handleSendSelectedFile}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#00a884] px-3 text-xs font-bold text-white hover:opacity-90 disabled:opacity-45"
                          >
                            <Send size={12} />{" "}
                            {sendingFile ? "Sending..." : "Send File"}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowFilePicker(false)}
                        className="rounded p-1 hover:opacity-75"
                        title="Close file picker"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}

                  <form
                    onSubmit={handleSendMessage}
                    className="wa-composer flex items-center gap-2 border-t px-3 py-2.5"
                  >
                    <button
                      type="button"
                      disabled={draftingAi}
                      onClick={handleAiDraft}
                      title="Draft smart reply using MATRIX AI"
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold hover:opacity-85 disabled:opacity-45"
                      style={{ borderColor: "var(--wa-border)" }}
                    >
                      <Sparkles size={14} className="text-[#00a884]" />
                      <span className="hidden sm:inline">
                        {draftingAi ? "Drafting..." : "AI Draft"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleFilePicker}
                      title="Attach & send a document from MATRIX Files"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border hover:opacity-85"
                      style={{ borderColor: "var(--wa-border)" }}
                    >
                      <Paperclip size={15} className="text-[#00a884]" />
                    </button>
                    <textarea
                      rows={1}
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      placeholder={
                        activeChatDisplay.isSelfChat
                          ? "Ask MATRIX anything (Gmail, Calendar, Drive, Search Web)..."
                          : "Type a message (Enter to send)"
                      }
                      className="wa-composer-input max-h-28 min-h-[40px] flex-1 resize-none rounded-full px-4 py-2.5 text-[13px] leading-5"
                    />
                    <button
                      type="submit"
                      disabled={busy || !composerText.trim()}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white shadow-sm hover:opacity-90 disabled:opacity-45"
                      title="Send WhatsApp Message"
                    >
                      <Send size={16} />
                    </button>
                  </form>
                </>
              ) : (
                <div className="wa-wallpaper flex flex-1 flex-col items-center justify-center p-10 text-center">
                  <div className="wa-bubble-in max-w-md space-y-2 rounded-2xl p-6 shadow-sm">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#00a884] text-white">
                      <MessageCircle size={22} />
                    </div>
                    <h3 className="text-base font-bold">MATRIX WhatsApp Web</h3>
                    <p className="text-xs" style={{ color: "var(--wa-muted)" }}>
                      Select a chat on the left, open your <strong>Self-Chat AI</strong> thread to search web or manage Gmail/Calendar/Drive from WhatsApp, or click <strong>+</strong> to message a new number.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
