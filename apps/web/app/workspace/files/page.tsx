"use client";

import { useEffect, useState } from "react";
import { FileText, FileUp, Trash2 } from "lucide-react";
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

export default function FilesPage() {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<"type" | "status" | "flat">("type");

  const loadFiles = async () => {
    const res = await fetch("/api/files");
    if (res.ok) {
      const d = (await res.json()) as { files: FileItem[] };
      setFiles(d.files ?? []);
    }
  };

  useEffect(() => {
    loadFiles().catch(() => undefined);
  }, []);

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
      title="Private Files & Document Intelligence"
      subtitle="Owner-scoped uploads with magic-byte checks, chunk extraction & retrieval"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div>
            <h2 className="text-base font-bold">Upload Document</h2>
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
            FILES ({files.length})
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

        <div className="max-h-[460px] space-y-4 overflow-y-auto pr-1">
          {files.length === 0 ? (
            <div className="rounded-xl border border-[#263629] bg-[#101812] p-10 text-center text-xs text-[#7c9280]">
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
      </div>
    </WorkspaceShell>
  );
}
