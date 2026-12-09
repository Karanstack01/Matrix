import type { NextRequest } from "next/server";
import { requireApiAuth } from "@matrix/api/handlers";
import { subscribeWhatsAppEvents } from "@matrix/tools/whatsapp/web-gateway";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth(req);
  const encoder = new TextEncoder();

  let cleanup: (() => void) | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sendEvent = (eventName: string, payload: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`),
          );
        } catch {
          // Stream closed
        }
      };

      sendEvent("ready", { connected: true, timestamp: Date.now() });

      cleanup = subscribeWhatsAppEvents(auth.tenantId, auth.userId, (ev) => {
        sendEvent(ev.type, ev);
      });

      pingTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          if (pingTimer) clearInterval(pingTimer);
        }
      }, 20_000);
    },
    cancel() {
      if (pingTimer) clearInterval(pingTimer);
      if (cleanup) cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
