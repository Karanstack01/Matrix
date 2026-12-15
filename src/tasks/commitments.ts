import { getDb, type AuthContext } from "../database/client";
import { recordAuditLog } from "../observability/audit";
import { searchGmailThreads } from "../tools/gmail/client";

export type CommitmentCategory = "user_owes" | "reply_owed" | "waiting_on_other";

export interface DetectedCommitmentCandidate {
  title: string;
  description: string;
  category: CommitmentCategory;
  responsibleContact?: string;
  sourceType: "chat" | "gmail" | "whatsapp";
  sourceRef: string;
  evidence: string;
  priority: "low" | "medium" | "high" | "urgent";
}

const USER_OWES_RX =
  /\b(i(?:'ll| will)|need to|promised to|let me)\s+(send|share|prepare|call|email|whatsapp|update|deliver|review|follow up|finish|finalize)\b([^.!?\n]{0,120})/i;

const WAITING_ON_OTHER_RX =
  /\b(waiting (?:on|for)|awaiting|asked .* to (?:send|share|sign|confirm)|please (?:send|share|return) .* by)\b([^.!?\n]{0,120})/i;

const URGENT_RX = /\b(urgent|asap|today|eod|overdue|immediately|priority)\b/i;

function normalizeTitle(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim().replace(/^[,:\-\s]+/, "");
  if (!cleaned) return "Follow up on commitment";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1, 140);
}

/**
 * Deterministic commitment extractor for authorized messages, emails, and WhatsApp texts.
 * Distinguishes what the user owes, who needs the user's reply, and what is owed by others.
 */
export function extractCommitmentFromText(params: {
  text: string;
  fromOwner: boolean;
  contactName?: string;
  sourceType: "chat" | "gmail" | "whatsapp";
  sourceRef: string;
  isUnansweredInbound?: boolean;
}): DetectedCommitmentCandidate | null {
  const text = params.text.trim();
  if (!text || text.length < 8) return null;

  const urgent = URGENT_RX.test(text);
  const priority = urgent ? "high" : "medium";

  if (params.fromOwner) {
    const match = text.match(USER_OWES_RX);
    if (match) {
      const verbAndObj = `${match[2] ?? ""} ${match[3] ?? ""}`.trim();
      return {
        title: normalizeTitle(verbAndObj),
        description: `Detected owner commitment from ${params.sourceType}.`,
        category: "user_owes",
        responsibleContact: params.contactName,
        sourceType: params.sourceType,
        sourceRef: params.sourceRef,
        evidence: text.slice(0, 260),
        priority,
      };
    }

    const waitMatch = text.match(WAITING_ON_OTHER_RX);
    if (waitMatch) {
      return {
        title: normalizeTitle(
          params.contactName
            ? `Waiting on ${params.contactName}: ${waitMatch[0]}`
            : waitMatch[0],
        ),
        description: `Dependency tracked from ${params.sourceType}.`,
        category: "waiting_on_other",
        responsibleContact: params.contactName,
        sourceType: params.sourceType,
        sourceRef: params.sourceRef,
        evidence: text.slice(0, 260),
        priority,
      };
    }
    return null;
  }

  // Inbound message from contact / customer / vendor
  if (
    params.isUnansweredInbound ||
    /\?/.test(text) ||
    /\b(please (?:send|share|confirm|let me know|update|review)|can you|could you|need your)\b/i.test(
      text,
    )
  ) {
    return {
      title: normalizeTitle(
        params.contactName
          ? `Reply to ${params.contactName}: ${text.slice(0, 90)}`
          : `Reply needed: ${text.slice(0, 100)}`,
      ),
      description: `Inbound message may require a reply (${params.sourceType}).`,
      category: "reply_owed",
      responsibleContact: params.contactName,
      sourceType: params.sourceType,
      sourceRef: params.sourceRef,
      evidence: text.slice(0, 260),
      priority,
    };
  }

  const vendorPromiseMatch = text.match(
    /\b(we will|i will|i'll|sending|will share)\b([^.!?\n]{0,120})/i,
  );
  if (vendorPromiseMatch) {
    return {
      title: normalizeTitle(
        params.contactName
          ? `Expect from ${params.contactName}: ${vendorPromiseMatch[2] ?? vendorPromiseMatch[0]}`
          : vendorPromiseMatch[0],
      ),
      description: `Tracked external commitment from ${params.sourceType}.`,
      category: "waiting_on_other",
      responsibleContact: params.contactName,
      sourceType: params.sourceType,
      sourceRef: params.sourceRef,
      evidence: text.slice(0, 260),
      priority,
    };
  }

  return null;
}

export async function detectAndProposeCommitments(
  ctx: AuthContext,
  requestId: string,
  options?: { includeGmail?: boolean },
): Promise<{
  scannedSources: string[];
  proposedCount: number;
  proposedTasks: Array<{
    id: string;
    title: string;
    category: string | null;
    sourceType: string | null;
    sourceRef: string | null;
    evidence: string | null;
  }>;
}> {
  const prisma = getDb();
  const scannedSources: string[] = ["chat", "whatsapp", "crm"];
  const candidates: DetectedCommitmentCandidate[] = [];

  // 1. Recent user chat turns
  const recentMessages = await prisma.message.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      role: "user",
    },
    orderBy: { createdAt: "desc" },
    take: 25,
  });

  for (const m of recentMessages) {
    const candidate = extractCommitmentFromText({
      text: m.content,
      fromOwner: true,
      sourceType: "chat",
      sourceRef: `conversation:${m.conversationId}#${m.id}`,
    });
    if (candidate) candidates.push(candidate);
  }

  // 2. Recent WhatsApp messages & chats with unread messages
  const [recentWaMsgs, waChats] = await Promise.all([
    prisma.whatsAppMessage.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId },
      orderBy: { timestamp: "desc" },
      take: 30,
    }),
    prisma.whatsAppChat.findMany({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        unreadCount: { gt: 0 },
        isArchived: false,
      },
      orderBy: { lastMessageAt: "desc" },
      take: 15,
    }),
  ]);

  const chatNameMap = new Map<string, string>();
  for (const c of waChats) {
    if (c.name || c.phoneNumber) {
      chatNameMap.set(c.jid, c.name || c.phoneNumber || c.jid);
    }
  }

  for (const msg of recentWaMsgs) {
    const isUnreadChat = waChats.some((c) => c.jid === msg.chatJid);
    const candidate = extractCommitmentFromText({
      text: msg.bodyText,
      fromOwner: msg.fromMe,
      contactName: msg.senderName || chatNameMap.get(msg.chatJid) || undefined,
      sourceType: "whatsapp",
      sourceRef: `whatsapp:${msg.chatJid}#${msg.waMessageId}`,
      isUnansweredInbound: !msg.fromMe && isUnreadChat,
    });
    if (candidate) candidates.push(candidate);
  }

  // 3. CRM open/waiting/follow-up interactions
  const crmPending = await prisma.customerInteraction.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      status: { in: ["waiting_reply", "follow_up_due"] },
    },
    orderBy: { updatedAt: "desc" },
    take: 15,
  });

  for (const row of crmPending) {
    candidates.push({
      title: normalizeTitle(
        `Reply/Follow up: ${row.customerName || row.customerEmail}${row.subject ? ` — ${row.subject}` : ""}`,
      ),
      description: `CRM interaction marked "${row.status}".`,
      category: row.status === "waiting_reply" ? "reply_owed" : "user_owes",
      responsibleContact: row.customerName || row.customerEmail,
      sourceType: "gmail",
      sourceRef: row.threadId ? `gmail:${row.threadId}` : `crm:${row.id}`,
      evidence: row.summary.slice(0, 260),
      priority: row.status === "follow_up_due" ? "high" : "medium",
    });
  }

  // 4. Optional live Gmail unread triage when connected
  if (options?.includeGmail !== false) {
    try {
      const gmailRes = await searchGmailThreads(ctx, "in:inbox is:unread", 5);
      scannedSources.push("gmail");
      for (const th of gmailRes.threads) {
        candidates.push({
          title: normalizeTitle(`Reply owed: ${th.from || "Sender"} — ${th.subject || "Email"}`),
          description: "Unread Gmail thread flagged during commitment scan.",
          category: "reply_owed",
          responsibleContact: th.from,
          sourceType: "gmail",
          sourceRef: `gmail:${th.threadId}`,
          evidence: (th.snippet || th.subject || "").slice(0, 260),
          priority: "medium",
        });
      }
    } catch {
      // Gmail may be disconnected or missing scope; fail silently so local sources still work
    }
  }

  // Deduplicate against existing user tasks (including dismissed so users aren't re-spammed)
  const existingTasks = await prisma.userTask.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    select: { title: true, sourceRef: true },
    take: 250,
  });
  const seenRefs = new Set(
    existingTasks.map((t) => t.sourceRef).filter((x): x is string => Boolean(x)),
  );
  const seenTitles = new Set(existingTasks.map((t) => t.title.trim().toLowerCase()));

  const createdRows: Array<{
    id: string;
    title: string;
    category: string | null;
    sourceType: string | null;
    sourceRef: string | null;
    evidence: string | null;
  }> = [];

  for (const cand of candidates) {
    const keyTitle = cand.title.trim().toLowerCase();
    if (seenRefs.has(cand.sourceRef) || seenTitles.has(keyTitle)) continue;

    seenRefs.add(cand.sourceRef);
    seenTitles.add(keyTitle);

    const row = await prisma.userTask.create({
      data: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        title: cand.title,
        description: cand.description,
        category: cand.category,
        responsibleContact: cand.responsibleContact ?? null,
        sourceType: cand.sourceType,
        sourceRef: cand.sourceRef,
        evidence: cand.evidence,
        status: "proposed",
        priority: cand.priority,
      },
      select: {
        id: true,
        title: true,
        category: true,
        sourceType: true,
        sourceRef: true,
        evidence: true,
      },
    });
    createdRows.push(row);
    if (createdRows.length >= 15) break;
  }

  await recordAuditLog({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    requestId,
    action: "user_task.commitments_scanned",
    resource: `tenant:${ctx.tenantId}`,
    outcome: "success",
    detail: { scannedSources, proposedCount: createdRows.length },
  });

  return {
    scannedSources,
    proposedCount: createdRows.length,
    proposedTasks: createdRows,
  };
}
