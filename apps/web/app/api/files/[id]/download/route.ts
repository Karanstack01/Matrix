import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireApiAuth, withDynamicApiHandler } from "@matrix/api/handlers";
import { getEnv } from "@matrix/config/env";
import { assertTenantOwnership, getDb } from "@matrix/database/client";
import { MatrixError } from "@matrix/shared/errors";

export const GET = withDynamicApiHandler(async (req, { params }) => {
  const auth = await requireApiAuth(req);
  const id = params?.id;
  if (!id) {
    throw new MatrixError({ code: "VALIDATION_ERROR", message: "Missing file id." });
  }

  const file = await getDb().fileRecord.findUnique({ where: { id } });
  const owned = assertTenantOwnership(file, auth, "File");

  const storageRoot = path.resolve(getEnv().resolvedStorageDir);
  const resolvedPath = path.resolve(owned.storagePath);
  if (!resolvedPath.startsWith(storageRoot + path.sep) && resolvedPath !== storageRoot) {
    throw new MatrixError({
      code: "FORBIDDEN",
      message: "Invalid file storage path.",
      statusCode: 403,
    });
  }

  const buf = await fs.readFile(resolvedPath).catch(() => null);
  if (!buf) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: "Generated file is no longer available on disk.",
      statusCode: 404,
    });
  }

  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const safeName = path.basename(owned.originalName).replace(/["\r\n]/g, "_");
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": owned.mimeType || "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}"`,
      "Content-Length": String(buf.byteLength),
    },
  });
});
