"use client";

import { useEffect, useState, type FormEvent } from "react";
import { FolderKanban, Plus } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface ProjectItem {
  id: string;
  name: string;
  description?: string | null;
  industry?: string | null;
  location?: string | null;
  currency: string;
  _count?: { conversations: number; files: number; memories: number };
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [name, setName] = useState("");
  const [industry, setIndustry] = useState("");
  const [location, setLocation] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [instructions, setInstructions] = useState("");

  const load = async () => {
    const res = await fetch("/api/projects");
    if (res.ok) {
      const d = (await res.json()) as { projects: ProjectItem[] };
      setProjects(d.projects ?? []);
    }
  };

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, industry, location, currency, instructions }),
    });
    if (res.ok) {
      setName("");
      setIndustry("");
      setLocation("");
      setInstructions("");
      await load();
    }
  };

  return (
    <WorkspaceShell
      title="Projects"
      subtitle="Keep related conversations, files, currency, and instructions scoped cleanly"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <form onSubmit={create} className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <h2 className="text-base font-bold">Create Project Workspace</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white" />
            <input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Industry (e.g. Textiles)" className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white" />
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location (e.g. Delhi NCR)" className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white" />
            <input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="Currency (INR / USD)" className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white" />
          </div>
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Project-specific guidelines or constraints..."
            rows={2}
            className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
          />
          <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]">
            <Plus size={14} /> Create Project
          </button>
        </form>

        <div className="max-h-[420px] grid gap-4 overflow-y-auto pr-1 md:grid-cols-2">
          {projects.map((p) => (
            <div key={p.id} className="rounded-xl border border-[#263629] bg-[#101812] p-5">
              <div className="flex items-center gap-2 text-[#c6f879]">
                <FolderKanban size={17} />
                <h3 className="text-base font-bold text-white">{p.name}</h3>
              </div>
              <p className="mt-2 text-xs text-[#8ea592]">
                {p.industry || "General"} · {p.location || "Global"} · Currency: {p.currency}
              </p>
              <div className="font-mono-label mt-4 flex gap-4 text-[10px] text-[#9cb49f]">
                <span>{p._count?.conversations ?? 0} chats</span>
                <span>{p._count?.files ?? 0} files</span>
                <span>{p._count?.memories ?? 0} memories</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </WorkspaceShell>
  );
}
