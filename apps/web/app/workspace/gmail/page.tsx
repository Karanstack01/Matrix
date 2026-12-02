"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Mail, RefreshCw, Search, Send, ShieldAlert } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface ThreadItem {
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  messageCount: number;
  awaitingUserReply: boolean;
}

export default function GmailWorkspacePage() {
  const [connected, setConnected] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [query, setQuery] = useState("in:inbox");
  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [filterMode, setFilterMode] = useState<"all" | "awaiting">("all");
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const searchThreads = async (q = query) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/tools/gmail?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const d = (await res.json()) as {
          connected: boolean;
          accountEmail?: string;
          threads?: ThreadItem[];
          message?: string;
        };
        setConnected(d.connected);
        setAccountEmail(d.accountEmail ?? null);
        setThreads(d.threads ?? []);
        if (!d.connected && d.message) setStatusMsg(d.message);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    searchThreads("in:inbox").catch(() => undefined);
  }, []);

  const submitEmail = async (mode: "draft" | "send", e: FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const res = await fetch("/api/tools/gmail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, to, subject, body }),
    });
    const d = (await res.json()) as {
      status?: string;
      approval?: { id: string };
      error?: { message?: string };
    };
    if (!res.ok) {
      setStatusMsg(d.error?.message || "Email action failed.");
      return;
    }
    if (d.status === "approval_required") {
      setStatusMsg(
        `Send preview queued for explicit approval (ID: ${d.approval?.id}). Confirm in Tasks & Approvals to send.`,
      );
    } else {
      setStatusMsg("Unsent draft created in Gmail.");
    }
  };

  const visibleThreads =
    filterMode === "awaiting"
      ? threads.filter((t) => t.awaitingUserReply)
      : threads;

  return (
    <WorkspaceShell
      title="Gmail Intelligence"
      subtitle="Thread search, unanswered triage, untrusted-data isolation & confirmation-gated replies"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
          <div className="flex items-center gap-3">
            <Mail size={20} className="text-[#c6f879]" />
            <div>
              <div className="text-sm font-bold text-white">
                {connected ? `Connected: ${accountEmail || "Gmail"}` : "Gmail Not Connected"}
              </div>
              <div className="text-xs text-[#8ea592]">
                {connected
                  ? "Email bodies are quarantined as untrusted data. Sending always requires explicit confirmation."
                  : "Connect Google OAuth under Integrations to analyze live Gmail threads."}
              </div>
            </div>
          </div>
          {!connected && (
            <Link
              href="/workspace/integrations"
              className="rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]"
            >
              Connect Google OAuth
            </Link>
          )}
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-[#354b38] bg-[#131d15] px-4 py-3 text-xs text-[#c6f879]">
            {statusMsg}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-1 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 py-2">
                <Search size={14} className="text-[#788e7c]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Gmail query (e.g. is:unread, invoice)..."
                  className="w-full bg-transparent text-xs text-white outline-none"
                />
              </div>
              <button
                onClick={() => searchThreads(query)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4232] px-3 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
              >
                <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Search
              </button>
              <select
                value={filterMode}
                onChange={(e) => setFilterMode(e.target.value as "all" | "awaiting")}
                className="rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 py-2 text-xs text-[#dbe9d9]"
              >
                <option value="all">All Threads ({threads.length})</option>
                <option value="awaiting">
                  Awaiting Reply ({threads.filter((t) => t.awaitingUserReply).length})
                </option>
              </select>
            </div>

            <div className="max-h-[440px] divide-y divide-[#223025] overflow-y-auto pr-1">
              {visibleThreads.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#7c9280]">
                  {connected ? "No matching threads found." : "Connect Google OAuth to search inbox threads."}
                </p>
              ) : (
                visibleThreads.map((t) => (
                  <div key={t.threadId} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-xs text-white">{t.subject}</strong>
                      {t.awaitingUserReply && (
                        <span className="font-mono-label rounded bg-amber-950 px-2 py-0.5 text-[9px] text-amber-300">
                          AWAITING REPLY
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8ea592]">
                      {t.from} · {t.date}
                    </div>
                    <p className="mt-1 text-xs text-[#b2c5b3]">{t.snippet}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <form
            onSubmit={(e) => submitEmail("send", e)}
            className="h-fit space-y-3 rounded-xl border border-[#263629] bg-[#101812] p-5"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <ShieldAlert size={15} className="text-[#c6f879]" /> Compose / Approval-Gated Send
            </div>
            <input
              type="email"
              required
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="Recipient email"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
            />
            <textarea
              required
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Message body..."
              className="w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] p-3 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={(e) => submitEmail("draft", e)}
                className="rounded-lg border border-[#324635] bg-[#141f16] py-2.5 text-xs font-bold text-[#e4efe2] hover:border-[#c6f879]"
              >
                Save Unsent Draft
              </button>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#c6f879] py-2.5 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
              >
                <Send size={13} /> Queue Send Preview
              </button>
            </div>
          </form>
        </div>
      </div>
    </WorkspaceShell>
  );
}
