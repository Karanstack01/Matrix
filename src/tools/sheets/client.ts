import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { MatrixError } from "../../shared/errors";
import { getValidGoogleAccessToken } from "../gmail/oauth";

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
export const SHEETS_READ_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const SHEETS_WRITE_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export function extractSpreadsheetId(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Google Spreadsheet ID or URL is required.",
    });
  }
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }
  if (/^[a-zA-Z0-9-_]{12,120}$/.test(trimmed)) {
    return trimmed;
  }
  throw new MatrixError({
    code: "VALIDATION_ERROR",
    message: "Invalid Google Spreadsheet ID or docs.google.com URL.",
  });
}

function sheetTabFromRange(range: string): string {
  const bangIdx = range.indexOf("!");
  if (bangIdx > 0) {
    return range.slice(0, bangIdx).replace(/^'|'$/g, "");
  }
  return "Sheet1";
}

export interface SheetReadResult {
  spreadsheetId: string;
  range: string;
  headers: string[];
  values: string[][];
  rows: Array<Record<string, string>>;
  rowCount: number;
}

export async function readGoogleSheetRange(
  ctx: AuthContext,
  params: { spreadsheetId: string; range?: string },
): Promise<SheetReadResult> {
  const id = extractSpreadsheetId(params.spreadsheetId);
  const range = params.range?.trim() || "Sheet1!A1:Z100";
  const { accessToken } = await getValidGoogleAccessToken(ctx, SHEETS_READ_SCOPE);

  const res = await fetchWithResilience(
    `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    "google_sheets_read",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    range?: string;
    values?: Array<Array<string | number | boolean>>;
  };

  const values = (data.values ?? []).map((row) => row.map((cell) => String(cell ?? "")));
  const headers = values[0] ?? [];
  const dataRows = values.slice(1);
  const rows = dataRows.map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      const key = header.trim() || `col_${idx + 1}`;
      obj[key] = cells[idx] ?? "";
    });
    return obj;
  });

  return {
    spreadsheetId: id,
    range: data.range ?? range,
    headers,
    values,
    rows,
    rowCount: rows.length,
  };
}

export async function appendGoogleSheetRow(
  ctx: AuthContext,
  params: {
    spreadsheetId: string;
    range?: string;
    values?: Array<string | number | boolean>;
    rowObject?: Record<string, unknown>;
  },
): Promise<{
  spreadsheetId: string;
  updatedRange: string;
  updatedRows: number;
  appendedValues: Array<string | number | boolean>;
}> {
  const id = extractSpreadsheetId(params.spreadsheetId);
  const range = params.range?.trim() || "Sheet1!A:Z";
  const { accessToken } = await getValidGoogleAccessToken(ctx, SHEETS_WRITE_SCOPE);

  let rowValues: Array<string | number | boolean> = params.values ?? [];

  if (rowValues.length === 0 && params.rowObject) {
    const tab = sheetTabFromRange(range);
    const headerRes = await fetchWithResilience(
      `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${tab}!1:1`)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      "google_sheets_headers",
      { maxRetries: 1, timeoutMs: 10000 },
    );
    const headerJson = (await headerRes.json()) as { values?: string[][] };
    const existingHeaders = (headerJson.values?.[0] ?? []).map((h) => String(h).trim()).filter(Boolean);
    const keys = Object.keys(params.rowObject);

    if (existingHeaders.length === 0 && keys.length > 0) {
      // Seed header row cleanly on blank sheets before appending row data
      await fetchWithResilience(
        `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ values: [keys] }),
        },
        "google_sheets_write_headers",
        { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
      );
      rowValues = keys.map((k) => {
        const val = params.rowObject?.[k];
        return typeof val === "string" || typeof val === "number" || typeof val === "boolean"
          ? val
          : JSON.stringify(val ?? "");
      });
    } else if (existingHeaders.length > 0) {
      rowValues = existingHeaders.map((header) => {
        const direct = params.rowObject?.[header];
        const lowerMatchKey = Object.keys(params.rowObject ?? {}).find(
          (k) => k.toLowerCase() === header.toLowerCase(),
        );
        const val = direct !== undefined ? direct : lowerMatchKey ? params.rowObject?.[lowerMatchKey] : "";
        return typeof val === "string" || typeof val === "number" || typeof val === "boolean"
          ? val
          : JSON.stringify(val ?? "");
      });
    } else {
      rowValues = Object.values(params.rowObject).map((v) =>
        typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v ?? ""),
      );
    }
  }

  const res = await fetchWithResilience(
    `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: [rowValues] }),
    },
    "google_sheets_append",
    { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
  );

  const data = (await res.json()) as {
    updates?: { updatedRange?: string; updatedRows?: number };
  };

  return {
    spreadsheetId: id,
    updatedRange: data.updates?.updatedRange ?? range,
    updatedRows: data.updates?.updatedRows ?? 1,
    appendedValues: rowValues,
  };
}

export async function createGoogleSpreadsheet(
  ctx: AuthContext,
  params: { title: string; sheetName?: string; headers?: string[] },
): Promise<{
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  sheetName: string;
}> {
  const { accessToken } = await getValidGoogleAccessToken(ctx, SHEETS_WRITE_SCOPE);
  const sheetName = params.sheetName?.trim() || "Responses";

  const res = await fetchWithResilience(
    SHEETS_API,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        properties: { title: params.title.trim() || "MATRIX Automation Sheet" },
        sheets: [{ properties: { title: sheetName } }],
      }),
    },
    "google_sheets_create",
    { idempotent: false, maxRetries: 0, timeoutMs: 12000 },
  );

  const created = (await res.json()) as {
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
  };

  if (params.headers && params.headers.length > 0 && created.spreadsheetId) {
    await appendGoogleSheetRow(ctx, {
      spreadsheetId: created.spreadsheetId,
      range: `${sheetName}!A:Z`,
      values: params.headers,
    });
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl ??
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
    title: created.properties?.title ?? params.title,
    sheetName,
  };
}
