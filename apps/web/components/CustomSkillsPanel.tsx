"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BookOpen, Plus, Trash2 } from "lucide-react";

interface SkillItem {
  id: string;
  name: string;
  purpose: string;
  triggerPhrases: string[];
  steps: string[];
  outputFormat: string | null;
  enabled: boolean;
  version: number;
}

export function CustomSkillsPanel() {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [triggersText, setTriggersText] = useState("");
  const [stepsText, setStepsText] = useState("");
  const [outputFormat, setOutputFormat] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadSkills = async () => {
    const res = await fetch("/api/skills");
    if (res.ok) {
      const d = (await res.json()) as { skills: SkillItem[] };
      setSkills(d.skills ?? []);
    }
  };

  useEffect(() => {
    loadSkills().catch(() => undefined);
  }, []);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const triggerPhrases = triggersText
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const steps = stepsText
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        purpose: purpose.trim(),
        triggerPhrases,
        steps,
        outputFormat: outputFormat.trim() || undefined,
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setFeedback(d.error?.message || "Failed to save skill playbook.");
      return;
    }
    setName("");
    setPurpose("");
    setTriggersText("");
    setStepsText("");
    setOutputFormat("");
    setFeedback("Saved custom playbook with version history.");
    await loadSkills();
  };

  const toggleSkill = async (skill: SkillItem) => {
    await fetch(`/api/skills/${skill.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: !skill.enabled,
        note: !skill.enabled ? "Enabled playbook" : "Paused playbook",
      }),
    });
    await loadSkills();
  };

  const removeSkill = async (id: string) => {
    await fetch(`/api/skills/${id}`, { method: "DELETE" });
    await loadSkills();
  };

  return (
    <div className="rounded-xl border border-[#263629] bg-[#101812] p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <BookOpen size={17} className="text-[#c6f879]" /> Custom Skills &amp; Playbooks ({skills.length})
          </h2>
          <p className="mt-1 text-xs text-[#8ea592]">
            Teach repeatable multi-step procedures triggered automatically during chat. Advisory procedures never bypass approvals or security policies.
          </p>
        </div>
      </div>

      <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-2">
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Skill name (e.g. Weekly Sales Report)"
          className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
        />
        <input
          required
          value={triggersText}
          onChange={(e) => setTriggersText(e.target.value)}
          placeholder="Trigger phrases (comma-separated, e.g. weekly review, sales report)"
          className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
        />
        <input
          required
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          placeholder="Purpose / expected outcome..."
          className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
        />
        <input
          value={outputFormat}
          onChange={(e) => setOutputFormat(e.target.value)}
          placeholder="Optional output format (e.g. KPI table + 3 risks)"
          className="h-9 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
        />
        <textarea
          required
          rows={3}
          value={stepsText}
          onChange={(e) => setStepsText(e.target.value)}
          placeholder={"Ordered steps (one per line):\nRead authorized sales sheet\nCompare vs previous week\nSummarize KPIs & ask approval before sending"}
          className="rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white md:col-span-2"
        />
        <div className="flex items-center justify-between md:col-span-2">
          {feedback ? (
            <span className="text-xs text-[#c6f879]">{feedback}</span>
          ) : (
            <span />
          )}
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a]"
          >
            <Plus size={13} /> Save Playbook
          </button>
        </div>
      </form>

      <div className="divide-y divide-[#223025] rounded-lg border border-[#212f23] bg-[#0c120d]">
        {skills.length === 0 ? (
          <p className="p-5 text-center text-xs text-[#7c9280]">No custom skills saved yet.</p>
        ) : (
          skills.map((sk) => (
            <div key={sk.id} className="flex flex-wrap items-start justify-between gap-4 p-4 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-white">{sk.name}</span>
                  <span className="font-mono-label rounded border border-[#2f4232] px-1.5 py-0.5 text-[9px] text-[#c6f879]">
                    v{sk.version}
                  </span>
                </div>
                <div className="text-[#8ea592]">{sk.purpose}</div>
                <div className="text-[11px] text-[#9eb6a0]">
                  Triggers: {sk.triggerPhrases.join(", ")} · {sk.steps.length} step(s)
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleSkill(sk)}
                  className={`rounded border px-2.5 py-1 text-[10px] font-bold ${
                    sk.enabled
                      ? "border-[#c6f879]/50 text-[#c6f879]"
                      : "border-[#3a4a3c] text-[#7c9280]"
                  }`}
                >
                  {sk.enabled ? "Enabled" : "Paused"}
                </button>
                <button
                  type="button"
                  onClick={() => removeSkill(sk.id)}
                  aria-label="Delete skill"
                  className="rounded border border-rose-500/40 p-1.5 text-rose-300"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
