"use client";

import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Sparkles, AlertTriangle, ArrowRight, Moon, Sun } from "lucide-react";
import { MatrixLogo } from "@/components/Brand";

interface PublicFormField {
  key: string;
  label: string;
  type: "text" | "email" | "tel" | "number" | "textarea" | "select";
  required: boolean;
  placeholder?: string;
  options?: string[];
}

interface PublicFormMeta {
  slug: string;
  flowName: string;
  acceptingResponses: boolean;
  title: string;
  description: string;
  submitLabel: string;
  fields: PublicFormField[];
}

export default function HostedFlowFormPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug;

  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [formMeta, setFormMeta] = useState<PublicFormMeta | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedInfo, setSubmittedInfo] = useState<{ runId: string; message: string } | null>(null);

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
      // Ignore storage errors
    }
  };

  useEffect(() => {
    if (!slug) return;
    fetch(`/api/forms/${encodeURIComponent(slug)}/submit`)
      .then(async (res) => {
        const d = (await res.json()) as { form?: PublicFormMeta; error?: { message?: string } };
        if (!res.ok || !d.form) {
          throw new Error(d.error?.message || "Form not found.");
        }
        setFormMeta(d.form);
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load form.");
      })
      .finally(() => setLoading(false));
  }, [slug]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug || !formMeta) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/forms/${encodeURIComponent(slug)}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const d = (await res.json()) as {
        submitted?: boolean;
        runId?: string;
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(d.error?.message || "Unable to submit response.");
      }
      setSubmittedInfo({
        runId: d.runId || "",
        message: d.message || "Thank you! Response recorded.",
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="matrix-workspace-root matrix-grid-bg min-h-screen bg-[#080c09] px-4 py-12 text-[#eef4ec]">
      <div className="mx-auto max-w-xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <MatrixLogo href="/" />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-[#2a3b2d] bg-[#101812] px-2.5 text-[10px] font-bold text-[#dce7da] transition hover:border-[#c6f879]"
            >
              {theme === "dark" ? <Sun size={11} className="text-[#c6f879]" /> : <Moon size={11} />}
              <span>{theme === "dark" ? "Light" : "Dark"}</span>
            </button>
            <span className="font-mono-label inline-flex items-center gap-1.5 rounded-full border border-[#2a3b2d] bg-[#101812] px-3 py-1 text-[10px] text-[#c6f879]">
              <Sparkles size={11} /> MATRIX AUTOMATION FORM
            </span>
          </div>
        </div>

        <div className="matrix-glass-card rounded-2xl border border-[#263629] bg-[#101812] p-6 shadow-2xl sm:p-8">
          {loading ? (
            <p className="text-sm text-[#8ea592]">Loading form...</p>
          ) : errorMsg && !formMeta ? (
            <div className="flex items-start gap-3 text-sm text-rose-300">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <div>{errorMsg}</div>
            </div>
          ) : formMeta ? (
            submittedInfo ? (
              <div className="space-y-4 py-4">
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#213123] text-[#c6f879]">
                  <CheckCircle2 size={22} />
                </div>
                <h1 className="text-2xl font-bold text-white">Submission Received</h1>
                <p className="text-sm leading-relaxed text-[#a8bca9]">{submittedInfo.message}</p>
                {submittedInfo.runId && (
                  <p className="font-mono-label text-[10px] text-[#7c9280]">
                    Reference ID: {submittedInfo.runId}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSubmittedInfo(null);
                    setValues({});
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#324635] bg-[#141f16] px-4 py-2 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
                >
                  Submit Another Response
                </button>
              </div>
            ) : (
              <form onSubmit={onSubmit} className="space-y-5">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">{formMeta.title}</h1>
                  {formMeta.description && (
                    <p className="mt-2 text-sm leading-relaxed text-[#9eb6a0]">
                      {formMeta.description}
                    </p>
                  )}
                </div>

                {!formMeta.acceptingResponses && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
                    This flow is currently set to Draft or Paused. Switch it to <strong>Active</strong> inside MATRIX Flow Studio to accept live responses.
                  </div>
                )}

                {errorMsg && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
                    {errorMsg}
                  </div>
                )}

                <div className="space-y-4">
                  {formMeta.fields.map((field) => (
                    <label key={field.key} className="block text-xs">
                      <span className="font-semibold text-[#dce7da]">
                        {field.label}
                        {field.required && <span className="ml-1 text-[#c6f879]">*</span>}
                      </span>
                      {field.type === "textarea" ? (
                        <textarea
                          required={field.required}
                          rows={4}
                          value={values[field.key] ?? ""}
                          onChange={(e) =>
                            setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder}
                          className="mt-1.5 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 py-2.5 text-sm text-white outline-none focus:border-[#c6f879]"
                        />
                      ) : field.type === "select" ? (
                        <select
                          required={field.required}
                          value={values[field.key] ?? ""}
                          onChange={(e) =>
                            setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          className="mt-1.5 h-11 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
                        >
                          <option value="">Select...</option>
                          {(field.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={field.type}
                          required={field.required}
                          value={values[field.key] ?? ""}
                          onChange={(e) =>
                            setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder}
                          className="mt-1.5 h-11 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
                        />
                      )}
                    </label>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={submitting || !formMeta.acceptingResponses}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#c6f879] px-5 text-xs font-extrabold text-[#0b140a] transition hover:brightness-105 disabled:opacity-50"
                >
                  {submitting ? "Submitting..." : formMeta.submitLabel}
                  <ArrowRight size={15} />
                </button>
              </form>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
