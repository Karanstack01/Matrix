import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { recordAuditLog } from "@matrix/observability/audit";
import { createGoogleSpreadsheet } from "@matrix/tools/sheets/client";

const CreateSheetSchema = z.object({
  title: z.string().min(1).max(160),
  sheetName: z.string().min(1).max(80).default("Responses"),
  headers: z.array(z.string()).max(30).optional(),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, CreateSheetSchema);
  const created = await createGoogleSpreadsheet(auth, body);

  await recordAuditLog({
    tenantId: auth.tenantId,
    userId: auth.userId,
    requestId,
    action: "flow.google_sheet.created",
    resource: `sheet:${created.spreadsheetId}`,
    outcome: "success",
    detail: { title: created.title, sheetName: created.sheetName },
  });

  return NextResponse.json(created, { status: 201 });
});
