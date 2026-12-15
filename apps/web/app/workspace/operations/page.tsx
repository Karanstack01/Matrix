"use client";

import { useMemo, useState } from "react";
import { Download, Layers3, Sparkles } from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { CustomSkillsPanel } from "@/components/CustomSkillsPanel";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import {
  buildStructuredMarkdownDocument,
  type DocumentType,
} from "@matrix/documents/templates";

const DOC_TYPES: Array<{ id: DocumentType; label: string; group: string }> = [
  { id: "sop", label: "16-Section Standard Operating Procedure (SOP)", group: "Operations" },
  { id: "policy", label: "Company Policy", group: "Operations" },
  { id: "process_workflow", label: "Process Workflow", group: "Operations" },
  { id: "risk_register", label: "Operational Risk Register", group: "Operations" },
  { id: "project_proposal", label: "Project Proposal", group: "Strategy & Management" },
  { id: "business_plan", label: "Business Plan", group: "Strategy & Management" },
  { id: "management_report", label: "Monthly Management Report", group: "Strategy & Management" },
  { id: "business_case", label: "Business Case", group: "Strategy & Management" },
  { id: "kpi_dashboard_spec", label: "KPI Dashboard Spec", group: "Strategy & Management" },
  { id: "job_description", label: "Job Description", group: "HR & Recruitment" },
  { id: "interview_scorecard", label: "Interview Evaluation Scorecard", group: "HR & Recruitment" },
  { id: "onboarding_checklist", label: "Onboarding Checklist", group: "HR & Recruitment" },
  { id: "procurement_scorecard", label: "Procurement Vendor Scorecard", group: "Finance & Procurement" },
];

export default function OperationsSopPage() {
  const [docType, setDocType] = useState<DocumentType>("sop");
  const [title, setTitle] = useState("Production Quality Control & Dispatch SOP");
  const [organization, setOrganization] = useState("Matrix Operations");
  const [department, setDepartment] = useState("Production QA");
  const [owner, setOwner] = useState("Operations Lead");
  const [objective, setObjective] = useState(
    "Standardize batch inspection, defect escalation SLAs, and release approvals prior to customer dispatch.",
  );
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"formatted" | "raw">("formatted");

  // Instant 0ms local deterministic markdown generation
  const markdown = useMemo(
    () =>
      buildStructuredMarkdownDocument({
        type: docType,
        title: title || "Untitled Deliverable",
        organization,
        department,
        owner,
        objective: objective || "Define operational controls and responsibilities.",
      }),
    [docType, title, organization, department, owner, objective],
  );

  const exportAs = async (format: "md" | "html" | "docx" | "pdf" | "xlsx" | "csv") => {
    setExportStatus(`Exporting ${format.toUpperCase()}...`);
    const res = await fetch("/api/documents/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, format, markdownContent: markdown }),
    });
    if (!res.ok) {
      setExportStatus("Export failed.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "matrix-doc"}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    setExportStatus(`Exported validated .${format} file.`);
  };

  return (
    <WorkspaceShell
      title="Ops & SOPs Studio"
      subtitle="Live 16-section SOP & business deliverable generator with multi-format validated exports"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="grid gap-6 lg:grid-cols-[400px_1fr]">
          {/* Controls */}
          <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#c6f879]">
              <Layers3 size={16} /> Deliverable Configuration
            </div>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Document Type</span>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as DocumentType)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white outline-none focus:border-[#c6f879]"
              >
                {DOC_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.group}] {t.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Document Title</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white outline-none focus:border-[#c6f879]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="text-[#8ea592]">Organization</span>
                <input
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                />
              </label>
              <label className="block">
                <span className="text-[#8ea592]">Department</span>
                <input
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                />
              </label>
            </div>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Process Owner</span>
              <input
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
              />
            </label>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Objective &amp; Scope</span>
              <textarea
                rows={3}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white outline-none focus:border-[#c6f879]"
              />
            </label>

            <div className="border-t border-[#223025] pt-3">
              <div className="font-mono-label mb-2 text-[10px] text-[#8ea592]">
                VALIDATED EXPORT FORMATS
              </div>
              <div className="flex flex-wrap gap-2">
                {(["md", "html", "docx", "pdf", "xlsx", "csv"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => exportAs(fmt)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#324635] bg-[#141f16] px-2.5 py-1.5 text-[11px] font-bold uppercase text-[#dce8da] hover:border-[#c6f879] hover:text-[#c6f879] active:scale-95"
                  >
                    <Download size={12} /> {fmt}
                  </button>
                ))}
              </div>
              {exportStatus && (
                <p className="mt-2 text-[11px] text-[#c6f879]">{exportStatus}</p>
              )}
            </div>
          </div>

          {/* Live Preview */}
          <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223025] pb-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#c6f879]">
                <Sparkles size={14} /> Live Structured Deliverable Preview
              </div>
              <div className="flex items-center gap-2">
                <div className="flex rounded-md border border-[#28392b] bg-[#0a0f0b] p-0.5 text-[10px]">
                  {(["formatted", "raw"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPreviewMode(mode)}
                      className={`rounded px-2 py-0.5 font-bold capitalize transition ${
                        previewMode === mode
                          ? "bg-[#253527] text-[#c6f879]"
                          : "text-[#8ea592]"
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                <span className="font-mono-label text-[10px] text-[#7f9683]">
                  {markdown.length} chars
                </span>
              </div>
            </div>
            {previewMode === "formatted" ? (
              <div className="mt-4 max-h-[480px] overflow-auto rounded-lg border border-[#223025] bg-[#0b110d] p-5">
                <MarkdownRenderer content={markdown} />
              </div>
            ) : (
              <pre className="mt-4 max-h-[480px] overflow-auto whitespace-pre-wrap rounded-lg bg-[#090e0a] p-5 font-mono-label text-xs leading-relaxed text-[#e1ede0]">
                {markdown}
              </pre>
            )}
          </div>
        </div>

        <CustomSkillsPanel />
      </div>
    </WorkspaceShell>
  );
}
