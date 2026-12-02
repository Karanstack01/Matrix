import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";
import { deleteUserFile } from "@matrix/tools/files/processor";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing file id." });

  const file = await getDb().fileRecord.findUnique({
    where: { id },
    include: { chunks: { orderBy: { chunkIndex: "asc" }, take: 20 } },
  });
  const owned = assertTenantOwnership(file, auth, "File");
  return NextResponse.json({
    file: {
      id: owned.id,
      originalName: owned.originalName,
      mimeType: owned.mimeType,
      sizeBytes: owned.sizeBytes,
      extractionStatus: owned.extractionStatus,
      extractionNote: owned.extractionNote,
      extractedText: owned.extractedText?.slice(0, 8000),
      chunks: owned.chunks,
    },
  });
});

export const DELETE = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing file id." });
  const result = await deleteUserFile(auth, id);
  return NextResponse.json(result);
});
