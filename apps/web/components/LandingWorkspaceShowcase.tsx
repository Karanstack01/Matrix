"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Calculator,
  CalendarDays,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  Command,
  Database,
  FileText,
  FolderKanban,
  GitBranch,
  LockKeyhole,
  Mail,
  MessageCircle,
  Mic2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Play,
  PlugZap,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Workflow,
  XCircle,
} from "lucide-react";
import { MatrixLogo, MatrixOrb } from "@/components/Brand";

export type ShowcaseModuleId =
  | "whatsapp"
  | "flows"
  | "today"
  | "workspace-google"
  | "mcp-tasks"
  | "finance";

interface ModuleMeta {
  id: ShowcaseModuleId;
  tabLabel: string;
  title: string;
  subtitle: string;
  href: string;
  ctaLabel: string;
}

const MODULES: ModuleMeta[] = [
  {
    id: "whatsapp",
    tabLabel: "WhatsApp Command",
    title: "WhatsApp Command Center",
    subtitle: "Linked Device QR bridge, Self-Chat AI commands & real-time chat sync",
    href: "/workspace/whatsapp",
    ctaLabel: "Open WhatsApp Center",
  },
  {
    id: "flows",
    tabLabel: "Flow Studio",
    title: "MATRIX Flow Studio",
    subtitle: "Visual n8n-style AI workflows — Forms, Conditions, Sheets, PDFs & WhatsApp",
    href: "/workspace/flows",
    ctaLabel: "Open Flow Studio",
  },
  {
    id: "today",
    tabLabel: "Today AI Chat",
    title: "Today — MATRIX AI Workspace",
    subtitle: "Multi-model orchestrator, specialist agents, deterministic tools & quality gates",
    href: "/workspace",
    ctaLabel: "Open AI Workspace",
  },
  {
    id: "workspace-google",
    tabLabel: "Gmail & Calendar",
    title: "Gmail & Calendar Intelligence",
    subtitle: "Least-privilege OAuth triage, thread drafts, multi-calendar conflicts & focus slots",
    href: "/workspace/gmail",
    ctaLabel: "Open Gmail & Calendar",
  },
  {
    id: "mcp-tasks",
    tabLabel: "MCP & Approvals",
    title: "Integrations & Approval Queue",
    subtitle: "Streamable HTTP MCP allowlists, resumable Missions & human write confirmations",
    href: "/workspace/tasks",
    ctaLabel: "Open Approvals & MCP",
  },
  {
    id: "finance",
    tabLabel: "Cash & Procurement",
    title: "Cash & Procurement",
    subtitle: "Deterministic margins, 90-day cash forecasts & supplier landed-cost comparisons",
    href: "/workspace/finance",
    ctaLabel: "Open Finance Workbench",
  },
];

interface NavShowcaseItem {
  label: string;
  group: "WORKSPACE" | "TOOLS" | "GOVERNANCE & SYSTEM";
  icon: ReactNode;
  target: ShowcaseModuleId;
}

const SIDEBAR_ITEMS: NavShowcaseItem[] = [
  { label: "Today", group: "WORKSPACE", icon: <Command size={14} />, target: "today" },
  { label: "Flows", group: "WORKSPACE", icon: <Workflow size={14} />, target: "flows" },
  { label: "Cash & Proc", group: "WORKSPACE", icon: <Calculator size={14} />, target: "finance" },
  { label: "Projects", group: "WORKSPACE", icon: <FolderKanban size={14} />, target: "today" },

  { label: "Calendar", group: "TOOLS", icon: <CalendarDays size={14} />, target: "workspace-google" },
  { label: "Gmail", group: "TOOLS", icon: <Mail size={14} />, target: "workspace-google" },
  { label: "WhatsApp", group: "TOOLS", icon: <MessageCircle size={14} />, target: "whatsapp" },
  { label: "Files & Docs", group: "TOOLS", icon: <FileText size={14} />, target: "finance" },
  { label: "Memory", group: "TOOLS", icon: <Database size={14} />, target: "today" },

  { label: "Integrations", group: "GOVERNANCE & SYSTEM", icon: <PlugZap size={14} />, target: "mcp-tasks" },
  { label: "Approvals", group: "GOVERNANCE & SYSTEM", icon: <CheckSquare size={14} />, target: "mcp-tasks" },
  { label: "Observability", group: "GOVERNANCE & SYSTEM", icon: <Activity size={14} />, target: "mcp-tasks" },
  { label: "Settings", group: "GOVERNANCE & SYSTEM", icon: <Settings2 size={14} />, target: "today" },
];

const WA_THREADS = [
  {
    id: "self",
    name: "You (Self-Chat AI)",
    phone: "+91 98249 14086 · Linked Device",
    initials: "YO",
    color: "#00a884",
    time: "12:34 PM",
    pinned: true,
    unread: 0,
    preview: "2 priority emails & 3:00 PM slot ready. Reply YES 4a2c...",
    messages: [
      {
        fromMe: false,
        text: "MATRIX Linked Device Connected. Send commands here to search Gmail, check Calendar, run tasks, or reply YES <id> to approve.",
        time: "11:30 AM",
      },
      {
        fromMe: true,
        text: "Check today's priority emails and 3pm calendar slot, then summarize.",
        time: "12:33 PM",
      },
      {
        fromMe: false,
        text: "Gmail: 2 unread threads (Q4 Vendor Quote, Client SLA).\nCalendar: 3:00-4:00 PM open in Asia/Calcutta.\nPending draft #4a2c ready — reply YES 4a2c to send.",
        time: "12:34 PM",
      },
    ],
  },
  {
    id: "procurement",
    name: "Apex Textile Supply",
    phone: "+91 98765 43210",
    initials: "AT",
    color: "#0284c7",
    time: "12:18 PM",
    pinned: false,
    unread: 2,
    preview: "Revised yarn CIF quote attached for Lot #42.",
    messages: [
      {
        fromMe: false,
        text: "Hi Karan, sharing updated Lot #42 CIF pricing with 30-day credit terms.",
        time: "12:15 PM",
      },
      {
        fromMe: true,
        text: "Received — running landed-cost & rejection check in MATRIX now.",
        time: "12:18 PM",
      },
    ],
  },
  {
    id: "ops",
    name: "Ops & Dispatch Team",
    phone: "Group · 8 members",
    initials: "OD",
    color: "#7c3aed",
    time: "11:42 AM",
    pinned: false,
    unread: 1,
    preview: "SOP v4 checklist exported to PDF & signed.",
    messages: [
      {
        fromMe: false,
        text: "Morning shift QC SOP checklist generated by Flow Studio.",
        time: "11:40 AM",
      },
      {
        fromMe: true,
        text: "Confirmed. Approved signed PDF distribution to floor leads.",
        time: "11:42 AM",
      },
    ],
  },
];

const FLOW_INSPECTOR_DATA: Record<
  string,
  { title: string; type: string; summary: string; tags: string[] }
> = {
  form: {
    title: "Customer Inquiry Form",
    type: "trigger_form",
    summary: "Public hosted intake form capturing Full Name, Work Email, Company & Estimated Deal Size.",
    tags: ["Hosted /forms/lead", "Validated Schema"],
  },
  cond: {
    title: "Depends on · Deal Size",
    type: "logic_condition",
    summary: "Evaluates {{trigger.dealValue}} >= 50000 and branches into Priority Enterprise vs Standard track.",
    tags: ["True -> Enterprise", "False -> Nurture"],
  },
  sheet: {
    title: "Append to Google Sheet",
    type: "action_sheet",
    summary: "Appends lead payload to connected MATRIX Sheet / Google Sheets row with timestamp.",
    tags: ["OAuth Scoped", "Append Row"],
  },
  ai: {
    title: "MATRIX AI Personalizer",
    type: "action_ai",
    summary: "Probes live provider models to draft personalized intro + executive summary JSON.",
    tags: ["Live Model Probe", "Groq / Gemini"],
  },
  doc: {
    title: "Signed Proposal PDF",
    type: "action_document",
    summary: "Renders signed PDF proposal and exposes {{doc.publicDownloadUrl}} for downstream delivery.",
    tags: ["PDF Export", "{{doc.publicDownloadUrl}}"],
  },
  wa: {
    title: "Send via WhatsApp Web",
    type: "action_whatsapp",
    summary: "Dispatches through linked Signal device or queues in Tasks & Approvals when Approval Gate is on.",
    tags: ["Linked Device", "Approval Gated"],
  },
};

export function LandingWorkspaceShowcase({
  theme,
  onToggleTheme,
}: {
  theme: "dark" | "light";
  onToggleTheme: () => void;
}) {
  const [activeModule, setActiveModule] = useState<ShowcaseModuleId>("whatsapp");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [waFilter, setWaFilter] = useState<"All" | "Unread" | "Groups">("All");
  const [activeWaId, setActiveWaId] = useState("self");
  const [waDraft, setWaDraft] = useState("");
  const [selectedFlowNode, setSelectedFlowNode] = useState("cond");
  const [todayInput, setTodayInput] = useState("");
  const [todayPrompt, setTodayPrompt] = useState(
    "Review my unread Gmail threads, check my 3 PM availability, and compare Apex Supply vs Delta Mill landed cost.",
  );
  const [approvalState, setApprovalState] = useState<"pending" | "approved" | "rejected">("pending");
  const [googleTab, setGoogleTab] = useState<"both" | "calendar" | "gmail">("both");

  const currentMeta = MODULES.find((m) => m.id === activeModule) ?? MODULES[0]!;
  const isLight = theme === "light";

  const filteredWaThreads = WA_THREADS.filter((t) => {
    if (waFilter === "Unread") return t.unread > 0;
    if (waFilter === "Groups") return t.phone.startsWith("Group");
    return true;
  });
  const activeWaThread = WA_THREADS.find((t) => t.id === activeWaId) ?? WA_THREADS[0]!;
  const activeFlowInfo = FLOW_INSPECTOR_DATA[selectedFlowNode] ?? FLOW_INSPECTOR_DATA.cond!;

  const submitTodayPrompt = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!todayInput.trim()) return;
    setTodayPrompt(todayInput.trim());
    setTodayInput("");
    setActiveModule("today");
  };

  return (
    <div>
      {/* Module Selector Tabs above live Workspace frame */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#cbd6cb]">
        <div className="font-mono-label flex items-center gap-2.5 pb-4 text-[10px] tracking-[0.12em] text-[#4b6950]">
          <span className="live-dot" /> LIVE WORKSPACE PREVIEW
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 sm:gap-5">
          {MODULES.map((mod) => (
            <button
              type="button"
              key={mod.id}
              onClick={() => setActiveModule(mod.id)}
              className={`border-b-2 px-1 pb-3.5 text-[13px] font-bold whitespace-nowrap transition-colors duration-100 active:scale-[0.97] ${
                activeModule === mod.id
                  ? "border-[#397347] text-[#16281a]"
                  : "border-transparent text-[#5a6b5d] hover:text-[#16281a]"
              }`}
            >
              {mod.tabLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Authentic MATRIX Workspace Chrome (.matrix-workspace-root inherits Dark/Light CSS tokens) */}
      <div
        className={`matrix-workspace-root mt-5 overflow-hidden rounded-2xl border shadow-[0_40px_80px_rgba(25,47,29,0.2)] transition-colors ${
          isLight
            ? "border-[#b7cbb6] bg-[#edf1eb] text-[#111a13]"
            : "border-[#27382b] bg-[#080c09] text-[#eef4ec]"
        }`}
      >
        <div className="grid min-h-[600px] lg:grid-cols-[auto_1fr]">
          {/* Persistent Workspace Sidebar (matching workspace/layout.tsx) */}
          <aside
            className={`matrix-glass hidden shrink-0 flex-col border-r backdrop-blur-xl transition-all lg:flex ${
              sidebarCollapsed ? "w-[68px] px-2.5 py-3" : "w-56 px-3.5 py-3.5"
            } ${
              isLight
                ? "border-[#c8d6c7] bg-[#f7faf5]/90"
                : "border-[#243227]/80 bg-[#0e150f]/82"
            }`}
          >
            <div
              className={`mb-2.5 flex h-9 items-center ${
                sidebarCollapsed ? "justify-center" : "justify-between px-1"
              }`}
            >
              <div className="flex items-center gap-2">
                <MatrixLogo href="/workspace" compact={sidebarCollapsed} />
                {!sidebarCollapsed && (
                  <span className="font-mono-label matrix-os-badge rounded border px-1.5 py-0.5 text-[9px]">
                    OS
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveModule("today")}
              className={`mb-3 flex h-8 items-center rounded-lg border text-[11px] transition ${
                sidebarCollapsed ? "justify-center px-0" : "justify-between px-2.5"
              } ${
                isLight
                  ? "border-[#c4d6c3] bg-[#edf2eb] text-[#455e49]"
                  : "border-[#253528] bg-[#090e0a] text-[#869c8a]"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Search size={13} />
                {!sidebarCollapsed && <span>Quick jump...</span>}
              </span>
              {!sidebarCollapsed && (
                <kbd
                  className={`font-mono-label rounded border px-1 py-0.5 text-[9px] ${
                    isLight
                      ? "border-[#c4d6c3] bg-[#ffffff] text-[#455e49]"
                      : "border-[#2b3c2e] bg-[#121a14] text-[#9eb6a0]"
                  }`}
                >
                  Ctrl K
                </kbd>
              )}
            </button>

            <nav className="flex flex-1 flex-col gap-2.5 overflow-hidden">
              {(["WORKSPACE", "TOOLS", "GOVERNANCE & SYSTEM"] as const).map((group) => {
                const items = SIDEBAR_ITEMS.filter((i) => i.group === group);
                return (
                  <div key={group}>
                    {!sidebarCollapsed ? (
                      <div
                        className={`font-mono-label mb-1 flex items-center justify-between px-2.5 text-[9px] tracking-[0.12em] uppercase ${
                          isLight ? "text-[#58705c]" : "text-[#718576]"
                        }`}
                      >
                        <span>{group}</span>
                        <ChevronDown size={11} />
                      </div>
                    ) : (
                      <div className="mx-2 my-1 border-t border-[#243227]/40" />
                    )}
                    <div className="flex flex-col gap-0.5">
                      {items.map((item) => {
                        const isActive =
                          (item.label === "Today" && activeModule === "today") ||
                          (item.label === "Flows" && activeModule === "flows") ||
                          (item.label === "WhatsApp" && activeModule === "whatsapp") ||
                          (item.label === "Cash & Proc" && activeModule === "finance") ||
                          ((item.label === "Calendar" || item.label === "Gmail") &&
                            activeModule === "workspace-google") ||
                          ((item.label === "Integrations" || item.label === "Approvals") &&
                            activeModule === "mcp-tasks");
                        return (
                          <button
                            type="button"
                            key={item.label}
                            onClick={() => setActiveModule(item.target)}
                            title={item.label}
                            className={`flex h-7 items-center rounded-lg text-[12px] font-semibold transition active:scale-[0.98] ${
                              sidebarCollapsed ? "justify-center px-0" : "gap-2.5 px-2.5"
                            } ${
                              isActive
                                ? isLight
                                  ? "bg-[#dbead8] text-[#112010]"
                                  : "bg-[#253527] text-[#eef6ea] shadow-[inset_0_1px_0_rgba(198,248,121,0.12)]"
                                : isLight
                                  ? "text-[#3f5743] hover:bg-[#e5efe2]"
                                  : "text-[#91a595] hover:bg-[#162018] hover:text-[#dce7da]"
                            }`}
                          >
                            <span
                              className={
                                isActive
                                  ? isLight
                                    ? "text-[#245e30]"
                                    : "text-[#c6f879]"
                                  : isLight
                                    ? "text-[#57705b]"
                                    : "text-[#7a907e]"
                              }
                            >
                              {item.icon}
                            </span>
                            {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </nav>

            <div
              className={`mt-2 flex items-center border-t pt-2.5 ${
                sidebarCollapsed ? "justify-center" : "gap-2"
              } ${isLight ? "border-[#c8d6c7]" : "border-[#243227]"}`}
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#314a35] text-[11px] font-extrabold text-[#c6f879]">
                K
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-[11px] font-bold ${
                      isLight ? "text-[#111a13]" : "text-[#e5efe3]"
                    }`}
                  >
                    Karan Singh
                  </div>
                  <div
                    className={`truncate text-[9px] ${
                      isLight ? "text-[#4c6450]" : "text-[#7c9181]"
                    }`}
                  >
                    Isolated Tenant · Profile
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* Main Workspace Content Pane */}
          <div className="flex min-w-0 flex-col">
            {/* Authentic Workspace Top Bar */}
            <header
              className={`matrix-glass flex h-14 shrink-0 items-center justify-between border-b px-4 backdrop-blur-xl ${
                isLight
                  ? "border-[#c8d6c7] bg-[#f7faf5]/85"
                  : "border-[#243227]/80 bg-[#0b100d]/75"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed((v) => !v)}
                  aria-label="Toggle workspace sidebar preview"
                  className={`hidden h-7 w-7 items-center justify-center rounded-lg border transition lg:inline-flex ${
                    isLight
                      ? "border-[#c4d6c3] bg-white text-[#415945] hover:border-[#2f6c3a]"
                      : "border-[#263629] bg-[#121a14] text-[#8ea592] hover:border-[#c6f879]/70 hover:text-[#c6f879]"
                  }`}
                >
                  {sidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
                </button>
                <div className="min-w-0">
                  <div
                    className={`truncate text-xs font-bold sm:text-sm ${
                      isLight ? "text-[#111a13]" : "text-[#eef4ec]"
                    }`}
                  >
                    {currentMeta.title}
                  </div>
                  <div
                    className={`hidden truncate text-[10px] sm:block ${
                      isLight ? "text-[#4d6551]" : "text-[#839887]"
                    }`}
                  >
                    {currentMeta.subtitle}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={`font-mono-label hidden items-center gap-1 text-[9px] tracking-wider xl:inline-flex ${
                    isLight ? "text-[#2c5e35]" : "text-[#9db4a0]"
                  }`}
                >
                  <LockKeyhole size={11} className={isLight ? "text-[#245e30]" : "text-[#c6f879]"} />
                  TENANT ISOLATED
                </span>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition ${
                    isLight
                      ? "border-[#c4d6c3] bg-white text-[#111a13] hover:border-[#2f6c3a]"
                      : "border-[#2c3d2f] bg-[#121a14] text-[#dce7da] hover:border-[#c6f879]/70"
                  }`}
                >
                  {isLight ? <Moon size={12} /> : <Sun size={12} className="text-[#c6f879]" />}
                  <span>{isLight ? "Dark" : "Light"}</span>
                </button>
                <Link
                  href={currentMeta.href}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#c6f879] px-2.5 text-[11px] font-extrabold text-[#0b140a] transition hover:bg-[#dcffa6]"
                >
                  <span className="hidden sm:inline">{currentMeta.ctaLabel}</span>
                  <span className="sm:hidden">Open</span>
                  <ArrowUpRight size={12} />
                </Link>
              </div>
            </header>

            {/* Module-Specific Real Interface Canvas */}
            <div className="flex-1 p-3 sm:p-4">
              {activeModule === "whatsapp" && (
                <div
                  className={`flex h-full min-h-[505px] flex-col overflow-hidden rounded-xl border ${
                    isLight ? "border-[#c7d7c5] bg-[#f8faf7]" : "border-[#233227] bg-[#0b120d]"
                  }`}
                >
                  {/* Real WhatsApp Web Status Toolbar */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 ${
                      isLight ? "border-[#d8e5d7] bg-[#f0f2f5]" : "border-[#202c33] bg-[#111b21]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#00a884]/20 text-[#00a884]">
                        <MessageCircle size={16} />
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-extrabold ${
                              isLight ? "text-[#111b21]" : "text-[#e9edef]"
                            }`}
                          >
                            MATRIX WhatsApp Web
                          </span>
                          <span className="rounded-full bg-[#00a884]/20 px-2 py-0.5 text-[9px] font-extrabold text-[#00a884]">
                            CONNECTED
                          </span>
                        </div>
                        <div className="text-[10px] text-[#667781]">
                          1,367 chats · 4 unread · Self-Chat AI On
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 ${
                          isLight
                            ? "border-[#d1d7db] bg-white text-[#3b4a54]"
                            : "border-[#2a3942] bg-[#202c33] text-[#d1d7db]"
                        }`}
                      >
                        <QrCode size={11} className="text-[#00a884]" /> QR / Pairing
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 ${
                          isLight
                            ? "border-[#d1d7db] bg-white text-[#3b4a54]"
                            : "border-[#2a3942] bg-[#202c33] text-[#d1d7db]"
                        }`}
                      >
                        <RefreshCw size={11} /> Sync
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#00a884] px-2.5 py-1 text-white">
                        <ShieldCheck size={11} /> Auto-Pilot On
                      </span>
                    </div>
                  </div>

                  {/* Two-Pane Authentic WhatsApp Split View */}
                  <div className="grid flex-1 md:grid-cols-[245px_1fr]">
                    {/* Left Chat List */}
                    <div
                      className={`flex flex-col border-r ${
                        isLight ? "border-[#e9edef] bg-white" : "border-[#202c33] bg-[#111b21]"
                      }`}
                    >
                      <div className="p-2.5">
                        <div
                          className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                            isLight ? "bg-[#f0f2f5] text-[#54656f]" : "bg-[#202c33] text-[#8696a0]"
                          }`}
                        >
                          <Search size={12} />
                          <span>Search chats, numbers, messages...</span>
                        </div>
                        <div className="mt-2 flex gap-1.5">
                          {(["All", "Unread", "Groups"] as const).map((tab) => (
                            <button
                              type="button"
                              key={tab}
                              onClick={() => setWaFilter(tab)}
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                                waFilter === tab
                                  ? "bg-[#d9fdd3] text-[#008069]"
                                  : isLight
                                    ? "bg-[#f0f2f5] text-[#54656f]"
                                    : "bg-[#202c33] text-[#8696a0]"
                              }`}
                            >
                              {tab}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex-1 divide-y divide-[#202c33]/25">
                        {filteredWaThreads.map((t) => {
                          const selected = t.id === activeWaId;
                          return (
                            <button
                              type="button"
                              key={t.id}
                              onClick={() => setActiveWaId(t.id)}
                              className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition ${
                                selected
                                  ? isLight
                                    ? "bg-[#f0f2f5]"
                                    : "bg-[#2a3942]"
                                  : isLight
                                    ? "hover:bg-[#f5f6f6]"
                                    : "hover:bg-[#202c33]"
                              }`}
                            >
                              <div
                                style={{ backgroundColor: t.color }}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white"
                              >
                                {t.initials}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`truncate text-[11px] font-bold ${
                                      isLight ? "text-[#111b21]" : "text-[#e9edef]"
                                    }`}
                                  >
                                    {t.name}
                                  </span>
                                  <span className="shrink-0 text-[9px] text-[#00a884]">
                                    {t.time}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex items-center justify-between gap-1">
                                  <span className="truncate text-[10px] text-[#667781]">
                                    {t.preview}
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {t.pinned && <Pin size={10} className="text-[#8696a0]" />}
                                    {t.unread > 0 && (
                                      <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#25d366] px-1 text-[9px] font-extrabold text-[#111b21]">
                                        {t.unread}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Right Active WhatsApp Conversation */}
                    <div
                      className={`flex flex-col ${
                        isLight ? "bg-[#efeae2]" : "bg-[#0b141a]"
                      }`}
                    >
                      <div
                        className={`flex items-center justify-between border-b px-3.5 py-2 ${
                          isLight ? "border-[#e9edef] bg-[#f0f2f5]" : "border-[#202c33] bg-[#202c33]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <div
                            style={{ backgroundColor: activeWaThread.color }}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-[10px] font-extrabold text-white"
                          >
                            {activeWaThread.initials}
                          </div>
                          <div>
                            <div
                              className={`text-xs font-bold ${
                                isLight ? "text-[#111b21]" : "text-[#e9edef]"
                              }`}
                            >
                              {activeWaThread.name}
                            </div>
                            <div className="text-[10px] text-[#667781]">{activeWaThread.phone}</div>
                          </div>
                        </div>
                        <span className="rounded-md bg-[#00a884]/15 px-2 py-0.5 text-[9px] font-bold text-[#00a884]">
                          AES-256-GCM Signal Sync
                        </span>
                      </div>

                      <div className="flex flex-1 flex-col gap-2.5 p-3.5">
                        {activeWaThread.messages.map((m, idx) => (
                          <div
                            key={idx}
                            className={`max-w-[85%] rounded-lg px-3 py-2 text-[11px] leading-relaxed whitespace-pre-line shadow-sm ${
                              m.fromMe
                                ? isLight
                                  ? "ml-auto bg-[#d9fdd3] text-[#111b21]"
                                  : "ml-auto bg-[#005c4b] text-[#e9edef]"
                                : isLight
                                  ? "mr-auto bg-white text-[#111b21]"
                                  : "mr-auto bg-[#202c33] text-[#e9edef]"
                            }`}
                          >
                            {m.text}
                            <div className="mt-1 flex items-center justify-end gap-1 text-[9px] opacity-70">
                              <span>{m.time}</span>
                              {m.fromMe && <CheckCheck size={12} className="text-[#53bdeb]" />}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div
                        className={`flex items-center gap-2 border-t px-3 py-2 ${
                          isLight ? "border-[#e9edef] bg-[#f0f2f5]" : "border-[#202c33] bg-[#202c33]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setWaDraft("Drafted via MATRIX AI: Confirming 3:00 PM slot + PDF quote.")
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#00a884]/40 bg-[#00a884]/15 px-2.5 py-1.5 text-[10px] font-bold text-[#00a884]"
                        >
                          <Sparkles size={11} /> AI Draft
                        </button>
                        <input
                          type="text"
                          value={waDraft}
                          onChange={(e) => setWaDraft(e.target.value)}
                          placeholder="Type a message or MATRIX command (/matrix, YES <id>)..."
                          className={`h-8 flex-1 rounded-lg px-3 text-[11px] outline-none ${
                            isLight
                              ? "bg-white text-[#111b21]"
                              : "bg-[#2a3942] text-[#e9edef]"
                          }`}
                        />
                        <Link
                          href="/workspace/whatsapp"
                          className="inline-flex h-8 items-center rounded-lg bg-[#00a884] px-3 text-[10px] font-bold text-white"
                        >
                          Connect
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeModule === "flows" && (
                <div
                  className={`flex h-full min-h-[505px] flex-col overflow-hidden rounded-xl border ${
                    isLight ? "border-[#c4d6c3] bg-[#f4f8f2]" : "border-[#243227] bg-[#0a100b]"
                  }`}
                >
                  {/* Real Flow Studio Action Toolbar */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 ${
                      isLight ? "border-[#d1dfd0] bg-white/90" : "border-[#243227] bg-[#101811]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                      <span
                        className={`rounded-md border px-2 py-1 ${
                          isLight
                            ? "border-[#c7d8c6] bg-[#f4f8f2] text-[#111a13]"
                            : "border-[#2d3e30] bg-[#162118] text-[#eef4ec]"
                        }`}
                      >
                        Form → Branch → Sheet → PDF → WhatsApp
                      </span>
                      <span className="rounded-md bg-emerald-500/15 px-2 py-1 text-emerald-400">
                        ACTIVE
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-bold">
                      <span
                        className={`hidden items-center gap-1 rounded-md border px-2 py-1 sm:inline-flex ${
                          isLight
                            ? "border-[#c7d8c6] bg-white text-[#2f6c3a]"
                            : "border-[#2d3e30] bg-[#151f17] text-[#a6f082]"
                        }`}
                      >
                        <Sparkles size={11} /> AI Agent
                      </span>
                      <Link
                        href="/workspace/flows"
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 ${
                          isLight
                            ? "border-[#c4d6c3] bg-white text-[#111a13]"
                            : "border-[#354c39] bg-[#152017] text-[#d7e8d6]"
                        }`}
                      >
                        <Play size={10} /> Test Run
                      </Link>
                      <Link
                        href="/workspace/flows"
                        className="inline-flex items-center gap-1 rounded-md bg-[#c6f879] px-2.5 py-1 text-[#0b140a]"
                      >
                        <Save size={10} /> Save
                      </Link>
                    </div>
                  </div>

                  {/* Dotted Flow Studio Canvas with Connected Nodes */}
                  <div className="matrix-flow-canvas-grid relative flex-1 overflow-x-auto p-4">
                    <div className="grid min-w-[680px] gap-4 lg:grid-cols-[155px_1fr]">
                      {/* Left Floating Palette Box (matching FlowCanvas.tsx) */}
                      <div
                        className={`rounded-xl border p-2.5 shadow-lg backdrop-blur-md ${
                          isLight
                            ? "border-[#c5d6c4] bg-white/90 text-[#111a13]"
                            : "border-[#2c3d2f] bg-[#111913]/92 text-[#eef4ec]"
                        }`}
                      >
                        <div className="text-[10px] font-bold">Workflow Steps</div>
                        <div className="mt-0.5 text-[9px] opacity-70">Click to highlight step</div>
                        <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[9px] font-bold">
                          <button
                            type="button"
                            onClick={() => setSelectedFlowNode("form")}
                            className="rounded-lg border border-amber-400/50 bg-amber-500/10 px-1.5 py-2 text-center text-amber-300"
                          >
                            Form
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFlowNode("cond")}
                            className="rounded-lg border border-sky-400/50 bg-sky-500/10 px-1.5 py-2 text-center text-sky-300"
                          >
                            Depends on
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFlowNode("sheet")}
                            className="rounded-lg border border-emerald-400/50 bg-emerald-500/10 px-1.5 py-2 text-center text-emerald-300"
                          >
                            Sheet
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFlowNode("ai")}
                            className="rounded-lg border border-[#72b554]/60 bg-[#c6f879]/10 px-1.5 py-2 text-center text-[#9dcf8b]"
                          >
                            MATRIX AI
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFlowNode("doc")}
                            className="rounded-lg border border-indigo-400/50 bg-indigo-500/10 px-1.5 py-2 text-center text-indigo-300"
                          >
                            Document
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFlowNode("wa")}
                            className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-1.5 py-2 text-center text-emerald-300"
                          >
                            WhatsApp
                          </button>
                        </div>
                      </div>

                      {/* Connected Graph Nodes + SVG Step Connectors */}
                      <div className="flex flex-col justify-between gap-4">
                        <div className="relative flex min-h-[260px] flex-wrap items-center gap-3 rounded-xl p-2">
                          {[
                            { id: "form", title: "Customer Inquiry Form", sub: "Trigger · /forms/lead", chip: "Form Fields", accent: "border-amber-400/50" },
                            { id: "cond", title: "Depends on (Condition)", sub: "Deal >= $50,000", chip: "True / False", accent: "border-sky-400/50" },
                            { id: "sheet", title: "Append to Google Sheet", sub: "Form Responses", chip: "Append Row", accent: "border-emerald-400/50" },
                            { id: "ai", title: "MATRIX AI Personalizer", sub: "Draft executive quote", chip: "{{ai.summary}}", accent: "border-[#94d962]/60" },
                            { id: "doc", title: "Generate Signed PDF", sub: "Contract & Pricing", chip: "{{doc.publicDownloadUrl}}", accent: "border-indigo-400/50" },
                            { id: "wa", title: "Send WhatsApp Web", sub: "Approval Gated", chip: "Linked Device", accent: "border-emerald-400/60" },
                          ].map((node, index) => (
                            <div key={node.id} className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedFlowNode(node.id)}
                                className={`relative w-[158px] rounded-xl border p-2.5 text-left transition ${
                                  node.accent
                                } ${
                                  selectedFlowNode === node.id
                                    ? "ring-2 ring-[#c6f879]"
                                    : ""
                                } ${
                                  isLight
                                    ? "bg-white/95 text-[#111a13] shadow-sm"
                                    : "bg-[#121a14]/95 text-[#eef4ec] shadow-md"
                                }`}
                              >
                                <span className="absolute top-1/2 -left-1.5 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-[#4a6a4d] bg-[#1e2d21]" />
                                <span className="absolute top-1/2 -right-1.5 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-[#4a6a4d] bg-[#78b75a]" />
                                <div className="truncate text-[11px] font-bold">{node.title}</div>
                                <div className="mt-0.5 truncate text-[9px] opacity-75">
                                  {node.sub}
                                </div>
                                <div className="mt-1.5 inline-block rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[8px] font-bold text-emerald-400">
                                  {node.chip}
                                </div>
                              </button>
                              {index < 5 && (
                                <span className="h-[2px] w-4 shrink-0 bg-[#5ea348]" />
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Live Inspector Bar matching FlowInspector.tsx */}
                        <div
                          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                            isLight
                              ? "border-[#c4d6c3] bg-white/95 text-[#111a13]"
                              : "border-[#2b3c2e] bg-[#111913]/95 text-[#eef4ec]"
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <GitBranch size={13} className="text-[#c6f879]" />
                              <span className="text-xs font-bold">{activeFlowInfo.title}</span>
                              <span className="font-mono-label text-[9px] opacity-70">
                                {activeFlowInfo.type}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] opacity-80">{activeFlowInfo.summary}</p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {activeFlowInfo.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-md border border-[#3d5a40]/60 bg-[#c6f879]/10 px-2 py-0.5 text-[9px] font-bold text-[#9dcf8b]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeModule === "today" && (
                <div
                  className={`flex h-full min-h-[505px] flex-col justify-between rounded-xl border p-4 sm:p-5 ${
                    isLight ? "border-[#c4d6c3] bg-[#f7faf5]" : "border-[#243227] bg-[#0e1510]"
                  }`}
                >
                  <div className="space-y-4">
                    {/* Hero Card matching screenshot 5 (MATRIX OPERATING SYSTEM READY) */}
                    <div
                      className={`rounded-xl border p-4 ${
                        isLight ? "border-[#d1dfd0] bg-white" : "border-[#253528] bg-[#121b14]"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <MatrixOrb size={36} active />
                        <div>
                          <div
                            className={`font-mono-label text-[9px] tracking-[0.14em] ${
                              isLight ? "text-[#164d21]" : "text-[#c6f879]"
                            }`}
                          >
                            MATRIX OPERATING SYSTEM READY
                          </div>
                          <div className="text-sm font-extrabold">
                            What would you like to analyze, draft, or execute?
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Active Conversation Turn */}
                    <div className="space-y-3">
                      <div
                        className={`ml-auto max-w-[82%] rounded-xl rounded-br-sm border px-3.5 py-2.5 text-xs font-semibold ${
                          isLight
                            ? "border-[#b9d3b8] bg-[#e0eee0] text-[#111a13]"
                            : "border-[#39503d] bg-[#233426] text-[#eef6e9]"
                        }`}
                      >
                        {todayPrompt}
                      </div>

                      <div className="flex items-start gap-3">
                        <MatrixOrb size={30} active />
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`font-mono-label text-[9px] tracking-widest ${
                                isLight ? "text-[#164d21]" : "text-[#c6f879]"
                              }`}
                            >
                              MATRIX ORCHESTRATOR
                            </span>
                            <span className="rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-400">
                              QUALITY GATE: 94/100
                            </span>
                            <span className="rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-400">
                              LIVE MODEL DISCOVERY
                            </span>
                          </div>
                          <div
                            className={`rounded-xl border p-3 text-xs leading-relaxed ${
                              isLight
                                ? "border-[#cfe0cd] bg-white text-[#1d2c20]"
                                : "border-[#27382b] bg-[#131d15] text-[#dce7da]"
                            }`}
                          >
                            <div className="font-bold">Verified Multi-Tool Execution Summary</div>
                            <ul className="mt-1.5 space-y-1 text-[11px] opacity-85">
                              <li>• Gmail: Summarized 2 unanswered vendor &amp; client threads (prompt-injection quarantined).</li>
                              <li>• Calendar: Confirmed 3:00–4:00 PM open; write action awaits approval preview.</li>
                              <li>• Deterministic Procurement: Apex Supply saves 6.4% Effective Accepted-Unit Cost.</li>
                            </ul>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Authentic Composer with @ / slash hints */}
                  <form
                    onSubmit={submitTodayPrompt}
                    className={`mt-4 flex h-12 items-center gap-2 rounded-xl border pr-1.5 pl-3.5 ${
                      isLight
                        ? "border-[#bfd1bd] bg-white"
                        : "border-[#3c5440] bg-[#19241b]"
                    }`}
                  >
                    <span className="rounded border border-[#426045]/60 px-1.5 py-0.5 font-mono text-[9px] font-bold opacity-75">
                      @ /
                    </span>
                    <input
                      type="text"
                      value={todayInput}
                      onChange={(e) => setTodayInput(e.target.value)}
                      placeholder="Ask MATRIX across Gmail, Calendar, Drive, MCP, Finance, or WhatsApp..."
                      className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                    />
                    <Mic2 size={15} className="opacity-70" />
                    <button
                      type="submit"
                      aria-label="Run preview prompt"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#c6f879] text-[#0b140a] hover:bg-[#dcffa6]"
                    >
                      <ArrowUpRight size={15} />
                    </button>
                  </form>
                </div>
              )}

              {activeModule === "workspace-google" && (
                <div className="flex h-full min-h-[505px] flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1.5 text-[11px] font-bold">
                      {(["both", "gmail", "calendar"] as const).map((tab) => (
                        <button
                          type="button"
                          key={tab}
                          onClick={() => setGoogleTab(tab)}
                          className={`rounded-lg border px-2.5 py-1 capitalize transition ${
                            googleTab === tab
                              ? "border-[#82bc3c] bg-[#c6f879] text-[#0b140a]"
                              : isLight
                                ? "border-[#c4d6c3] bg-white text-[#3b523e]"
                                : "border-[#28392c] bg-[#121a14] text-[#b4c7b6]"
                          }`}
                        >
                          {tab === "both" ? "Gmail + Calendar Split" : tab}
                        </button>
                      ))}
                    </div>
                    <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                      OAuth 2.0 PKCE Connected
                    </span>
                  </div>

                  <div
                    className={`grid flex-1 gap-3 ${
                      googleTab === "both" ? "md:grid-cols-2" : "grid-cols-1"
                    }`}
                  >
                    {(googleTab === "both" || googleTab === "gmail") && (
                      <div
                        className={`rounded-xl border p-3.5 ${
                          isLight ? "border-[#c7d7c5] bg-white" : "border-[#253528] bg-[#111913]"
                        }`}
                      >
                        <div className="font-mono-label mb-2.5 flex items-center justify-between text-[10px] opacity-75">
                          <span>CONVERSATIONS (12)</span>
                          <span>LEAST-PRIVILEGE GMAIL</span>
                        </div>
                        <div className="divide-y divide-[#253528]/30">
                          {[
                            { init: "BC", sender: "Business Compass", subject: "Action required: Weekly KPI Digest", time: "12:08 PM", tags: ["AWAITING REPLY", "Karan"] },
                            { init: "GC", sender: "Google Calendar", subject: "Daily Agenda for Karan Singh", time: "5:01 AM", tags: ["AWAITING REPLY", "Calendar"] },
                            { init: "AT", sender: "Apex Textile Supply", subject: "Revised Lot #42 CIF Invoice", time: "Yesterday", tags: ["Procurement", "Verified"] },
                          ].map((mail) => (
                            <div key={mail.subject} className="flex items-start gap-2.5 py-2.5">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#314a35]/30 text-[10px] font-extrabold text-[#9dcf8b]">
                                {mail.init}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between text-[11px] font-bold">
                                  <span className="truncate">{mail.sender}</span>
                                  <span className="shrink-0 text-[9px] opacity-65">{mail.time}</span>
                                </div>
                                <div className="truncate text-[11px] font-semibold opacity-90">
                                  {mail.subject}
                                </div>
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {mail.tags.map((t) => (
                                    <span
                                      key={t}
                                      className={`rounded px-1.5 py-0.5 text-[8px] font-bold ${
                                        t === "AWAITING REPLY"
                                          ? isLight
                                            ? "bg-amber-100 text-amber-900"
                                            : "bg-amber-950/70 text-amber-200"
                                          : "bg-emerald-500/15 text-emerald-400"
                                      }`}
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(googleTab === "both" || googleTab === "calendar") && (
                      <div
                        className={`rounded-xl border p-3.5 ${
                          isLight ? "border-[#c7d7c5] bg-white" : "border-[#253528] bg-[#111913]"
                        }`}
                      >
                        <div className="font-mono-label mb-2.5 flex items-center justify-between text-[10px] opacity-75">
                          <span>MULTI-CALENDAR SCHEDULE</span>
                          <span className="rounded-full bg-[#c6f879] px-2 py-0.5 text-[9px] font-extrabold text-[#0b140a]">
                            TODAY
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[10px]">
                          {[
                            { day: "TUE 8", events: ["10:00 AM Helpdesk Sync", "11:30 AM Vendor Audit"] },
                            { day: "WED 9", events: ["10:00 AM Sprint Planning", "3:00 PM Deep Work [OPEN]"], highlight: true },
                            { day: "THU 10", events: ["9:30 AM Ops Review", "5:30 PM Daily Performance"] },
                          ].map((col) => (
                            <div
                              key={col.day}
                              className={`rounded-lg border p-2 ${
                                col.highlight
                                  ? "border-[#82bc3c]/70 bg-[#c6f879]/10"
                                  : isLight
                                    ? "border-[#d8e5d7] bg-[#f7faf5]"
                                    : "border-[#253528] bg-[#0c130e]"
                              }`}
                            >
                              <div className="mb-1.5 font-mono text-[9px] font-extrabold">
                                {col.day}
                              </div>
                              <div className="space-y-1">
                                {col.events.map((ev) => (
                                  <div
                                    key={ev}
                                    className={`truncate rounded px-1.5 py-1 text-[9px] font-semibold ${
                                      ev.includes("OPEN")
                                        ? "bg-emerald-500/20 text-emerald-400"
                                        : isLight
                                          ? "bg-[#e7ded1] text-[#6d4926]"
                                          : "bg-[#2a231c] text-[#e4c6a8]"
                                    }`}
                                  >
                                    {ev}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 text-[10px] text-sky-300">
                          Conflict Check: 1 overlap resolved; timezone &amp; quiet-hours recurring reminders armed in `/api/cron/tick`.
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeModule === "mcp-tasks" && (
                <div className="grid h-full min-h-[505px] gap-3 md:grid-cols-2">
                  {/* Left: Zero-Trust MCP & Integrations */}
                  <div
                    className={`rounded-xl border p-4 ${
                      isLight ? "border-[#c7d7c5] bg-white" : "border-[#253528] bg-[#111913]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold">Zero-Trust MCP &amp; Connectors</span>
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-400">
                        SSRF GUARDED
                      </span>
                    </div>
                    <div className="mt-3 space-y-2.5 text-[11px]">
                      {[
                        { name: "Streamable HTTP MCP Client", status: "ALLOWLISTED (4 tools)", detail: "AES-256-GCM Bearer auth · Fail-closed schema validation" },
                        { name: "MATRIX MCP Server (/api/mcp)", status: "ACTIVE", detail: "Tenant-scoped JSON-RPC tools exposed cleanly" },
                        { name: "Google OAuth 2.0 PKCE", status: "CONNECTED", detail: "Gmail, Multi-Calendar, Drive (drive.file) & Sheets" },
                        { name: "WhatsApp Web Linked Device", status: "CONNECTED", detail: "Signal keys encrypted · SSE stream live" },
                      ].map((item) => (
                        <div
                          key={item.name}
                          className={`rounded-lg border p-2.5 ${
                            isLight ? "border-[#d8e5d7] bg-[#f7faf5]" : "border-[#243227] bg-[#0c130e]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold">{item.name}</span>
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-400">
                              {item.status}
                            </span>
                          </div>
                          <div className="mt-1 text-[10px] opacity-75">{item.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Right: Resumable Mission + Interactive Approval Gate */}
                  <div
                    className={`flex flex-col justify-between rounded-xl border p-4 ${
                      isLight ? "border-[#c7d7c5] bg-white" : "border-[#253528] bg-[#111913]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold">Resumable Mission &amp; Write Gate</span>
                        <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[9px] font-bold text-amber-300">
                          {approvalState === "pending"
                            ? "PAUSED AT STEP 3"
                            : approvalState === "approved"
                              ? "APPROVED & RESUMED"
                              : "REJECTED SAFELY"}
                        </span>
                      </div>

                      <div className="mt-3 space-y-2 text-[11px]">
                        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2">
                          <Check size={13} className="text-emerald-400" />
                          <span>Step 1 · Query CRM MCP Server (`crm.fetch_account`)</span>
                        </div>
                        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2">
                          <Check size={13} className="text-emerald-400" />
                          <span>Step 2 · Draft Executive Proposal &amp; GST Sheet</span>
                        </div>
                        <div
                          className={`rounded-lg border p-3 ${
                            approvalState === "approved"
                              ? "border-emerald-500/40 bg-emerald-500/10"
                              : approvalState === "rejected"
                                ? "border-rose-500/40 bg-rose-500/10"
                                : "border-amber-400/45 bg-amber-500/10"
                          }`}
                        >
                          <div className="font-bold">Step 3 · Human Confirmation Preview (#4a2c)</div>
                          <div className="mt-1 text-[10px] opacity-85">
                            Action: Send approved proposal email + WhatsApp confirmation to Apex Textile.
                          </div>
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => setApprovalState("approved")}
                              className="inline-flex items-center gap-1 rounded-md bg-[#c6f879] px-3 py-1 text-[10px] font-extrabold text-[#0b140a]"
                            >
                              <Check size={11} /> Approve Execute
                            </button>
                            <button
                              type="button"
                              onClick={() => setApprovalState("rejected")}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-400/40 px-2.5 py-1 text-[10px] font-bold text-rose-300"
                            >
                              <XCircle size={11} /> Reject
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 text-[10px] opacity-75">
                      Tip: Pending approvals can also be confirmed directly from WhatsApp Self-Chat using <code className="font-bold">YES 4a2c</code>.
                    </div>
                  </div>
                </div>
              )}

              {activeModule === "finance" && (
                <div
                  className={`flex h-full min-h-[505px] flex-col justify-between rounded-xl border p-4 ${
                    isLight ? "border-[#c7d7c5] bg-white" : "border-[#253528] bg-[#111913]"
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold">Deterministic Finance &amp; Landed-Cost Engine</div>
                        <div className="text-[10px] opacity-75">
                          Reconciled in TypeScript code · Zero LLM arithmetic guessing
                        </div>
                      </div>
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                        Opening[t+1] = Closing[t] Verified
                      </span>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      {[
                        { label: "EFFECTIVE ACCEPTED UNIT COST", val: "$14.82", sub: "Apex Supply · -6.4% vs Delta" },
                        { label: "90-DAY CLOSING CASH", val: "$184,920", sub: "10% downside buffer intact" },
                        { label: "BOM GROSS MARGIN", val: "38.4%", sub: "GST input credit reconciled" },
                      ].map((kpi) => (
                        <div
                          key={kpi.label}
                          className={`rounded-xl border p-3 ${
                            isLight ? "border-[#d8e5d7] bg-[#f7faf5]" : "border-[#253528] bg-[#0c130e]"
                          }`}
                        >
                          <div className="font-mono-label text-[9px] opacity-70">{kpi.label}</div>
                          <div className="mt-1 text-2xl font-extrabold tracking-tight">{kpi.val}</div>
                          <div className="mt-1 text-[10px] text-[#9dcf8b]">{kpi.sub}</div>
                        </div>
                      ))}
                    </div>

                    <div
                      className={`mt-4 rounded-xl border p-3.5 ${
                        isLight ? "border-[#d8e5d7] bg-[#f7faf5]" : "border-[#253528] bg-[#0c130e]"
                      }`}
                    >
                      <div className="text-[11px] font-bold">Supplier Landed-Cost Matrix</div>
                      <div className="mt-2.5 space-y-2 text-[10px]">
                        <div>
                          <div className="mb-1 flex justify-between font-semibold">
                            <span>Apex Textile Supply (Recommended · 1.2% defect rate)</span>
                            <span>$14.82 / accepted unit</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-[#243227]">
                            <div className="h-full w-[72%] rounded-full bg-[#c6f879]" />
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 flex justify-between font-semibold opacity-80">
                            <span>Delta Mill Co. (3.8% defect rate + rework)</span>
                            <span>$15.83 / accepted unit</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-[#243227]">
                            <div className="h-full w-[86%] rounded-full bg-amber-400/75" />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#253528]/35 pt-3">
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                      {["PDF", "DOCX", "XLSX", "CSV", "MD"].map((fmt) => (
                        <span
                          key={fmt}
                          className="rounded border border-[#3c563f]/50 px-2 py-0.5 opacity-85"
                        >
                          {fmt}
                        </span>
                      ))}
                    </div>
                    <Link
                      href="/workspace/finance"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9dcf8b] hover:underline"
                    >
                      Run your own calculation <ArrowUpRight size={12} />
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
