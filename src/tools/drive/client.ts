import crypto from "node:crypto";
import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { MatrixError } from "../../shared/errors";
import { getValidGoogleAccessToken, satisfiesGoogleScope } from "../gmail/oauth";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const DRIVE_READ_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

const FILE_FIELDS =
  "id,name,mimeType,modifiedTime,createdTime,webViewLink,size,description,parents,trashed,shared";

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  createdTime?: string;
  webViewLink?: string;
  sizeBytes?: string;
  description?: string;
  parents?: string[];
  trashed?: boolean;
  shared?: boolean;
}

interface GoogleDriveRawFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  createdTime?: string;
  webViewLink?: string;
  size?: string;
  description?: string;
  parents?: string[];
  trashed?: boolean;
  shared?: boolean;
}

function mapDriveFile(f: GoogleDriveRawFile): DriveFileSummary {
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    modifiedTime: f.modifiedTime,
    createdTime: f.createdTime,
    webViewLink: f.webViewLink,
    sizeBytes: f.size,
    description: f.description,
    parents: f.parents,
    trashed: f.trashed,
    shared: f.shared,
  };
}

async function resolveDriveToken(
  ctx: AuthContext,
  mode: "read" | "write",
): Promise<{ accessToken: string; scopeMode: "app_files" | "full_drive" }> {
  if (mode === "write") {
    const { accessToken, scopes } = await getValidGoogleAccessToken(ctx, DRIVE_FILE_SCOPE);
    const hasReadonly = satisfiesGoogleScope(scopes, DRIVE_READ_SCOPE);
    return { accessToken, scopeMode: hasReadonly ? "full_drive" : "app_files" };
  }

  const { accessToken, scopes } = await getValidGoogleAccessToken(ctx);
  const hasFile = satisfiesGoogleScope(scopes, DRIVE_FILE_SCOPE);
  const hasReadonly = satisfiesGoogleScope(scopes, DRIVE_READ_SCOPE);
  if (!hasFile && !hasReadonly) {
    throw new MatrixError({
      code: "MISSING_SCOPE",
      message: `Missing Google Drive permission (${DRIVE_FILE_SCOPE} or ${DRIVE_READ_SCOPE}). Update permissions under Integrations.`,
      details: { missingScopes: [DRIVE_FILE_SCOPE, DRIVE_READ_SCOPE] },
    });
  }
  return {
    accessToken,
    scopeMode: hasReadonly ? "full_drive" : "app_files",
  };
}

function buildMultipartRelatedBody(params: {
  metadata: Record<string, unknown>;
  contentType: string;
  data: Buffer;
}): { contentTypeHeader: string; body: Uint8Array } {
  const boundary = `matrix_drive_${crypto.randomUUID().replace(/-/g, "")}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(params.metadata)}\r\n--${boundary}\r\nContent-Type: ${params.contentType}\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--`, "utf8");
  return {
    contentTypeHeader: `multipart/related; boundary=${boundary}`,
    body: new Uint8Array(Buffer.concat([head, params.data, tail])),
  };
}

export async function searchGoogleDriveFiles(
  ctx: AuthContext,
  query: string,
  maxResults = 10,
): Promise<{
  accountConnected: boolean;
  scopeMode: "app_files" | "full_drive";
  query: string;
  files: DriveFileSummary[];
}> {
  const { accessToken, scopeMode } = await resolveDriveToken(ctx, "read");

  const escaped = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const qExpr = query.trim()
    ? `trashed = false and (name contains '${escaped}' or fullText contains '${escaped}')`
    : "trashed = false";

  const url =
    `${DRIVE_API}/files?q=${encodeURIComponent(qExpr)}` +
    `&pageSize=${Math.min(Math.max(maxResults, 1), 25)}` +
    `&orderBy=modifiedTime desc` +
    `&fields=${encodeURIComponent(`files(${FILE_FIELDS})`)}`;

  const res = await fetchWithResilience(
    url,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_drive_search",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    files?: GoogleDriveRawFile[];
  };

  return {
    accountConnected: true,
    scopeMode,
    query,
    files: (data.files ?? []).map(mapDriveFile),
  };
}

export async function getGoogleDriveFileInfo(
  ctx: AuthContext,
  fileId: string,
): Promise<{ scopeMode: "app_files" | "full_drive"; file: DriveFileSummary }> {
  const { accessToken, scopeMode } = await resolveDriveToken(ctx, "read");
  const res = await fetchWithResilience(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_drive_meta",
    { maxRetries: 1, timeoutMs: 10000 },
  );
  const meta = (await res.json()) as GoogleDriveRawFile;
  return {
    scopeMode,
    file: mapDriveFile(meta),
  };
}

export async function readGoogleDriveFile(
  ctx: AuthContext,
  fileId: string,
): Promise<{
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  modifiedTime?: string;
  createdTime?: string;
  sizeBytes?: string;
  description?: string;
  scopeMode: "app_files" | "full_drive";
  contentText: string;
  truncated: boolean;
}> {
  const { accessToken, scopeMode } = await resolveDriveToken(ctx, "read");

  const metaRes = await fetchWithResilience(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_drive_meta",
    { maxRetries: 1, timeoutMs: 10000 },
  );
  const meta = (await metaRes.json()) as GoogleDriveRawFile;

  const exportMap: Record<string, string> = {
    "application/vnd.google-apps.document": "text/plain",
    "application/vnd.google-apps.spreadsheet": "text/csv",
    "application/vnd.google-apps.presentation": "text/plain",
  };

  const exportMime = exportMap[meta.mimeType];
  if (exportMime) {
    const expRes = await fetchWithResilience(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exportMime)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      "google_drive_export",
      { maxRetries: 1, timeoutMs: 12000 },
    );
    const fullText = await expRes.text();
    const limit = 8000;
    return {
      id: meta.id,
      name: meta.name,
      mimeType: meta.mimeType,
      webViewLink: meta.webViewLink,
      modifiedTime: meta.modifiedTime,
      createdTime: meta.createdTime,
      sizeBytes: meta.size,
      description: meta.description,
      scopeMode,
      contentText: fullText.slice(0, limit),
      truncated: fullText.length > limit,
    };
  }

  const isTextLike =
    meta.mimeType.startsWith("text/") ||
    meta.mimeType === "application/json" ||
    meta.mimeType === "application/csv" ||
    meta.mimeType === "application/xml" ||
    meta.mimeType === "text/markdown";

  if (!isTextLike) {
    return {
      id: meta.id,
      name: meta.name,
      mimeType: meta.mimeType,
      webViewLink: meta.webViewLink,
      modifiedTime: meta.modifiedTime,
      createdTime: meta.createdTime,
      sizeBytes: meta.size,
      description: meta.description,
      scopeMode,
      contentText: `Binary/non-plain file (${meta.mimeType}). Open in Google Drive via webViewLink or download and upload into Files & Docs for extraction.`,
      truncated: false,
    };
  }

  const mediaRes = await fetchWithResilience(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_drive_media",
    { maxRetries: 1, timeoutMs: 12000 },
  );
  const mediaText = await mediaRes.text();
  const limit = 8000;
  return {
    id: meta.id,
    name: meta.name,
    mimeType: meta.mimeType,
    webViewLink: meta.webViewLink,
    modifiedTime: meta.modifiedTime,
    createdTime: meta.createdTime,
    sizeBytes: meta.size,
    description: meta.description,
    scopeMode,
    contentText: mediaText.slice(0, limit),
    truncated: mediaText.length > limit,
  };
}

export async function createGoogleDriveFile(
  ctx: AuthContext,
  params: {
    name: string;
    mimeType?: string;
    content?: string;
    description?: string;
    parentId?: string;
  },
): Promise<{ created: true; file: DriveFileSummary }> {
  const { accessToken } = await resolveDriveToken(ctx, "write");
  const targetMime = params.mimeType || "text/plain";
  const metadata: Record<string, unknown> = {
    name: params.name.trim(),
    mimeType: targetMime,
    ...(params.description ? { description: params.description.trim() } : {}),
    ...(params.parentId ? { parents: [params.parentId] } : {}),
  };

  if (
    targetMime === "application/vnd.google-apps.folder" ||
    (!params.content && targetMime.startsWith("application/vnd.google-apps."))
  ) {
    const res = await fetchWithResilience(
      `${DRIVE_API}/files?fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(metadata),
      },
      "google_drive_create",
      { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
    );
    const created = (await res.json()) as GoogleDriveRawFile;
    return { created: true, file: mapDriveFile(created) };
  }

  // If creating a Google Doc with plain text/markdown initial content, convert source text into Doc
  const uploadSourceMime =
    targetMime === "application/vnd.google-apps.document"
      ? "text/plain; charset=utf-8"
      : targetMime;
  const mp = buildMultipartRelatedBody({
    metadata,
    contentType: uploadSourceMime,
    data: Buffer.from(params.content ?? "", "utf8"),
  });

  const res = await fetchWithResilience(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": mp.contentTypeHeader,
      },
      body: mp.body as unknown as BodyInit,
    },
    "google_drive_create_multipart",
    { idempotent: false, maxRetries: 0, timeoutMs: 15000 },
  );
  const created = (await res.json()) as GoogleDriveRawFile;
  return { created: true, file: mapDriveFile(created) };
}

export async function uploadGoogleDriveFile(
  ctx: AuthContext,
  params: {
    name: string;
    mimeType: string;
    data: Buffer;
    description?: string;
    parentId?: string;
  },
): Promise<{ uploaded: true; file: DriveFileSummary }> {
  if (params.data.byteLength > 10 * 1024 * 1024) {
    throw new MatrixError({
      code: "INVALID_FILE",
      message: "Google Drive upload exceeds the 10 MB per-file safety limit.",
    });
  }

  const { accessToken } = await resolveDriveToken(ctx, "write");
  const mp = buildMultipartRelatedBody({
    metadata: {
      name: params.name.trim(),
      mimeType: params.mimeType || "application/octet-stream",
      ...(params.description ? { description: params.description.trim() } : {}),
      ...(params.parentId ? { parents: [params.parentId] } : {}),
    },
    contentType: params.mimeType || "application/octet-stream",
    data: params.data,
  });

  const res = await fetchWithResilience(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": mp.contentTypeHeader,
      },
      body: mp.body as unknown as BodyInit,
    },
    "google_drive_upload",
    { idempotent: false, maxRetries: 0, timeoutMs: 20000 },
  );
  const created = (await res.json()) as GoogleDriveRawFile;
  return { uploaded: true, file: mapDriveFile(created) };
}

export async function updateGoogleDriveFile(
  ctx: AuthContext,
  params: {
    fileId: string;
    name?: string;
    description?: string;
    contentText?: string;
    mimeType?: string;
  },
): Promise<{ updated: true; file: DriveFileSummary }> {
  const { accessToken } = await resolveDriveToken(ctx, "write");
  const metadata: Record<string, unknown> = {};
  if (params.name !== undefined) metadata.name = params.name.trim();
  if (params.description !== undefined) metadata.description = params.description.trim();

  if (params.contentText !== undefined) {
    const mp = buildMultipartRelatedBody({
      metadata,
      contentType: params.mimeType || "text/plain; charset=utf-8",
      data: Buffer.from(params.contentText, "utf8"),
    });
    const res = await fetchWithResilience(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(params.fileId)}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": mp.contentTypeHeader,
        },
        body: mp.body as unknown as BodyInit,
      },
      "google_drive_update_media",
      { idempotent: true, maxRetries: 0, timeoutMs: 15000 },
    );
    const updated = (await res.json()) as GoogleDriveRawFile;
    return { updated: true, file: mapDriveFile(updated) };
  }

  const res = await fetchWithResilience(
    `${DRIVE_API}/files/${encodeURIComponent(params.fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(metadata),
    },
    "google_drive_update",
    { idempotent: true, maxRetries: 0, timeoutMs: 12000 },
  );
  const updated = (await res.json()) as GoogleDriveRawFile;
  return { updated: true, file: mapDriveFile(updated) };
}

export async function deleteGoogleDriveFile(
  ctx: AuthContext,
  params: { fileId: string; permanent?: boolean },
): Promise<{ deleted: true; fileId: string; mode: "trashed" | "permanent" }> {
  const { accessToken } = await resolveDriveToken(ctx, "write");
  if (params.permanent) {
    await fetchWithResilience(
      `${DRIVE_API}/files/${encodeURIComponent(params.fileId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      "google_drive_delete",
      { idempotent: true, maxRetries: 0, timeoutMs: 12000 },
    );
    return { deleted: true, fileId: params.fileId, mode: "permanent" };
  }

  await fetchWithResilience(
    `${DRIVE_API}/files/${encodeURIComponent(params.fileId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ trashed: true }),
    },
    "google_drive_trash",
    { idempotent: true, maxRetries: 0, timeoutMs: 12000 },
  );
  return { deleted: true, fileId: params.fileId, mode: "trashed" };
}
