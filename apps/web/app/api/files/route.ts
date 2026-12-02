import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";
import { ingestUploadedFile } from "@matrix/tools/files/processor";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const files = await getDb().fileRecord.findMany({
    where: { tenantId: auth.tenantId, userId: auth.userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      projectId: true,
      extractionStatus: true,
      extractionNote: true,
      createdAt: true,
      _count: { select: { chunks: true } },
    },
  });
  return NextResponse.json({ files });
});

export const POST = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const formData = await req.formData();
  const file = formData.get("file");
  const projectId = formData.get("projectId");

  if (!(file instanceof File)) {
    throw new MatrixError({
      code: "INVALID_FILE",
      message: "Expected multipart field 'file'.",
    });
  }

  const arrayBuffer = await file.arrayBuffer();
  const record = await ingestUploadedFile(auth, {
    originalName: file.name,
    mimeType: file.type,
    buffer: Buffer.from(arrayBuffer),
    projectId: typeof projectId === "string" && projectId ? projectId : null,
  });

  return NextResponse.json(
    {
      file: {
        id: record.id,
        originalName: record.originalName,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        extractionStatus: record.extractionStatus,
        extractionNote: record.extractionNote,
        createdAt: record.createdAt,
      },
    },
    { status: 201 },
  );
});
