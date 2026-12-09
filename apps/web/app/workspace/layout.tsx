"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  Command,
  Database,
  FileText,
  FolderKanban,
  Layers3,
  LockKeyhole,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Search,
  Settings2,
  Sun,
  User,
  Workflow,
  X,
} from "lucide-react";
import { MatrixLogo } from "@/components/Brand";
import { WorkspaceProvider, useWorkspace } from "@/components/WorkspaceProvider";

interface NavItem {
  label: string;
  shortLabel: string;
  href: string;
  title: string;
  subtitle: string;
  group: "WORKSPACE" | "TOOLS" | "SYSTEM";
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  // WORKSPACE group
  {
    group: "WORKSPACE",
    label: "Today",
    shortLabel: "Today",
    href: "/workspace",
    title: "Today — MATRIX AI Workspace",
    subtitle: "Multi-model orchestrator, specialist agents, deterministic tools & quality gates",
    icon: <Command size={16} />,
  },
  {
    group: "WORKSPACE",
    label: "Flows",
    shortLabel: "Flows",
    href: "/workspace/flows",
    title: "MATRIX Flow Studio",
    subtitle: "Visual n8n-style AI workflows — Forms, Google Sheets, MATRIX AI & Gmail",
    icon: <Workflow size={16} />,
  },
  {
    group: "WORKSPACE",
    label: "Ops & SOPs",
    shortLabel: "Ops & SOPs",
    href: "/workspace/operations",
    title: "Ops & SOPs Studio",
    subtitle: "16-section SOP builder, business deliverables & validated multi-format exports",
    icon: <Layers3 size={16} />,
  },
  {
    group: "WORKSPACE",
    label: "Projects",
    shortLabel: "Projects",
    href: "/workspace/projects",
    title: "Projects",
    subtitle: "Keep related conversations, files, currency, and instructions scoped cleanly",
    icon: <FolderKanban size={16} />,
  },

  // TOOLS group
  {
    group: "TOOLS",
    label: "Calendar",
    shortLabel: "Calendar",
    href: "/workspace/calendar",
    title: "Calendar Intelligence",
    subtitle: "Schedule audit, overlap detection, focus slots & confirmation-gated events",
    icon: <CalendarDays size={16} />,
  },
  {
    group: "TOOLS",
    label: "Gmail",
    shortLabel: "Gmail",
    href: "/workspace/gmail",
    title: "Gmail Intelligence",
    subtitle: "Thread triage, unanswered alerts, untrusted quarantine & gated replies",
    icon: <Mail size={16} />,
  },
  {
    group: "TOOLS",
    label: "WhatsApp",
    shortLabel: "WhatsApp",
    href: "/workspace/whatsapp",
    title: "WhatsApp Command Center",
    subtitle: "Perisclaw-style Linked Device QR bridge, full chat control & AI auto-pilot",
    icon: <MessageCircle size={16} />,
  },
  {
    group: "TOOLS",
    label: "Files & Docs",
    shortLabel: "Files",
    href: "/workspace/files",
    title: "Files & Docs",
    subtitle: "Owner-scoped private uploads, magic-byte validation & chunk retrieval",
    icon: <FileText size={16} />,
  },
  {
    group: "TOOLS",
    label: "Memory",
    shortLabel: "Memory",
    href: "/workspace/memory",
    title: "Memory Governance",
    subtitle: "Inspect, edit, disable, or delete MATRIX-managed user & project memory",
    icon: <Database size={16} />,
  },

  // SYSTEM group
  {
    group: "SYSTEM",
    label: "Integrations",
    shortLabel: "Integrations",
    href: "/workspace/integrations",
    title: "Integrations & Connectors",
    subtitle: "Least-privilege Google OAuth, Web Search, Maps & Weather status",
    icon: <PlugZap size={16} />,
  },
  {
    group: "SYSTEM",
    label: "Tasks & Approvals",
    shortLabel: "Approvals",
    href: "/workspace/tasks",
    title: "Tasks & Approval Queue",
    subtitle: "Human-in-the-loop confirmation gate for write actions & background jobs",
    icon: <CheckSquare size={16} />,
  },
  {
    group: "SYSTEM",
    label: "Observability",
    shortLabel: "Audit",
    href: "/workspace/admin",
    title: "Observability, Quality & Audit Logs",
    subtitle: "Token usage, weighted quality gate evaluations & immutable security trace",
    icon: <Activity size={16} />,
  },
  {
    group: "SYSTEM",
    label: "Settings",
    shortLabel: "Settings",
    href: "/workspace/settings",
    title: "Settings & Provider Gateway",
    subtitle: "Configure encrypted BYOK provider keys, test connectivity & data controls",
    icon: <Settings2 size={16} />,
  },
];

const FINANCE_META: NavItem = {
  group: "WORKSPACE",
  label: "Cash & Procurement",
  shortLabel: "Cash & Proc",
  href: "/workspace/finance",
  title: "Cash & Procurement",
  subtitle: "Deterministic margins, 90-day cash forecasts & supplier landed-cost comparisons",
  icon: <Workflow size={16} />,
};

const PROFILE_META: NavItem = {
  group: "SYSTEM",
  label: "Profile & Preferences",
  shortLabel: "Profile",
  href: "/workspace/profile",
  title: "User Profile & Preferences",
  subtitle: "Identity, workspace name, theme preference, password security & data export",
  icon: <User size={16} />,
};

const GROUP_LABELS: Array<{ id: NavItem["group"]; heading: string }> = [
  { id: "WORKSPACE", heading: "WORKSPACE" },
  { id: "TOOLS", heading: "TOOLS" },
  { id: "SYSTEM", heading: "GOVERNANCE & SYSTEM" },
];

function PersistentWorkspaceChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    user,
    tenant,
    authChecked,
    theme,
    toggleTheme,
    sidebarCollapsed,
    toggleSidebar,
    logout,
  } = useWorkspace();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [optimisticHref, setOptimisticHref] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdSearch, setCmdSearch] = useState("");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    for (const item of NAV_ITEMS) {
      router.prefetch(item.href);
    }
  }, [router]);

  useEffect(() => {
    setOptimisticHref(null);
    setMobileOpen(false);
    setProfileMenuOpen(false);
  }, [pathname]);

  // Keyboard shortcuts: Ctrl+K (Command Palette) & Ctrl+B (Sidebar Collapse)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdSearch("");
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleSidebar]);

  // Close profile popover on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    if (profileMenuOpen) {
      document.addEventListener("mousedown", handleOutside);
    }
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [profileMenuOpen]);

  const currentHref = optimisticHref ?? pathname;
  const activeMeta = useMemo(() => {
    if (currentHref.startsWith("/workspace/profile")) {
      return PROFILE_META;
    }
    if (currentHref.startsWith("/workspace/finance")) {
      return FINANCE_META;
    }
    return (
      NAV_ITEMS.find((i) =>
        i.href === "/workspace"
          ? currentHref === "/workspace"
          : currentHref.startsWith(i.href),
      ) ?? NAV_ITEMS[0]!
    );
  }, [currentHref]);

  const filteredNav = useMemo(() => {
    const allItems = [...NAV_ITEMS, FINANCE_META, PROFILE_META];
    const q = cmdSearch.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        i.subtitle.toLowerCase().includes(q),
    );
  }, [cmdSearch]);

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (!authChecked) {
    return (
      <div className="matrix-workspace-root flex min-h-screen items-center justify-center bg-[#080c09] text-[#a8b5a9]">
        <div className="font-mono-label flex items-center gap-3 text-xs uppercase tracking-widest">
          <span className="live-dot" /> Loading MATRIX Workspace...
        </div>
      </div>
    );
  }

  const userInitial = user?.name?.slice(0, 1).toUpperCase() || "M";

  return (
    <div className="matrix-workspace-root flex h-screen overflow-hidden bg-[#080c09] text-[#eef4ec]">
      {/* Persistent Collapsible & Grouped Desktop Sidebar */}
      <aside
        className={`matrix-glass hidden h-full shrink-0 flex-col overflow-hidden border-r border-[#243227]/80 bg-[#0e150f]/75 backdrop-blur-xl lg:flex ${
          sidebarCollapsed ? "w-[72px] px-2.5 py-3" : "w-64 px-4 py-3.5"
        }`}
      >
        <div
          className={`mb-3 flex h-9 shrink-0 items-center ${
            sidebarCollapsed ? "justify-center px-0" : "justify-between px-1.5"
          }`}
        >
          <div
            className={`flex items-center ${
              sidebarCollapsed ? "justify-center gap-0" : "gap-2"
            }`}
          >
            <MatrixLogo href="/" compact={sidebarCollapsed} />
            {!sidebarCollapsed && (
              <span className="font-mono-label matrix-os-badge rounded border px-1.5 py-0.5 text-[9px]">
                OS
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setCmdOpen(true);
            setCmdSearch("");
          }}
          title="Quick jump (Ctrl+K)"
          className={`group mb-3 flex h-8 shrink-0 items-center rounded-lg border border-[#253528] bg-[#090e0a] text-xs text-[#869c8a] transition hover:border-[#c6f879]/55 hover:text-[#dce7da] active:scale-[0.985] ${
            sidebarCollapsed ? "justify-center px-0" : "justify-between px-3"
          }`}
        >
          <span className="flex items-center gap-2">
            <Search size={14} className="transition-transform duration-150 group-hover:scale-105" />
            {!sidebarCollapsed && <span>Quick jump...</span>}
          </span>
          {!sidebarCollapsed && (
            <kbd className="font-mono-label rounded border border-[#2b3c2e] bg-[#121a14] px-1.5 py-0.5 text-[9px] text-[#9eb6a0]">
              Ctrl K
            </kbd>
          )}
        </button>

        <nav
          className="min-h-0 flex flex-1 flex-col gap-2.5 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          aria-label="Workspace navigation"
        >
          {GROUP_LABELS.map((grp) => {
            const items = NAV_ITEMS.filter((i) => i.group === grp.id);
            const isCollapsed = !sidebarCollapsed && Boolean(collapsedGroups[grp.id]);
            return (
              <div key={grp.id}>
                {sidebarCollapsed ? (
                  <div className="mx-2 my-1 border-t border-[#243227]" />
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleGroup(grp.id)}
                    className="font-mono-label mb-1 flex w-full items-center justify-between px-3 py-0.5 text-[10px] tracking-[0.13em] text-[#718576] uppercase transition hover:text-[#a6bca8]"
                  >
                    <span>{grp.heading}</span>
                    <ChevronDown
                      size={12}
                      className={`transition-transform duration-200 ease-out ${isCollapsed ? "-rotate-90" : ""}`}
                    />
                  </button>
                )}

                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                    isCollapsed ? "grid-rows-[0fr] opacity-0 pointer-events-none" : "grid-rows-[1fr] opacity-100"
                  }`}
                >
                  <div className="flex min-h-0 flex-col gap-0.5 overflow-hidden">
                    {items.map((item) => {
                      const active =
                        item.href === "/workspace"
                          ? currentHref === "/workspace"
                          : currentHref.startsWith(item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          prefetch={true}
                          title={sidebarCollapsed ? item.label : undefined}
                          onMouseEnter={() => router.prefetch(item.href)}
                          onClick={() => setOptimisticHref(item.href)}
                          className={`group flex h-8 items-center rounded-lg text-[13px] font-semibold active:scale-[0.98] ${
                            sidebarCollapsed ? "justify-center px-0" : "gap-3 px-3"
                          } ${
                            active
                              ? "bg-[#253527] text-[#eef6ea] shadow-[inset_0_1px_0_rgba(198,248,121,0.12)]"
                              : "text-[#91a595] hover:bg-[#162018] hover:text-[#dce7da]"
                          }`}
                        >
                          <span
                            className={`transition-transform duration-150 group-hover:scale-105 ${
                              active ? "text-[#c6f879]" : "text-[#7a907e] group-hover:text-[#b4c8b6]"
                            }`}
                          >
                            {item.icon}
                          </span>
                          {!sidebarCollapsed && (
                            <span className="truncate">{item.label}</span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </nav>

        {/* Bottom User Identity Card (Dedicated Profile Entry Point) */}
        <div className="mt-2 shrink-0 border-t border-[#243227] pt-2.5">
          <div
            className={`flex items-center ${
              sidebarCollapsed ? "flex-col gap-1.5" : "gap-1.5"
            }`}
          >
            <Link
              href="/workspace/profile"
              prefetch={true}
              onClick={() => setOptimisticHref("/workspace/profile")}
              title="Open Profile & Preferences"
              className={`flex items-center rounded-lg p-1.5 transition active:scale-[0.98] ${
                sidebarCollapsed ? "w-full justify-center" : "min-w-0 flex-1 gap-2.5"
              } ${
                currentHref.startsWith("/workspace/profile")
                  ? "bg-[#253527] shadow-[inset_0_1px_0_rgba(198,248,121,0.12)]"
                  : "hover:bg-[#162018]"
              }`}
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#314a35] text-xs font-extrabold text-[#c6f879]">
                {userInitial}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-[#e5efe3]">
                    {user?.name || "Workspace User"}
                  </div>
                  <div className="truncate text-[10px] text-[#7c9181]">
                    {tenant?.name || "Isolated Tenant"} · Profile
                  </div>
                </div>
              )}
            </Link>

            <button
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className={`flex shrink-0 items-center justify-center rounded-lg text-[#879d8c] transition hover:bg-[#1b261d] hover:text-[#c6f879] active:scale-95 ${
                sidebarCollapsed ? "h-8 w-full" : "h-8 w-8"
              }`}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="matrix-glass relative z-30 flex h-14 shrink-0 items-center justify-between border-b border-[#243227]/80 bg-[#0b100d]/72 px-4 backdrop-blur-xl lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-lg border border-[#2d3e30] p-1.5 text-[#dce7da] active:scale-95 lg:hidden"
              aria-label="Toggle workspace menu"
            >
              {mobileOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="group hidden h-8 w-8 items-center justify-center rounded-lg border border-[#263629] bg-[#121a14] text-[#8ea592] transition hover:border-[#c6f879]/70 hover:text-[#c6f879] active:scale-95 lg:inline-flex"
            >
              <span className="transition-transform duration-150 group-hover:scale-105">
                {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
              </span>
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-[#eef4ec]">
                {activeMeta.title}
              </h1>
              <p className="hidden truncate text-[11px] text-[#839887] sm:block">
                {activeMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              onClick={() => {
                setCmdOpen(true);
                setCmdSearch("");
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2c3d2f] px-2.5 py-1 text-[11px] font-semibold text-[#b8c8b9] hover:border-[#c6f879] hover:text-[#c6f879] lg:hidden"
            >
              <Search size={12} /> Jump
            </button>

            <span className="font-mono-label hidden items-center gap-1.5 text-[10px] tracking-wider text-[#9db4a0] xl:inline-flex">
              <LockKeyhole size={12} className="text-[#c6f879]" /> TENANT ISOLATED
            </span>

            {/* Dark / Light Theme Toggle Button */}
            <button
              type="button"
              onClick={toggleTheme}
              title={`Switch to ${theme === "dark" ? "Light" : "Dark"} Theme`}
              aria-label={`Switch to ${theme === "dark" ? "Light" : "Dark"} Theme`}
              className="group inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2c3d2f] bg-[#121a14] px-2.5 text-[11px] font-bold text-[#dce7da] transition hover:border-[#c6f879]/70 hover:text-[#c6f879] active:scale-95"
            >
              <span className="transition-transform duration-200 group-hover:rotate-12">
                {theme === "dark" ? <Sun size={14} className="text-[#c6f879]" /> : <Moon size={14} />}
              </span>
              <span className="hidden sm:inline">{theme === "dark" ? "Light" : "Dark"}</span>
            </button>

            {/* Interactive Profile Dropdown Menu */}
            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                className="inline-flex h-8 items-center gap-2 rounded-lg border border-[#2c3d2f] bg-[#121a14] pr-2.5 pl-1.5 text-xs font-bold text-[#eef4ec] transition hover:border-[#c6f879]/70 active:scale-95"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#314a35] text-[10px] font-extrabold text-[#c6f879]">
                  {userInitial}
                </span>
                <span className="hidden max-w-[110px] truncate sm:inline">
                  {user?.name || "Profile"}
                </span>
                <ChevronDown
                  size={13}
                  className={`text-[#8ea592] transition-transform duration-200 ${
                    profileMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {profileMenuOpen && (
                <div className="matrix-popover-enter matrix-glass-card absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-[#2e4031]/80 bg-[#101812]/88 p-2 shadow-2xl backdrop-blur-xl">
                  <div className="border-b border-[#223025] px-3 py-2.5">
                    <div className="truncate text-xs font-bold text-white">
                      {user?.name || "Workspace User"}
                    </div>
                    <div className="truncate text-[11px] text-[#8ea592]">{user?.email}</div>
                    <div className="font-mono-label mt-1 text-[9px] text-[#c6f879]">
                      {tenant?.name} · {(tenant?.plan || "free").toUpperCase()}
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-col gap-0.5">
                    <Link
                      href="/workspace/profile"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#dce8da] hover:bg-[#1a261c]"
                    >
                      <User size={14} className="text-[#c6f879]" /> My Profile &amp; Preferences
                    </Link>
                    <Link
                      href="/workspace/settings"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#dce8da] hover:bg-[#1a261c]"
                    >
                      <Settings2 size={14} className="text-[#c6f879]" /> Provider Settings
                    </Link>
                    <button
                      type="button"
                      onClick={toggleTheme}
                      className="flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#dce8da] hover:bg-[#1a261c]"
                    >
                      <span className="flex items-center gap-2.5">
                        {theme === "dark" ? (
                          <Sun size={14} className="text-[#c6f879]" />
                        ) : (
                          <Moon size={14} className="text-[#c6f879]" />
                        )}
                        Theme: {theme === "dark" ? "Dark" : "Light"}
                      </span>
                      <span className="font-mono-label text-[9px] text-[#8ea592]">SWITCH</span>
                    </button>
                    <Link
                      href="/"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg py-2 pr-3 pl-9 text-xs font-semibold text-[#9fb5a1] hover:bg-[#1a261c]"
                    >
                      Landing Page
                    </Link>
                  </div>

                  <div className="mt-1.5 border-t border-[#223025] pt-1.5">
                    <button
                      type="button"
                      onClick={logout}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-bold text-rose-300 hover:bg-rose-950/30"
                    >
                      <LogOut size={14} /> Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Fast Mobile Horizontal Pill Bar */}
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-[#212e24] bg-[#0c130e] px-3 py-2 lg:hidden">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/workspace"
                ? currentHref === "/workspace"
                : currentHref.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                onClick={() => setOptimisticHref(item.href)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition active:scale-95 ${
                  active
                    ? "border-[#c6f879]/60 bg-[#253527] text-[#c6f879]"
                    : "border-[#253328] bg-[#111913] text-[#92a596]"
                }`}
              >
                {item.icon}
                {item.shortLabel}
              </Link>
            );
          })}
        </div>

        {/* Grouped Mobile Drawer */}
        {mobileOpen && (
          <div className="instant-fade max-h-[60vh] shrink-0 space-y-4 overflow-y-auto border-b border-[#243227] bg-[#0d130f] p-4 lg:hidden">
            {GROUP_LABELS.map((grp) => (
              <div key={grp.id}>
                <div className="font-mono-label mb-1.5 text-[10px] tracking-widest text-[#718576]">
                  {grp.heading}
                </div>
                <nav className="grid grid-cols-2 gap-1.5">
                  {NAV_ITEMS.filter((i) => i.group === grp.id).map((item) => {
                    const active =
                      item.href === "/workspace"
                        ? currentHref === "/workspace"
                        : currentHref.startsWith(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        prefetch={true}
                        onClick={() => {
                          setOptimisticHref(item.href);
                          setMobileOpen(false);
                        }}
                        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold active:scale-95 ${
                          active
                            ? "bg-[#253527] text-[#c6f879]"
                            : "text-[#92a596] hover:bg-[#151e17]"
                        }`}
                      >
                        {item.icon}
                        {item.label}
                      </Link>
                    );
                  })}
                </nav>
              </div>
            ))}
          </div>
        )}

        <main className="relative z-0 min-h-0 flex-1 overflow-y-auto bg-[#0b110d]">{children}</main>
      </div>

      {/* Instant Command Palette Modal (Ctrl+K) */}
      {cmdOpen && (
        <div
          className="matrix-backdrop-enter fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-20 backdrop-blur-sm"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="matrix-modal-enter w-full max-w-lg overflow-hidden rounded-2xl border border-[#324635] bg-[#101812] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-[#223025] px-4 py-3">
              <Search size={16} className="text-[#c6f879]" />
              <input
                autoFocus
                type="text"
                value={cmdSearch}
                onChange={(e) => setCmdSearch(e.target.value)}
                placeholder="Jump to Today, Cash & Procurement, Ops & SOPs, Calendar, Gmail, Profile..."
                className="flex-1 bg-transparent text-sm text-white outline-none placeholder:text-[#728776]"
              />
              <button
                onClick={() => setCmdOpen(false)}
                className="font-mono-label rounded border border-[#2c3d2f] px-2 py-0.5 text-[10px] text-[#8ea592]"
              >
                ESC
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {filteredNav.map((item) => (
                <button
                  key={item.href}
                  onClick={() => {
                    setOptimisticHref(item.href);
                    setCmdOpen(false);
                    router.push(item.href);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-[#1b291d] active:scale-[0.99]"
                >
                  <span className="text-[#c6f879]">{item.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#eef4ec]">{item.label}</span>
                      <span className="font-mono-label rounded bg-[#182319] px-1.5 py-0.5 text-[9px] text-[#7f9683]">
                        {item.group}
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-[#849b88]">{item.subtitle}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <WorkspaceProvider>
      <PersistentWorkspaceChrome>{children}</PersistentWorkspaceChrome>
    </WorkspaceProvider>
  );
}
