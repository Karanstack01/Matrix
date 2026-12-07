"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  Command,
  Layers3,
  LockKeyhole,
  Mail,
  Menu,
  Mic2,
  Moon,
  Play,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { MatrixLogo, MatrixOrb, SectionLabel } from "@/components/Brand";

type ModalKind = "access" | "privacy" | null;
type SubmissionState = "idle" | "loading" | "success" | "error";

const navigation = [
  { label: "Platform", href: "#features" },
  { label: "How it works", href: "#showcase" },
  { label: "Pricing", href: "#pricing" },
  { label: "FAQ", href: "#faq" },
];

const features = [
  {
    number: "01",
    icon: <Layers3 size={27} strokeWidth={1.5} />,
    title: "It gets the whole picture.",
    description:
      "Multi-model routing, scoped workspace memory, private documents, and specialist agents finally align together. Less explaining yourself, more getting somewhere.",
  },
  {
    number: "02",
    icon: <Workflow size={27} strokeWidth={1.5} />,
    title: "It moves things forward.",
    description:
      "Turn an objective into verified execution. MATRIX routes research, SOPs, Gmail & Calendar intelligence, procurement comparisons, and deterministic finance.",
  },
  {
    number: "03",
    icon: <Sparkles size={27} strokeWidth={1.5} />,
    title: "Always under your control.",
    description:
      "Read actions run within least-privilege boundaries; external writes show clear previews and wait for explicit approval. Zero fabricated records.",
  },
];

const scenarios = [
  {
    label: "Plan my week",
    prompt: "Review my calendar for overlaps and carve out protected deep-work blocks.",
    response: "Schedule audited across authorized events.",
    description:
      "Detected 1 overlap, flagged meetings missing agendas, and proposed 3 open focus slots in your active timezone.",
    tasks: [
      { title: "Checked Google Calendar events", detail: "Read-only scope verified server-side" },
      { title: "Detected conflict & missing agenda", detail: "2 meetings flagged for confirmation" },
      { title: "Proposed 90-min focus slots", detail: "Awaiting confirmation before booking" },
    ],
  },
  {
    label: "Cash & Procurement",
    prompt: "Compare Supplier A vs Supplier B landed cost and run a 90-day cash forecast.",
    response: "Deterministic engines reconciled.",
    description:
      "Calculated Total Landed Cost, Effective Accepted-Unit Cost after rejection rates, and period-by-period closing cash balances.",
    tasks: [
      { title: "Normalized landed cost per accepted unit", detail: "Included freight, duties, rework & net terms" },
      { title: "Reconciled 90-day rolling cash flow", detail: "Opening[t+1] = Closing[t] verified" },
      { title: "Simulated -10% revenue downside", detail: "Liquidity buffer warning highlighted" },
    ],
  },
  {
    label: "Ops & SOP",
    prompt: "Create an auditable textile QC production SOP with escalation matrix.",
    response: "16-section MATRIX SOP ready.",
    description:
      "Generated operational procedures, RACI roles, KPI formulas, and exportable Markdown, HTML, DOCX, PDF, and XLSX files.",
    tasks: [
      { title: "Structured SOP & escalation SLAs", detail: "Marked organization thresholds for sign-off" },
      { title: "Validated weighted Quality Gate", detail: "Audit score: 94/100 (Excellent)" },
      { title: "Generated contextual next actions", detail: "Inspection register & KPI spec ready" },
    ],
  },
];

const benefits = [
  {
    number: "01",
    title: "Evidence before confidence.",
    description:
      "Web research cites live URLs with retrieval dates, arithmetic runs in deterministic code, and unconfigured integrations disclose gaps honestly instead of guessing.",
  },
  {
    number: "02",
    title: "Multi-provider freedom.",
    description:
      "Bring OpenAI, Google Gemini, Anthropic Claude, Groq, Mistral, DeepSeek, or custom OpenAI-compatible endpoints—encrypted server-side with AES-256-GCM.",
  },
  {
    number: "03",
    title: "Human approval gates.",
    description:
      "Sending emails or mutating calendar events never happens silently. MATRIX builds a preview card with exact consequences and waits for your explicit approve click.",
  },
];

const testimonials = [
  {
    quote:
      "Having deterministic finance math, SOP builders, and approval-gated email intelligence in one dark workspace eliminates five fragile tools.",
    name: "Alex R.",
    role: "Operations & Finance Lead",
    initials: "AR",
  },
  {
    quote:
      "The prompt-injection quarantine and quality auditor mean I can upload messy vendor spreadsheets and get auditable landed-cost tables.",
    name: "Jordan M.",
    role: "Procurement Director",
    initials: "JM",
  },
  {
    quote:
      "Switching between Gemini, Claude, and OpenAI per task type without losing project memory is exactly how an AI OS should work.",
    name: "Sam K.",
    role: "Founder",
    initials: "SK",
  },
];

const faqs = [
  {
    question: "What is MATRIX, exactly?",
    answer:
      "MATRIX is a multi-model, tool-using personal and business AI operating system. It combines capability-based provider routing, 12 specialist agents, deterministic finance and procurement engines, scoped memory, quality auditing, and approval-gated integrations.",
  },
  {
    question: "Can MATRIX actually take actions in Gmail and Calendar?",
    answer:
      "Yes, when you connect Google OAuth with explicit least-privilege scopes. Read operations and draft creation execute safely, while sending emails or creating calendar events strictly require your confirmation via an action preview card.",
  },
  {
    question: "How are API keys and OAuth tokens protected?",
    answer:
      "Credentials never reach browser bundles or GET responses. Keys and tokens are encrypted server-side at rest with AES-256-GCM, all queries enforce strict tenant and user ownership, and logs automatically redact secret patterns.",
  },
  {
    question: "What happens if a model provider or search API is unconfigured?",
    answer:
      "MATRIX never fabricates emails, calendar events, quotes, or web links. Missing credentials are disclosed transparently with actionable setup links, while deterministic calculators and document exports remain available.",
  },
  {
    question: "How do I launch the workspace right now?",
    answer:
      "Click 'Open Workspace' or 'Sign in' to enter the MATRIX AI Operating System immediately, configure your model providers in Settings, or explore the deterministic Finance & Procurement workbench.",
  },
];

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [activeScenario, setActiveScenario] = useState<number | null>(0);
  const [previewInput, setPreviewInput] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [yearly, setYearly] = useState(true);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [modal, setModal] = useState<ModalKind>(null);
  const [selectedPlan, setSelectedPlan] = useState("Early access");
  const [email, setEmail] = useState("");
  const [submissionState, setSubmissionState] = useState<SubmissionState>("idle");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const reducedMotion = useReducedMotion();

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
      // Ignore storage errors in restricted environments
    }
  };

  useEffect(() => {
    const updateScrolled = () => setScrolled(window.scrollY > 20);
    updateScrolled();
    window.addEventListener("scroll", updateScrolled, { passive: true });
    return () => window.removeEventListener("scroll", updateScrolled);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (modal && !dialog.open) {
      dialog.showModal();
      if (modal === "access") requestAnimationFrame(() => emailRef.current?.focus());
    } else if (!modal && dialog.open) {
      dialog.close();
    }
  }, [modal]);

  const openAccess = (plan = "Early access") => {
    setSelectedPlan(plan);
    setSubmissionState("idle");
    setEmail("");
    setMobileOpen(false);
    setModal("access");
  };

  const submitInterest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim()) return;
    setSubmissionState("loading");
    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), interest: selectedPlan }),
      });
      if (!response.ok) throw new Error("Signup failed");
      setSubmissionState("success");
    } catch {
      setSubmissionState("error");
    }
  };

  const submitPreview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const prompt = previewInput.trim();
    if (!prompt) return;
    setCustomPrompt(prompt);
    setActiveScenario(null);
    setPreviewInput("");
  };

  const currentScenario =
    activeScenario === null
      ? {
          prompt: customPrompt,
          response: "Classified and routed to MATRIX Orchestrator.",
          description:
            "Inside the live workspace, MATRIX classifies intent, checks permissions, executes deterministic tools, and validates quality.",
          tasks: [
            { title: "Intent & risk classified", detail: "Selected appropriate specialist agent" },
            { title: "Bounded context assembled", detail: "Untrusted data quarantined safely" },
            { title: "Ready in live workspace", detail: "Open Workspace to execute with your keys" },
          ],
        }
      : scenarios[activeScenario]!;

  return (
    <div className="matrix-landing-root bg-[#080c09] text-[#eef4ec]">
      <header
        data-scrolled={scrolled || mobileOpen ? "true" : "false"}
        className={`matrix-landing-header fixed inset-x-0 top-0 z-50 h-20 border-b transition-all duration-300 ${
          scrolled || mobileOpen
            ? "border-[#e1f4dd]/12 bg-[#070c08]/72 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.28)]"
            : "border-transparent bg-transparent"
        }`}
      >
        <div className="container-mx flex h-full items-center justify-between gap-4">
          <MatrixLogo href="/" onClick={() => setMobileOpen(false)} />

          <nav className="hidden items-center gap-7 md:flex" aria-label="Main navigation">
            {navigation.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className="text-[13px] font-semibold tracking-tight text-[#d2dbd1] transition-colors duration-200 hover:text-[#c6f879]"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              className="matrix-landing-theme-btn inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#e1f4dd]/20 bg-[#0d150f]/55 px-3.5 text-xs font-bold leading-none whitespace-nowrap text-[#e7f4df] backdrop-blur-md transition-all duration-200 hover:-translate-y-[1px] hover:border-[#c6f879] active:scale-[0.98]"
            >
              {theme === "dark" ? <Sun size={14} className="text-[#c6f879]" /> : <Moon size={14} />}
              <span className="hidden sm:inline">{theme === "dark" ? "Light" : "Dark"}</span>
            </button>
            <Link
              href="/workspace"
              prefetch={true}
              className="matrix-landing-primary-pill hidden h-9 items-center justify-center gap-1.5 rounded-lg border border-[#c6f879]/50 bg-[#c6f879]/14 px-3.5 text-xs font-bold leading-none whitespace-nowrap text-[#c6f879] backdrop-blur-md transition-all duration-200 hover:-translate-y-[1px] hover:bg-[#c6f879] hover:text-[#0b140a] active:scale-[0.98] sm:inline-flex"
            >
              Open Workspace <ArrowUpRight size={14} />
            </Link>
            <button
              onClick={() => openAccess()}
              className="matrix-landing-secondary-btn hidden h-9 items-center justify-center gap-1.5 rounded-lg border border-[#e1f4dd]/20 bg-[#0d150f]/55 px-3.5 text-xs font-bold leading-none whitespace-nowrap text-[#e7f4df] backdrop-blur-md transition-all duration-200 hover:-translate-y-[1px] hover:border-[#c6f879] active:scale-[0.98] sm:inline-flex"
            >
              Early access
            </button>
            <button
              className="matrix-landing-mobile-trigger inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e1f4dd]/20 bg-[#0d150f]/55 text-[#edf5e8] backdrop-blur-md transition-all duration-200 md:hidden"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="matrix-landing-mobile-drawer border-t border-[#e1f4dd]/10 bg-[#090f0a]/98 px-6 py-5 md:hidden">
            <div className="flex flex-col gap-3">
              {navigation.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="border-b border-[#e1f4dd]/10 py-2 text-lg font-semibold"
                >
                  {item.label}
                </a>
              ))}
              <button
                type="button"
                onClick={() => toggleTheme()}
                className="matrix-landing-theme-btn flex items-center justify-between rounded-md border border-[#e1f4dd]/20 bg-[#101712] px-4 py-2.5 text-sm font-bold text-[#e7f4df]"
              >
                <span>Appearance Theme</span>
                <span className="inline-flex items-center gap-1.5 text-xs">
                  {theme === "dark" ? <Sun size={14} className="text-[#c6f879]" /> : <Moon size={14} />}
                  {theme === "dark" ? "Switch to Light" : "Switch to Dark"}
                </span>
              </button>
              <Link
                href="/workspace"
                className="matrix-landing-primary-pill mt-1 inline-flex items-center justify-center gap-2 rounded-md bg-[#c6f879] py-3 text-sm font-extrabold text-[#0b140a]"
              >
                Open Workspace <ArrowUpRight size={16} />
              </Link>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* Hero */}
        <section className="matrix-hero-section relative isolate flex min-h-[92vh] items-center overflow-hidden bg-[#060a07] pt-24 pb-16">
          <div
            className="hero-breathe absolute -inset-2 -z-20 bg-cover bg-center opacity-80"
            style={{ backgroundImage: 'url("/images/matrix-hero.jpg")' }}
            aria-hidden="true"
          />
          <div
            className="matrix-hero-scrim absolute inset-0 -z-10"
            style={{
              background:
                "linear-gradient(90deg, rgba(5,9,6,0.95) 0%, rgba(5,9,6,0.82) 34%, rgba(5,9,6,0.45) 60%, rgba(5,9,6,0.12) 85%), linear-gradient(0deg, #080c09 0%, rgba(8,12,9,0) 24%)",
            }}
            aria-hidden="true"
          />

          <div className="container-mx">
            <motion.div
              className="max-w-2xl"
              initial={reducedMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7 }}
            >
              <SectionLabel>Complete AI Operating System</SectionLabel>
              <h1 className="mt-6 leading-none tracking-[-0.08em]">
                <span className="block text-[clamp(72px,9vw,132px)] font-extrabold text-[#f5f8f2]">
                  Matrix<span className="text-[#c6f879]">.</span>
                </span>
                <span className="mt-2 block text-[clamp(32px,3.8vw,54px)] font-semibold leading-[1.16] tracking-[-0.06em] text-[#ecf2e8]">
                  Your mind, amplified.
                </span>
              </h1>
              <p className="mt-6 max-w-xl text-[17px] leading-[1.8] text-[#c0cbc0]">
                The multi-model, tool-using AI operating system for research, operations, deterministic finance, procurement, Gmail, Calendar, and guided execution.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-6">
                <Link
                  href="/workspace"
                  className="inline-flex min-h-[52px] items-center gap-4 rounded-lg border border-[#c6f879] bg-[#c6f879] px-6 text-[13px] font-extrabold text-[#0b140a] shadow-[0_10px_32px_rgba(170,244,99,0.15)] transition hover:-translate-y-0.5 hover:bg-[#dcffa6]"
                >
                  Launch MATRIX OS <ArrowUpRight size={17} />
                </Link>
                <a
                  href="#showcase"
                  className="inline-flex items-center gap-3 text-[13px] font-bold text-[#edf4ea] transition hover:text-[#c6f879]"
                >
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#eef4ec]/45">
                    <Play size={13} fill="currentColor" />
                  </span>
                  See Matrix in action
                </a>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Tool familiarity */}
        <section className="matrix-landing-strip border-y border-[#e1f4dd]/10 bg-[#080c09] py-10">
          <div className="container-mx flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
            <p className="font-mono-label text-[10px] uppercase leading-relaxed tracking-[0.13em] text-[#87988a]">
              Built for multi-model &<br />everyday business workflows
            </p>
            <div className="flex flex-wrap items-center gap-8 text-lg font-extrabold tracking-tight text-[#9dab9d]/85">
              <span>OpenAI</span>
              <span>Gemini</span>
              <span>Anthropic</span>
              <span>Gmail & Calendar</span>
              <span>Finance & Ops</span>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="bg-[#080c09] py-28">
          <div className="container-mx">
            <div className="grid items-end gap-8 md:grid-cols-[1.4fr_0.7fr]">
              <div>
                <SectionLabel>01 / Meet your advantage</SectionLabel>
                <h2 className="mt-6 text-[clamp(40px,5vw,68px)] font-bold leading-[1.12] tracking-[-0.06em]">
                  Not just answers.
                  <br />
                  <span className="text-[#a8b5a9]">Actual momentum.</span>
                </h2>
              </div>
              <p className="text-[15px] leading-[1.8] text-[#a8b5a9]">
                Most tools wait for isolated prompts. MATRIX classifies intent, selects a specialist agent, enforces tool approvals, and audits every output.
              </p>
            </div>

            <div className="mt-16 grid border-y border-[#e1f4dd]/12 md:grid-cols-3">
              {features.map((f, idx) => (
                <div
                  key={f.number}
                  className={`flex min-h-[290px] flex-col justify-between py-9 transition hover:bg-[#b5f784]/[0.025] md:px-9 ${
                    idx === 0 ? "md:pl-0" : ""
                  } ${idx < 2 ? "border-b border-[#e1f4dd]/12 md:border-r md:border-b-0" : "md:pr-0"}`}
                >
                  <div className="flex items-center justify-between text-[#c6f879]">
                    <span className="font-mono-label text-xs">{f.number} /</span>
                    <span className="text-[#9dcf8b]">{f.icon}</span>
                  </div>
                  <div className="mt-12">
                    <h3 className="text-2xl font-bold tracking-[-0.04em] text-[#edf4eb]">
                      {f.title}
                    </h3>
                    <p className="mt-3 text-sm leading-[1.75] text-[#9eaca0]">{f.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive Product Showcase (Light Editorial Section) */}
        <section id="showcase" className="bg-[#edf1eb] py-28 text-[#111a13]">
          <div className="container-mx">
            <div className="grid items-end gap-8 md:grid-cols-[1.4fr_0.7fr]">
              <div>
                <SectionLabel light>02 / See it in action</SectionLabel>
                <h2 className="mt-6 text-[clamp(40px,5vw,68px)] font-bold leading-[1.12] tracking-[-0.06em]">
                  A thought in.
                  <br />
                  <span className="text-[#607a62]">Progress out.</span>
                </h2>
              </div>
              <p className="text-[15px] leading-[1.8] text-[#617166]">
                Explore how MATRIX routes specialist workflows, separates deterministic math from generation, and gates consequential actions.
              </p>
            </div>

            <div className="mt-14">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#cbd6cb]">
                <div className="font-mono-label flex items-center gap-2.5 pb-4 text-[10px] tracking-[0.12em] text-[#4b6950]">
                  <span className="live-dot" /> INTERACTIVE PREVIEW
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1 sm:gap-5">
                  {scenarios.map((s, idx) => (
                    <button
                      type="button"
                      key={s.label}
                      onClick={() => setActiveScenario(idx)}
                      className={`border-b-2 px-1 pb-3.5 text-[13px] font-bold whitespace-nowrap transition-colors duration-100 active:scale-[0.97] ${
                        activeScenario === idx
                          ? "border-[#397347] text-[#16281a]"
                          : "border-transparent text-[#5a6b5d] hover:text-[#16281a]"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-5 overflow-hidden rounded-2xl border border-[#334538] bg-[#111813] text-[#eef4ec] shadow-[0_40px_80px_rgba(25,47,29,0.18)]">
                <div className="grid h-11 grid-cols-3 items-center border-b border-[#27362b] bg-[#0d130f] px-5 font-mono-label text-[10px] text-[#788b7c]">
                  <div className="flex gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#64776a]" />
                    <span className="h-2 w-2 rounded-full border border-[#56695a]" />
                    <span className="h-2 w-2 rounded-full border border-[#56695a]" />
                  </div>
                  <span className="justify-self-center">matrix / workspace</span>
                  <span className="hidden items-center gap-1.5 justify-self-end text-[9px] tracking-widest sm:flex">
                    <LockKeyhole size={11} /> PRIVATE SPACE
                  </span>
                </div>

                <div className="grid min-h-[520px] md:grid-cols-[220px_1fr]">
                  <aside className="hidden flex-col border-r border-[#27352a] bg-[#101711] p-4 md:flex">
                    <div className="mb-8 flex items-center gap-2 px-2 text-lg font-extrabold tracking-tight">
                      <span className="flex h-6 w-6 items-center justify-center rounded bg-[#c6f879] text-xs font-extrabold text-[#172516]">
                        M
                      </span>
                      matrix<span className="text-[#c6f879]">.</span>
                    </div>
                    <div className="font-mono-label mb-2 px-2 text-[9px] tracking-widest text-[#718576]">
                      WORKSPACE
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveScenario(0)}
                      className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-semibold transition active:scale-[0.98] ${
                        activeScenario === 0 ? "bg-[#253527] text-[#e9f5e6]" : "text-[#91a595] hover:bg-[#182319]"
                      }`}
                    >
                      <Command size={15} className={activeScenario === 0 ? "text-[#c6f879]" : ""} /> Today
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveScenario(1)}
                      className={`mt-1 flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-semibold transition active:scale-[0.98] ${
                        activeScenario === 1 ? "bg-[#253527] text-[#e9f5e6]" : "text-[#91a595] hover:bg-[#182319]"
                      }`}
                    >
                      <Workflow size={15} className={activeScenario === 1 ? "text-[#c6f879]" : ""} /> Cash &amp; Procurement
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveScenario(2)}
                      className={`mt-1 flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-semibold transition active:scale-[0.98] ${
                        activeScenario === 2 ? "bg-[#253527] text-[#e9f5e6]" : "text-[#91a595] hover:bg-[#182319]"
                      }`}
                    >
                      <Layers3 size={15} className={activeScenario === 2 ? "text-[#c6f879]" : ""} /> Ops &amp; SOPs
                    </button>
                    <div className="font-mono-label mt-6 mb-2 px-2 text-[9px] tracking-widest text-[#718576]">
                      TOOLS
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveScenario(0)}
                      className="flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-semibold text-[#91a595] transition hover:bg-[#182319] hover:text-[#e9f5e6]"
                    >
                      <CalendarDays size={15} /> Calendar
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveScenario(2)}
                      className="mt-1 flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-semibold text-[#91a595] transition hover:bg-[#182319] hover:text-[#e9f5e6]"
                    >
                      <Mail size={15} /> Gmail
                    </button>
                    <div className="mt-auto flex items-center gap-2 border-t border-[#2b382d] pt-3 text-[10px] text-[#90a494]">
                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#638866] font-bold text-white">
                        A
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-bold text-[#e0ebe0]">Alex Morgan</div>
                        <div className="truncate text-[9px]">Private workspace</div>
                      </div>
                      <Settings2 size={14} />
                    </div>
                  </aside>

                  <div className="flex flex-col justify-between bg-[#141c16] p-6">
                    <div>
                      <div className="flex items-center justify-between border-b border-[#29382d] pb-4 text-[11px] font-bold text-[#d5e0d3]">
                        <span>Workspace / {activeScenario === null ? "Custom" : scenarios[activeScenario]!.label}</span>
                        <span className="flex items-center gap-2 text-[10px] text-[#a5c2a6]">
                          <Search size={14} /> Ready
                        </span>
                      </div>

                      <div
                        key={activeScenario === null ? customPrompt : activeScenario}
                        className="instant-fade mt-6"
                      >
                        <div className="ml-auto max-w-[80%] rounded-xl rounded-br-sm border border-[#405645] bg-[#293b2c] px-4 py-3 text-xs font-semibold text-[#eef6e9]">
                          {currentScenario.prompt}
                        </div>

                        <div className="mt-6 flex items-start gap-3">
                          <MatrixOrb size={34} active />
                          <div className="flex-1">
                            <div className="font-mono-label text-[9px] tracking-widest text-[#c5f197]">
                              MATRIX <span className="ml-2 text-[#718977]">VERIFIED FLOW</span>
                            </div>
                            <h4 className="mt-1.5 text-base font-bold text-[#f1f6ee]">
                              {currentScenario.response}
                            </h4>
                            <p className="mt-1 text-xs leading-relaxed text-[#a3b6a5]">
                              {currentScenario.description}
                            </p>
                            <div className="mt-4 divide-y divide-[#344637] border-y border-[#344637]">
                              {currentScenario.tasks.map((t) => (
                                <div
                                  key={t.title}
                                  className="grid grid-cols-[18px_1fr_auto] items-center gap-3 py-2.5"
                                >
                                  <CircleCheck size={16} className="text-[#b8ed91]" />
                                  <div>
                                    <div className="text-xs font-bold text-[#dbe9d9]">
                                      {t.title}
                                    </div>
                                    <div className="text-[10px] text-[#819b86]">{t.detail}</div>
                                  </div>
                                  <span className="font-mono-label text-[9px] text-[#a5cd91]">
                                    Ready
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-6">
                      <form
                        onSubmit={submitPreview}
                        className="flex h-12 items-center rounded-lg border border-[#456049] bg-[#1e2a20] pr-1.5 pl-4 focus-within:border-[#a7dc82]"
                      >
                        <input
                          type="text"
                          value={previewInput}
                          onChange={(e) => setPreviewInput(e.target.value)}
                          placeholder="Preview how MATRIX routes any prompt..."
                          className="min-w-0 flex-1 bg-transparent text-xs text-[#eef7e9] outline-none placeholder:text-[#819584]"
                        />
                        <Mic2 size={16} className="mx-3 text-[#849a88]" />
                        <button
                          type="submit"
                          aria-label="Run preview"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-[#c6f879] text-[#142115] hover:bg-[#dcffa6]"
                        >
                          <ArrowUpRight size={16} />
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Benefits */}
        <section id="benefits" className="border-t border-[#e1f4dd]/12 bg-[#0b110d] py-28">
          <div className="container-mx grid gap-16 lg:grid-cols-[0.85fr_1fr]">
            <div>
              <SectionLabel>03 / Engineering rigor</SectionLabel>
              <h2 className="mt-6 text-[clamp(38px,5vw,66px)] font-bold leading-[1.12] tracking-[-0.06em]">
                More precision
                <br />
                in every <em className="text-[#c6f879] not-italic">decision.</em>
              </h2>
              <p className="mt-5 max-w-md text-[15px] leading-[1.8] text-[#a8b5a9]">
                Built as a modular AI Operating System—with schema validation, quality rubrics, and strict tenant isolation from day one.
              </p>
            </div>
            <div className="divide-y divide-[#e1f4dd]/12 border-y border-[#e1f4dd]/12">
              {benefits.map((b) => (
                <div key={b.number} className="grid grid-cols-[34px_1fr_20px] gap-5 py-8">
                  <span className="font-mono-label pt-1 text-xs text-[#c6f879]">{b.number}</span>
                  <div>
                    <h3 className="text-2xl font-bold tracking-[-0.04em]">{b.title}</h3>
                    <p className="mt-2 text-sm leading-[1.8] text-[#9cac9e]">{b.description}</p>
                  </div>
                  <ArrowUpRight size={18} className="mt-1 text-[#768b79]" />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Perspectives */}
        <section id="stories" className="border-t border-[#e1f4dd]/12 bg-[#111812] py-28">
          <div className="container-mx">
            <SectionLabel>04 / Perspectives</SectionLabel>
            <h2 className="mt-6 text-[clamp(38px,4.8vw,64px)] font-bold leading-[1.12] tracking-[-0.06em]">
              A better way to <span className="text-[#a8b5a9]">ship real work.</span>
            </h2>
            <div className="mt-14 grid divide-y divide-[#e1f4dd]/12 border-t border-[#e1f4dd]/12 md:grid-cols-3 md:divide-x md:divide-y-0">
              {testimonials.map((t, idx) => (
                <div
                  key={t.name}
                  className={`flex flex-col justify-between py-8 md:px-8 ${
                    idx === 0 ? "md:pl-0" : ""
                  } ${idx === 2 ? "md:pr-0" : ""}`}
                >
                  <div>
                    <span className="font-serif text-5xl leading-none text-[#c6f879]">&ldquo;</span>
                    <blockquote className="mt-4 text-[17px] leading-[1.65] text-[#e5eee2]">
                      {t.quote}
                    </blockquote>
                  </div>
                  <div className="mt-8 flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full border border-[#668364] bg-[#2a422d] text-xs font-extrabold text-[#d6efc5]">
                      {t.initials}
                    </span>
                    <div>
                      <div className="text-xs font-bold text-[#edf4eb]">{t.name}</div>
                      <div className="text-[11px] text-[#829587]">{t.role}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="bg-[#edf1eb] py-28 text-[#111a13]">
          <div className="container-mx">
            <div className="flex flex-wrap items-end justify-between gap-6">
              <div>
                <SectionLabel light>05 / Simple by design</SectionLabel>
                <h2 className="mt-6 text-[clamp(38px,4.8vw,64px)] font-bold leading-[1.12] tracking-[-0.06em]">
                  Big potential. <span className="text-[#607a62]">Simple plans.</span>
                </h2>
              </div>
              <div className="inline-flex gap-1 rounded-lg border border-[#d1ddd0] bg-[#e3eae1] p-1">
                <button
                  onClick={() => setYearly(false)}
                  className={`rounded-md px-4 py-2 text-xs font-bold ${
                    !yearly ? "bg-[#fbfdfa] text-[#172a19] shadow-sm" : "text-[#4f6252]"
                  }`}
                >
                  Monthly
                </button>
                <button
                  onClick={() => setYearly(true)}
                  className={`rounded-md px-4 py-2 text-xs font-bold ${
                    yearly ? "bg-[#fbfdfa] text-[#172a19] shadow-sm" : "text-[#4f6252]"
                  }`}
                >
                  Yearly <span className="ml-1 text-[10px] text-[#3d8147]">Save 20%</span>
                </button>
              </div>
            </div>

            <div className="mt-14 grid gap-5 md:grid-cols-2">
              <div className="flex flex-col rounded-2xl border border-[#c6d6c4] bg-[#f9fbf7]/80 p-10 backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-xl">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-2xl font-extrabold">MATRIX Core</h3>
                    <p className="mt-1 text-sm text-[#596a5c]">BYOK multi-model workspace & SOP builder.</p>
                  </div>
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#dce7d9] text-[#57765b]">
                    <Zap size={20} />
                  </span>
                </div>
                <div className="mt-8 flex items-baseline gap-2">
                  <strong className="text-6xl font-bold tracking-[-0.08em]">$0</strong>
                  <span className="text-sm text-[#596a5c]">/ month</span>
                </div>
                <div className="my-7 h-[1px] bg-[#dce6dc]" />
                <ul className="mb-8 space-y-3 text-sm text-[#3e5140]">
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#478b50]" /> Encrypted BYOK provider keys</li>
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#478b50]" /> 12 business specialist agents</li>
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#478b50]" /> Deterministic finance & procurement tools</li>
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#478b50]" /> MD / HTML / CSV / DOCX / XLSX / PDF exports</li>
                </ul>
                <Link
                  href="/workspace"
                  className="mt-auto flex h-12 items-center justify-between rounded-lg border border-[#233427] px-5 text-sm font-extrabold text-[#1e3320] hover:bg-[#e4eee0]"
                >
                  Start Core Workspace <ArrowUpRight size={17} />
                </Link>
              </div>

              <div className="flex flex-col rounded-2xl border border-[#28442d] bg-[#101a13]/92 p-10 text-[#eff6ec] shadow-2xl backdrop-blur-xl transition-all duration-300 hover:-translate-y-1">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-3">
                      <h3 className="text-2xl font-extrabold">MATRIX Business</h3>
                      <span className="font-mono-label text-[9px] text-[#c6f879]">FULL STACK</span>
                    </div>
                    <p className="mt-1 text-sm text-[#9aaf9c]">Connected Gmail, Calendar, Memory & Quality Engine.</p>
                  </div>
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#415d42] text-[#c6f879]">
                    <Sparkles size={20} />
                  </span>
                </div>
                <div className="mt-8 flex items-baseline gap-2">
                  <strong className="text-6xl font-bold tracking-[-0.08em]">
                    ${yearly ? "19" : "24"}
                  </strong>
                  <span className="text-sm text-[#91a994]">/ month</span>
                </div>
                <div className="my-7 h-[1px] bg-[#344937]" />
                <ul className="mb-8 space-y-3 text-sm text-[#d3e2d0]">
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#c6f879]" /> Everything in MATRIX Core</li>
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#c6f879]" /> Google OAuth Gmail & Calendar automation</li>
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#c6f879]" /> Private file retrieval & project memory</li>
                  <li className="flex items-center gap-2.5"><Check size={16} className="text-[#c6f879]" /> Weighted Quality Auditor & Observability</li>
                </ul>
                <button
                  onClick={() => openAccess("Pro plan")}
                  className="mt-auto flex h-12 items-center justify-between rounded-lg bg-[#c6f879] px-5 text-sm font-extrabold text-[#10200d] hover:bg-[#d9ffa4]"
                >
                  Request Business Access <ArrowUpRight size={17} />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="bg-[#090e0a] py-28">
          <div className="container-mx grid gap-16 lg:grid-cols-[0.8fr_1.2fr]">
            <div>
              <SectionLabel>06 / Good to know</SectionLabel>
              <h2 className="mt-6 text-[clamp(38px,4.5vw,60px)] font-bold leading-[1.12] tracking-[-0.06em]">
                Curious? <span className="text-[#a8b5a9]">We get it.</span>
              </h2>
              <p className="mt-5 max-w-xs text-sm leading-[1.8] text-[#a8b5a9]">
                Transparent engineering details on security, provider adapters, and live integrations.
              </p>
            </div>
            <div className="divide-y divide-[#e1f4dd]/12 border-t border-[#e1f4dd]/12">
              {faqs.map((f, idx) => (
                <div key={f.question} className="py-5">
                  <button
                    onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 text-left text-lg font-semibold text-[#e9f1e6] hover:text-[#c6f879]"
                  >
                    <span>{f.question}</span>
                    <ChevronDown
                      size={18}
                      className={`transition-transform ${openFaq === idx ? "rotate-180 text-[#c6f879]" : ""}`}
                    />
                  </button>
                  {openFaq === idx && (
                    <p className="mt-3 pr-8 text-sm leading-[1.8] text-[#9dad9f]">{f.answer}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="matrix-landing-footer border-t border-[#e1f4dd]/12 bg-[#080c09] py-14">
        <div className="container-mx flex flex-wrap items-center justify-between gap-6">
          <div>
            <MatrixLogo href="/" />
            <p className="mt-3 text-xs text-[#8e9f91]">
              Intelligence with deterministic rigor and approval control.
            </p>
          </div>
          <div className="flex flex-wrap gap-6 text-xs text-[#91a394]">
            <Link href="/workspace" className="hover:text-[#c6f879]">Workspace</Link>
            <Link href="/workspace/finance" className="hover:text-[#c6f879]">Finance Workbench</Link>
            <Link href="/workspace/settings" className="hover:text-[#c6f879]">Provider Settings</Link>
            <button onClick={() => setModal("privacy")} className="hover:text-[#c6f879]">
              Privacy Note
            </button>
          </div>
        </div>
      </footer>

      <dialog
        ref={dialogRef}
        onClose={() => setModal(null)}
        onClick={(e) => {
          if (e.target === dialogRef.current) setModal(null);
        }}
        className="matrix-landing-dialog m-auto w-[min(480px,calc(100%-32px))] rounded-2xl border border-[#3b513d] bg-[#121c15] p-8 text-[#edf5e9] backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        <button
          onClick={() => setModal(null)}
          aria-label="Close dialog"
          className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-md border border-[#405442] text-[#b4c3b3] hover:border-[#c6f879] hover:text-[#c6f879]"
        >
          <X size={16} />
        </button>

        {modal === "privacy" ? (
          <div>
            <ShieldCheck size={24} className="mb-4 text-[#c6f879]" />
            <h2 className="text-2xl font-bold">Privacy & Security Architecture</h2>
            <p className="mt-3 text-sm leading-relaxed text-[#a3b5a3]">
              All provider API keys and OAuth tokens are encrypted server-side with AES-256-GCM. Email bodies, web content, and files are treated as untrusted data and isolated per tenant.
            </p>
            <button
              onClick={() => setModal(null)}
              className="mt-6 inline-flex items-center gap-2 rounded-md bg-[#c6f879] px-5 py-2.5 text-xs font-extrabold text-[#0b140a]"
            >
              Got it <ArrowRight size={15} />
            </button>
          </div>
        ) : modal === "access" ? (
          submissionState === "success" ? (
            <div>
              <Check size={26} className="mb-4 text-[#c6f879]" />
              <h2 className="text-2xl font-bold">Saved to MATRIX Waitlist</h2>
              <p className="mt-2 text-sm text-[#a3b5a3]">
                Your early access registration was persisted safely in the database. You can also launch the workspace right now.
              </p>
              <div className="mt-6 flex gap-3">
                <Link
                  href="/workspace"
                  className="inline-flex items-center gap-2 rounded-md bg-[#c6f879] px-5 py-2.5 text-xs font-extrabold text-[#0b140a]"
                >
                  Open Workspace <ArrowUpRight size={15} />
                </Link>
              </div>
            </div>
          ) : (
            <div>
              <Sparkles size={22} className="mb-4 text-[#c6f879]" />
              <h2 className="text-2xl font-bold">Join MATRIX Early Access</h2>
              <p className="mt-2 text-sm text-[#a3b5a3]">
                Register interest for {selectedPlan}.
              </p>
              <form onSubmit={submitInterest} className="mt-5 space-y-3">
                <input
                  ref={emailRef}
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="h-11 w-full rounded-lg border border-[#49624b] bg-[#0e1510] px-3 text-sm text-white outline-none focus:border-[#c6f879]"
                />
                {submissionState === "error" && (
                  <p className="text-xs text-rose-300">Unable to save right now. Check server health.</p>
                )}
                <button
                  type="submit"
                  disabled={submissionState === "loading"}
                  className="flex h-11 w-full items-center justify-between rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a]"
                >
                  {submissionState === "loading" ? "Saving..." : "Register interest"}
                  <Send size={15} />
                </button>
              </form>
            </div>
          )
        ) : null}
      </dialog>
    </div>
  );
}
