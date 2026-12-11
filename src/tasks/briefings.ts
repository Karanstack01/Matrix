import { type AuthContext, getDb } from "../database/client";
import { searchAcrossWorkspace } from "../retrieval/unified-search";
import { listCalendarEvents, listUserCalendars } from "../tools/calendar/client";
import { searchGmailThreads } from "../tools/gmail/client";

export interface TodayBriefingSummary {
  generatedAt: string;
  counts: {
    openTasks: number;
    proposedCommitments: number;
    pendingReminders: number;
    pendingApprovals: number;
    activeMissions: number;
    unreadWhatsAppChats: number;
    crmWaitingReplies: number;
    upcomingMeetings: number;
  };
  openTasks: Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
    dueAt: string | null;
    sourceType: string | null;
  }>;
  proposedTasks: Array<{
    id: string;
    title: string;
    category: string | null;
    sourceType: string | null;
    evidence: string | null;
  }>;
  pendingReminders: Array<{
    id: string;
    title: string;
    scheduledFor: string;
    channel: string;
  }>;
  pendingApprovals: Array<{
    id: string;
    toolName: string;
    previewTitle: string;
  }>;
  activeMissions: Array<{
    id: string;
    title: string;
    status: string;
    progress: number;
  }>;
  upcomingMeetings: Array<{
    id: string;
    summary: string;
    start: string;
    end: string;
    attendees?: string[];
    htmlLink?: string;
  }>;
  unreadChats: Array<{
    jid: string;
    name: string;
    unreadCount: number;
    lastMessageText: string | null;
  }>;
}

export async function buildTodayBriefingSummary(
  ctx: AuthContext,
): Promise<TodayBriefingSummary> {
  const prisma = getDb();
  const now = new Date();
  const in24h = new Date(now.getTime() + 24 * 60 * 60_000);

  const [tasks, reminders, approvals, missions, waChats, crmCount] = await Promise.all([
    prisma.userTask.findMany({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        status: { in: ["proposed", "pending", "in_progress", "waiting", "blocked"] },
      },
      orderBy: [{ dueAt: "asc" }, { updatedAt: "desc" }],
      take: 30,
    }),
    prisma.reminder.findMany({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        status: { in: ["pending", "delivered"] },
      },
      orderBy: { scheduledFor: "asc" },
      take: 15,
    }),
    prisma.approval.findMany({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        status: "pending",
      },
      orderBy: { createdAt: "desc" },
      take: 15,
    }),
    prisma.mission.findMany({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        status: { in: ["awaiting_approval", "running", "blocked", "paused", "queued"] },
      },
      orderBy: { updatedAt: "desc" },
      take: 15,
    }),
    prisma.whatsAppChat.findMany({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        unreadCount: { gt: 0 },
        isArchived: false,
      },
      orderBy: { lastMessageAt: "desc" },
      take: 10,
    }),
    prisma.customerInteraction.count({
      where: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        status: { in: ["waiting_reply", "follow_up_due"] },
      },
    }),
  ]);

  let upcomingMeetings: TodayBriefingSummary["upcomingMeetings"] = [];
  try {
    await listUserCalendars(ctx);
    const cal = await listCalendarEvents(ctx, {
      timeMin: now.toISOString(),
      timeMax: in24h.toISOString(),
    });
    upcomingMeetings = cal.events.slice(0, 8).map((ev) => ({
      id: ev.id,
      summary: ev.summary || "Scheduled Meeting",
      start: ev.start,
      end: ev.end,
      attendees: ev.attendees?.map((a) => a.displayName || a.email || "").filter(Boolean),
      htmlLink: ev.htmlLink,
    }));
  } catch {
    upcomingMeetings = [];
  }

  const proposedTasks = tasks.filter((t) => t.status === "proposed");
  const openTasks = tasks.filter((t) => t.status !== "proposed");

  return {
    generatedAt: now.toISOString(),
    counts: {
      openTasks: openTasks.length,
      proposedCommitments: proposedTasks.length,
      pendingReminders: reminders.filter((r) => r.status === "pending").length,
      pendingApprovals: approvals.length,
      activeMissions: missions.length,
      unreadWhatsAppChats: waChats.length,
      crmWaitingReplies: crmCount,
      upcomingMeetings: upcomingMeetings.length,
    },
    openTasks: openTasks.slice(0, 8).map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      dueAt: t.dueAt ? t.dueAt.toISOString() : null,
      sourceType: t.sourceType,
    })),
    proposedTasks: proposedTasks.slice(0, 8).map((t) => ({
      id: t.id,
      title: t.title,
      category: t.category,
      sourceType: t.sourceType,
      evidence: t.evidence,
    })),
    pendingReminders: reminders.slice(0, 8).map((r) => ({
      id: r.id,
      title: r.title,
      scheduledFor: r.scheduledFor.toISOString(),
      channel: r.channel,
    })),
    pendingApprovals: approvals.slice(0, 8).map((a) => ({
      id: a.id,
      toolName: a.toolName,
      previewTitle: a.previewTitle,
    })),
    activeMissions: missions.slice(0, 6).map((m) => ({
      id: m.id,
      title: m.title,
      status: m.status,
      progress: m.progress,
    })),
    upcomingMeetings,
    unreadChats: waChats.slice(0, 6).map((c) => ({
      jid: c.jid,
      name: c.name || c.phoneNumber || c.jid,
      unreadCount: c.unreadCount,
      lastMessageText: c.lastMessageText,
    })),
  };
}

/**
 * Prepares an evidence-backed meeting brief for the next upcoming (or queried) meeting,
 * joining Calendar attendees with authorized CRM, Relationship Memory, Tasks, WhatsApp, and Gmail.
 */
export async function prepareMeetingBrief(
  ctx: AuthContext,
  options?: { query?: string; requestId?: string },
) {
  const now = new Date();
  const in7d = new Date(now.getTime() + 7 * 24 * 60 * 60_000);

  let targetEvent: {
    id: string;
    summary: string;
    start: string;
    end: string;
    attendees?: string[];
    location?: string;
    description?: string;
    htmlLink?: string;
  } | null = null;
  let calendarUnavailableReason: string | null = null;

  try {
    await listUserCalendars(ctx);
    const cal = await listCalendarEvents(ctx, {
      timeMin: now.toISOString(),
      timeMax: in7d.toISOString(),
      q: options?.query,
    });
    const first = cal.events[0];
    if (first) {
      targetEvent = {
        id: first.id,
        summary: first.summary || "Scheduled Meeting",
        start: first.start,
        end: first.end,
        attendees: first.attendees?.map((a) => a.displayName || a.email || "").filter(Boolean),
        location: first.location,
        description: first.description,
        htmlLink: first.htmlLink,
      };
    }
  } catch (err) {
    calendarUnavailableReason =
      err instanceof Error ? err.message : "Google Calendar is not connected.";
  }

  const searchTerms = [
    options?.query?.trim(),
    targetEvent?.summary,
    ...(targetEvent?.attendees ?? []).slice(0, 2),
  ]
    .filter((x): x is string => Boolean(x && x.length >= 2))
    .join(" ")
    .slice(0, 120);

  const crossContext = searchTerms
    ? await searchAcrossWorkspace(ctx, searchTerms, {
        limitPerSource: 3,
        includeGoogle: false,
        requestId: options?.requestId,
      })
    : { hits: [], unavailableSources: [], sourcesSearched: [], ambiguous: false, query: "" };

  let relatedEmails: Array<{
    threadId: string;
    subject: string;
    from: string;
    date: string;
    snippet: string;
  }> = [];
  if (searchTerms) {
    try {
      const gm = await searchGmailThreads(ctx, targetEvent?.summary || options?.query || "", 3);
      relatedEmails = gm.threads;
    } catch {
      relatedEmails = [];
    }
  }

  return {
    meeting: targetEvent,
    calendarUnavailableReason,
    relatedContextHits: crossContext.hits,
    relatedEmails,
  };
}
