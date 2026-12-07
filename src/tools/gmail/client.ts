import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { getValidGoogleAccessToken } from "./oauth";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
const GMAIL_MODIFY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

export interface GmailThreadSummary {
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet: string;
  messageCount: number;
  awaitingUserReply: boolean;
  labelIds?: string[];
  isUnread?: boolean;
}

export interface GmailLabelSummary {
  id: string;
  name: string;
  type: "system" | "user";
  messagesUnread?: number;
  threadsTotal?: number;
}

function getHeader(
  headers: Array<{ name?: string; value?: string }> | undefined,
  name: string,
): string {
  return (
    headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ??
    ""
  );
}

function decodeBase64Url(data?: string): string {
  if (!data) return "";
  try {
    return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return "";
  }
}

export async function searchGmailThreads(
  ctx: AuthContext,
  query: string,
  maxResults = 10,
): Promise<{
  accountConnected: boolean;
  query: string;
  threads: GmailThreadSummary[];
}> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_READ_SCOPE);

  const listUrl = `${GMAIL_API}/threads?q=${encodeURIComponent(query)}&maxResults=${Math.min(maxResults, 20)}`;
  const listRes = await fetchWithResilience(
    listUrl,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "gmail_search",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const listData = (await listRes.json()) as {
    threads?: Array<{ id: string; snippet?: string }>;
  };

  const threads: GmailThreadSummary[] = [];
  for (const t of listData.threads ?? []) {
    const threadRes = await fetchWithResilience(
      `${GMAIL_API}/threads/${encodeURIComponent(t.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      "gmail_thread_meta",
      { maxRetries: 1, timeoutMs: 10000 },
    );
    const threadData = (await threadRes.json()) as {
      id: string;
      messages?: Array<{
        snippet?: string;
        labelIds?: string[];
        payload?: { headers?: Array<{ name?: string; value?: string }> };
      }>;
    };

    const msgs = threadData.messages ?? [];
    const lastMsg = msgs[msgs.length - 1];
    const headers = lastMsg?.payload?.headers;
    const from = getHeader(headers, "From");
    const awaitingUserReply =
      Boolean(from) && !from.toLowerCase().includes(ctx.email.toLowerCase());
    const labelSet = new Set<string>();
    for (const msg of msgs) {
      for (const lid of msg.labelIds ?? []) labelSet.add(lid);
    }
    const labelIds = Array.from(labelSet);

    threads.push({
      threadId: threadData.id,
      subject: getHeader(headers, "Subject") || "(No subject)",
      from,
      to: getHeader(headers, "To"),
      date: getHeader(headers, "Date"),
      snippet: lastMsg?.snippet ?? t.snippet ?? "",
      messageCount: msgs.length,
      awaitingUserReply,
      labelIds,
      isUnread: labelSet.has("UNREAD"),
    });
  }

  return {
    accountConnected: true,
    query,
    threads,
  };
}

interface GmailMimePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailMimePart[];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

function htmlEmailToReadableText(html: string): string {
  const cleaned = html
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, inner: string) => {
        const label = inner.replace(/<[^>]+>/g, "").trim();
        if (!label || label === href) return href;
        return `${label} (${href})`;
      },
    )
    .replace(/<hr\b[^>]*>/gi, "\n---\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|section|article|header|footer|h[1-6]|tr|blockquote|ul|ol|pre)>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, " ");

  const decoded = decodeHtmlEntities(cleaned);
  return decoded
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").replace(/^\|\s*|\s*\|$/g, "").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractBodyFromPayload(payload?: GmailMimePart): string {
  if (!payload) return "";

  const walk = (part: GmailMimePart, preferredMime: string): string => {
    if (part.mimeType === preferredMime && part.body?.data) {
      return decodeBase64Url(part.body.data);
    }
    for (const child of part.parts ?? []) {
      const found = walk(child, preferredMime);
      if (found) return found;
    }
    return "";
  };

  const plain = walk(payload, "text/plain");
  if (plain.trim()) return decodeHtmlEntities(plain).replace(/\r\n?/g, "\n").trim();

  const html = walk(payload, "text/html");
  if (html.trim()) {
    return htmlEmailToReadableText(html);
  }

  return decodeBase64Url(payload.body?.data);
}

export async function readGmailThread(ctx: AuthContext, threadId: string) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_READ_SCOPE);
  const res = await fetchWithResilience(
    `${GMAIL_API}/threads/${encodeURIComponent(threadId)}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "gmail_read_thread",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    id: string;
    messages?: Array<{
      id: string;
      internalDate?: string;
      labelIds?: string[];
      payload?: GmailMimePart & {
        headers?: Array<{ name?: string; value?: string }>;
      };
    }>;
  };

  const labelSet = new Set<string>();
  const messages = (data.messages ?? []).map((m) => {
    const headers = m.payload?.headers;
    const rawBody = extractBodyFromPayload(m.payload);
    for (const lid of m.labelIds ?? []) labelSet.add(lid);

    return {
      messageId: m.id,
      from: getHeader(headers, "From"),
      to: getHeader(headers, "To"),
      subject: getHeader(headers, "Subject"),
      date: getHeader(headers, "Date"),
      labelIds: m.labelIds ?? [],
      bodyText: rawBody.slice(0, 6000),
    };
  });

  return {
    threadId: data.id,
    labelIds: Array.from(labelSet),
    isUnread: labelSet.has("UNREAD"),
    messages,
  };
}

function buildRawMimeEmail(params: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
}): string {
  const lines = [
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    "Content-Type: text/plain; charset=utf-8",
    ...(params.inReplyTo ? [`In-Reply-To: ${params.inReplyTo}`] : []),
    "",
    params.body,
  ];
  return Buffer.from(lines.join("\r\n"), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function createGmailDraft(
  ctx: AuthContext,
  params: { to: string; subject: string; body: string; threadId?: string },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_COMPOSE_SCOPE);
  const raw = buildRawMimeEmail(params);

  const res = await fetchWithResilience(
    `${GMAIL_API}/drafts`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          raw,
          ...(params.threadId ? { threadId: params.threadId } : {}),
        },
      }),
    },
    "gmail_draft",
    { maxRetries: 0, timeoutMs: 12000 },
  );

  const data = (await res.json()) as { id: string; message?: { id: string; threadId?: string } };
  return {
    draftId: data.id,
    messageId: data.message?.id,
    threadId: data.message?.threadId ?? params.threadId,
    status: "DRAFT_CREATED_NOT_SENT",
  };
}

export async function sendConfirmedGmailMessage(
  ctx: AuthContext,
  params: { to: string; subject: string; body: string; threadId?: string },
) {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_COMPOSE_SCOPE);
  const raw = buildRawMimeEmail(params);

  const res = await fetchWithResilience(
    `${GMAIL_API}/messages/send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        raw,
        ...(params.threadId ? { threadId: params.threadId } : {}),
      }),
    },
    "gmail_send",
    { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
  );

  const data = (await res.json()) as { id: string; threadId?: string };
  return {
    sent: true,
    messageId: data.id,
    threadId: data.threadId,
  };
}

export async function listGmailLabels(
  ctx: AuthContext,
): Promise<{ labels: GmailLabelSummary[] }> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_READ_SCOPE);
  const res = await fetchWithResilience(
    `${GMAIL_API}/labels`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "gmail_labels_list",
    { maxRetries: 1, timeoutMs: 10000 },
  );
  const data = (await res.json()) as {
    labels?: Array<{
      id: string;
      name: string;
      type?: string;
      messagesUnread?: number;
      threadsTotal?: number;
    }>;
  };
  return {
    labels: (data.labels ?? []).map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type === "system" ? "system" : "user",
      messagesUnread: l.messagesUnread,
      threadsTotal: l.threadsTotal,
    })),
  };
}

export async function createGmailLabel(
  ctx: AuthContext,
  params: { name: string },
): Promise<{ created: true; label: GmailLabelSummary }> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_MODIFY_SCOPE);
  const res = await fetchWithResilience(
    `${GMAIL_API}/labels`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: params.name.trim(),
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      }),
    },
    "gmail_create_label",
    { maxRetries: 0, timeoutMs: 10000 },
  );
  const created = (await res.json()) as { id: string; name: string; type?: string };
  return {
    created: true,
    label: {
      id: created.id,
      name: created.name,
      type: created.type === "system" ? "system" : "user",
    },
  };
}

export async function modifyGmailThreadLabels(
  ctx: AuthContext,
  params: {
    threadId: string;
    addLabelIds?: string[];
    removeLabelIds?: string[];
  },
): Promise<{ threadId: string; labelIds: string[]; isUnread: boolean }> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, GMAIL_MODIFY_SCOPE);
  const res = await fetchWithResilience(
    `${GMAIL_API}/threads/${encodeURIComponent(params.threadId)}/modify`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        addLabelIds: params.addLabelIds ?? [],
        removeLabelIds: params.removeLabelIds ?? [],
      }),
    },
    "gmail_modify_labels",
    { maxRetries: 0, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    id?: string;
    messages?: Array<{ labelIds?: string[] }>;
  };
  const labelSet = new Set<string>();
  for (const m of data.messages ?? []) {
    for (const lid of m.labelIds ?? []) labelSet.add(lid);
  }
  const labelIds = Array.from(labelSet);
  return {
    threadId: data.id || params.threadId,
    labelIds,
    isUnread: labelSet.has("UNREAD"),
  };
}

export async function markGmailThreadReadStatus(
  ctx: AuthContext,
  params: { threadId: string; read: boolean },
) {
  return modifyGmailThreadLabels(ctx, {
    threadId: params.threadId,
    addLabelIds: params.read ? [] : ["UNREAD"],
    removeLabelIds: params.read ? ["UNREAD"] : [],
  });
}
