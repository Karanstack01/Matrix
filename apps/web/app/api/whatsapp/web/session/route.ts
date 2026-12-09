import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  connectWhatsAppWebSession,
  disconnectWhatsAppWebSession,
  getWhatsAppWebStatus,
  sendWhatsAppWelcomeGuide,
  syncWhatsAppWebNow,
  updateWhatsAppWebPolicy,
} from "@matrix/tools/whatsapp/web-gateway";
import { WhatsAppWebPolicySchema } from "@matrix/tools/whatsapp/web-policy";

const SessionActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("connect"),
    pairingPhoneNumber: z.string().min(8).max(24).optional(),
  }),
  z.object({
    action: z.literal("disconnect"),
  }),
  z.object({
    action: z.literal("logout"),
  }),
  z.object({
    action: z.literal("sync"),
  }),
  z.object({
    action: z.literal("send_welcome"),
  }),
  z.object({
    action: z.literal("update_policy"),
    policy: WhatsAppWebPolicySchema,
  }),
]);

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const status = await getWhatsAppWebStatus(auth);
  return NextResponse.json(status);
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, SessionActionSchema);

  switch (body.action) {
    case "connect": {
      const status = await connectWhatsAppWebSession(auth, {
        pairingPhoneNumber: body.pairingPhoneNumber,
      });
      return NextResponse.json(status);
    }
    case "disconnect": {
      const status = await disconnectWhatsAppWebSession(auth, { logout: false });
      return NextResponse.json(status);
    }
    case "logout": {
      const status = await disconnectWhatsAppWebSession(auth, { logout: true });
      return NextResponse.json(status);
    }
    case "sync": {
      const syncResult = await syncWhatsAppWebNow(auth);
      const status = await getWhatsAppWebStatus(auth);
      return NextResponse.json({ ...status, syncResult });
    }
    case "send_welcome": {
      const guide = await sendWhatsAppWelcomeGuide(auth);
      const status = await getWhatsAppWebStatus(auth);
      return NextResponse.json({ ...status, guide });
    }
    case "update_policy": {
      const status = await updateWhatsAppWebPolicy(auth, body.policy);
      return NextResponse.json(status);
    }
  }
});
