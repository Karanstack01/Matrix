import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import { exportDocumentBuffer } from "@matrix/documents/exporter";

const ExportSchema = z.object({
  title: z.string().min(1).max(160),
  format: z.enum(["md", "html", "csv", "json", "xlsx", "docx", "pdf"]),
  markdownContent: z.string().min(1).max(200000),
  rows: z.array(z.record(z.string(), z.unknown())).optional(),
});

export const POST = withApiHandler(async (req) => {
  await requireApiAuth(req);
  const body = await parseValidatedBody(req, ExportSchema);
  const exported = await exportDocumentBuffer(body);

  return new NextResponse(new Uint8Array(exported.buffer), {
    status: 200,
    headers: {
      "Content-Type": exported.mimeType,
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
      "X-Export-Validated": String(exported.validated),
    },
  });
});
