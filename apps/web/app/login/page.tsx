"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, LockKeyhole, Moon, Sparkles, Sun } from "lucide-react";
import { MatrixLogo } from "@/components/Brand";

export default function LoginPage() {
  const router = useRouter();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("matrix-theme");
      const initial =
        saved === "light" || saved === "dark"
          ? saved
          : document.documentElement.dataset.theme === "light"
            ? "light"
            : "dark";
      setTheme(initial);
      document.documentElement.dataset.theme = initial;
    } catch {
      document.documentElement.dataset.theme = "dark";
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("matrix-theme", next);
    } catch {
      // Ignore storage failures
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "login"
            ? { email, password }
            : { email, password, name, workspaceName: workspaceName || undefined },
        ),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message || "Authentication failed.");
        setLoading(false);
        return;
      }
      router.push("/workspace");
    } catch {
      setError("Network error while signing in.");
      setLoading(false);
    }
  };

  const fillSeedAccount = () => {
    setMode("login");
    setEmail("alex@matrix.local");
    setPassword("MatrixDemo!2026");
  };

  return (
    <div className="matrix-workspace-root matrix-grid-bg flex min-h-screen flex-col justify-between bg-[#080c09] px-6 py-8 text-[#eef4ec]">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
        <MatrixLogo href="/" />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2c3d2f] bg-[#121a14] px-3 text-xs font-bold text-[#dce7da] transition hover:border-[#c6f879]"
          >
            {theme === "dark" ? <Sun size={13} className="text-[#c6f879]" /> : <Moon size={13} />}
            <span>{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
          <Link
            href="/"
            className="text-xs font-semibold text-[#a8b5a9] hover:text-[#c6f879]"
          >
            Back to landing page
          </Link>
        </div>
      </div>

      <div className="matrix-glass-card mx-auto my-10 w-full max-w-md rounded-2xl border border-[#2a3b2d] bg-[#101711] p-8 shadow-2xl">
        <div className="font-mono-label flex items-center gap-2 text-[10px] tracking-[0.14em] text-[#c6f879] uppercase">
          <LockKeyhole size={12} /> Server-Enforced Session
        </div>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">
          {mode === "login" ? "Enter MATRIX OS" : "Create your workspace"}
        </h1>
        <p className="mt-1.5 text-xs text-[#91a595]">
          {mode === "login"
            ? "Sign in with HTTP-only cookie authentication and tenant isolation."
            : "Provision a private tenant, project space, and encrypted credential store."}
        </p>

        <div className="mt-6 grid grid-cols-2 rounded-lg border border-[#263528] bg-[#0b100c] p-1">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`rounded-md py-2 text-xs font-bold ${
              mode === "login" ? "bg-[#223224] text-[#c6f879]" : "text-[#8ca090]"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => setMode("register")}
            className={`rounded-md py-2 text-xs font-bold ${
              mode === "register" ? "bg-[#223224] text-[#c6f879]" : "text-[#8ca090]"
            }`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === "register" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#cad8ca]">
                  Full name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Morgan"
                  className="h-11 w-full rounded-lg border border-[#304333] bg-[#0a0f0b] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#cad8ca]">
                  Workspace name (optional)
                </label>
                <input
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Acme Operations"
                  className="h-11 w-full rounded-lg border border-[#304333] bg-[#0a0f0b] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
                />
              </div>
            </>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#cad8ca]">
              Email address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@matrix.local"
              className="h-11 w-full rounded-lg border border-[#304333] bg-[#0a0f0b] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#cad8ca]">
              Password
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="h-11 w-full rounded-lg border border-[#304333] bg-[#0a0f0b] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#c6f879] text-xs font-extrabold text-[#0b140a] transition hover:bg-[#dcffa6]"
          >
            {loading
              ? "Authenticating..."
              : mode === "login"
                ? "Sign in to Workspace"
                : "Create Workspace"}
            <ArrowUpRight size={16} />
          </button>
        </form>

        <div className="mt-6 border-t border-[#243227] pt-4">
          <button
            type="button"
            onClick={fillSeedAccount}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#2f4232] bg-[#141d16] py-2.5 text-xs font-semibold text-[#b8ceb6] hover:border-[#c6f879] hover:text-[#c6f879]"
          >
            <Sparkles size={14} /> Fill seeded dev credentials (alex@matrix.local)
          </button>
        </div>
      </div>

      <div className="text-center text-[11px] text-[#6d8070]">
        MATRIX AI Operating System — Tenant-isolated workspace authentication
      </div>
    </div>
  );
}
