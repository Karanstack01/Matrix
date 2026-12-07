import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { sha256Hex } from "../../config/crypto";
import { getEnv } from "../../config/env";
import { assertTenantOwnership, getDb, type AuthContext } from "../../database/client";
import {
  chunkTextDeterministically,
  scoreChunkRelevance,
} from "../../retrieval/chunker";
import { MatrixError } from "../../shared/errors";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".html",
  ".csv",
  ".json",
  ".xlsx",
  ".docx",
  ".pdf",
]);

function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 120) || "upload.txt";
}

function validateMagicBytes(ext: string, buffer: Buffer): boolean {
  if (buffer.length === 0) return false;
  if (ext === ".pdf") {
    return buffer.subarray(0, 4).toString("ascii") === "%PDF";
  }
  if (ext === ".xlsx" || ext === ".docx") {
    // OOXML ZIP magic header PK\x03\x04
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  }
  if (ext === ".json") {
    const trimmed = buffer.toString("utf8").trimStart();
    return trimmed.startsWith("{") || trimmed.startsWith("[");
  }
  // Text formats (.txt, .md, .csv) should not contain NUL binary bytes
  return !buffer.subarray(0, 512).includes(0x00);
}

/**
 * Pure-TS PDF text stream extractor handling FlateDecode & literal strings
 * safely without external worker/canvas native binaries.
 */
function extractPdfTextPure(buffer: Buffer): string {
  const latin1 = buffer.toString("latin1");
  const collected: string[] = [];

  const extractOperators = (content: string) => {
    const textLiterals = content.match(/\(([^()\\]|\\.)*\)\s*Tj/g) ?? [];
    for (const op of textLiterals) {
      const m = op.match(/^\(([\s\S]*)\)\s*Tj$/);
      if (m?.[1]) {
        collected.push(
          m[1].replace(/\\([()\\])/g, "$1").replace(/\\n/g, " "),
        );
      }
    }
    const arrayBlocks = content.match(/\[([\s\S]*?)\]\s*TJ/g) ?? [];
    for (const blk of arrayBlocks) {
      const parts = blk.match(/\(([^()\\]|\\.)*\)/g) ?? [];
      const joined = parts
        .map((p) => p.slice(1, -1).replace(/\\([()\\])/g, "$1"))
        .join("");
      if (joined.trim()) collected.push(joined);
    }
  };

  // Extract uncompressed text blocks
  extractOperators(latin1);

  // Extract FlateDecode compressed streams
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin1)) !== null) {
    const streamData = match[1];
    if (!streamData) continue;
    try {
      const rawBuf = Buffer.from(streamData, "latin1");
      const inflated = zlib.inflateSync(rawBuf).toString("latin1");
      extractOperators(inflated);
    } catch {
      // non-deflate or image stream; safely skip
    }
  }

  return collected.join(" ").replace(/\s+/g, " ").trim();
}

export async function extractTextFromFileBuffer(
  originalName: string,
  buffer: Buffer,
): Promise<{ status: "ready" | "unsupported" | "failed"; text: string; note?: string }> {
  const ext = path.extname(originalName).toLowerCase();

  if (ext === ".txt" || ext === ".md" || ext === ".csv") {
    return { status: "ready", text: buffer.toString("utf8") };
  }

  if (ext === ".html") {
    const plain = buffer
      .toString("utf8")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return { status: "ready", text: plain };
  }

  if (ext === ".json") {
    const raw = buffer.toString("utf8");
    try {
      const parsed = JSON.parse(raw);
      return { status: "ready", text: JSON.stringify(parsed, null, 2) };
    } catch {
      return {
        status: "failed",
        text: "",
        note: "Invalid JSON syntax; file stored without structured JSON indexing.",
      };
    }
  }

  if (ext === ".xlsx") {
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const lines: string[] = [];
      wb.eachSheet((sheet) => {
        lines.push(`## Sheet: ${sheet.name}`);
        sheet.eachRow((row) => {
          const vals = (row.values as unknown[])
            .slice(1)
            .map((v) => (v === null || v === undefined ? "" : String(v)));
          lines.push(vals.join(" | "));
        });
      });
      return { status: "ready", text: lines.join("\n") };
    } catch {
      return {
        status: "failed",
        text: "",
        note: "Spreadsheet could not be parsed (corrupt or password-protected .xlsx).",
      };
    }
  }

  if (ext === ".docx") {
    try {
      const res = await mammoth.extractRawText({ buffer });
      return { status: "ready", text: res.value.trim() };
    } catch {
      return {
        status: "failed",
        text: "",
        note: "Word document could not be parsed (corrupt or unsupported .docx).",
      };
    }
  }

  if (ext === ".pdf") {
    const text = extractPdfTextPure(buffer);
    if (!text) {
      return {
        status: "failed",
        text: "",
        note: "PDF contains no extractable text layer (may be scanned/image-only or encrypted).",
      };
    }
    return { status: "ready", text };
  }

  return {
    status: "unsupported",
    text: "",
    note: `Unsupported file extension "${ext}".`,
  };
}

export async function ingestUploadedFile(
  ctx: AuthContext,
  params: {
    originalName: string;
    mimeType: string;
    buffer: Buffer;
    projectId?: string | null;
  },
) {
  if (params.buffer.length === 0) {
    throw new MatrixError({
      code: "INVALID_FILE",
      message: "Uploaded file is empty.",
    });
  }
  if (params.buffer.length > MAX_UPLOAD_BYTES) {
    throw new MatrixError({
      code: "INVALID_FILE",
      message: `File exceeds maximum allowed size (${MAX_UPLOAD_BYTES / (1024 * 1024)} MB).`,
    });
  }

  const safeName = sanitizeFilename(params.originalName);
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new MatrixError({
      code: "INVALID_FILE",
      message: `File type "${ext || "unknown"}" is not supported. Allowed: ${Array.from(ALLOWED_EXTENSIONS).join(", ")}`,
    });
  }

  if (!validateMagicBytes(ext, params.buffer)) {
    throw new MatrixError({
      code: "INVALID_FILE",
      message: `File content failed integrity/magic-byte check for "${ext}".`,
    });
  }

  const prisma = getDb();
  if (params.projectId) {
    const project = await prisma.project.findUnique({
      where: { id: params.projectId },
    });
    assertTenantOwnership(project, ctx, "Project");
  }

  const env = getEnv();
  const userDir = path.join(env.resolvedStorageDir, ctx.tenantId, ctx.userId);
  const checksum = sha256Hex(params.buffer);
  const storedName = `${Date.now()}_${checksum.slice(0, 12)}_${safeName}`;
  const storagePath = path.join(userDir, storedName);
  const extraction = await extractTextFromFileBuffer(safeName, params.buffer);

  await fs.mkdir(userDir, { recursive: true });
  await fs.writeFile(storagePath, params.buffer);

  try {
    const fileRecord = await prisma.fileRecord.create({
      data: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        projectId: params.projectId ?? null,
        originalName: safeName,
        mimeType: params.mimeType || "application/octet-stream",
        sizeBytes: params.buffer.length,
        storagePath,
        checksumSha256: checksum,
        extractedText: extraction.text || null,
        extractionStatus: extraction.status,
        extractionNote: extraction.note ?? null,
      },
    });

    if (extraction.status === "ready" && extraction.text) {
      const chunks = chunkTextDeterministically(extraction.text);
      if (chunks.length > 0) {
        await prisma.fileChunk.createMany({
          data: chunks.map((c) => ({
            fileId: fileRecord.id,
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            chunkIndex: c.chunkIndex,
            content: c.content,
            tokenCount: c.tokenCount,
          })),
        });
      }
    }

    return fileRecord;
  } catch (err) {
    await fs.unlink(storagePath).catch(() => undefined);
    throw err;
  }
}

export async function searchUserFileChunks(
  ctx: AuthContext,
  query: string,
  options?: { projectId?: string; fileIds?: string[]; limit?: number },
) {
  const chunks = await getDb().fileChunk.findMany({
    where: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      ...(options?.fileIds && options.fileIds.length > 0
        ? { fileId: { in: options.fileIds } }
        : {}),
      ...(options?.projectId
        ? { file: { projectId: options.projectId } }
        : {}),
    },
    include: {
      file: { select: { id: true, originalName: true, createdAt: true } },
    },
    take: 150,
  });

  return chunks
    .map((c) => ({
      fileId: c.file.id,
      fileName: c.file.originalName,
      chunkIndex: c.chunkIndex,
      content: c.content,
      score: scoreChunkRelevance(query, c.content),
    }))
    .filter((c) => c.score > 0.1)
    .sort((a, b) => b.score - a.score)
    .slice(0, options?.limit ?? 5);
}

export async function deleteUserFile(ctx: AuthContext, fileId: string) {
  const prisma = getDb();
  const record = await prisma.fileRecord.findUnique({ where: { id: fileId } });
  const owned = assertTenantOwnership(record, ctx, "File");

  await fs.unlink(owned.storagePath).catch(() => undefined);
  await prisma.fileRecord.delete({ where: { id: owned.id } });
  return { deleted: true, id: owned.id };
}
