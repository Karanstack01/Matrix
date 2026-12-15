import { z } from "zod";
import { MatrixError } from "../../shared/errors";

/**
 * Normalizes a WhatsApp recipient number (defaults 10-digit numbers to country code "91").
 */
export function sanitizePhone(raw: string, defaultCountryCode = "91"): string {
  const digits = String(raw || "").replace(/\D+/g, "");
  const cleanCc = defaultCountryCode.replace(/\D+/g, "") || "91";

  if (!digits) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Recipient WhatsApp phone number is required.",
    });
  }

  let normalized = digits;
  if (normalized.length === 11 && normalized.startsWith("0")) {
    normalized = normalized.slice(1);
  }
  if (normalized.length === 10) {
    normalized = `${cleanCc}${normalized}`;
  }

  if (normalized.length < 10 || normalized.length > 15) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: `Invalid WhatsApp phone number "${raw}". Expected 10 to 15 digits with country code.`,
    });
  }

  return normalized;
}

export const WA_WEB_DM_POLICIES = [
  "off",
  "self_only",
  "prefix_command",
  "allowlist",
  "all_dms",
] as const;
export type WaWebDmPolicy = (typeof WA_WEB_DM_POLICIES)[number];

export const WA_WEB_GROUP_POLICIES = [
  "off",
  "prefix_command",
  "allowlist",
] as const;
export type WaWebGroupPolicy = (typeof WA_WEB_GROUP_POLICIES)[number];

export const WA_WEB_REPLY_MODES = ["draft_approval", "auto_reply"] as const;
export type WaWebReplyMode = (typeof WA_WEB_REPLY_MODES)[number];

export const WhatsAppWebPolicySchema = z.object({
  dmPolicy: z.enum(WA_WEB_DM_POLICIES).optional(),
  groupPolicy: z.enum(WA_WEB_GROUP_POLICIES).optional(),
  replyMode: z.enum(WA_WEB_REPLY_MODES).optional(),
  allowSelfChatCommands: z.boolean().optional(),
  commandPrefix: z.string().min(1).max(24).optional(),
  allowlistNumbers: z.array(z.string().min(4).max(80)).max(200).optional(),
  autoReconnect: z.boolean().optional(),
});

export type WhatsAppWebPolicyUpdate = z.infer<typeof WhatsAppWebPolicySchema>;

export const WhatsAppWebSendSchema = z.object({
  to: z.string().min(3).max(120),
  text: z.string().min(1).max(4000),
  quotedWaMessageId: z.string().max(120).optional(),
});

export const WhatsAppWebManageChatSchema = z.object({
  jid: z.string().min(5).max(120),
  action: z.enum(["mark_read", "archive", "unarchive", "pin", "unpin", "mute", "unmute"]),
});

export function isLidJid(jid: string): boolean {
  return jid.endsWith("@lid");
}

/**
 * Extracts raw phone digits ONLY from real phone JIDs (`919876543210:12@s.whatsapp.net` -> `919876543210`).
 * Never returns internal Meta LID (`@lid`) or group (`@g.us`) IDs as fake phone numbers.
 */
export function jidToPhone(jid: string): string {
  const trimmed = jid.trim();
  if (!trimmed || trimmed.endsWith("@lid") || trimmed.endsWith("@g.us")) {
    return "";
  }
  if (trimmed.includes("@") && !trimmed.endsWith("@s.whatsapp.net")) {
    return "";
  }
  const bare = trimmed.split("@")[0] ?? "";
  return (bare.split(":")[0] ?? "").replace(/\D+/g, "");
}

/**
 * Normalizes a JID without device suffix (`919876543210:12@s.whatsapp.net` -> `919876543210@s.whatsapp.net`).
 */
export function normalizeBareJid(jid: string): string {
  const trimmed = jid.trim();
  const [userPart, domainPart] = trimmed.split("@");
  if (!userPart || !domainPart) return trimmed;
  const bareUser = userPart.split(":")[0] ?? userPart;
  return `${bareUser}@${domainPart}`;
}

/**
 * Converts a phone number or JID into a WhatsApp target JID.
 */
export function toWhatsAppJid(target: string, defaultCountryCode = "91"): string {
  const trimmed = target.trim();
  if (
    trimmed.endsWith("@s.whatsapp.net") ||
    trimmed.endsWith("@g.us") ||
    trimmed.endsWith("@lid")
  ) {
    return normalizeBareJid(trimmed);
  }
  const normalizedPhone = sanitizePhone(trimmed, defaultCountryCode);
  return `${normalizedPhone}@s.whatsapp.net`;
}

export function isGroupJid(jid: string): boolean {
  return jid.endsWith("@g.us");
}

export function isBroadcastOrSystemJid(jid: string): boolean {
  return (
    jid === "status@broadcast" ||
    jid.endsWith("@broadcast") ||
    jid.endsWith("@newsletter")
  );
}

export interface PolicyEvaluationInput {
  dmPolicy: string;
  groupPolicy: string;
  replyMode: string;
  allowSelfChatCommands: boolean;
  commandPrefix: string;
  allowlistNumbers: string[];
  myPhoneJid?: string | null;
  myLidJid?: string | null;
  chatJid: string;
  altChatJid?: string | null;
  senderJid?: string | null;
  fromMe: boolean;
  bodyText: string;
}

export interface PolicyEvaluationDecision {
  shouldHandle: boolean;
  isSelfCommand: boolean;
  replyMode: "direct_send" | "draft_approval" | "ignore";
  cleanedPrompt: string;
  reason: string;
}

function matchesAllowlist(
  allowlist: string[],
  chatJid: string,
  senderJid?: string | null,
): boolean {
  const normalizedAllow = new Set<string>();
  for (const item of allowlist) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    normalizedAllow.add(trimmed.toLowerCase());
    const bare = normalizeBareJid(trimmed).toLowerCase();
    normalizedAllow.add(bare);
    const digits = trimmed.replace(/\D+/g, "");
    if (digits) normalizedAllow.add(digits);
  }

  const candidates = [
    chatJid.toLowerCase(),
    normalizeBareJid(chatJid).toLowerCase(),
    jidToPhone(chatJid),
    senderJid?.toLowerCase() ?? "",
    senderJid ? normalizeBareJid(senderJid).toLowerCase() : "",
    senderJid ? jidToPhone(senderJid) : "",
  ].filter(Boolean);

  return candidates.some((c) => normalizedAllow.has(c));
}

function stripCommandPrefix(body: string, prefix: string): { matched: boolean; stripped: string } {
  const trimmed = body.trim();
  const cleanPrefix = prefix.trim() || "/matrix";
  const lower = trimmed.toLowerCase();
  const candidates = [cleanPrefix.toLowerCase(), "@matrix", "/matrix"];
  for (const cand of candidates) {
    if (lower === cand || lower.startsWith(`${cand} `) || lower.startsWith(`${cand}:`)) {
      const rest = trimmed.slice(cand.length).replace(/^[:\s]+/, "").trim();
      return { matched: true, stripped: rest };
    }
  }
  return { matched: false, stripped: trimmed };
}

/**
 * Evaluates Perisclaw-style DM / Group / Owner Self-Chat policies deterministically.
 */
export function evaluateInboundWhatsAppPolicy(
  input: PolicyEvaluationInput,
): PolicyEvaluationDecision {
  const trimmed = input.bodyText.trim();
  if (!trimmed || isBroadcastOrSystemJid(input.chatJid)) {
    return {
      shouldHandle: false,
      isSelfCommand: false,
      replyMode: "ignore",
      cleanedPrompt: "",
      reason: "Empty or system/status broadcast message.",
    };
  }

  const group = isGroupJid(input.chatJid);
  const myPhone = input.myPhoneJid ? jidToPhone(input.myPhoneJid) : "";
  const myLidBare = input.myLidJid ? normalizeBareJid(input.myLidJid) : "";
  const chatBare = normalizeBareJid(input.chatJid);
  const chatPhone =
    jidToPhone(input.chatJid) ||
    (input.altChatJid ? jidToPhone(input.altChatJid) : "");
  const isSelfChat =
    !group &&
    input.fromMe &&
    (Boolean(myPhone && chatPhone && myPhone === chatPhone) ||
      Boolean(myLidBare && chatBare === myLidBare));

  // Outbound messages sent to OTHER chats from user's phone never trigger the bot.
  if (input.fromMe && !isSelfChat) {
    return {
      shouldHandle: false,
      isSelfCommand: false,
      replyMode: "ignore",
      cleanedPrompt: "",
      reason: "Outbound message authored by owner to another contact.",
    };
  }

  // Owner "Note to Self" WhatsApp Command Channel
  if (isSelfChat) {
    if (!input.allowSelfChatCommands) {
      return {
        shouldHandle: false,
        isSelfCommand: false,
        replyMode: "ignore",
        cleanedPrompt: "",
        reason: "Self-chat AI command channel is disabled.",
      };
    }
    const { stripped } = stripCommandPrefix(trimmed, input.commandPrefix);
    return {
      shouldHandle: true,
      isSelfCommand: true,
      replyMode: "direct_send",
      cleanedPrompt: stripped || trimmed,
      reason: "Owner Self-Chat command channel authorized.",
    };
  }

  const resolvedReplyMode: "direct_send" | "draft_approval" =
    input.replyMode === "auto_reply" ? "direct_send" : "draft_approval";

  if (group) {
    const policy = input.groupPolicy as WaWebGroupPolicy;
    if (policy === "off") {
      return {
        shouldHandle: false,
        isSelfCommand: false,
        replyMode: "ignore",
        cleanedPrompt: "",
        reason: "Group policy is off.",
      };
    }
    if (policy === "prefix_command") {
      const prefixCheck = stripCommandPrefix(trimmed, input.commandPrefix);
      if (!prefixCheck.matched || !prefixCheck.stripped) {
        return {
          shouldHandle: false,
          isSelfCommand: false,
          replyMode: "ignore",
          cleanedPrompt: "",
          reason: `Group message did not invoke prefix "${input.commandPrefix}".`,
        };
      }
      return {
        shouldHandle: true,
        isSelfCommand: false,
        replyMode: resolvedReplyMode,
        cleanedPrompt: prefixCheck.stripped,
        reason: "Group prefix command matched.",
      };
    }
    if (policy === "allowlist") {
      if (!matchesAllowlist(input.allowlistNumbers, input.chatJid, input.senderJid)) {
        return {
          shouldHandle: false,
          isSelfCommand: false,
          replyMode: "ignore",
          cleanedPrompt: "",
          reason: "Group JID not in allowlist.",
        };
      }
      const prefixCheck = stripCommandPrefix(trimmed, input.commandPrefix);
      return {
        shouldHandle: true,
        isSelfCommand: false,
        replyMode: resolvedReplyMode,
        cleanedPrompt: prefixCheck.matched ? prefixCheck.stripped || trimmed : trimmed,
        reason: "Allowlisted group matched.",
      };
    }
  }

  // External 1:1 Direct Message
  const dmPolicy = input.dmPolicy as WaWebDmPolicy;
  if (dmPolicy === "off" || dmPolicy === "self_only") {
    return {
      shouldHandle: false,
      isSelfCommand: false,
      replyMode: "ignore",
      cleanedPrompt: "",
      reason: `DM policy is ${dmPolicy}; external DMs synced without AI auto-response.`,
    };
  }

  if (dmPolicy === "prefix_command") {
    const prefixCheck = stripCommandPrefix(trimmed, input.commandPrefix);
    if (!prefixCheck.matched || !prefixCheck.stripped) {
      return {
        shouldHandle: false,
        isSelfCommand: false,
        replyMode: "ignore",
        cleanedPrompt: "",
        reason: `DM did not start with command prefix "${input.commandPrefix}".`,
      };
    }
    return {
      shouldHandle: true,
      isSelfCommand: false,
      replyMode: resolvedReplyMode,
      cleanedPrompt: prefixCheck.stripped,
      reason: "DM prefix command matched.",
    };
  }

  if (dmPolicy === "allowlist") {
    if (!matchesAllowlist(input.allowlistNumbers, input.chatJid, input.senderJid)) {
      return {
        shouldHandle: false,
        isSelfCommand: false,
        replyMode: "ignore",
        cleanedPrompt: "",
        reason: "Sender number is not in DM allowlist.",
      };
    }
    const prefixCheck = stripCommandPrefix(trimmed, input.commandPrefix);
    return {
      shouldHandle: true,
      isSelfCommand: false,
      replyMode: resolvedReplyMode,
      cleanedPrompt: prefixCheck.matched ? prefixCheck.stripped || trimmed : trimmed,
      reason: "Allowlisted DM sender matched.",
    };
  }

  // all_dms
  const prefixCheck = stripCommandPrefix(trimmed, input.commandPrefix);
  return {
    shouldHandle: true,
    isSelfCommand: false,
    replyMode: resolvedReplyMode,
    cleanedPrompt: prefixCheck.matched ? prefixCheck.stripped || trimmed : trimmed,
    reason: "DM policy is all_dms.",
  };
}

export function parseWhatsAppApprovalCommand(
  text: string,
): { action: "approve" | "reject"; approvalId: string } | null {
  const trimmed = text.trim();
  const approveExplicit = trimmed.match(/^(?:yes|approve|confirm|ok)\s+([a-z0-9_-]{8,40})$/i);
  if (approveExplicit?.[1]) {
    return { action: "approve", approvalId: approveExplicit[1] };
  }
  const rejectExplicit = trimmed.match(/^(?:no|reject|cancel|deny)\s+([a-z0-9_-]{8,40})$/i);
  if (rejectExplicit?.[1]) {
    return { action: "reject", approvalId: rejectExplicit[1] };
  }

  // Natural index ("YES 1", "NO 2") or bare confirmation ("YES", "Confirm", "NO", "Cancel")
  const approveNatural = trimmed.match(/^(?:yes|approve|confirm|confirmed|proceed|ok|haan|ha)(?:\s+(\d{1,2}))?$/i);
  if (approveNatural) {
    return {
      action: "approve",
      approvalId: approveNatural[1] ? `index:${approveNatural[1]}` : "latest",
    };
  }
  const rejectNatural = trimmed.match(/^(?:no|reject|cancel|deny|stop|nahi)(?:\s+(\d{1,2}))?$/i);
  if (rejectNatural) {
    return {
      action: "reject",
      approvalId: rejectNatural[1] ? `index:${rejectNatural[1]}` : "latest",
    };
  }
  return null;
}

export function safeParseAllowlist(rawJson: string | null | undefined): string[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

/**
 * Converts standard LLM Markdown (`**bold**`, `### Heading`, `- bullets`)
 * into clean WhatsApp-native formatting (`*bold*`, `• bullets`).
 */
export function formatMarkdownForWhatsApp(markdown: string): string {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/__([^_\n]+)__/g, "*$1*")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
