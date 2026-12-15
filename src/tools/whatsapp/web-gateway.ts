import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  type ConnectionState,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";
import pino from "pino";
import QRCode from "qrcode";
import type { proto } from "protococktail";
import { wrapUntrustedExternalData } from "../../agents/prompt-loader";
import { getDb, type AuthContext } from "../../database/client";
import { recordAuditLog } from "../../observability/audit";
import { createRequestId, logEvent } from "../../observability/logger";
import { MatrixError } from "../../shared/errors";
import { createPendingApproval, rejectApproval } from "../permissions/approvals";
import {
  clearWhatsAppWebAuth,
  hasSavedWhatsAppWebAuth,
  useMatrixPrismaAuthState,
} from "./web-auth-store";
import {
  evaluateInboundWhatsAppPolicy,
  formatMarkdownForWhatsApp,
  isBroadcastOrSystemJid,
  isGroupJid,
  isLidJid,
  jidToPhone,
  normalizeBareJid,
  parseWhatsAppApprovalCommand,
  safeParseAllowlist,
  sanitizePhone,
  toWhatsAppJid,
  type WhatsAppWebPolicyUpdate,
} from "./web-policy";

type LiveSocket = ReturnType<typeof makeWASocket>;

interface ActiveSessionEntry {
  scopeKey: string;
  tenantId: string;
  userId: string;
  sock: LiveSocket;
  connecting: boolean;
  reconnectAttempts: number;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  outgoingAiMessageIds: Set<string>;
}

const silentLogger = pino({ level: "silent" });

export type WhatsAppRealtimeEvent =
  | { type: "session"; status: string; phoneNumber?: string | null; qrReady?: boolean }
  | {
      type: "message";
      chatJid: string;
      waMessageId: string;
      fromMe: boolean;
      direction: "inbound" | "outbound";
    }
  | {
      type: "receipt";
      chatJid: string;
      waMessageId: string;
      status: "sent" | "delivered" | "read";
    }
  | { type: "chat"; chatJid: string };

type WhatsAppEventListener = (event: WhatsAppRealtimeEvent) => void;

const globalForWaWeb = globalThis as typeof globalThis & {
  __matrixWaWebSessions?: Map<string, ActiveSessionEntry>;
  __matrixWaWebStarting?: Map<string, Promise<void>>;
  __matrixWaWebListeners?: Map<string, Set<WhatsAppEventListener>>;
  __matrixWaWebAvatarCooldowns?: Map<string, number>;
  __matrixWaVersionCache?: { version: [number, number, number]; fetchedAt: number };
};

const activeSessions: Map<string, ActiveSessionEntry> =
  globalForWaWeb.__matrixWaWebSessions ??
  (globalForWaWeb.__matrixWaWebSessions = new Map());

const startingSessions: Map<string, Promise<void>> =
  globalForWaWeb.__matrixWaWebStarting ??
  (globalForWaWeb.__matrixWaWebStarting = new Map());

const eventListeners: Map<string, Set<WhatsAppEventListener>> =
  globalForWaWeb.__matrixWaWebListeners ??
  (globalForWaWeb.__matrixWaWebListeners = new Map());

const avatarCooldowns: Map<string, number> =
  globalForWaWeb.__matrixWaWebAvatarCooldowns ??
  (globalForWaWeb.__matrixWaWebAvatarCooldowns = new Map());

const FALLBACK_WA_VERSION: [number, number, number] = [2, 3000, 1025190524];

async function getCachedWaWebVersion(): Promise<[number, number, number]> {
  const cached = globalForWaWeb.__matrixWaVersionCache;
  if (cached && Date.now() - cached.fetchedAt < 6 * 3600 * 1000) {
    return cached.version;
  }
  try {
    const res = await Promise.race([
      fetchLatestWaWebVersion(),
      new Promise<{ version: [number, number, number] }>((resolve) =>
        setTimeout(() => resolve({ version: FALLBACK_WA_VERSION }), 2500),
      ),
    ]);
    globalForWaWeb.__matrixWaVersionCache = {
      version: res.version,
      fetchedAt: Date.now(),
    };
    return res.version;
  } catch {
    return FALLBACK_WA_VERSION;
  }
}

function makeScopeKey(tenantId: string, userId: string): string {
  return `${tenantId}:${userId}`;
}

export function subscribeWhatsAppEvents(
  tenantId: string,
  userId: string,
  listener: WhatsAppEventListener,
): () => void {
  const scopeKey = makeScopeKey(tenantId, userId);
  let set = eventListeners.get(scopeKey);
  if (!set) {
    set = new Set();
    eventListeners.set(scopeKey, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      eventListeners.delete(scopeKey);
    }
  };
}

function emitWhatsAppEvent(
  tenantId: string,
  userId: string,
  event: WhatsAppRealtimeEvent,
): void {
  const scopeKey = makeScopeKey(tenantId, userId);
  const listeners = eventListeners.get(scopeKey);
  if (!listeners || listeners.size === 0) return;
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // Ignore single listener failure
    }
  }
}

async function fetchAndStoreAvatar(
  entry: ActiveSessionEntry,
  rawJid: string,
  options?: { isSelf?: boolean; force?: boolean },
): Promise<string | null> {
  const bareJid = normalizeBareJid(rawJid);
  if (!bareJid || isBroadcastOrSystemJid(bareJid) || !entry.sock.user) return null;
  const cacheKey = `${entry.scopeKey}:${bareJid}`;
  const lastTry = avatarCooldowns.get(cacheKey) ?? 0;
  if (!options?.force && Date.now() - lastTry < 30 * 60_000) {
    return null;
  }
  avatarCooldowns.set(cacheKey, Date.now());
  try {
    const url = await entry.sock.profilePictureUrl(bareJid, "preview");
    if (!url) return null;
    const prisma = getDb();
    if (options?.isSelf) {
      await prisma.whatsAppWebSession.update({
        where: { tenantId_userId: { tenantId: entry.tenantId, userId: entry.userId } },
        data: { avatarUrl: url },
      });
      emitWhatsAppEvent(entry.tenantId, entry.userId, {
        type: "session",
        status: "connected",
      });
    } else {
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: entry.tenantId, userId: entry.userId, jid: bareJid },
        data: { avatarUrl: url },
      });
      emitWhatsAppEvent(entry.tenantId, entry.userId, {
        type: "chat",
        chatJid: bareJid,
      });
    }
    return url;
  } catch {
    return null;
  }
}

async function clearSyncedChatsAndMessages(tenantId: string, userId: string): Promise<void> {
  const prisma = getDb();
  await Promise.all([
    prisma.whatsAppMessage.deleteMany({ where: { tenantId, userId } }),
    prisma.whatsAppChat.deleteMany({ where: { tenantId, userId } }),
  ]);
}

function unwrapMessageContent(
  msg?: proto.IMessage | null,
): { inner?: proto.IMessage | null; messageType: string; bodyText: string; quotedText?: string } {
  if (!msg) {
    return { inner: null, messageType: "other", bodyText: "" };
  }
  const inner =
    msg.ephemeralMessage?.message ??
    msg.viewOnceMessage?.message ??
    msg.viewOnceMessageV2?.message ??
    msg.documentWithCaptionMessage?.message ??
    msg;

  const quotedText =
    inner.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ??
    inner.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ??
    undefined;

  if (typeof inner.conversation === "string" && inner.conversation.trim()) {
    return { inner, messageType: "text", bodyText: inner.conversation.trim(), quotedText };
  }
  if (typeof inner.extendedTextMessage?.text === "string" && inner.extendedTextMessage.text.trim()) {
    return { inner, messageType: "text", bodyText: inner.extendedTextMessage.text.trim(), quotedText };
  }
  if (inner.imageMessage) {
    return {
      inner,
      messageType: "image",
      bodyText: inner.imageMessage.caption?.trim() || "[Image]",
      quotedText,
    };
  }
  if (inner.documentMessage) {
    return {
      inner,
      messageType: "document",
      bodyText:
        inner.documentMessage.caption?.trim() ||
        `[Document: ${inner.documentMessage.fileName || "attachment"}]`,
      quotedText,
    };
  }
  if (inner.videoMessage) {
    return {
      inner,
      messageType: "video",
      bodyText: inner.videoMessage.caption?.trim() || "[Video]",
      quotedText,
    };
  }
  if (inner.audioMessage) {
    return {
      inner,
      messageType: "audio",
      bodyText: inner.audioMessage.ptt ? "[Voice Note]" : "[Audio]",
      quotedText,
    };
  }
  if (inner.stickerMessage) {
    return { inner, messageType: "sticker", bodyText: "[Sticker]", quotedText };
  }
  if (inner.locationMessage) {
    return {
      inner,
      messageType: "other",
      bodyText: `[Location: ${inner.locationMessage.name || inner.locationMessage.address || "Shared pin"}]`,
      quotedText,
    };
  }
  if (inner.contactMessage) {
    return {
      inner,
      messageType: "other",
      bodyText: `[Contact: ${inner.contactMessage.displayName || "Shared contact"}]`,
      quotedText,
    };
  }
  return { inner, messageType: "other", bodyText: "", quotedText };
}

function toTimestampDate(raw?: unknown): Date {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return new Date(raw > 1_000_000_000_000 ? raw : raw * 1000);
  }
  if (raw && typeof raw === "object" && "toNumber" in raw) {
    try {
      const n = (raw as { toNumber: () => number }).toNumber();
      return new Date(n > 1_000_000_000_000 ? n : n * 1000);
    } catch {
      return new Date();
    }
  }
  return new Date();
}

async function ensureSessionRow(tenantId: string, userId: string) {
  return getDb().whatsAppWebSession.upsert({
    where: { tenantId_userId: { tenantId, userId } },
    create: { tenantId, userId, status: "disconnected" },
    update: {},
  });
}

async function upsertChatRow(params: {
  tenantId: string;
  userId: string;
  jid: string;
  name?: string | null;
  phoneNumber?: string | null;
  unreadDelta?: number;
  unreadCount?: number;
  lastMessageText?: string | null;
  lastDirection?: "inbound" | "outbound" | null;
  lastMessageAt?: Date | null;
  isPinned?: boolean;
  isArchived?: boolean;
  isMuted?: boolean;
  participantCount?: number;
}) {
  const bareJid = normalizeBareJid(params.jid);
  if (!bareJid || isBroadcastOrSystemJid(bareJid)) return;
  const prisma = getDb();
  const group = isGroupJid(bareJid);
  const lid = isLidJid(bareJid);
  const cleanExplicitPhone = params.phoneNumber
    ? params.phoneNumber.replace(/\D+/g, "") || null
    : null;
  const existing = await prisma.whatsAppChat.findUnique({
    where: {
      tenantId_userId_jid: {
        tenantId: params.tenantId,
        userId: params.userId,
        jid: bareJid,
      },
    },
  });

  const phone = group
    ? null
    : cleanExplicitPhone ?? jidToPhone(bareJid) ?? existing?.phoneNumber ?? null;
  const validPhone = phone && (!lid || Boolean(cleanExplicitPhone) || (existing?.phoneNumber && existing.phoneNumber !== bareJid.split("@")[0]))
    ? phone
    : group
      ? null
      : cleanExplicitPhone || (lid ? null : jidToPhone(bareJid) || null);

  const lidBareNumber = lid ? `+${bareJid.split("@")[0] ?? ""}` : "";
  const existingLooksLikeFakeLid =
    Boolean(lid && existing?.name && (existing.name === lidBareNumber || existing.name === bareJid));

  const incomingName = params.name?.trim();
  const resolvedName =
    incomingName ||
    (!existingLooksLikeFakeLid ? existing?.name : null) ||
    (validPhone ? `+${validPhone}` : group ? "WhatsApp Group" : "WhatsApp Contact");
  const resolvedUnread =
    typeof params.unreadCount === "number"
      ? Math.max(0, params.unreadCount)
      : Math.max(0, (existing?.unreadCount ?? 0) + (params.unreadDelta ?? 0));

  await prisma.whatsAppChat.upsert({
    where: {
      tenantId_userId_jid: {
        tenantId: params.tenantId,
        userId: params.userId,
        jid: bareJid,
      },
    },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      jid: bareJid,
      name: resolvedName,
      phoneNumber: validPhone,
      isGroup: group,
      unreadCount: resolvedUnread,
      isPinned: params.isPinned ?? false,
      isArchived: params.isArchived ?? false,
      isMuted: params.isMuted ?? false,
      participantCount: params.participantCount ?? null,
      lastMessageText: params.lastMessageText ?? null,
      lastDirection: params.lastDirection ?? null,
      lastMessageAt: params.lastMessageAt ?? null,
    },
    update: {
      ...(incomingName
        ? { name: incomingName }
        : existingLooksLikeFakeLid
          ? { name: validPhone ? `+${validPhone}` : "WhatsApp Contact" }
          : {}),
      ...(cleanExplicitPhone ? { phoneNumber: cleanExplicitPhone } : existingLooksLikeFakeLid ? { phoneNumber: null } : {}),
      ...(typeof params.unreadCount === "number" || typeof params.unreadDelta === "number"
        ? { unreadCount: resolvedUnread }
        : {}),
      ...(params.lastMessageText !== undefined ? { lastMessageText: params.lastMessageText } : {}),
      ...(params.lastDirection !== undefined ? { lastDirection: params.lastDirection } : {}),
      ...(params.lastMessageAt !== undefined ? { lastMessageAt: params.lastMessageAt } : {}),
      ...(typeof params.isPinned === "boolean" ? { isPinned: params.isPinned } : {}),
      ...(typeof params.isArchived === "boolean" ? { isArchived: params.isArchived } : {}),
      ...(typeof params.isMuted === "boolean" ? { isMuted: params.isMuted } : {}),
      ...(typeof params.participantCount === "number"
        ? { participantCount: params.participantCount }
        : {}),
    },
  });
}

async function persistIncomingOrHistoryMessage(params: {
  tenantId: string;
  userId: string;
  msg: WAMessage;
  incrementUnread: boolean;
  sock?: LiveSocket;
}): Promise<{
  stored: boolean;
  chatJid: string;
  altChatJid?: string;
  waMessageId: string;
  senderJid?: string;
  senderName?: string;
  fromMe: boolean;
  bodyText: string;
}> {
  const { msg } = params;
  const rawJid = msg.key?.remoteJid;
  if (!rawJid || isBroadcastOrSystemJid(rawJid)) {
    return { stored: false, chatJid: "", waMessageId: "", fromMe: false, bodyText: "" };
  }
  const chatJid = normalizeBareJid(rawJid);
  let altChatJid = msg.key?.remoteJidAlt ? normalizeBareJid(msg.key.remoteJidAlt) : undefined;
  if (!altChatJid && isLidJid(chatJid) && params.sock?.signalRepository?.lidMapping) {
    try {
      const pn = await params.sock.signalRepository.lidMapping.getPNForLID(chatJid);
      if (pn) altChatJid = normalizeBareJid(pn);
    } catch {
      // Ignore LID lookup failure
    }
  }
  const waMessageId = msg.key?.id || `wa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const fromMe = Boolean(msg.key?.fromMe);
  const senderJid = msg.key?.participant
    ? normalizeBareJid(msg.key.participant)
    : fromMe
      ? undefined
      : chatJid;
  const senderName = msg.pushName?.trim() || (fromMe ? "You" : undefined);
  const unwrapped = unwrapMessageContent(msg.message);
  if (!unwrapped.bodyText) {
    return {
      stored: false,
      chatJid,
      altChatJid,
      waMessageId,
      senderJid,
      senderName,
      fromMe,
      bodyText: "",
    };
  }

  const ts = toTimestampDate(msg.messageTimestamp);
  const direction: "inbound" | "outbound" = fromMe ? "outbound" : "inbound";
  const prisma = getDb();

  const existed = await prisma.whatsAppMessage.findUnique({
    where: {
      tenantId_userId_chatJid_waMessageId: {
        tenantId: params.tenantId,
        userId: params.userId,
        chatJid,
        waMessageId,
      },
    },
    select: { id: true },
  });

  await prisma.whatsAppMessage.upsert({
    where: {
      tenantId_userId_chatJid_waMessageId: {
        tenantId: params.tenantId,
        userId: params.userId,
        chatJid,
        waMessageId,
      },
    },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      chatJid,
      waMessageId,
      senderJid: senderJid ?? null,
      senderName: senderName ?? null,
      fromMe,
      direction,
      messageType: unwrapped.messageType,
      bodyText: unwrapped.bodyText,
      quotedBodyText: unwrapped.quotedText ?? null,
      status: fromMe ? "sent" : "received",
      timestamp: ts,
    },
    update: {
      bodyText: unwrapped.bodyText,
      senderName: senderName ?? undefined,
    },
  });

  await upsertChatRow({
    tenantId: params.tenantId,
    userId: params.userId,
    jid: chatJid,
    name: !fromMe && !isGroupJid(chatJid) ? senderName : undefined,
    phoneNumber: altChatJid ? jidToPhone(altChatJid) || undefined : undefined,
    unreadDelta: !existed && !fromMe && params.incrementUnread ? 1 : 0,
    lastMessageText: unwrapped.bodyText.slice(0, 300),
    lastDirection: direction,
    lastMessageAt: ts,
  });

  return {
    stored: !existed,
    chatJid,
    altChatJid,
    waMessageId,
    senderJid,
    senderName,
    fromMe,
    bodyText: unwrapped.bodyText,
  };
}

function makeSystemAuthForOwner(user: {
  id: string;
  email: string;
  name: string;
  role: string;
  language: string;
  memoryEnabled: boolean;
}, tenantId: string): AuthContext {
  return {
    userId: user.id,
    tenantId,
    email: user.email,
    name: user.name,
    role: user.role === "admin" ? "admin" : "member",
    language: user.language === "hinglish" ? "hinglish" : "en",
    memoryEnabled: user.memoryEnabled,
  };
}

async function sendWhatsAppReaction(
  entry: ActiveSessionEntry,
  msgKey: WAMessage["key"] | undefined,
  emoji: string,
): Promise<void> {
  if (!msgKey?.remoteJid || !msgKey.id || entry.connecting) return;
  try {
    await entry.sock.sendMessage(msgKey.remoteJid, {
      react: { text: emoji, key: msgKey },
    });
  } catch {
    // Non-blocking WhatsApp reaction
  }
}

async function processInboundAiTurn(params: {
  entry: ActiveSessionEntry;
  chatJid: string;
  altChatJid?: string;
  waMessageId: string;
  msgKey?: WAMessage["key"];
  senderJid?: string;
  senderName?: string;
  fromMe: boolean;
  bodyText: string;
}) {
  const prisma = getDb();
  const session = await ensureSessionRow(params.entry.tenantId, params.entry.userId);
  const owner = await prisma.user.findUnique({
    where: { id: params.entry.userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      language: true,
      memoryEnabled: true,
    },
  });
  if (!owner) return;

  const auth = makeSystemAuthForOwner(owner, params.entry.tenantId);

  const policyDecision = evaluateInboundWhatsAppPolicy({
    dmPolicy: session.dmPolicy,
    groupPolicy: session.groupPolicy,
    replyMode: session.replyMode,
    allowSelfChatCommands: session.allowSelfChatCommands,
    commandPrefix: session.commandPrefix,
    allowlistNumbers: safeParseAllowlist(session.allowlistJson),
    myPhoneJid: session.phoneJid,
    myLidJid: session.phoneLid,
    chatJid: params.chatJid,
    altChatJid: params.altChatJid,
    senderJid: params.senderJid,
    fromMe: params.fromMe,
    bodyText: params.bodyText,
  });

  if (!policyDecision.shouldHandle) return;

  // Acknowledge message read immediately with "👀" reaction before processing
  void sendWhatsAppReaction(params.entry, params.msgKey, "👀");

  const requestId = createRequestId();

  // 1. Handle Owner Self-Chat interactive Approval shortcuts ("YES", "NO", "YES 1", or "YES <id>")
  if (policyDecision.isSelfCommand) {
    const shortcut = parseWhatsAppApprovalCommand(policyDecision.cleanedPrompt);
    if (shortcut) {
      let targetApprovalId: string | null = null;
      const isBareOrIndexed =
        shortcut.approvalId === "latest" || shortcut.approvalId.startsWith("index:");

      if (isBareOrIndexed) {
        const pendingList = await prisma.approval.findMany({
          where: {
            tenantId: auth.tenantId,
            userId: auth.userId,
            status: "pending",
          },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { id: true },
        });
        const idx = shortcut.approvalId.startsWith("index:")
          ? Math.max(0, Number.parseInt(shortcut.approvalId.slice(6), 10) - 1)
          : 0;
        targetApprovalId = pendingList[idx]?.id ?? null;
      } else {
        targetApprovalId = shortcut.approvalId;
      }

      if (targetApprovalId) {
        try {
          if (shortcut.action === "approve") {
            const { approveAndExecuteAction } = await import("../registry/registry");
            const approved = await approveAndExecuteAction(auth, targetApprovalId, requestId);
            const rawOut = approved.result?.output;
            const outObj =
              rawOut && typeof rawOut === "object"
                ? (rawOut as Record<string, unknown>)
                : null;
            const extraLinks: string[] = [];
            if (typeof outObj?.hangoutLink === "string" && outObj.hangoutLink) {
              extraLinks.push(`Google Meet Link: ${outObj.hangoutLink}`);
            }
            if (typeof outObj?.htmlLink === "string" && outObj.htmlLink) {
              extraLinks.push(`Calendar Event: ${outObj.htmlLink}`);
            }
            await sendWhatsAppWebText(auth, {
              to: params.chatJid,
              text: [
                `Confirmed & done: *${approved.approval.previewTitle}*`,
                approved.approval.previewSummary,
                ...extraLinks,
              ]
                .filter(Boolean)
                .join("\n"),
              quotedWaMessageId: params.waMessageId,
              markAsAiReply: true,
            });
          } else {
            const rejected = await rejectApproval(auth, targetApprovalId, requestId);
            await sendWhatsAppWebText(auth, {
              to: params.chatJid,
              text: `Cancelled: *${rejected.previewTitle}*`,
              quotedWaMessageId: params.waMessageId,
              markAsAiReply: true,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Could not process confirmation.";
          await sendWhatsAppWebText(auth, {
            to: params.chatJid,
            text: `Could not complete confirmation: ${msg}`,
            quotedWaMessageId: params.waMessageId,
            markAsAiReply: true,
          });
        }
        return;
      }
      // If user sent explicit ID that doesn't exist, show brief failure; if bare "ok"/"yes" with no pending action, continue as normal message
      if (!isBareOrIndexed) {
        await sendWhatsAppWebText(auth, {
          to: params.chatJid,
          text: "No matching pending confirmation was found.",
          quotedWaMessageId: params.waMessageId,
          markAsAiReply: true,
        });
        return;
      }
    }
  }

  // 2. Wrap external WhatsApp content safely against prompt injection when coming from non-owner
  const recentMsgs = await prisma.whatsAppMessage.findMany({
    where: {
      tenantId: params.entry.tenantId,
      userId: params.entry.userId,
      chatJid: params.chatJid,
    },
    orderBy: { timestamp: "desc" },
    take: 6,
  });

  const historySnippet = recentMsgs
    .reverse()
    .map((m) => `${m.fromMe ? "Owner" : m.senderName || m.senderJid || "Contact"}: ${m.bodyText}`)
    .join("\n");

  const chatTitle = `WhatsApp: ${params.senderName || jidToPhone(params.chatJid) || params.chatJid}`;
  let conversation = await prisma.conversation.findFirst({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      title: chatTitle,
    },
    orderBy: { updatedAt: "desc" },
  });
  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        title: chatTitle,
        activeAgent: "general",
      },
    });
  }

  const orchestratorPrompt = policyDecision.isSelfCommand
    ? policyDecision.cleanedPrompt
    : [
        "Incoming WhatsApp message from an external contact. Draft a clear, concise, helpful WhatsApp reply in plain text.",
        `Sender: ${params.senderName || jidToPhone(params.chatJid)}`,
        historySnippet
          ? wrapUntrustedExternalData("tool_output", `whatsapp_thread:${params.chatJid}`, historySnippet)
          : "",
        wrapUntrustedExternalData(
          "tool_output",
          `whatsapp_message:${params.waMessageId}`,
          policyDecision.cleanedPrompt,
        ),
      ]
        .filter(Boolean)
        .join("\n\n");

  const { runMatrixOrchestrator } = await import("../../orchestrator/orchestrator");
  let result;
  try {
    result = await runMatrixOrchestrator({
      auth,
      conversationId: conversation.id,
      channel: "whatsapp",
      message: policyDecision.isSelfCommand
        ? orchestratorPrompt
        : orchestratorPrompt,
    });
  } catch (err) {
    if (policyDecision.isSelfCommand) {
      await sendWhatsAppWebText(auth, {
        to: params.chatJid,
        text: "MATRIX could not complete that request right now. Please try again in a moment.",
        quotedWaMessageId: params.waMessageId,
        markAsAiReply: true,
      });
    }
    throw err;
  }

  await prisma.whatsAppMessage.updateMany({
    where: {
      tenantId: params.entry.tenantId,
      userId: params.entry.userId,
      chatJid: params.chatJid,
      waMessageId: params.waMessageId,
    },
    data: { aiHandled: true },
  });

  if (policyDecision.replyMode === "direct_send") {
    const replyBody = formatMarkdownForWhatsApp(result.content);
    if (replyBody) {
      await sendWhatsAppWebText(auth, {
        to: params.chatJid,
        text: replyBody.slice(0, 3800),
        quotedWaMessageId: params.waMessageId,
        markAsAiReply: true,
      });
    }
  } else if (policyDecision.replyMode === "draft_approval" && result.content.trim()) {
    const recipientDisplay = params.senderName
      ? `${params.senderName} (${jidToPhone(params.chatJid) || params.chatJid})`
      : jidToPhone(params.chatJid) || params.chatJid;
    await createPendingApproval({
      auth,
      conversationId: conversation.id,
      toolName: "whatsapp_web_send",
      risk: "write",
      requestId,
      preview: {
        target: params.chatJid,
        title: `WhatsApp Web reply to ${recipientDisplay}`,
        summary: result.content.trim().slice(0, 220),
        payload: {
          to: params.chatJid,
          text: result.content.trim().slice(0, 3800),
          quotedWaMessageId: params.waMessageId,
        },
        consequences: [
          `Sends a reply from your connected WhatsApp Web device to ${recipientDisplay}.`,
        ],
      },
    });
  }

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "whatsapp_web.inbound_handled",
    resource: `whatsapp_chat:${params.chatJid}`,
    outcome: "success",
    detail: {
      isSelfCommand: policyDecision.isSelfCommand,
      replyMode: policyDecision.replyMode,
      pendingApprovals: result.pendingApprovals.length,
    },
  });
}

async function buildWelcomeGuideMessage(params: {
  tenantId: string;
  userId: string;
  phoneNumber?: string | null;
  displayName?: string | null;
}): Promise<string> {
  const prisma = getDb();
  const googleInt = await prisma.integration.findUnique({
    where: {
      tenantId_userId_provider: {
        tenantId: params.tenantId,
        userId: params.userId,
        provider: "google",
      },
    },
    select: { status: true, accountEmail: true, scopes: true },
  });

  const gwsConnected = googleInt?.status === "connected";
  const gwsLabel = gwsConnected
    ? `Connected (${googleInt.accountEmail || "Google Workspace"})`
    : "Not yet connected (connect under Integrations)";

  return [
    "*MATRIX Connected Successfully*",
    `Linked Account: ${params.displayName || "WhatsApp"} (${params.phoneNumber ? `+${params.phoneNumber}` : "Active"})`,
    `Google Workspace: ${gwsLabel}`,
    "AI Assistant: Ready",
    "",
    "*What you can ask right here on WhatsApp:*",
    '• *Gmail*: "Check my unread important emails" or "Search emails from Ishan"',
    '• *Calendar*: "What meetings do I have today?" or "Schedule a meeting with Ishan at 3 PM tomorrow"',
    '• *Drive & Docs*: "Find the Q4 proposal in Drive" or "Create an SOP document for QA"',
    '• *Web Search*: "Search latest AI productivity tools" or "What is the weather in Delhi today?"',
    '• *Tasks & Reminders*: "Remind me at 6 PM to call the supplier" or "Show my pending tasks"',
    '• *WhatsApp*: "Summarize unread WhatsApp chats" or "Send a WhatsApp message to Ishan"',
    "",
    "_Safety:_ Actions like sending emails, messages, or calendar invites always ask here first — simply reply *YES* to confirm or *NO* to cancel.",
  ].join("\n");
}

export async function sendWhatsAppWelcomeGuide(auth: AuthContext) {
  const session = await ensureSessionRow(auth.tenantId, auth.userId);
  const target = session.phoneJid || session.phoneLid || session.phoneNumber;
  if (!target) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "No linked WhatsApp phone number found yet. Connect & pair via QR first.",
    });
  }
  const text = await buildWelcomeGuideMessage({
    tenantId: auth.tenantId,
    userId: auth.userId,
    phoneNumber: session.phoneNumber,
    displayName: session.displayName,
  });
  const res = await sendWhatsAppWebText(auth, {
    to: target,
    text,
    markAsAiReply: true,
  });
  await getDb().whatsAppWebSession.update({
    where: { tenantId_userId: { tenantId: auth.tenantId, userId: auth.userId } },
    data: { welcomeSentAt: new Date() },
  });
  return res;
}

async function startSocketForUser(params: {
  tenantId: string;
  userId: string;
  pairingPhoneNumber?: string;
  forceRestart?: boolean;
  isAutoReconnect?: boolean;
}): Promise<void> {
  const scopeKey = makeScopeKey(params.tenantId, params.userId);

  // Single-flight guard: prevent overlapping Baileys sockets from kicking each other off WhatsApp
  const existingStart = startingSessions.get(scopeKey);
  if (existingStart && !params.forceRestart) {
    return existingStart;
  }

  // If a healthy active socket already exists and caller didn't request forceRestart, keep it
  const currentLive = activeSessions.get(scopeKey);
  if (currentLive && !params.forceRestart && (currentLive.sock.user || currentLive.connecting)) {
    return;
  }

  const startWork = (async () => {
    const existing = activeSessions.get(scopeKey);
    if (existing) {
      if (existing.reconnectTimer) clearTimeout(existing.reconnectTimer);
      activeSessions.delete(scopeKey);
      try {
        existing.sock.end(undefined);
      } catch {
        // Ignore cleanup errors
      }
    }

    const prisma = getDb();
    const rowBefore = await ensureSessionRow(params.tenantId, params.userId);
    const nextDbStatus =
      params.isAutoReconnect && rowBefore.phoneJid ? "reconnecting" : "connecting";
    await prisma.whatsAppWebSession.update({
      where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
      data: {
        status: nextDbStatus,
        lastError: null,
        qrDataUrl: null,
        qrText: null,
        pairingCode: null,
      },
    });

    const [{ state, saveCreds }, waVersion] = await Promise.all([
      useMatrixPrismaAuthState(params.tenantId, params.userId),
      getCachedWaWebVersion(),
    ]);

    const sock = makeWASocket({
      version: waVersion,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, silentLogger),
      },
      browser: Browsers.ubuntu("MATRIX OS"),
      logger: silentLogger,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      keepAliveIntervalMs: 25_000,
      connectTimeoutMs: 30_000,
      defaultQueryTimeoutMs: 30_000,
      retryRequestDelayMs: 500,
    });

    const entry: ActiveSessionEntry = {
      scopeKey,
      tenantId: params.tenantId,
      userId: params.userId,
      sock,
      connecting: true,
      reconnectAttempts: params.forceRestart ? 0 : (existing?.reconnectAttempts ?? 0),
      outgoingAiMessageIds: existing?.outgoingAiMessageIds ?? new Set<string>(),
    };
    activeSessions.set(scopeKey, entry);

    // Optional 8-char phone pairing code when user prefers phone number over QR camera scan
    if (params.pairingPhoneNumber && !state.creds.registered) {
      const cleanPhone = sanitizePhone(params.pairingPhoneNumber, "91");
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(cleanPhone);
          await prisma.whatsAppWebSession.update({
            where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
            data: { pairingCode: code, status: "qr_ready" },
          });
          emitWhatsAppEvent(params.tenantId, params.userId, {
            type: "session",
            status: "qr_ready",
            qrReady: true,
          });
        } catch (err) {
          logEvent("warn", "WhatsApp Web pairing code request failed", {
            scopeKey,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }, 1500);
    }

    sock.ev.on("creds.update", async () => {
      try {
        await saveCreds();
      } catch (err) {
        logEvent("error", "WhatsApp Web creds.update save failed", {
          scopeKey,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    sock.ev.on("connection.update", async (update: Partial<ConnectionState>) => {
      // Ignore stale events from a replaced socket
      if (activeSessions.get(scopeKey) !== entry) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          const dataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
          await prisma.whatsAppWebSession.update({
            where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
            data: {
              status: "qr_ready",
              qrText: qr,
              qrDataUrl: dataUrl,
              lastError: null,
            },
          });
          emitWhatsAppEvent(params.tenantId, params.userId, {
            type: "session",
            status: "qr_ready",
            qrReady: true,
          });
        } catch (err) {
          logEvent("error", "QR encode error", {
            scopeKey,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (connection === "open") {
        entry.connecting = false;
        entry.reconnectAttempts = 0;
        const prevSession = await ensureSessionRow(params.tenantId, params.userId);
        const meJid = sock.user?.id ? normalizeBareJid(sock.user.id) : null;
        const meLid = sock.user?.lid ? normalizeBareJid(sock.user.lid) : null;
        const phone = meJid ? jidToPhone(meJid) : null;
        await prisma.whatsAppWebSession.update({
          where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
          data: {
            status: "connected",
            phoneJid: meJid,
            phoneLid: meLid,
            phoneNumber: phone,
            displayName: sock.user?.name?.trim() || (phone ? `+${phone}` : "WhatsApp Linked"),
            qrDataUrl: null,
            qrText: null,
            pairingCode: null,
            lastError: null,
            lastConnectedAt: new Date(),
            lastSyncedAt: new Date(),
          },
        });
        emitWhatsAppEvent(params.tenantId, params.userId, {
          type: "session",
          status: "connected",
          phoneNumber: phone,
        });

        if (meJid) {
          void fetchAndStoreAvatar(entry, meJid, { isSelf: true, force: true });
        }

        // Send one-time welcome & capabilities guide directly to owner's WhatsApp on fresh link
        if (!prevSession.welcomeSentAt && meJid) {
          void (async () => {
            try {
              const owner = await prisma.user.findUnique({
                where: { id: params.userId },
                select: {
                  id: true,
                  email: true,
                  name: true,
                  role: true,
                  language: true,
                  memoryEnabled: true,
                },
              });
              if (!owner) return;
              await sendWhatsAppWelcomeGuide(makeSystemAuthForOwner(owner, params.tenantId));
            } catch (err) {
              logEvent("warn", "Failed to auto-send WhatsApp welcome guide", {
                scopeKey,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          })();
        }

        // Pull participating groups immediately upon connect
        void sock
          .groupFetchAllParticipating()
          .then(async (groups) => {
            for (const jid of Object.keys(groups)) {
              const g = groups[jid];
              if (!g) continue;
              await upsertChatRow({
                tenantId: params.tenantId,
                userId: params.userId,
                jid,
                name: g.subject,
                participantCount: g.participants?.length,
              });
            }
          })
          .catch(() => undefined);
      }

      if (connection === "close") {
        entry.connecting = false;
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const errorMessage =
          lastDisconnect?.error instanceof Error
            ? lastDisconnect.error.message
            : "WhatsApp Web connection closed.";
        const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        const replaced = statusCode === DisconnectReason.connectionReplaced;
        const badSession = statusCode === DisconnectReason.badSession;

        if (loggedOut) {
          activeSessions.delete(scopeKey);
          await Promise.all([
            clearWhatsAppWebAuth(params.tenantId, params.userId),
            clearSyncedChatsAndMessages(params.tenantId, params.userId),
          ]);
          await prisma.whatsAppWebSession.update({
            where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
            data: {
              status: "logged_out",
              phoneJid: null,
              phoneLid: null,
              phoneNumber: null,
              displayName: null,
              avatarUrl: null,
              welcomeSentAt: null,
              qrDataUrl: null,
              qrText: null,
              pairingCode: null,
              lastError: "Device logged out from WhatsApp phone app. Reconnect & scan QR.",
            },
          });
          emitWhatsAppEvent(params.tenantId, params.userId, {
            type: "session",
            status: "logged_out",
          });
          return;
        }

        if (replaced || badSession) {
          activeSessions.delete(scopeKey);
          await prisma.whatsAppWebSession.update({
            where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
            data: {
              status: "disconnected",
              lastError: replaced
                ? "WhatsApp session was opened elsewhere. Click Connect QR to resume here."
                : "WhatsApp session expired. Please click Connect QR to re-link.",
            },
          });
          emitWhatsAppEvent(params.tenantId, params.userId, {
            type: "session",
            status: "disconnected",
          });
          return;
        }

        const row = await ensureSessionRow(params.tenantId, params.userId);
        const shouldReconnect =
          row.autoReconnect &&
          activeSessions.get(scopeKey) === entry &&
          entry.reconnectAttempts < 15;

        if (shouldReconnect) {
          entry.reconnectAttempts += 1;
          const delayMs =
            statusCode === DisconnectReason.restartRequired
              ? 1200
              : Math.min(30_000, 2000 * Math.pow(1.4, Math.min(entry.reconnectAttempts - 1, 7)));
          await prisma.whatsAppWebSession.update({
            where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
            data: {
              status: "reconnecting",
              lastError:
                entry.reconnectAttempts >= 3
                  ? `Reconnecting WhatsApp link (${errorMessage})...`
                  : null,
            },
          });
          emitWhatsAppEvent(params.tenantId, params.userId, {
            type: "session",
            status: "reconnecting",
          });
          entry.reconnectTimer = setTimeout(() => {
            if (activeSessions.get(scopeKey) === entry) {
              void startSocketForUser({
                tenantId: params.tenantId,
                userId: params.userId,
                forceRestart: true,
                isAutoReconnect: true,
              });
            }
          }, Math.round(delayMs));
        } else {
          activeSessions.delete(scopeKey);
          await prisma.whatsAppWebSession.update({
            where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
            data: {
              status: "disconnected",
              qrDataUrl: null,
              qrText: null,
              lastError: errorMessage,
            },
          });
          emitWhatsAppEvent(params.tenantId, params.userId, {
            type: "session",
            status: "disconnected",
          });
        }
      }
    });

  sock.ev.on("messaging-history.set", async ({ chats, contacts, messages, lidPnMappings }) => {
    const lidPhoneMap = new Map<string, string>();
    if (Array.isArray(lidPnMappings)) {
      for (const m of lidPnMappings) {
        if (m.lid && m.pn) {
          const pnDigits = jidToPhone(m.pn);
          if (pnDigits) lidPhoneMap.set(normalizeBareJid(m.lid), pnDigits);
        }
      }
    }
    for (const contact of contacts) {
      if (!contact.id || isBroadcastOrSystemJid(contact.id)) continue;
      const mappedPhone =
        (contact.phoneNumber ? jidToPhone(contact.phoneNumber) : "") ||
        lidPhoneMap.get(normalizeBareJid(contact.id)) ||
        undefined;
      if (contact.lid && mappedPhone) {
        lidPhoneMap.set(normalizeBareJid(contact.lid), mappedPhone);
      }
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: contact.id,
        name: contact.name || contact.notify || contact.verifiedName,
        phoneNumber: mappedPhone,
      });
    }
    for (const chat of chats) {
      if (!chat.id || isBroadcastOrSystemJid(chat.id)) continue;
      const mappedPhone = lidPhoneMap.get(normalizeBareJid(chat.id));
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: chat.id,
        name: chat.name,
        phoneNumber: mappedPhone,
        unreadCount: typeof chat.unreadCount === "number" ? chat.unreadCount : undefined,
        isArchived: typeof chat.archived === "boolean" ? chat.archived : undefined,
        isPinned: Boolean(chat.pinned),
        lastMessageAt: chat.conversationTimestamp
          ? toTimestampDate(chat.conversationTimestamp)
          : undefined,
      });
    }
    for (const m of messages.slice(-150)) {
      await persistIncomingOrHistoryMessage({
        tenantId: params.tenantId,
        userId: params.userId,
        msg: m,
        incrementUnread: false,
        sock,
      });
    }
    await prisma.whatsAppWebSession.update({
      where: { tenantId_userId: { tenantId: params.tenantId, userId: params.userId } },
      data: { lastSyncedAt: new Date() },
    });
  });

  sock.ev.on("lid-mapping.update", async (mapping) => {
    const pnDigits = mapping.pn ? jidToPhone(mapping.pn) : "";
    if (mapping.lid && pnDigits) {
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: mapping.lid,
        phoneNumber: pnDigits,
      });
    }
  });

  sock.ev.on("chats.upsert", async (chats) => {
    for (const chat of chats) {
      if (!chat.id) continue;
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: chat.id,
        name: chat.name,
        unreadCount: typeof chat.unreadCount === "number" ? chat.unreadCount : undefined,
        isArchived: typeof chat.archived === "boolean" ? chat.archived : undefined,
        isPinned: Boolean(chat.pinned),
      });
    }
  });

  sock.ev.on("chats.update", async (updates) => {
    for (const upd of updates) {
      if (!upd.id) continue;
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: upd.id,
        unreadCount: typeof upd.unreadCount === "number" ? upd.unreadCount : undefined,
        isArchived: typeof upd.archived === "boolean" ? upd.archived : undefined,
        isPinned: typeof upd.pinned === "number" ? upd.pinned > 0 : undefined,
      });
    }
  });

  sock.ev.on("contacts.upsert", async (contacts) => {
    for (const c of contacts) {
      if (!c.id) continue;
      const displayName = c.name || c.notify || c.verifiedName;
      const mappedPhone = c.phoneNumber ? jidToPhone(c.phoneNumber) : undefined;
      if (!displayName && !mappedPhone) continue;
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: c.id,
        name: displayName,
        phoneNumber: mappedPhone,
      });
    }
  });

  sock.ev.on("groups.upsert", async (groups) => {
    for (const g of groups) {
      await upsertChatRow({
        tenantId: params.tenantId,
        userId: params.userId,
        jid: g.id,
        name: g.subject,
        participantCount: g.participants?.length,
      });
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    for (const msg of messages) {
      const saved = await persistIncomingOrHistoryMessage({
        tenantId: params.tenantId,
        userId: params.userId,
        msg,
        incrementUnread: type === "notify",
        sock,
      });
      if (saved.chatJid && saved.bodyText) {
        emitWhatsAppEvent(params.tenantId, params.userId, {
          type: "message",
          chatJid: saved.chatJid,
          waMessageId: saved.waMessageId,
          fromMe: saved.fromMe,
          direction: saved.fromMe ? "outbound" : "inbound",
        });
        if (type === "notify") {
          void fetchAndStoreAvatar(entry, saved.chatJid);
        }
      }
      if (!saved.stored || type !== "notify") continue;

      if (entry.outgoingAiMessageIds.has(saved.waMessageId)) {
        entry.outgoingAiMessageIds.delete(saved.waMessageId);
        continue;
      }

      let effectiveBodyText = saved.bodyText;
      if (
        (effectiveBodyText === "[Voice Note]" || effectiveBodyText === "[Audio]") &&
        type === "notify"
      ) {
        try {
          const owner = await getDb().user.findUnique({
            where: { id: params.userId },
            select: {
              id: true,
              email: true,
              name: true,
              role: true,
              language: true,
              memoryEnabled: true,
            },
          });
          if (owner) {
            const { transcribeWhatsAppAudioMessage } = await import("./voice");
            const stt = await transcribeWhatsAppAudioMessage({
              auth: makeSystemAuthForOwner(owner, params.tenantId),
              msg,
            });
            if (stt.transcript) {
              effectiveBodyText = stt.transcript;
              await getDb().whatsAppMessage.updateMany({
                where: {
                  tenantId: params.tenantId,
                  userId: params.userId,
                  chatJid: saved.chatJid,
                  waMessageId: saved.waMessageId,
                },
                data: { bodyText: `[Voice Transcript]: ${stt.transcript}` },
              });
            }
          }
        } catch {
          // Keep placeholder text if audio decryption/STT fails
        }
      }

      if (!saved.fromMe) {
        try {
          const owner = await getDb().user.findUnique({
            where: { id: params.userId },
            select: {
              id: true,
              email: true,
              name: true,
              role: true,
              language: true,
              memoryEnabled: true,
            },
          });
          if (owner) {
            const { resumeWaitingMissionsForEvent } = await import("../../missions/service");
            void resumeWaitingMissionsForEvent(
              makeSystemAuthForOwner(owner, params.tenantId),
              {
                eventType: "whatsapp_reply",
                targetRef: saved.chatJid,
                summary: effectiveBodyText,
              },
              createRequestId(),
            ).catch(() => undefined);
          }
        } catch {
          // Non-blocking mission wakeup
        }
      }

      void processInboundAiTurn({
        entry,
        chatJid: saved.chatJid,
        altChatJid: saved.altChatJid,
        waMessageId: saved.waMessageId,
        msgKey: msg.key,
        senderJid: saved.senderJid,
        senderName: saved.senderName,
        fromMe: saved.fromMe,
        bodyText: effectiveBodyText,
      }).catch((err) => {
        logEvent("error", "WhatsApp Web AI inbound bridge error", {
          scopeKey,
          chatJid: saved.chatJid,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  });

  sock.ev.on("messages.update", async (updates) => {
    for (const upd of updates) {
      const chatJid = upd.key?.remoteJid ? normalizeBareJid(upd.key.remoteJid) : "";
      const waMessageId = upd.key?.id ?? "";
      const rawStatus = upd.update?.status;
      if (!chatJid || !waMessageId || typeof rawStatus !== "number") continue;
      const mappedStatus: "sent" | "delivered" | "read" | null =
        rawStatus >= 4 ? "read" : rawStatus === 3 ? "delivered" : rawStatus === 2 ? "sent" : null;
      if (!mappedStatus) continue;
      await prisma.whatsAppMessage.updateMany({
        where: {
          tenantId: params.tenantId,
          userId: params.userId,
          chatJid,
          waMessageId,
        },
        data: { status: mappedStatus },
      });
      emitWhatsAppEvent(params.tenantId, params.userId, {
        type: "receipt",
        chatJid,
        waMessageId,
        status: mappedStatus,
      });
    }
  });

  sock.ev.on("message-receipt.update", async (receipts) => {
    for (const item of receipts) {
      const chatJid = item.key?.remoteJid ? normalizeBareJid(item.key.remoteJid) : "";
      const waMessageId = item.key?.id ?? "";
      if (!chatJid || !waMessageId) continue;
      const status: "sent" | "delivered" | "read" =
        item.receipt?.readTimestamp || item.receipt?.playedTimestamp
          ? "read"
          : item.receipt?.receiptTimestamp
            ? "delivered"
            : "sent";
      await prisma.whatsAppMessage.updateMany({
        where: {
          tenantId: params.tenantId,
          userId: params.userId,
          chatJid,
          waMessageId,
        },
        data: { status },
      });
      emitWhatsAppEvent(params.tenantId, params.userId, {
        type: "receipt",
        chatJid,
        waMessageId,
        status,
      });
    }
  });
  })();

  startingSessions.set(scopeKey, startWork);
  try {
    await startWork;
  } finally {
    if (startingSessions.get(scopeKey) === startWork) {
      startingSessions.delete(scopeKey);
    }
  }
}

async function getLiveConnectedSocket(auth: AuthContext): Promise<ActiveSessionEntry> {
  const scopeKey = makeScopeKey(auth.tenantId, auth.userId);
  let entry = activeSessions.get(scopeKey);
  if (!entry && (await hasSavedWhatsAppWebAuth(auth.tenantId, auth.userId))) {
    await startSocketForUser({
      tenantId: auth.tenantId,
      userId: auth.userId,
      isAutoReconnect: true,
    });
    entry = activeSessions.get(scopeKey);
  }
  if (entry && !entry.sock.user && (entry.connecting || startingSessions.has(scopeKey))) {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      entry = activeSessions.get(scopeKey);
      if (entry?.sock.user || !entry?.connecting) break;
    }
  }
  if (!entry || !entry.sock.user) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message:
        "WhatsApp Web is currently offline or reconnecting. Open WhatsApp Console and check the link status.",
    });
  }
  return entry;
}

export async function connectWhatsAppWebSession(
  auth: AuthContext,
  options?: { pairingPhoneNumber?: string },
) {
  await startSocketForUser({
    tenantId: auth.tenantId,
    userId: auth.userId,
    pairingPhoneNumber: options?.pairingPhoneNumber,
    forceRestart: true,
  });
  return getWhatsAppWebStatus(auth);
}

export async function disconnectWhatsAppWebSession(
  auth: AuthContext,
  options?: { logout?: boolean },
) {
  const scopeKey = makeScopeKey(auth.tenantId, auth.userId);
  const entry = activeSessions.get(scopeKey);
  if (entry) {
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
    activeSessions.delete(scopeKey);
    try {
      if (options?.logout) {
        await entry.sock.logout("User requested device unlink from MATRIX.");
      } else {
        entry.sock.end(undefined);
      }
    } catch {
      // Ignore disconnect errors during cleanup
    }
  }

  if (options?.logout) {
    await Promise.all([
      clearWhatsAppWebAuth(auth.tenantId, auth.userId),
      clearSyncedChatsAndMessages(auth.tenantId, auth.userId),
    ]);
  }

  const prisma = getDb();
  await ensureSessionRow(auth.tenantId, auth.userId);
  await prisma.whatsAppWebSession.update({
    where: { tenantId_userId: { tenantId: auth.tenantId, userId: auth.userId } },
    data: {
      status: options?.logout ? "logged_out" : "disconnected",
      qrDataUrl: null,
      qrText: null,
      pairingCode: null,
      lastError: null,
      ...(options?.logout
        ? {
            phoneJid: null,
            phoneLid: null,
            phoneNumber: null,
            displayName: null,
            avatarUrl: null,
            welcomeSentAt: null,
          }
        : {}),
    },
  });
  emitWhatsAppEvent(auth.tenantId, auth.userId, {
    type: "session",
    status: options?.logout ? "logged_out" : "disconnected",
  });

  return getWhatsAppWebStatus(auth);
}

export async function getWhatsAppWebStatus(auth: AuthContext) {
  const prisma = getDb();
  const row = await ensureSessionRow(auth.tenantId, auth.userId);
  const scopeKey = makeScopeKey(auth.tenantId, auth.userId);
  const entry = activeSessions.get(scopeKey);
  const hasSavedAuth = await hasSavedWhatsAppWebAuth(auth.tenantId, auth.userId);

  // Single-flight auto-resume saved session in-process if DB had connected/reconnecting state
  if (
    !entry &&
    !startingSessions.has(scopeKey) &&
    hasSavedAuth &&
    row.autoReconnect &&
    (row.status === "connected" || row.status === "reconnecting")
  ) {
    void startSocketForUser({
      tenantId: auth.tenantId,
      userId: auth.userId,
      isAutoReconnect: true,
    }).catch(() => undefined);
  }

  const [chatCount, unreadSum, messageCount] = await Promise.all([
    prisma.whatsAppChat.count({ where: { tenantId: auth.tenantId, userId: auth.userId } }),
    prisma.whatsAppChat.aggregate({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      _sum: { unreadCount: true },
    }),
    prisma.whatsAppMessage.count({ where: { tenantId: auth.tenantId, userId: auth.userId } }),
  ]);

  const socketActive = Boolean(entry?.sock.user);
  const resolvedStatus = socketActive
    ? "connected"
    : entry?.connecting || startingSessions.has(scopeKey)
      ? row.phoneJid && hasSavedAuth
        ? "reconnecting"
        : row.status
      : row.status === "connected"
        ? hasSavedAuth && row.autoReconnect
          ? "reconnecting"
          : "disconnected"
        : row.status;

  return {
    status: resolvedStatus,
    socketActive,
    hasSavedAuth,
    phoneJid: row.phoneJid,
    phoneLid: row.phoneLid,
    phoneNumber: row.phoneNumber,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    welcomeSentAt: row.welcomeSentAt,
    qrDataUrl: row.qrDataUrl,
    qrText: row.qrText,
    pairingCode: row.pairingCode,
    lastError: row.lastError,
    lastConnectedAt: row.lastConnectedAt,
    lastSyncedAt: row.lastSyncedAt,
    stats: {
      chats: chatCount,
      unreadMessages: unreadSum._sum.unreadCount ?? 0,
      syncedMessages: messageCount,
    },
    policy: {
      dmPolicy: row.dmPolicy,
      groupPolicy: row.groupPolicy,
      replyMode: row.replyMode,
      allowSelfChatCommands: row.allowSelfChatCommands,
      commandPrefix: row.commandPrefix,
      allowlistNumbers: safeParseAllowlist(row.allowlistJson),
      autoReconnect: row.autoReconnect,
    },
  };
}

export async function updateWhatsAppWebPolicy(
  auth: AuthContext,
  patch: WhatsAppWebPolicyUpdate,
) {
  await ensureSessionRow(auth.tenantId, auth.userId);
  await getDb().whatsAppWebSession.update({
    where: { tenantId_userId: { tenantId: auth.tenantId, userId: auth.userId } },
    data: {
      ...(patch.dmPolicy !== undefined ? { dmPolicy: patch.dmPolicy } : {}),
      ...(patch.groupPolicy !== undefined ? { groupPolicy: patch.groupPolicy } : {}),
      ...(patch.replyMode !== undefined ? { replyMode: patch.replyMode } : {}),
      ...(patch.allowSelfChatCommands !== undefined
        ? { allowSelfChatCommands: patch.allowSelfChatCommands }
        : {}),
      ...(patch.commandPrefix !== undefined
        ? { commandPrefix: patch.commandPrefix.trim() }
        : {}),
      ...(patch.allowlistNumbers !== undefined
        ? { allowlistJson: JSON.stringify(patch.allowlistNumbers.map((x) => x.trim()).filter(Boolean)) }
        : {}),
      ...(patch.autoReconnect !== undefined ? { autoReconnect: patch.autoReconnect } : {}),
    },
  });
  return getWhatsAppWebStatus(auth);
}

export async function syncWhatsAppWebNow(auth: AuthContext) {
  const entry = await getLiveConnectedSocket(auth);
  const prisma = getDb();
  const groups = await entry.sock.groupFetchAllParticipating();
  let groupCount = 0;
  for (const jid of Object.keys(groups)) {
    const g = groups[jid];
    if (!g) continue;
    groupCount += 1;
    await upsertChatRow({
      tenantId: auth.tenantId,
      userId: auth.userId,
      jid,
      name: g.subject,
      participantCount: g.participants?.length,
    });
  }

  // Resolve any @lid contacts via Baileys Signal LID mapping store
  const lidChats = await prisma.whatsAppChat.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      jid: { endsWith: "@lid" },
    },
    take: 100,
  });
  let resolvedLids = 0;
  for (const lc of lidChats) {
    let pnDigits: string | null = null;
    if (entry.sock.signalRepository?.lidMapping) {
      try {
        const pn = await entry.sock.signalRepository.lidMapping.getPNForLID(lc.jid);
        if (pn) pnDigits = jidToPhone(pn) || null;
      } catch {
        // Ignore single LID failure
      }
    }
    const bareLidDigits = lc.jid.split("@")[0] ?? "";
    const hasFakeLidName = lc.name === `+${bareLidDigits}` || lc.name === lc.jid;
    const hasFakeLidPhone = lc.phoneNumber === bareLidDigits;
    if (pnDigits || hasFakeLidName || hasFakeLidPhone) {
      await prisma.whatsAppChat.update({
        where: { id: lc.id },
        data: {
          ...(pnDigits ? { phoneNumber: pnDigits } : hasFakeLidPhone ? { phoneNumber: null } : {}),
          ...(hasFakeLidName
            ? { name: pnDigits ? `+${pnDigits}` : "WhatsApp Contact" }
            : {}),
        },
      });
      if (pnDigits) resolvedLids += 1;
    }
  }

  // Queue background profile picture fetch for top recent chats & self
  const recentNoAvatar = await prisma.whatsAppChat.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      avatarUrl: null,
    },
    orderBy: { lastMessageAt: "desc" },
    take: 25,
    select: { jid: true },
  });
  void (async () => {
    if (entry.sock.user?.id) {
      await fetchAndStoreAvatar(entry, entry.sock.user.id, { isSelf: true });
    }
    for (const c of recentNoAvatar) {
      await fetchAndStoreAvatar(entry, c.jid);
    }
  })();

  await prisma.whatsAppWebSession.update({
    where: { tenantId_userId: { tenantId: auth.tenantId, userId: auth.userId } },
    data: { lastSyncedAt: new Date() },
  });
  return {
    syncedGroups: groupCount,
    resolvedLids,
    syncedAt: new Date().toISOString(),
  };
}

export async function listWhatsAppWebChats(
  auth: AuthContext,
  options?: { query?: string; filter?: "all" | "unread" | "groups" | "archived"; limit?: number },
) {
  const prisma = getDb();
  const limit = Math.min(Math.max(options?.limit ?? 60, 1), 200);
  const q = options?.query?.trim();
  const chats = await prisma.whatsAppChat.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      ...(options?.filter === "archived"
        ? { isArchived: true }
        : options?.filter === "groups"
          ? { isGroup: true, isArchived: false }
          : options?.filter === "unread"
            ? { unreadCount: { gt: 0 }, isArchived: false }
            : { isArchived: false }),
      ...(q
        ? {
            OR: [
              { name: { contains: q } },
              { phoneNumber: { contains: q } },
              { jid: { contains: q } },
              { lastMessageText: { contains: q } },
            ],
          }
        : {}),
    },
    orderBy: [{ isPinned: "desc" }, { lastMessageAt: "desc" }, { updatedAt: "desc" }],
    take: limit,
  });
  return chats;
}

export async function readWhatsAppWebMessages(
  auth: AuthContext,
  chatJid: string,
  options?: { limit?: number },
) {
  const normalized = toWhatsAppJid(chatJid);
  const limit = Math.min(Math.max(options?.limit ?? 60, 1), 200);
  const messages = await getDb().whatsAppMessage.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      chatJid: normalized,
    },
    orderBy: { timestamp: "desc" },
    take: limit,
  });
  const chat = await getDb().whatsAppChat.findUnique({
    where: {
      tenantId_userId_jid: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        jid: normalized,
      },
    },
  });
  if (chat && !chat.avatarUrl) {
    const entry = activeSessions.get(makeScopeKey(auth.tenantId, auth.userId));
    if (entry?.sock.user) {
      void fetchAndStoreAvatar(entry, normalized);
    }
  }
  return {
    chat,
    messages: messages.reverse(),
  };
}

export async function searchWhatsAppWebMessages(
  auth: AuthContext,
  query: string,
  limit = 25,
) {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return getDb().whatsAppMessage.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      bodyText: { contains: trimmed },
    },
    orderBy: { timestamp: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
  });
}

export async function sendWhatsAppWebText(
  auth: AuthContext,
  input: { to: string; text: string; quotedWaMessageId?: string; markAsAiReply?: boolean },
) {
  const entry = await getLiveConnectedSocket(auth);
  const targetJid = toWhatsAppJid(input.to);
  let quotedBodyText: string | null = null;
  let quotedArg:
    | {
        key: { remoteJid: string; id: string; fromMe: boolean };
        message: { conversation: string };
      }
    | undefined;

  if (input.quotedWaMessageId?.trim()) {
    const quotedRow = await getDb().whatsAppMessage.findUnique({
      where: {
        tenantId_userId_chatJid_waMessageId: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          chatJid: targetJid,
          waMessageId: input.quotedWaMessageId.trim(),
        },
      },
    });
    if (quotedRow) {
      quotedBodyText = quotedRow.bodyText.slice(0, 260);
      quotedArg = {
        key: {
          remoteJid: targetJid,
          id: quotedRow.waMessageId,
          fromMe: quotedRow.fromMe,
        },
        message: { conversation: quotedRow.bodyText },
      };
    }
  }

  const sent = await entry.sock.sendMessage(
    targetJid,
    { text: input.text },
    quotedArg ? { quoted: quotedArg } : undefined,
  );
  const waMessageId = sent?.key?.id || `wa_sent_${Date.now()}`;
  if (input.markAsAiReply) {
    entry.outgoingAiMessageIds.add(waMessageId);
    if (entry.outgoingAiMessageIds.size > 500) {
      const oldest = entry.outgoingAiMessageIds.values().next().value;
      if (oldest) entry.outgoingAiMessageIds.delete(oldest);
    }
  }

  const now = new Date();
  await getDb().whatsAppMessage.upsert({
    where: {
      tenantId_userId_chatJid_waMessageId: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        chatJid: targetJid,
        waMessageId,
      },
    },
    create: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      chatJid: targetJid,
      waMessageId,
      fromMe: true,
      direction: "outbound",
      messageType: "text",
      bodyText: input.text,
      quotedBodyText,
      status: "sent",
      aiHandled: Boolean(input.markAsAiReply),
      timestamp: now,
    },
    update: {
      bodyText: input.text,
      quotedBodyText,
      status: "sent",
    },
  });

  await upsertChatRow({
    tenantId: auth.tenantId,
    userId: auth.userId,
    jid: targetJid,
    lastMessageText: input.text.slice(0, 300),
    lastDirection: "outbound",
    lastMessageAt: now,
  });

  emitWhatsAppEvent(auth.tenantId, auth.userId, {
    type: "message",
    chatJid: targetJid,
    waMessageId,
    fromMe: true,
    direction: "outbound",
  });

  return {
    success: true,
    waMessageId,
    chatJid: targetJid,
    sentAt: now.toISOString(),
  };
}

export async function sendWhatsAppWebDocument(
  auth: AuthContext,
  input: {
    to: string;
    buffer: Buffer;
    fileName: string;
    mimetype: string;
    caption?: string;
  },
) {
  const entry = await getLiveConnectedSocket(auth);
  const targetJid = toWhatsAppJid(input.to);
  const sent = await entry.sock.sendMessage(targetJid, {
    document: input.buffer,
    fileName: input.fileName,
    mimetype: input.mimetype,
    caption: input.caption,
  });
  const waMessageId = sent?.key?.id || `wa_doc_${Date.now()}`;
  const now = new Date();
  const body = input.caption
    ? `[Document: ${input.fileName}] ${input.caption}`
    : `[Document: ${input.fileName}]`;

  await getDb().whatsAppMessage.upsert({
    where: {
      tenantId_userId_chatJid_waMessageId: {
        tenantId: auth.tenantId,
        userId: auth.userId,
        chatJid: targetJid,
        waMessageId,
      },
    },
    create: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      chatJid: targetJid,
      waMessageId,
      fromMe: true,
      direction: "outbound",
      messageType: "document",
      bodyText: body,
      status: "sent",
      timestamp: now,
    },
    update: { status: "sent" },
  });

  await upsertChatRow({
    tenantId: auth.tenantId,
    userId: auth.userId,
    jid: targetJid,
    lastMessageText: body.slice(0, 300),
    lastDirection: "outbound",
    lastMessageAt: now,
  });

  return { success: true, waMessageId, chatJid: targetJid };
}

export async function manageWhatsAppWebChat(
  auth: AuthContext,
  input: {
    jid: string;
    action: "mark_read" | "archive" | "unarchive" | "pin" | "unpin" | "mute" | "unmute";
  },
) {
  const targetJid = toWhatsAppJid(input.jid);
  const entry = await getLiveConnectedSocket(auth);
  const prisma = getDb();

  const lastMsg = await prisma.whatsAppMessage.findFirst({
    where: { tenantId: auth.tenantId, userId: auth.userId, chatJid: targetJid },
    orderBy: { timestamp: "desc" },
  });
  const lastMessages = lastMsg
    ? [
        {
          key: { remoteJid: targetJid, id: lastMsg.waMessageId, fromMe: lastMsg.fromMe },
          messageTimestamp: Math.floor(lastMsg.timestamp.getTime() / 1000),
        },
      ]
    : [];

  switch (input.action) {
    case "mark_read": {
      if (lastMessages.length > 0) {
        await entry.sock.chatModify({ markRead: true, lastMessages }, targetJid);
      }
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { unreadCount: 0 },
      });
      break;
    }
    case "archive": {
      await entry.sock.chatModify({ archive: true, lastMessages }, targetJid);
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { isArchived: true },
      });
      break;
    }
    case "unarchive": {
      await entry.sock.chatModify({ archive: false, lastMessages }, targetJid);
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { isArchived: false },
      });
      break;
    }
    case "pin": {
      await entry.sock.chatModify({ pin: true }, targetJid);
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { isPinned: true },
      });
      break;
    }
    case "unpin": {
      await entry.sock.chatModify({ pin: false }, targetJid);
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { isPinned: false },
      });
      break;
    }
    case "mute": {
      await entry.sock.chatModify({ mute: 8 * 60 * 60 * 1000 }, targetJid);
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { isMuted: true },
      });
      break;
    }
    case "unmute": {
      await entry.sock.chatModify({ mute: null }, targetJid);
      await prisma.whatsAppChat.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, jid: targetJid },
        data: { isMuted: false },
      });
      break;
    }
  }

  return { success: true, jid: targetJid, action: input.action };
}
