import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import { exportDocumentBuffer } from "@matrix/documents/exporter";
import { getOwnedFlow } from "@matrix/flows/service";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const flow = await getOwnedFlow(auth, params.id);
  const sheetName = req.nextUrl.searchParams.get("sheetName")?.trim() || undefined;
  const format = req.nextUrl.searchParams.get("format")?.trim();

  const records = await getDb().workflowSheetRow.findMany({
    where: {
      flowId: flow.id,
      tenantId: auth.tenantId,
      userId: auth.userId,
      ...(sheetName ? { sheetName } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const rows = records.map((r) => {
    const parsed = JSON.parse(r.rowDataJson) as Record<string, unknown>;
    return {
      id: r.id,
      sheetName: r.sheetName,
      createdAt: r.createdAt.toISOString(),
      data: parsed,
    };
  });

  if (format === "csv" || format === "xlsx") {
    const flatRows = rows.map((r) => ({
      Sheet: r.sheetName,
      RecordedAt: r.createdAt,
      ...r.data,
    }));
    const exported = await exportDocumentBuffer({
      title: `${flow.name}-sheet`,
      format,
      markdownContent: `# ${flow.name}\n\nSheet rows exported cleanly.`,
      rows: flatRows,
    });
    return new NextResponse(new Uint8Array(exported.buffer), {
      status: 200,
      headers: {
        "Content-Type": exported.mimeType,
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
      },
    });
  }

  return NextResponse.json({ rows });
});

export const DELETE = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const flow = await getOwnedFlow(auth, params.id);
  const sheetName = req.nextUrl.searchParams.get("sheetName")?.trim() || undefined;

  const deleted = await getDb().workflowSheetRow.deleteMany({
    where: {
      flowId: flow.id,
      tenantId: auth.tenantId,
      userId: auth.userId,
      ...(sheetName ? { sheetName } : {}),
    },
  });

  return NextResponse.json({ cleared: deleted.count });
});
