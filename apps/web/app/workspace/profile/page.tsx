"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Download, KeyRound, Moon, Save, ShieldCheck, Sun, UserCheck } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { useWorkspace } from "@/components/WorkspaceProvider";

export default function ProfilePage() {
  const { user, tenant, theme, setTheme, refreshAccount, logout } = useWorkspace();

  const [name, setName] = useState(user?.name ?? "");
  const [workspaceName, setWorkspaceName] = useState(tenant?.name ?? "");
  const [language, setLanguage] = useState<"en" | "hinglish">(user?.language ?? "en");
  const [memoryEnabled, setMemoryEnabled] = useState(user?.memoryEnabled ?? true);
  const [retentionDays, setRetentionDays] = useState(user?.retentionDays ?? 90);
  const [timezone, setTimezone] = useState(user?.timezone ?? "Asia/Kolkata");
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStartHour, setQuietStartHour] = useState(22);
  const [quietEndHour, setQuietEndHour] = useState(7);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setLanguage(user.language);
      setMemoryEnabled(user.memoryEnabled);
      if (user.retentionDays) setRetentionDays(user.retentionDays);
      if (user.timezone) setTimezone(user.timezone);
      if (user.quietHoursJson) {
        try {
          const q = JSON.parse(user.quietHoursJson) as {
            enabled?: boolean;
            startHour?: number;
            endHour?: number;
          };
          setQuietEnabled(Boolean(q.enabled));
          if (typeof q.startHour === "number") setQuietStartHour(q.startHour);
          if (typeof q.endHour === "number") setQuietEndHour(q.endHour);
        } catch {
          // Ignore malformed quiet hours JSON
        }
      }
    }
    if (tenant) {
      setWorkspaceName(tenant.name);
    }
  }, [user, tenant]);

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    const res = await fetch("/api/settings/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        workspaceName,
        language,
        memoryEnabled,
        retentionDays,
        timezone: timezone.trim() || null,
        quietHours: {
          enabled: quietEnabled,
          startHour: quietStartHour,
          endHour: quietEndHour,
        },
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setProfileMsg(d.error?.message || "Failed to update profile.");
      return;
    }
    await refreshAccount();
    setProfileMsg("Profile and workspace details updated.");
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword !== confirmPassword) {
      setPasswordMsg("New password and confirmation do not match.");
      return;
    }
    const res = await fetch("/api/settings/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setPasswordMsg(d.error?.message || "Password update failed.");
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordMsg("Password updated securely.");
  };

  return (
    <WorkspaceShell
      title="User Profile & Preferences"
      subtitle="Identity, workspace details, theme preference, password security & data export"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        {/* Identity Summary Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#314a35] text-xl font-extrabold text-[#c6f879]">
              {user?.name?.slice(0, 1).toUpperCase() || "M"}
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">{user?.name || "Workspace User"}</h2>
              <p className="text-xs text-[#8ea592]">{user?.email}</p>
              <div className="font-mono-label mt-1.5 flex flex-wrap gap-2 text-[10px]">
                <span className="rounded bg-[#1a261c] px-2 py-0.5 text-[#c6f879]">
                  ROLE: {user?.role?.toUpperCase() || "MEMBER"}
                </span>
                <span className="rounded bg-[#1a261c] px-2 py-0.5 text-[#9eb6a0]">
                  TENANT: {tenant?.name} ({tenant?.plan?.toUpperCase() || "FREE"})
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/settings/account"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#dce8da] transition hover:border-[#c6f879]/70 active:scale-95"
            >
              <Download size={14} /> Export Data
            </a>
            <button
              onClick={logout}
              className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-bold text-rose-300 transition hover:bg-rose-950/30 active:scale-95"
            >
              Sign out
            </button>
          </div>
        </div>

        {/* Theme Appearance Selector */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <h3 className="text-sm font-bold text-white">Interface Theme</h3>
          <p className="mt-1 text-xs text-[#8ea592]">
            Switch instantly between MATRIX Obsidian Dark and Sage Editorial Light.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`flex items-center justify-between rounded-xl border p-4 text-left transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.99] ${
                theme === "dark"
                  ? "border-[#c6f879] bg-[#213123] shadow-sm"
                  : "border-[#263629] bg-[#0c120d] hover:border-[#3c5640]"
              }`}
            >
              <div className="flex items-center gap-3">
                <Moon size={18} className="text-[#c6f879]" />
                <div>
                  <div className="text-xs font-bold text-white">Obsidian Dark</div>
                  <div className="text-[11px] text-[#8ea592]">Deep forest surfaces &amp; acid-lime accents</div>
                </div>
              </div>
              {theme === "dark" && (
                <span className="font-mono-label text-[10px] text-[#c6f879]">ACTIVE</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`flex items-center justify-between rounded-xl border p-4 text-left transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.99] ${
                theme === "light"
                  ? "border-[#c6f879] bg-[#213123] shadow-sm"
                  : "border-[#263629] bg-[#0c120d] hover:border-[#3c5640]"
              }`}
            >
              <div className="flex items-center gap-3">
                <Sun size={18} className="text-[#c6f879]" />
                <div>
                  <div className="text-xs font-bold text-white">Editorial Light</div>
                  <div className="text-[11px] text-[#8ea592]">Crisp sage-cream workspace with dark ink</div>
                </div>
              </div>
              {theme === "light" && (
                <span className="font-mono-label text-[10px] text-[#c6f879]">ACTIVE</span>
              )}
            </button>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Profile Details Form */}
          <form onSubmit={saveProfile} className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <UserCheck size={16} className="text-[#c6f879]" /> Profile &amp; Workspace Details
            </div>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Display Name</span>
              <input
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Workspace / Organization Name</span>
              <input
                minLength={2}
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="text-[#8ea592]">Assistant Language</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "hinglish")}
                  className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                >
                  <option value="en">English</option>
                  <option value="hinglish">Hinglish</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[#8ea592]">Data Retention (Days)</span>
                <input
                  type="number"
                  min={7}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <label className="col-span-3 block sm:col-span-1">
                <span className="text-[#8ea592]">IANA Timezone</span>
                <input
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  placeholder="Asia/Kolkata"
                  className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
                />
              </label>
              <label className="block">
                <span className="text-[#8ea592]">Quiet Start (0-23)</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={quietStartHour}
                  onChange={(e) => setQuietStartHour(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
                />
              </label>
              <label className="block">
                <span className="text-[#8ea592]">Quiet End (0-23)</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={quietEndHour}
                  onChange={(e) => setQuietEndHour(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
                />
              </label>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#dce8da]">
              <input
                type="checkbox"
                checked={quietEnabled}
                onChange={(e) => setQuietEnabled(e.target.checked)}
              />
              Enforce reminder quiet hours window in my local timezone
            </label>

            <label className="flex items-center gap-2.5 text-xs text-[#dce8da]">
              <input
                type="checkbox"
                checked={memoryEnabled}
                onChange={(e) => setMemoryEnabled(e.target.checked)}
              />
              Allow MATRIX to persist user-approved memory across chats
            </label>

            {profileMsg && (
              <p className="text-xs text-[#c6f879]">{profileMsg}</p>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2.5 text-xs font-extrabold text-[#0b140a] transition hover:brightness-105 active:scale-[0.98]"
            >
              <Save size={14} /> Save Profile
            </button>
          </form>

          {/* Security Password Change */}
          <form onSubmit={changePassword} className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <KeyRound size={16} className="text-[#c6f879]" /> Update Password
            </div>
            <p className="text-xs text-[#8ea592]">
              Passwords are salted and hashed with scrypt. Requires verifying your existing password.
            </p>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Current Password</span>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <label className="block text-xs">
              <span className="text-[#8ea592]">New Password (min 8 chars)</span>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <label className="block text-xs">
              <span className="text-[#8ea592]">Confirm New Password</span>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            {passwordMsg && (
              <p className="text-xs text-[#c6f879]">{passwordMsg}</p>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg border border-[#324635] bg-[#141f16] px-4 py-2.5 text-xs font-bold text-white transition hover:border-[#c6f879]/70 active:scale-[0.98]"
            >
              <ShieldCheck size={14} className="text-[#c6f879]" /> Change Password
            </button>
          </form>
        </div>
      </div>
    </WorkspaceShell>
  );
}
