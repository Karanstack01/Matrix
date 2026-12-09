"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface MemoryItem {
  id: string;
  memoryType: string;
  key: string;
  value: string;
  source: string;
  confidence: number;
  confirmed: boolean;
  enabled: boolean;
}

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryType, setMemoryType] = useState<
    "preference" | "project" | "fact" | "relationship"
  >("preference");
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const res = await fetch("/api/memory");
    if (res.ok) {
      const d = (await res.json()) as { memories: MemoryItem[] };
      setMemories(d.memories ?? []);
    }
  };

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/memory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memoryType, key, value, confirmed: true }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(d.error?.message || "Failed to save memory.");
      return;
    }
    setKey("");
    setValue("");
    await load();
  };

  const toggle = async (m: MemoryItem) => {
    await fetch(`/api/memory/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !m.enabled }),
    });
    await load();
  };

  const remove = async (id: string) => {
    await fetch(`/api/memory/${id}`, { method: "DELETE" });
    await load();
  };

  return (
    <WorkspaceShell
      title="Memory Governance"
      subtitle="Inspect, edit, disable, or delete MATRIX-managed user & project memory (secrets blocked)"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <form onSubmit={add} className="space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <h2 className="text-base font-bold">Add Approved Memory</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={memoryType}
              onChange={(e) =>
                setMemoryType(
                  e.target.value as "preference" | "project" | "fact" | "relationship",
                )
              }
              className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            >
              <option value="preference">Preference</option>
              <option value="project">Project Context</option>
              <option value="fact">Business Fact</option>
              <option value="relationship">Relationship Context</option>
            </select>
            <input
              required
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Key (e.g. default_currency)"
              className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Value (e.g. INR)"
              className="h-10 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
          </div>
          {error && <p className="text-xs text-rose-300">{error}</p>}
          <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]">
            <Plus size={14} /> Save Memory
          </button>
        </form>

        <div className="max-h-[420px] divide-y divide-[#223025] overflow-y-auto rounded-xl border border-[#263629] bg-[#101812]">
          {memories.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#7c9280]">No memories saved yet.</div>
          ) : (
            memories.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-label rounded bg-[#1d2b1f] px-2 py-0.5 text-[10px] text-[#c6f879]">
                      {m.memoryType}
                    </span>
                    <strong className="text-sm text-white">{m.key}</strong>
                  </div>
                  <p className="mt-1 text-xs text-[#b5c7b6]">{m.value}</p>
                  <div className="font-mono-label mt-1 text-[10px] text-[#788e7c]">
                    source: {m.source} · confidence: {m.confidence} · {m.confirmed ? "confirmed" : "inferred"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => toggle(m)}
                    className={`rounded-md border px-3 py-1.5 text-xs font-bold ${
                      m.enabled
                        ? "border-[#c6f879]/50 text-[#c6f879]"
                        : "border-[#304133] text-[#7c9280]"
                    }`}
                  >
                    {m.enabled ? "Enabled" : "Disabled"}
                  </button>
                  <button
                    onClick={() => remove(m.id)}
                    className="rounded-md border border-[#304133] p-1.5 text-[#8ea592] hover:text-rose-300"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </WorkspaceShell>
  );
}
