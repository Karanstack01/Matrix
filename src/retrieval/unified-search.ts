import { type AuthContext, getDb } from "../database/client";
import { recordAuditLog } from "../observability/audit";
import { listUserCalendars, listCalendarEvents } from "../tools/calendar/client";
import { searchGoogleDriveFiles } from "../tools/drive/client";
import { searchUserFileChunks } from "../tools/files/processor";
import { searchGmailThreads } from "../tools/gmail/client";
import { searchWhatsAppWebMessages } from "../tools/whatsapp/web-gateway";
import { scoreChunkRelevance } from "./chunker";

export interface UnifiedSearchHit {
  sourceSystem:
    | "chat"
    | "files"
    | "memory"
    | "tasks"
    | "missions"
    | "crm"
    | "whatsapp"
    | "gmail"
    | "calendar"
    | "drive";
  id: string;
  title: string;
  contactOrAuthor?: string;
  timestamp?: string;
  excerpt: string;
  sourceRef: string;
  relevanceScore: number;
  verifiedFact: boolean;
}

export interface UnifiedSearchResult {
  query: string;
  hits: UnifiedSearchHit[];
  sourcesSearched: string[];
  unavailableSources: Array<{ source: string; reason: string }>;
  ambiguous: boolean;
}

/**
 * Concurrent, tenant-isolated cross-source search across local MATRIX stores
 * (chat history, files, memory, tasks, missions, CRM, synced WhatsApp) and
 * optionally authorized Google Workspace sources (Gmail, Calendar, Drive).
 */
export async function searchAcrossWorkspace(
  ctx: AuthContext,
  rawQuery: string,
  options?: {
    limitPerSource?: number;
    includeGoogle?: boolean;
    requestId?: string;
  },
): Promise<UnifiedSearchResult> {
  const query = rawQuery.trim();
  const limit = Math.min(Math.max(options?.limitPerSource ?? 4, 1), 10);
  const prisma = getDb();
  const hits: UnifiedSearchHit[] = [];
  const sourcesSearched: string[] = [];
  const unavailableSources: Array<{ source: string; reason: string }> = [];

  if (!query) {
    return {
      query,
      hits: [],
      sourcesSearched,
      unavailableSources,
      ambiguous: false,
    };
  }

  const [
    chatMsgs,
    memories,
    userTasks,
    missions,
    crmRows,
    fileChunks,
    waResult,
  ] = await Promise.all([
    prisma.message.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId },
      orderBy: { createdAt: "desc" },
      take: 80,
      include: { conversation: { select: { title: true } } },
    }),
    prisma.memory.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId, enabled: true },
      orderBy: { updatedAt: "desc" },
      take: 60,
    }),
    prisma.userTask.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId },
      orderBy: { updatedAt: "desc" },
      take: 60,
    }),
    prisma.mission.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
    prisma.customerInteraction.findMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId },
      orderBy: { updatedAt: "desc" },
      take: 40,
    }),
    searchUserFileChunks(ctx, query, { limit }),
    searchWhatsAppWebMessages(ctx, query, limit).catch(() => []),
  ]);

  sourcesSearched.push("chat", "memory", "tasks", "missions", "crm", "files", "whatsapp");

  for (const m of chatMsgs) {
    const score = scoreChunkRelevance(query, `${m.conversation?.title ?? ""} ${m.content}`);
    if (score >= 0.28) {
      hits.push({
        sourceSystem: "chat",
        id: m.id,
        title: m.conversation?.title || "Workspace Conversation",
        contactOrAuthor: m.role === "user" ? ctx.name : "MATRIX",
        timestamp: m.createdAt.toISOString(),
        excerpt: m.content.slice(0, 220),
        sourceRef: `/workspace?conversationId=${m.conversationId}`,
        relevanceScore: score,
        verifiedFact: true,
      });
    }
  }

  for (const mem of memories) {
    const score = scoreChunkRelevance(query, `${mem.key} ${mem.value}`);
    if (score >= 0.25) {
      hits.push({
        sourceSystem: "memory",
        id: mem.id,
        title: `${mem.memoryType}: ${mem.key}`,
        timestamp: mem.updatedAt.toISOString(),
        excerpt: mem.value.slice(0, 220),
        sourceRef: "/workspace/memory",
        relevanceScore: score + (mem.confirmed ? 0.1 : 0),
        verifiedFact: mem.confirmed,
      });
    }
  }

  for (const t of userTasks) {
    const score = scoreChunkRelevance(
      query,
      `${t.title} ${t.description ?? ""} ${t.evidence ?? ""} ${t.responsibleContact ?? ""}`,
    );
    if (score >= 0.25) {
      hits.push({
        sourceSystem: "tasks",
        id: t.id,
        title: `[${t.status}] ${t.title}`,
        contactOrAuthor: t.responsibleContact ?? undefined,
        timestamp: (t.dueAt ?? t.updatedAt).toISOString(),
        excerpt: (t.evidence || t.description || t.title).slice(0, 220),
        sourceRef: t.sourceRef || "/workspace/tasks",
        relevanceScore: score,
        verifiedFact: true,
      });
    }
  }

  for (const ms of missions) {
    const score = scoreChunkRelevance(query, `${ms.title} ${ms.goal} ${ms.outcomeSummary ?? ""}`);
    if (score >= 0.25) {
      hits.push({
        sourceSystem: "missions",
        id: ms.id,
        title: `[Mission · ${ms.status}] ${ms.title}`,
        timestamp: ms.updatedAt.toISOString(),
        excerpt: (ms.outcomeSummary || ms.goal).slice(0, 220),
        sourceRef: "/workspace/tasks",
        relevanceScore: score,
        verifiedFact: true,
      });
    }
  }

  for (const crm of crmRows) {
    const score = scoreChunkRelevance(
      query,
      `${crm.customerName ?? ""} ${crm.customerEmail} ${crm.company ?? ""} ${crm.subject ?? ""} ${crm.summary}`,
    );
    if (score >= 0.25) {
      hits.push({
        sourceSystem: "crm",
        id: crm.id,
        title: crm.subject || `${crm.customerName || crm.customerEmail} (${crm.status})`,
        contactOrAuthor: crm.customerName || crm.customerEmail,
        timestamp: crm.updatedAt.toISOString(),
        excerpt: crm.summary.slice(0, 220),
        sourceRef: crm.threadId ? `/workspace/gmail?threadId=${crm.threadId}` : "/workspace/gmail",
        relevanceScore: score,
        verifiedFact: true,
      });
    }
  }

  for (const fc of fileChunks) {
    hits.push({
      sourceSystem: "files",
      id: `${fc.fileId}_${fc.chunkIndex}`,
      title: `${fc.fileName} (chunk ${fc.chunkIndex + 1})`,
      excerpt: fc.content.slice(0, 220),
      sourceRef: `/workspace/files?fileId=${fc.fileId}`,
      relevanceScore: fc.score,
      verifiedFact: true,
    });
  }

  for (const wa of waResult.slice(0, limit)) {
    const score = Math.max(0.35, scoreChunkRelevance(query, `${wa.senderName ?? ""} ${wa.bodyText}`));
    hits.push({
      sourceSystem: "whatsapp",
      id: wa.id,
      title: `WhatsApp · ${wa.senderName || wa.chatJid}`,
      contactOrAuthor: wa.senderName || wa.chatJid,
      timestamp:
        wa.timestamp instanceof Date ? wa.timestamp.toISOString() : String(wa.timestamp),
      excerpt: wa.bodyText.slice(0, 220),
      sourceRef: `/workspace/whatsapp?jid=${encodeURIComponent(wa.chatJid)}`,
      relevanceScore: score,
      verifiedFact: true,
    });
  }

  if (options?.includeGoogle !== false) {
    const now = new Date();
    const minWindow = new Date(now.getTime() - 14 * 86400_000).toISOString();
    const maxWindow = new Date(now.getTime() + 30 * 86400_000).toISOString();

    await Promise.all([
      searchGmailThreads(ctx, query, limit)
        .then((res) => {
          sourcesSearched.push("gmail");
          for (const th of res.threads) {
            hits.push({
              sourceSystem: "gmail",
              id: th.threadId,
              title: th.subject || "(No subject)",
              contactOrAuthor: th.from,
              timestamp: th.date,
              excerpt: (th.snippet || th.subject || "").slice(0, 220),
              sourceRef: `https://mail.google.com/mail/u/0/#inbox/${th.threadId}`,
              relevanceScore: 0.78,
              verifiedFact: true,
            });
          }
        })
        .catch((err: unknown) => {
          unavailableSources.push({
            source: "gmail",
            reason: err instanceof Error ? err.message : "Gmail unavailable",
          });
        }),
      (async () => {
        try {
          await listUserCalendars(ctx);
          const calRes = await listCalendarEvents(ctx, {
            timeMin: minWindow,
            timeMax: maxWindow,
            q: query,
          });
          sourcesSearched.push("calendar");
          for (const ev of calRes.events.slice(0, limit)) {
            hits.push({
              sourceSystem: "calendar",
              id: ev.id,
              title: ev.summary || "Calendar Event",
              contactOrAuthor: ev.attendees
                ?.map((a) => a.displayName || a.email || "")
                .filter(Boolean)
                .join(", "),
              timestamp: ev.start,
              excerpt: `${ev.start} - ${ev.end}${ev.location ? ` @ ${ev.location}` : ""}`,
              sourceRef: ev.htmlLink || "/workspace/calendar",
              relevanceScore: 0.72,
              verifiedFact: true,
            });
          }
        } catch (err) {
          unavailableSources.push({
            source: "calendar",
            reason: err instanceof Error ? err.message : "Calendar unavailable",
          });
        }
      })(),
      searchGoogleDriveFiles(ctx, query, limit)
        .then((res) => {
          sourcesSearched.push("drive");
          for (const f of res.files) {
            hits.push({
              sourceSystem: "drive",
              id: f.id,
              title: f.name,
              timestamp: f.modifiedTime,
              excerpt: `${f.mimeType}`,
              sourceRef: f.webViewLink || "/workspace/files",
              relevanceScore: 0.74,
              verifiedFact: true,
            });
          }
        })
        .catch((err: unknown) => {
          unavailableSources.push({
            source: "drive",
            reason: err instanceof Error ? err.message : "Drive unavailable",
          });
        }),
    ]);
  }

  const ranked = hits
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, limit * 5);

  const uniqueSources = new Set(ranked.map((h) => h.sourceSystem));
  const ambiguous = ranked.length > 1 && uniqueSources.size > 2;

  if (options?.requestId) {
    await recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: options.requestId,
      action: "search.unified_executed",
      resource: `tenant:${ctx.tenantId}`,
      outcome: "success",
      detail: {
        queryLength: query.length,
        sourcesSearched,
        hitCount: ranked.length,
      },
    });
  }

  return {
    query,
    hits: ranked,
    sourcesSearched,
    unavailableSources,
    ambiguous,
  };
}
