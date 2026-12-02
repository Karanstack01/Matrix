import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { getValidGoogleAccessToken } from "../gmail/oauth";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_READ_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
  sizeBytes?: string;
}

export async function searchGoogleDriveFiles(
  ctx: AuthContext,
  query: string,
  maxResults = 10,
): Promise<{
  accountConnected: boolean;
  query: string;
  files: DriveFileSummary[];
}> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, DRIVE_READ_SCOPE);

  const escaped = query.replace(/'/g, "\\'");
  const qExpr = query.trim()
    ? `trashed = false and (name contains '${escaped}' or fullText contains '${escaped}')`
    : "trashed = false";

  const url =
    `${DRIVE_API}/files?q=${encodeURIComponent(qExpr)}` +
    `&pageSize=${Math.min(Math.max(maxResults, 1), 25)}` +
    `&orderBy=modifiedTime desc` +
    `&fields=files(id,name,mimeType,modifiedTime,webViewLink,size)`;

  const res = await fetchWithResilience(
    url,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_drive_search",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      modifiedTime?: string;
      webViewLink?: string;
      size?: string;
    }>;
  };

  return {
    accountConnected: true,
    query,
    files: (data.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink,
      sizeBytes: f.size,
    })),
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
  contentText: string;
  truncated: boolean;
}> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, DRIVE_READ_SCOPE);

  const metaRes = await fetchWithResilience(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,webViewLink,size`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_drive_meta",
    { maxRetries: 1, timeoutMs: 10000 },
  );
  const meta = (await metaRes.json()) as {
    id: string;
    name: string;
    mimeType: string;
    webViewLink?: string;
  };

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
      contentText: fullText.slice(0, limit),
      truncated: fullText.length > limit,
    };
  }

  const isTextLike =
    meta.mimeType.startsWith("text/") ||
    meta.mimeType === "application/json" ||
    meta.mimeType === "application/csv" ||
    meta.mimeType === "application/xml";

  if (!isTextLike) {
    return {
      id: meta.id,
      name: meta.name,
      mimeType: meta.mimeType,
      webViewLink: meta.webViewLink,
      contentText: `Binary/non-plain file (${meta.mimeType}). Open in Google Drive via webViewLink or download and upload into Files & Docs for parsing.`,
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
    contentText: mediaText.slice(0, limit),
    truncated: mediaText.length > limit,
  };
}
