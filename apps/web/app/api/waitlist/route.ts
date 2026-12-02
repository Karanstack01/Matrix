import { NextResponse } from "next/server";
import { z } from "zod";
import { parseValidatedBody, withApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";

const WaitlistSchema = z.object({
  email: z.string().email(),
  interest: z.string().min(1).max(80).default("Early access"),
});

export const POST = withApiHandler(async (req) => {
  const body = await parseValidatedBody(req, WaitlistSchema);
  const entry = await getDb().waitlistEntry.upsert({
    where: { email: body.email.trim().toLowerCase() },
    create: {
      email: body.email.trim().toLowerCase(),
      interest: body.interest,
    },
    update: {
      interest: body.interest,
    },
  });

  return NextResponse.json(
    {
      saved: true,
      email: entry.email,
      interest: entry.interest,
    },
    { status: 201 },
  );
});
