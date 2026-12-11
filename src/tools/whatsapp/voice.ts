import { downloadMediaMessage, type WAMessage } from "@whiskeysockets/baileys";
import { decryptSecret } from "../../config/crypto";
import { getEnv } from "../../config/env";
import { getDb, type AuthContext } from "../../database/client";

async function resolveSttCredentials(auth: AuthContext): Promise<{
  providerId: "groq" | "openai";
  apiKey: string;
  baseUrl?: string;
} | null> {
  const rows = await getDb().modelProvider.findMany({
    where: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      enabled: true,
      providerId: { in: ["groq", "openai"] },
    },
    include: { secrets: { take: 1, orderBy: { updatedAt: "desc" } } },
  });

  const groqRow = rows.find((r) => r.providerId === "groq" && r.secrets.length > 0);
  if (groqRow?.secrets[0]) {
    const key = decryptSecret(groqRow.secrets[0]);
    if (key) {
      return {
        providerId: "groq",
        apiKey: key,
        baseUrl: groqRow.baseUrl ?? undefined,
      };
    }
  }

  const openaiRow = rows.find((r) => r.providerId === "openai" && r.secrets.length > 0);
  if (openaiRow?.secrets[0]) {
    const key = decryptSecret(openaiRow.secrets[0]);
    if (key) {
      return {
        providerId: "openai",
        apiKey: key,
        baseUrl: openaiRow.baseUrl ?? undefined,
      };
    }
  }

  const env = getEnv();
  if (env.OPENAI_API_KEY) {
    return {
      providerId: "openai",
      apiKey: env.OPENAI_API_KEY,
      baseUrl: env.OPENAI_BASE_URL,
    };
  }

  return null;
}

/**
 * Transcribes a Baileys incoming WhatsApp audio/voice-note using an already-configured
 * OpenAI (whisper-1) or Groq (whisper-large-v3-turbo) API key for the tenant.
 * Discloses cleanly when no STT-capable provider key is configured.
 */
export async function transcribeWhatsAppAudioMessage(params: {
  auth: AuthContext;
  msg: WAMessage;
}): Promise<{ transcript: string | null; note?: string }> {
  const creds = await resolveSttCredentials(params.auth);
  if (!creds) {
    return {
      transcript: null,
      note: "Configure an OpenAI or Groq API key in Settings to automatically transcribe WhatsApp voice notes.",
    };
  }

  try {
    const buffer = (await downloadMediaMessage(
      params.msg,
      "buffer",
      {},
    )) as Buffer;
    if (!buffer || buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
      return { transcript: null, note: "Voice note audio unavailable or exceeds 15 MB limit." };
    }

    const endpoint =
      creds.providerId === "groq"
        ? "https://api.groq.com/openai/v1/audio/transcriptions"
        : `${(creds.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "")}/audio/transcriptions`;
    const model =
      creds.providerId === "groq" ? "whisper-large-v3-turbo" : "whisper-1";

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)], { type: "audio/ogg" }), "voice.ogg");
    form.append("model", model);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creds.apiKey}`,
        },
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          transcript: null,
          note: `Voice note transcription returned HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as { text?: string };
      const clean = data.text?.trim() || "";
      return clean
        ? { transcript: clean }
        : { transcript: null, note: "Empty transcription result." };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      transcript: null,
      note: err instanceof Error ? err.message : "Voice transcription failed.",
    };
  }
}
