"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Cloud,
  ExternalLink,
  FilePlus,
  FileText,
  FileUp,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface FileItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  extractionStatus: string;
  extractionNote?: string | null;
  createdAt: string;
  _count?: { chunks: number };
}

interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
  sizeBytes?: string;
  description?: string;
}

interface DriveActiveContent {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  contentText: string;
  truncated?: boolean;
}

export default function FilesPage() {
  // Private Workspace Files state
  const [files, setFiles] = useState<FileItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<"type" | "status" | "flat">("type");

  // Google Drive state
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveEmail, setDriveEmail] = useState<string | null>(null);
  const [driveScopeMode, setDriveScopeMode] = useState<"app_files" | "full_drive" | null>(null);
  const [driveQuery, setDriveQuery] = useState("");
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveStatus, setDriveStatus] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [activeDriveFile, setActiveDriveFile] = useState<DriveActiveContent | null>(null);
  const [driveSummary, setDriveSummary] = useState<string | null>(null);
  const [editDriveName, setEditDriveName] = useState("");
  const [editDriveText, setEditDriveText] = useState("");

  // Create Drive file form
  const [newDriveName, setNewDriveName] = useState("");
  const [newDriveMime, setNewDriveMime] = useState("text/markdown");
  const [newDriveContent, setNewDriveContent] = useState("");

  const loadFiles = useCallback(async () => {
    const res = await fetch("/api/files");
    if (res.ok) {
      const d = (await res.json()) as { files: FileItem[] };
      setFiles(d.files ?? []);
    }
  }, []);

  const searchDrive = useCallback(async (q: string) => {
    setDriveLoading(true);
    try {
      const res = await fetch(`/api/tools/drive?q=${encodeURIComponent(q)}`);
      const d = (await res.json()) as {
        connected?: boolean;
        accountEmail?: string;
        scopeMode?: "app_files" | "full_drive" | null;
        files?: DriveFileItem[];
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setDriveStatus({
          text: d.error?.message || "Failed to load Google Drive.",
          tone: "error",
        });
        return;
      }
      setDriveConnected(Boolean(d.connected));
      setDriveEmail(d.accountEmail ?? null);
      setDriveScopeMode(d.scopeMode ?? null);
      setDriveFiles(d.files ?? []);
      if (!d.connected && d.message) {
        setDriveStatus({ text: d.message, tone: "ok" });
      }
    } finally {
      setDriveLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFiles().catch(() => undefined);
    searchDrive("").catch(() => undefined);
  }, [loadFiles, searchDrive]);

  const upload = async (file: File) => {
    setStatusMsg("Uploading & extracting...");
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/files", { method: "POST", body: fd });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setStatusMsg(d.error?.message || "Upload failed");
    } else {
      setStatusMsg(`Uploaded "${file.name}" and indexed chunks.`);
      await loadFiles();
    }
  };

  const remove = async (id: string) => {
    await fetch(`/api/files/${id}`, { method: "DELETE" });
    await loadFiles();
  };

  const uploadToDrive = async (file: File) => {
    setDriveStatus({ text: `Uploading "${file.name}" to Google Drive...`, tone: "ok" });
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/tools/drive", { method: "POST", body: fd });
    const d = (await res.json()) as { file?: DriveFileItem; error?: { message?: string } };
    if (!res.ok) {
      setDriveStatus({
        text: d.error?.message || "Google Drive upload failed.",
        tone: "error",
      });
      return;
    }
    setDriveStatus({
      text: `Uploaded "${d.file?.name || file.name}" to Google Drive.`,
      tone: "ok",
    });
    await searchDrive(driveQuery);
  };

  const createDriveFile = async (e: FormEvent) => {
    e.preventDefault();
    if (!newDriveName.trim()) return;
    setDriveStatus(null);
    const res = await fetch("/api/tools/drive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create",
        name: newDriveName.trim(),
        mimeType: newDriveMime,
        content: newDriveMime === "application/vnd.google-apps.folder" ? undefined : newDriveContent,
      }),
    });
    const d = (await res.json()) as { file?: DriveFileItem; error?: { message?: string } };
    if (!res.ok) {
      setDriveStatus({
        text: d.error?.message || "Failed to create Drive file.",
        tone: "error",
      });
      return;
    }
    setNewDriveName("");
    setNewDriveContent("");
    setDriveStatus({
      text: `Created "${d.file?.name || "Drive item"}" under drive.file permissions.`,
      tone: "ok",
    });
    await searchDrive(driveQuery);
  };

  const openDriveFile = async (file: DriveFileItem) => {
    setDriveStatus(null);
    setDriveSummary(null);
    const res = await fetch(`/api/tools/drive?fileId=${encodeURIComponent(file.id)}`);
    const d = (await res.json()) as {
      file?: DriveActiveContent;
      error?: { message?: string };
    };
    if (!res.ok || !d.file) {
      setDriveStatus({
        text: d.error?.message || "Unable to read Google Drive file.",
        tone: "error",
      });
      return;
    }
    setActiveDriveFile(d.file);
    setEditDriveName(d.file.name);
    setEditDriveText(d.file.contentText);
  };

  const summarizeDriveFile = async (fileId: string) => {
    setDriveStatus(null);
    setDriveLoading(true);
    try {
      const res = await fetch("/api/tools/drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ai_summarize", fileId }),
      });
      const d = (await res.json()) as { summary?: string; error?: { message?: string } };
      if (!res.ok) {
        setDriveStatus({
          text: d.error?.message || "Failed to summarize Drive file.",
          tone: "error",
        });
        return;
      }
      setDriveSummary(d.summary ?? null);
    } finally {
      setDriveLoading(false);
    }
  };

  const saveDriveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDriveFile) return;
    setDriveStatus(null);
    const isPlainText =
      activeDriveFile.mimeType.startsWith("text/") ||
      activeDriveFile.mimeType === "application/json" ||
      activeDriveFile.mimeType === "application/csv";

    const res = await fetch("/api/tools/drive", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileId: activeDriveFile.id,
        name: editDriveName.trim() || undefined,
        ...(isPlainText ? { contentText: editDriveText, mimeType: activeDriveFile.mimeType } : {}),
      }),
    });
    const d = (await res.json()) as { file?: DriveFileItem; error?: { message?: string } };
    if (!res.ok) {
      setDriveStatus({
        text: d.error?.message || "Failed to update Drive file.",
        tone: "error",
      });
      return;
    }
    setDriveStatus({ text: `Updated "${d.file?.name || editDriveName}" on Google Drive.`, tone: "ok" });
    await searchDrive(driveQuery);
  };

  const queueDeleteDriveFile = async (file: DriveFileItem) => {
    setDriveStatus(null);
    const res = await fetch(`/api/tools/drive?fileId=${encodeURIComponent(file.id)}`, {
      method: "DELETE",
    });
    const d = (await res.json()) as { approval?: { id: string }; error?: { message?: string } };
    if (!res.ok) {
      setDriveStatus({
        text: d.error?.message || "Failed to queue Drive deletion approval.",
        tone: "error",
      });
      return;
    }
    setDriveStatus({
      text: `Deletion approval preview created (${d.approval?.id}) for "${file.name}". Review under Tasks & Approvals before removing.`,
      tone: "ok",
    });
  };

  const grouped = files.reduce<Record<string, FileItem[]>>((acc, f) => {
    const ext = f.originalName.split(".").pop()?.toUpperCase() || "FILE";
    const key =
      groupBy === "type"
        ? `${ext} FILES`
        : groupBy === "status"
          ? `STATUS: ${f.extractionStatus.toUpperCase()}`
          : "ALL FILES";
    (acc[key] ??= []).push(f);
    return acc;
  }, {});

  return (
    <WorkspaceShell
      title="Private Files & Google Drive"
      subtitle="Owner-scoped private uploads, chunk retrieval & drive.file connected Google Drive management"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div>
            <h2 className="text-base font-bold text-white">Upload Private Workspace Document</h2>
            <p className="mt-1 text-xs text-[#8ea592]">
              Supports TXT, MD, CSV, JSON, XLSX, DOCX, and text-layer PDF up to 10 MB.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]">
            <FileUp size={15} /> Select File
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
              }}
            />
          </label>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-[#324635] bg-[#121d14] px-4 py-2 text-xs text-[#c6f879]">
            {statusMsg}
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="font-mono-label text-[10px] tracking-widest text-[#7c9280]">
            PRIVATE WORKSPACE FILES ({files.length})
          </span>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono-label text-[10px] text-[#7c9280]">GROUP BY</span>
            {(["type", "status", "flat"] as const).map((g) => (
              <button
                key={g}
                onClick={() => setGroupBy(g)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-bold capitalize ${
                  groupBy === g
                    ? "bg-[#253527] text-[#c6f879]"
                    : "bg-[#101812] text-[#8ea592]"
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-[340px] space-y-4 overflow-y-auto pr-1">
          {files.length === 0 ? (
            <div className="rounded-xl border border-[#263629] bg-[#101812] p-8 text-center text-xs text-[#7c9280]">
              No private files uploaded in this workspace yet.
            </div>
          ) : (
            Object.entries(grouped).map(([grp, items]) => (
              <div key={grp} className="space-y-2">
                {groupBy !== "flat" && (
                  <div className="font-mono-label text-[10px] tracking-widest text-[#7f9683]">
                    {grp} ({items.length})
                  </div>
                )}
                <div className="divide-y divide-[#223025] rounded-xl border border-[#263629] bg-[#101812]">
                  {items.map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-4 p-4">
                      <div className="flex items-center gap-3">
                        <FileText size={18} className="text-[#c6f879]" />
                        <div>
                          <div className="text-sm font-bold text-[#edf5eb]">{f.originalName}</div>
                          <div className="font-mono-label text-[10px] text-[#839a87]">
                            {(f.sizeBytes / 1024).toFixed(1)} KB · Status: {f.extractionStatus} ·{" "}
                            {f._count?.chunks ?? 0} chunks
                          </div>
                          {f.extractionNote && (
                            <div className="mt-1 text-[11px] text-amber-300">{f.extractionNote}</div>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => remove(f.id)}
                        className="rounded-md border border-[#2e3f31] p-2 text-[#91a795] hover:border-rose-400 hover:text-rose-300"
                        title="Delete file"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Google Drive Workspace Section (drive.file + optional restricted drive.readonly) */}
        <div className="space-y-4 border-t border-[#223025] pt-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="flex items-center gap-3">
              <Cloud size={20} className="text-[#c6f879]" />
              <div>
                <div className="text-sm font-bold text-white">
                  {driveConnected
                    ? `Google Drive Connected (${driveEmail || "Authorized Account"}) · ${
                        driveScopeMode === "full_drive" ? "Full Drive Read" : "App-Permitted Files (drive.file)"
                      }`
                    : "Google Drive Not Connected"}
                </div>
                <div className="text-xs text-[#8ea592]">
                  {driveConnected
                    ? "Searches, reads, summarizes, uploads, and manages files within your granted Drive scopes. Deletions always require approval."
                    : "Connect Google OAuth under Integrations with drive.file to create, upload, and read permitted Drive documents."}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {driveConnected && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#c6f879]/60 bg-[#18251a] px-3 py-2 text-xs font-bold text-[#c6f879] hover:bg-[#213324]">
                  <FileUp size={13} /> Upload to Drive
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadToDrive(f);
                    }}
                  />
                </label>
              )}
              {!driveConnected && (
                <Link
                  href="/workspace/integrations"
                  className="rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]"
                >
                  Connect Google Drive
                </Link>
              )}
            </div>
          </div>

          {driveStatus && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
                driveStatus.tone === "error"
                  ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                  : "border-[#324635] bg-[#121d14] text-[#c6f879]"
              }`}
            >
              <span>{driveStatus.text}</span>
              {driveStatus.text.includes("Tasks & Approvals") && (
                <Link
                  href="/workspace/tasks"
                  className="rounded border border-[#c6f879]/50 px-2.5 py-1 text-[11px] font-bold text-[#c6f879]"
                >
                  Review in Tasks &amp; Approvals →
                </Link>
              )}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
            {/* Permitted Drive Files Browser & Reader */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-[#263629] bg-[#101812] p-3">
                <div className="flex flex-1 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 py-2">
                  <Search size={14} className="text-[#788e7c]" />
                  <input
                    value={driveQuery}
                    onChange={(e) => setDriveQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") searchDrive(driveQuery);
                    }}
                    placeholder="Search permitted Google Drive files..."
                    className="w-full bg-transparent text-xs text-white outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => searchDrive(driveQuery)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4232] px-3 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                >
                  <RefreshCw size={13} className={driveLoading ? "animate-spin" : ""} /> Search
                </button>
              </div>

              <div className="max-h-[340px] divide-y divide-[#223025] overflow-y-auto rounded-xl border border-[#263629] bg-[#101812]">
                {driveFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#7c9280]">
                    {driveConnected
                      ? "No permitted Drive files matched your search."
                      : "Connect Google Drive above to browse or upload Drive documents."}
                  </div>
                ) : (
                  driveFiles.map((df) => (
                    <div key={df.id} className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-bold text-[#edf5eb]">{df.name}</div>
                        <div className="font-mono-label text-[10px] text-[#839a87]">
                          {df.mimeType} {df.sizeBytes ? `· ${(Number(df.sizeBytes) / 1024).toFixed(1)} KB` : ""}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDriveFile(df)}
                          className="rounded border border-[#2f4232] px-2 py-1 text-[10px] font-bold text-[#dbe9d9] hover:border-[#c6f879]"
                        >
                          Read / Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => summarizeDriveFile(df.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#c6f879]/50 px-2 py-1 text-[10px] font-bold text-[#c6f879] hover:bg-[#1e2d20]"
                        >
                          <Sparkles size={10} /> Summarize
                        </button>
                        {df.webViewLink && (
                          <a
                            href={df.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded border border-[#2f4232] p-1 text-[#9fb5a3] hover:text-[#c6f879]"
                            title="Open in Google Drive"
                          >
                            <ExternalLink size={11} />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => queueDeleteDriveFile(df)}
                          className="rounded border border-rose-500/40 p-1 text-rose-300 hover:bg-rose-950/40"
                          title="Queue deletion approval"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {driveSummary && (
                <div className="rounded-xl border border-[#354b38] bg-[#131d15] p-4 text-xs">
                  <div className="mb-2 flex items-center gap-1.5 font-bold text-[#c6f879]">
                    <Sparkles size={13} /> Document Summary
                  </div>
                  <MarkdownRenderer content={driveSummary} />
                </div>
              )}
            </div>

            {/* Right Panel: Selected Drive Editor OR Create New Drive File */}
            <div className="space-y-4">
              {activeDriveFile && (
                <form
                  onSubmit={saveDriveEdit}
                  className="space-y-3 rounded-xl border border-[#354b38] bg-[#101812] p-5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#c6f879]">
                      Inspect / Update Drive File
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveDriveFile(null)}
                      className="text-[11px] text-[#8ea592] hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <input
                    value={editDriveName}
                    onChange={(e) => setEditDriveName(e.target.value)}
                    placeholder="File name"
                    className="h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                  />
                  <textarea
                    rows={6}
                    value={editDriveText}
                    onChange={(e) => setEditDriveText(e.target.value)}
                    readOnly={!activeDriveFile.mimeType.startsWith("text/") && activeDriveFile.mimeType !== "application/json" && activeDriveFile.mimeType !== "application/csv"}
                    className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 font-mono text-[11px] text-[#dbe9d9]"
                  />
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-[#c6f879] py-2 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                  >
                    Save Changes to Google Drive
                  </button>
                </form>
              )}

              <form
                onSubmit={createDriveFile}
                className="space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5"
              >
                <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                  <FilePlus size={15} className="text-[#c6f879]" /> Create File in Google Drive
                </h3>
                <p className="text-[11px] text-[#8ea592]">
                  Uses minimum <code>drive.file</code> scope so created documents remain app-permitted and searchable.
                </p>
                <input
                  required
                  value={newDriveName}
                  onChange={(e) => setNewDriveName(e.target.value)}
                  placeholder="File or Doc name (e.g. Q4-SOP.md)"
                  className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
                <select
                  value={newDriveMime}
                  onChange={(e) => setNewDriveMime(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                >
                  <option value="text/markdown">Markdown Document (.md)</option>
                  <option value="text/plain">Plain Text (.txt)</option>
                  <option value="text/csv">CSV Spreadsheet (.csv)</option>
                  <option value="application/vnd.google-apps.document">Google Docs Document</option>
                  <option value="application/vnd.google-apps.folder">Google Drive Folder</option>
                </select>
                {newDriveMime !== "application/vnd.google-apps.folder" && (
                  <textarea
                    rows={4}
                    value={newDriveContent}
                    onChange={(e) => setNewDriveContent(e.target.value)}
                    placeholder="Initial document content..."
                    className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
                  />
                )}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#c6f879] py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
                >
                  Create on Google Drive
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
