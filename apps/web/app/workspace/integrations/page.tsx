"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Clock,
  Globe,
  HardDrive,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Navigation,
  PlugZap,
  RefreshCw,
  Table2,
  Unplug,
} from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { useWorkspace } from "@/components/WorkspaceProvider";

interface IntegrationItem {
  id: string;
  provider: string;
  accountEmail?: string | null;
  googleAccountId?: string | null;
  scopes: string;
  status: string;
  lastError?: string | null;
  lastSyncedAt?: string | null;
}

interface ToolPermissionItem {
  toolName: string;
  description: string;
  risk: "read" | "draft" | "write" | "destructive";
  requiredScopes: string[];
  scopeSatisfied?: boolean;
  policy: "allow" | "ask" | "deny";
  writeLocked: boolean;
}

interface GoogleWorkspaceStatus {
  connected: boolean;
  status: string;
  accountEmail: string | null;
  googleAccountId: string | null;
  lastError: string | null;
  lastSyncedAt: string | null;
  grantedScopes: string[];
  services: {
    gmail: {
      status: "connected" | "read_only" | "write_only" | "disconnected" | "needs_reauth";
      canRead: boolean;
      canCompose: boolean;
      canModify: boolean;
    };
    calendar: {
      status: "connected" | "read_only" | "disconnected" | "needs_reauth";
      canListCalendars: boolean;
      canReadEvents: boolean;
      canWriteEvents: boolean;
    };
    drive: {
      status: "connected" | "read_only" | "app_files" | "disconnected" | "needs_reauth";
      hasDriveFile: boolean;
      hasDriveReadonly: boolean;
    };
    sheets?: {
      status: "connected" | "read_only" | "disconnected" | "needs_reauth";
      canRead: boolean;
      canWrite: boolean;
    };
  };
}

interface ConnectorsStatus {
  googleOAuthClient: {
    configured: boolean;
    source: string;
    clientIdHint: string | null;
    redirectUri: string;
  };
  googleWorkspace?: GoogleWorkspaceStatus;
  webSearch: {
    configured: boolean;
    disabled?: boolean;
    source: string;
    provider: "tavily" | "serper" | "brave";
    keyHint: string | null;
    baseUrl: string | null;
  };
  maps: {
    configured: boolean;
    disabled?: boolean;
    source: string;
    provider: "nominatim" | "google" | "mapbox";
    keyHint: string | null;
  };
  weather: {
    configured: boolean;
    provider: string;
  };
}

interface McpToolItem {
  id: string;
  toolName: string;
  qualifiedName: string;
  description: string;
  risk: "read" | "write";
  allowed: boolean;
}

interface McpServerItem {
  id: string;
  name: string;
  endpointUrl: string;
  transport: string;
  authType: "none" | "bearer" | "custom_header";
  authHeaderName?: string | null;
  hasAuthToken: boolean;
  keyHint?: string | null;
  enabled: boolean;
  status: string;
  lastError?: string | null;
  lastSyncedAt?: string | null;
  tools: McpToolItem[];
}

export default function IntegrationsPage() {
  const {
    locationPermission,
    requestLocationPermission,
    revokeLocationPermission,
  } = useWorkspace();

  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [connectors, setConnectors] = useState<ConnectorsStatus | null>(null);
  const [toolPermissions, setToolPermissions] = useState<ToolPermissionItem[]>([]);

  const [message, setMessage] = useState<{ text: string; tone?: "ok" | "error" } | null>(null);
  const [verifyingGoogle, setVerifyingGoogle] = useState(false);
  const [syncingGoogle, setSyncingGoogle] = useState(false);

  const [searchProvider, setSearchProvider] = useState<"tavily" | "serper" | "brave">("tavily");
  const [searchApiKey, setSearchApiKey] = useState("");
  const [searchBaseUrl, setSearchBaseUrl] = useState("");

  const [mapsProvider, setMapsProvider] = useState<"nominatim" | "google" | "mapbox">("nominatim");
  const [mapsApiKey, setMapsApiKey] = useState("");

  // MCP Servers (Model Context Protocol)
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpAuthType, setMcpAuthType] = useState<"none" | "bearer" | "custom_header">("none");
  const [mcpHeaderName, setMcpHeaderName] = useState("");
  const [mcpToken, setMcpToken] = useState("");
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [res, mcpRes] = await Promise.all([
      fetch("/api/integrations"),
      fetch("/api/integrations/mcp"),
    ]);
    if (mcpRes.ok) {
      const mData = (await mcpRes.json()) as { servers: McpServerItem[] };
      setMcpServers(mData.servers ?? []);
    }
    if (!res.ok) return;
    const d = (await res.json()) as {
      integrations: IntegrationItem[];
      connectors: ConnectorsStatus;
      toolPermissions: ToolPermissionItem[];
    };

    const nextIntegrations = d.integrations ?? [];
    setIntegrations(nextIntegrations);
    setConnectors(d.connectors ?? null);
    setToolPermissions(d.toolPermissions ?? []);

    if (d.connectors) {
      setSearchProvider(d.connectors.webSearch.provider);
      setSearchBaseUrl(d.connectors.webSearch.baseUrl ?? "");
      setMapsProvider(d.connectors.maps.provider);
    }
  }, []);

  useEffect(() => {
    load().catch(() => undefined);

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const connected = params.get("connected");
      const oauthErr = params.get("oauth_error");
      if (connected === "google") {
        setMessage({
          text: "Google account connected via OAuth 2.0 PKCE with encrypted tokens.",
          tone: "ok",
        });
      } else if (oauthErr) {
        setMessage({
          text: `Google OAuth returned error: ${oauthErr}`,
          tone: "error",
        });
      }
    }
  }, [load]);

  const googleRecord = integrations.find((i) => i.provider === "google");
  const grantedSet = new Set(
    (googleRecord?.scopes || "").split(/\s+/).filter(Boolean),
  );

  const connectGoogle = async () => {
    setMessage(null);
    const res = await fetch("/api/integrations/google/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        defaultWorkspacePack: true,
        includeGrantedScopes: true,
      }),
    });
    const d = (await res.json()) as {
      authUrl?: string;
      error?: { message?: string };
    };
    if (!res.ok || !d.authUrl) {
      setMessage({
        text: d.error?.message || "Google OAuth is not configured on the backend yet.",
        tone: "error",
      });
      return;
    }
    window.location.href = d.authUrl;
  };

  const verifyGoogleLive = async () => {
    setVerifyingGoogle(true);
    setMessage(null);
    try {
      const res = await fetch("/api/integrations/google/verify", { method: "POST" });
      const d = (await res.json()) as { message?: string; connected?: boolean };
      setMessage({
        text: d.message || "Verified Google permissions.",
        tone: d.connected ? "ok" : "error",
      });
      await load();
    } finally {
      setVerifyingGoogle(false);
    }
  };

  const syncGoogleWorkspace = async () => {
    setSyncingGoogle(true);
    setMessage(null);
    try {
      const res = await fetch("/api/integrations/google/sync", { method: "POST" });
      const d = (await res.json()) as {
        synced?: boolean;
        message?: string;
        error?: { message?: string };
      };
      setMessage({
        text: d.message || d.error?.message || "Synchronized Google Workspace state.",
        tone: d.synced ? "ok" : "error",
      });
      await load();
    } finally {
      setSyncingGoogle(false);
    }
  };

  const disconnectGoogle = async () => {
    await fetch("/api/integrations/google/disconnect", { method: "POST" });
    setMessage({
      text: "Google OAuth token revoked with Google and wiped locally.",
      tone: "ok",
    });
    await load();
  };

  const saveWebSearch = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/integrations/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service: "web_search",
        provider: searchProvider,
        apiKey: searchApiKey || undefined,
        baseUrl: searchBaseUrl || undefined,
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setMessage({ text: d.error?.message || "Failed to save Web Search config.", tone: "error" });
      return;
    }
    setSearchApiKey("");
    setMessage({
      text: `Web Search (${searchProvider}) API key encrypted and activated.`,
      tone: "ok",
    });
    await load();
  };

  const saveMaps = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/integrations/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service: "maps",
        provider: mapsProvider,
        apiKey: mapsApiKey || undefined,
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setMessage({ text: d.error?.message || "Failed to save Maps config.", tone: "error" });
      return;
    }
    setMapsApiKey("");
    setMessage({
      text: `Maps provider (${mapsProvider}) configuration saved cleanly.`,
      tone: "ok",
    });
    await load();
  };

  const createMcpServer = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/integrations/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: mcpName.trim(),
        endpointUrl: mcpUrl.trim(),
        authType: mcpAuthType,
        authHeaderName: mcpHeaderName.trim() || undefined,
        authToken: mcpToken.trim() || undefined,
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setMessage({ text: d.error?.message || "Failed to register MCP server.", tone: "error" });
      return;
    }
    setMcpName("");
    setMcpUrl("");
    setMcpToken("");
    setMessage({
      text: "MCP server added. Click 'Sync Tools' to discover tools safely (all tools start disabled until allowlisted).",
      tone: "ok",
    });
    await load();
  };

  const syncMcpServer = async (id: string) => {
    setMcpBusyId(id);
    setMessage(null);
    try {
      const res = await fetch(`/api/integrations/mcp/${id}/sync`, { method: "POST" });
      const d = (await res.json()) as {
        server?: McpServerItem;
        error?: { message?: string };
      };
      if (!res.ok) {
        setMessage({ text: d.error?.message || "MCP sync failed.", tone: "error" });
      } else {
        setMessage({
          text: `Synced ${d.server?.tools.length ?? 0} tool(s) from ${d.server?.name}. Enable allowed tools below.`,
          tone: "ok",
        });
      }
      await load();
    } finally {
      setMcpBusyId(null);
    }
  };

  const patchMcpServer = async (
    id: string,
    body: {
      enabled?: boolean;
      toolUpdates?: Array<{ toolName: string; allowed?: boolean; risk?: "read" | "write" }>;
    },
  ) => {
    setMcpBusyId(id);
    try {
      const res = await fetch(`/api/integrations/mcp/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = (await res.json()) as { error?: { message?: string } };
        setMessage({ text: d.error?.message || "Failed to update MCP settings.", tone: "error" });
      }
      await load();
    } finally {
      setMcpBusyId(null);
    }
  };

  const deleteMcpServer = async (id: string) => {
    setMcpBusyId(id);
    try {
      await fetch(`/api/integrations/mcp/${id}`, { method: "DELETE" });
      setMessage({ text: "MCP server deleted cleanly.", tone: "ok" });
      await load();
    } finally {
      setMcpBusyId(null);
    }
  };

  const clearConnector = async (
    service: "google_oauth_app" | "web_search" | "maps",
  ) => {
    await fetch("/api/integrations/config", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service }),
    });
    setMessage({ text: `Cleared workspace override for ${service}.`, tone: "ok" });
    await load();
  };

  const toggleConnector = async (
    service: "web_search" | "maps",
    enabled: boolean,
  ) => {
    const res = await fetch("/api/integrations/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service, enabled }),
    });
    if (res.ok) {
      setMessage({
        text: `${service === "web_search" ? "Web Search" : "Maps"} ${enabled ? "enabled" : "disabled"}.`,
        tone: "ok",
      });
      await load();
    }
  };

  const updateToolPolicy = async (
    toolName: string,
    policy: "allow" | "ask" | "deny",
  ) => {
    setMessage(null);
    const res = await fetch("/api/integrations/permissions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toolName, policy }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setMessage({ text: d.error?.message || "Permission update blocked.", tone: "error" });
      return;
    }
    setToolPermissions((prev) =>
      prev.map((item) => (item.toolName === toolName ? { ...item, policy } : item)),
    );
    setMessage({
      text: `Server policy for "${toolName}" set to "${policy}".`,
      tone: "ok",
    });
  };

  return (
    <WorkspaceShell
      title="Integrations, APIs & Permissions"
      subtitle="Least-privilege Google OAuth scopes, encrypted external APIs, browser geolocation consent & server tool gates"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        {message && (
          <div
            className={`instant-fade rounded-xl border px-4 py-3 text-xs font-medium ${
              message.tone === "error"
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
            }`}
          >
            {message.text}
          </div>
        )}

        {/* Section 1: Google Workspace OAuth & Per-Service Dashboard */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#334737] bg-[#172319] text-[#c6f879]">
                <Mail size={20} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-white">
                    Google Workspace Account &amp; OAuth 2.0
                  </h2>
                  <span
                    className={`font-mono-label rounded px-2 py-0.5 text-[10px] ${
                      googleRecord?.status === "connected"
                        ? "bg-[#213123] text-[#c6f879]"
                        : googleRecord?.status === "expired" || googleRecord?.status === "error"
                          ? "bg-rose-950/50 text-rose-300"
                          : "bg-[#1a241b] text-[#92a596]"
                    }`}
                  >
                    {googleRecord?.status === "connected"
                      ? "CONNECTED"
                      : googleRecord?.status === "expired"
                        ? "REAUTHORIZATION REQUIRED"
                        : googleRecord?.status === "error"
                          ? "ERROR"
                          : "DISCONNECTED"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8ea592]">
                  Official Google OAuth 2.0 PKCE S256 with offline refresh and AES-256-GCM server-side token custody. Select your Google account and authorize only the permissions you need.
                </p>
                <div className="font-mono-label mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[#9eb6a0]">
                  <span>
                    Server OAuth App:{" "}
                    {connectors?.googleOAuthClient.configured
                      ? `READY (${connectors.googleOAuthClient.source.toUpperCase()})`
                      : "UNCONFIGURED (Set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in backend .env)"}
                  </span>
                  {googleRecord?.accountEmail && (
                    <span>Account: {googleRecord.accountEmail}</span>
                  )}
                  {googleRecord?.googleAccountId && (
                    <span>Google ID: {googleRecord.googleAccountId}</span>
                  )}
                  {googleRecord?.lastSyncedAt && (
                    <span className="inline-flex items-center gap-1">
                      <Clock size={10} /> Last sync:{" "}
                      {new Date(googleRecord.lastSyncedAt).toLocaleString()}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {googleRecord?.status === "connected" && (
                <>
                  <button
                    type="button"
                    onClick={syncGoogleWorkspace}
                    disabled={syncingGoogle}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]/70 active:scale-95 disabled:opacity-60"
                  >
                    <RefreshCw size={13} className={syncingGoogle ? "animate-spin" : ""} />
                    Sync Now
                  </button>
                  <button
                    type="button"
                    onClick={verifyGoogleLive}
                    disabled={verifyingGoogle}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#dce8da] hover:border-[#c6f879]/70 active:scale-95 disabled:opacity-60"
                  >
                    <RefreshCw size={13} className={verifyingGoogle ? "animate-spin" : ""} />
                    Verify Live Scopes
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={connectGoogle}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a] transition hover:brightness-105 active:scale-95"
              >
                <PlugZap size={14} />
                {googleRecord?.status === "connected"
                  ? "Update Permissions / Switch Account"
                  : googleRecord?.status === "expired" || googleRecord?.status === "error"
                    ? "Reconnect Google Account"
                    : "Connect Google Account"}
              </button>

              {(googleRecord?.status === "connected" ||
                googleRecord?.status === "expired" ||
                googleRecord?.status === "error") && (
                <button
                  type="button"
                  onClick={disconnectGoogle}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-950/30 active:scale-95"
                >
                  <Unplug size={13} /> Disconnect
                </button>
              )}
            </div>
          </div>

          {/* Connection Error Banner */}
          {(googleRecord?.lastError || googleRecord?.status === "expired") && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
              <div className="flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0" />
                <span>
                  {googleRecord.lastError ||
                    "Google authorization expired or was revoked. Reconnect to restore sync."}
                </span>
              </div>
              <button
                type="button"
                onClick={connectGoogle}
                className="rounded-md bg-[#c6f879] px-3 py-1 text-[11px] font-extrabold text-[#0b140a]"
              >
                Reauthorize Now
              </button>
            </div>
          )}

          {/* Per-Service Connection Status Cards: Gmail, Calendar, Drive, Sheets */}
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(() => {
              const svc = connectors?.googleWorkspace?.services;
              const gmailState = svc?.gmail.status ?? "disconnected";
              const calState = svc?.calendar.status ?? "disconnected";
              const driveState = svc?.drive.status ?? "disconnected";
              const sheetsState = svc?.sheets?.status ?? "disconnected";

              const cards = [
                {
                  key: "gmail",
                  title: "Gmail",
                  icon: Mail,
                  status: gmailState,
                  detail: svc?.gmail.canModify
                    ? "Full modify access (read, search, labels, read/unread, drafts & approved send)"
                    : svc?.gmail.canRead && svc?.gmail.canCompose
                      ? "Read + Draft/Send enabled"
                      : svc?.gmail.canRead
                        ? "Read-only inbox & thread search"
                        : "Not authorized yet",
                },
                {
                  key: "calendar",
                  title: "Google Calendar",
                  icon: CalendarDays,
                  status: calState,
                  detail: svc?.calendar.canWriteEvents
                    ? "Events read/write + calendar list discovery active"
                    : svc?.calendar.canReadEvents
                      ? "Read-only schedule, overlap & slot check"
                      : "Not authorized yet",
                },
                {
                  key: "drive",
                  title: "Google Drive",
                  icon: HardDrive,
                  status: driveState,
                  detail:
                    svc?.drive.hasDriveFile && svc?.drive.hasDriveReadonly
                      ? "Full read + app file management"
                      : svc?.drive.hasDriveFile
                        ? "App-scoped files (drive.file) enabled"
                        : svc?.drive.hasDriveReadonly
                          ? "Read-only Drive search active (restricted scope)"
                          : "Not authorized yet",
                },
                {
                  key: "sheets",
                  title: "Google Sheets",
                  icon: Table2,
                  status: sheetsState,
                  detail: svc?.sheets?.canWrite
                    ? "Create, read & append live Sheet rows from MATRIX Flows"
                    : svc?.sheets?.canRead
                      ? "Read-only Google Sheet range access"
                      : "Built-in MATRIX Sheet active; authorize Sheets scope for live Google Sheets sync",
                },
              ];

              return cards.map((card) => {
                const Icon = card.icon;
                const badgeClass =
                  card.status === "connected" || card.status === "app_files"
                    ? "bg-[#213123] text-[#c6f879]"
                    : card.status === "read_only" || card.status === "write_only"
                      ? "bg-[#1a281d] text-[#9eb6a0]"
                      : card.status === "needs_reauth"
                        ? "bg-rose-950/50 text-rose-300"
                        : "bg-[#161e17] text-[#7c9280]";

                return (
                  <div
                    key={card.key}
                    className="rounded-xl border border-[#253328] bg-[#0c120d] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-white">
                        <Icon size={14} className="text-[#c6f879]" />
                        {card.title}
                      </div>
                      <span
                        className={`font-mono-label rounded px-1.5 py-0.5 text-[9px] uppercase ${badgeClass}`}
                      >
                        {card.status.replace("_", " ")}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-[#8ea592]">{card.detail}</p>
                  </div>
                );
              });
            })()}
          </div>

          <p className="mt-4 text-[11px] text-[#7c9280]">
            Connecting Google automatically requests Gmail, Google Calendar, Drive App Files, and Google Sheets access by default so MATRIX tools and Flow Studio work without manual scope selection.
          </p>
        </div>

        {/* Section 2: External APIs & Browser Geolocation */}
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Web Research API */}
          <form
            onSubmit={saveWebSearch}
            className="flex flex-col justify-between space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Globe size={18} className="text-[#c6f879]" />
                <span className="font-mono-label text-[10px] text-[#c6f879]">
                  {connectors?.webSearch.disabled
                    ? "DISABLED"
                    : connectors?.webSearch.configured
                      ? `ACTIVE (${connectors.webSearch.source.toUpperCase()})`
                      : "UNCONFIGURED"}
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Live Web Research API</h3>
                <p className="mt-1 text-xs text-[#8ea592]">
                  Encrypted key for Tavily, Serper, or Brave Search with cited URLs &amp; freshness dates.
                </p>
              </div>
              <label className="block text-xs">
                <span className="text-[#8ea592]">Provider</span>
                <select
                  value={searchProvider}
                  onChange={(e) =>
                    setSearchProvider(e.target.value as "tavily" | "serper" | "brave")
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                >
                  <option value="tavily">Tavily Search</option>
                  <option value="serper">Google Serper</option>
                  <option value="brave">Brave Search</option>
                </select>
              </label>
              <label className="block text-xs">
                <span className="text-[#8ea592]">API Key</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={searchApiKey}
                  onChange={(e) => setSearchApiKey(e.target.value)}
                  placeholder={connectors?.webSearch.keyHint || "Paste API key..."}
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="submit"
                className="rounded-lg bg-[#c6f879] px-3.5 py-2 text-xs font-extrabold text-[#0b140a] active:scale-95"
              >
                Save Search Key
              </button>
              <div className="flex items-center gap-3">
                {(connectors?.webSearch.configured || connectors?.webSearch.disabled) && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleConnector("web_search", Boolean(connectors?.webSearch.disabled))
                    }
                    className="rounded border border-[#324635] px-2.5 py-1 text-[11px] font-bold text-[#dce8da] hover:border-[#c6f879]"
                  >
                    {connectors?.webSearch.disabled ? "Enable" : "Disable"}
                  </button>
                )}
                {connectors?.webSearch.source === "workspace" && (
                  <button
                    type="button"
                    onClick={() => clearConnector("web_search")}
                    className="text-[11px] text-rose-300 hover:underline"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* Maps & Browser Location Permission */}
          <form
            onSubmit={saveMaps}
            className="flex flex-col justify-between space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <MapPin size={18} className="text-[#c6f879]" />
                <span className="font-mono-label text-[10px] text-[#c6f879]">
                  {connectors?.maps.provider?.toUpperCase() || "NOMINATIM"}
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Maps &amp; Location Permission</h3>
                <p className="mt-1 text-xs text-[#8ea592]">
                  Uses OpenStreetMap Nominatim free, or encrypted Google Maps / Mapbox keys. Browser GPS requires explicit consent.
                </p>
              </div>
              <label className="block text-xs">
                <span className="text-[#8ea592]">Geocoding Provider</span>
                <select
                  value={mapsProvider}
                  onChange={(e) =>
                    setMapsProvider(e.target.value as "nominatim" | "google" | "mapbox")
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                >
                  <option value="nominatim">OpenStreetMap Nominatim (Free)</option>
                  <option value="google">Google Maps Geocoding API</option>
                  <option value="mapbox">Mapbox Geocoding API</option>
                </select>
              </label>

              {mapsProvider !== "nominatim" && (
                <label className="block text-xs">
                  <span className="text-[#8ea592]">Maps API Key</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={mapsApiKey}
                    onChange={(e) => setMapsApiKey(e.target.value)}
                    placeholder={connectors?.maps.keyHint || "Paste Maps API key..."}
                    className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-xs text-white"
                  />
                </label>
              )}

              <div className="rounded-lg border border-[#263629] bg-[#0c120d] p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-[#dce8da]">
                    <Navigation size={13} className="text-[#c6f879]" />
                    Browser Geolocation:
                  </span>
                  <span className="font-mono-label text-[10px] text-[#c6f879]">
                    {locationPermission.permitted
                      ? "GRANTED"
                      : locationPermission.status.toUpperCase()}
                  </span>
                </div>
                {locationPermission.permitted &&
                  typeof locationPermission.lat === "number" &&
                  typeof locationPermission.lon === "number" && (
                    <div className="font-mono-label mt-1 text-[10px] text-[#8ea592]">
                      {locationPermission.lat.toFixed(4)}, {locationPermission.lon.toFixed(4)}
                    </div>
                  )}
                {locationPermission.error && (
                  <div className="mt-1 text-[11px] text-rose-300">
                    {locationPermission.error}
                  </div>
                )}
                <div className="mt-2 flex gap-2">
                  {locationPermission.permitted ? (
                    <button
                      type="button"
                      onClick={revokeLocationPermission}
                      className="rounded border border-rose-500/40 px-2.5 py-1 text-[11px] font-bold text-rose-300"
                    >
                      Disable Session Location
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        requestLocationPermission().catch(() => undefined);
                      }}
                      className="rounded border border-[#324635] bg-[#141f16] px-2.5 py-1 text-[11px] font-bold text-[#c6f879]"
                    >
                      Allow Browser Location
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="submit"
                className="rounded-lg border border-[#324635] bg-[#141f16] px-3.5 py-2 text-xs font-bold text-white hover:border-[#c6f879] active:scale-95"
              >
                Save Maps Setting
              </button>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => toggleConnector("maps", Boolean(connectors?.maps.disabled))}
                  className="rounded border border-[#324635] px-2.5 py-1 text-[11px] font-bold text-[#dce8da] hover:border-[#c6f879]"
                >
                  {connectors?.maps.disabled ? "Enable" : "Disable"}
                </button>
                {connectors?.maps.source === "workspace" && (
                  <button
                    type="button"
                    onClick={() => clearConnector("maps")}
                    className="text-[11px] text-rose-300 hover:underline"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* Weather & Runtime Guardrails */}
          <div className="flex flex-col justify-between space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <CalendarDays size={18} className="text-[#c6f879]" />
                <span className="font-mono-label text-[10px] text-[#c6f879]">
                  {connectors?.weather.configured ? "READY (NO KEY)" : "DISABLED"}
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Live Weather (Open-Meteo)</h3>
                <p className="mt-1 text-xs text-[#8ea592]">
                  Fetches real meteorological observations for explicit city queries or permitted browser coordinates.
                </p>
              </div>
              <div className="rounded-lg border border-[#263629] bg-[#0c120d] p-3 text-xs text-[#9eb6a0]">
                <div className="font-bold text-white">Zero-Hallucination &amp; Untrusted Data Policy</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-[#8ea592]">
                  <li>OAuth scopes checked server-side inside tool gateway</li>
                  <li>Email &amp; web content quarantined from system instructions</li>
                  <li>External writes always queue for human confirmation</li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2B: Perisclaw WhatsApp Web Linked Device Card */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#334737] bg-[#172319] text-[#c6f879]">
              <MessageCircle size={18} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-white">
                  WhatsApp Web Linked Device (Perisclaw Architecture)
                </h2>
                <span className="font-mono-label rounded bg-[#213123] px-2 py-0.5 text-[10px] text-[#c6f879]">
                  QR + FULL CONTROL
                </span>
              </div>
              <p className="mt-1 text-xs text-[#8ea592]">
                Pair your live WhatsApp via QR scan or 8-digit pairing code to control all chats &amp; groups, run AI auto-pilot rules, approve drafts, and trigger MATRIX directly from WhatsApp Self-Chat.
              </p>
            </div>
          </div>

          <Link
            href="/workspace/whatsapp"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#c6f879] px-4 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
          >
            Open WhatsApp Command Center -&gt;
          </Link>
        </div>

        {/* Section 2.75: Model Context Protocol (MCP) Client & Server */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">
                MCP Connectivity (Model Context Protocol)
              </h2>
              <p className="mt-1 text-xs text-[#8ea592]">
                Connect Streamable HTTP MCP servers with SSRF protection &amp; encrypted credentials. Discovered tools stay blocked until explicitly allowlisted; write tools always enforce the Approval Queue.
              </p>
            </div>
            <span className="font-mono-label rounded bg-[#141f16] px-2.5 py-1 text-[10px] text-[#c6f879]">
              MATRIX SERVER: POST /api/mcp
            </span>
          </div>

          <form onSubmit={createMcpServer} className="grid gap-3 rounded-xl border border-[#243227] bg-[#0c120d] p-4 md:grid-cols-5">
            <label className="text-xs">
              <span className="text-[#8ea592]">Server Name</span>
              <input
                type="text"
                required
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
                placeholder="e.g. erp_mcp"
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
              />
            </label>
            <label className="text-xs md:col-span-2">
              <span className="text-[#8ea592]">HTTPS MCP Endpoint URL</span>
              <input
                type="url"
                required
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                placeholder="https://mcp.example.com/rpc"
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
              />
            </label>
            <label className="text-xs">
              <span className="text-[#8ea592]">Auth Type</span>
              <select
                value={mcpAuthType}
                onChange={(e) =>
                  setMcpAuthType(e.target.value as "none" | "bearer" | "custom_header")
                }
                className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2 text-xs text-white"
              >
                <option value="none">None</option>
                <option value="bearer">Bearer Token</option>
                <option value="custom_header">Custom Header</option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="h-9 w-full rounded-lg bg-[#c6f879] px-3 text-xs font-extrabold text-[#0b140a] hover:bg-[#dcffa6]"
              >
                Add MCP Server
              </button>
            </div>
            {mcpAuthType !== "none" && (
              <>
                {mcpAuthType === "custom_header" && (
                  <label className="text-xs md:col-span-2">
                    <span className="text-[#8ea592]">Header Name</span>
                    <input
                      type="text"
                      value={mcpHeaderName}
                      onChange={(e) => setMcpHeaderName(e.target.value)}
                      placeholder="X-MCP-Token"
                      className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                    />
                  </label>
                )}
                <label className="text-xs md:col-span-3">
                  <span className="text-[#8ea592]">Token / Secret (AES-256 Encrypted)</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={mcpToken}
                    onChange={(e) => setMcpToken(e.target.value)}
                    placeholder="Paste MCP token..."
                    className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-xs text-white"
                  />
                </label>
              </>
            )}
          </form>

          {mcpServers.length === 0 ? (
            <p className="text-xs text-[#7c9280]">No external MCP servers connected yet.</p>
          ) : (
            <div className="space-y-3">
              {mcpServers.map((srv) => (
                <div
                  key={srv.id}
                  className="rounded-xl border border-[#253328] bg-[#0c120d] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{srv.name}</span>
                        <span className="font-mono-label rounded bg-[#18241a] px-2 py-0.5 text-[10px] uppercase text-[#c6f879]">
                          {srv.status}
                        </span>
                        {srv.keyHint && (
                          <span className="font-mono-label text-[10px] text-[#7c9280]">
                            auth: {srv.keyHint}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#8ea592]">{srv.endpointUrl}</div>
                      {srv.lastError && (
                        <div className="mt-1 text-[11px] text-rose-300">Error: {srv.lastError}</div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={mcpBusyId === srv.id}
                        onClick={() => syncMcpServer(srv.id)}
                        className="rounded-lg border border-[#324635] px-2.5 py-1.5 text-[11px] font-bold text-[#dbe9d9] hover:border-[#c6f879] disabled:opacity-50"
                      >
                        {mcpBusyId === srv.id ? "Working..." : "Sync Tools"}
                      </button>
                      <button
                        type="button"
                        disabled={mcpBusyId === srv.id}
                        onClick={() => patchMcpServer(srv.id, { enabled: !srv.enabled })}
                        className="rounded-lg border border-[#324635] px-2.5 py-1.5 text-[11px] font-bold text-[#dbe9d9] hover:border-[#c6f879] disabled:opacity-50"
                      >
                        {srv.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        disabled={mcpBusyId === srv.id}
                        onClick={() => deleteMcpServer(srv.id)}
                        className="rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-[11px] font-bold text-rose-200 disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {srv.tools.length > 0 && (
                    <div className="divide-y divide-[#1d291f] rounded-lg border border-[#1f2c21] bg-[#0a0f0b] px-3">
                      {srv.tools.map((t) => (
                        <div
                          key={t.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-mono-label text-[11px] font-bold text-white">
                              {t.toolName}{" "}
                              <span className="text-[10px] font-normal text-[#7c9280]">
                                ({t.qualifiedName})
                              </span>
                            </div>
                            <p className="text-[11px] text-[#8ea592]">{t.description}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <select
                              value={t.risk}
                              onChange={(e) =>
                                patchMcpServer(srv.id, {
                                  toolUpdates: [
                                    { toolName: t.toolName, risk: e.target.value as "read" | "write" },
                                  ],
                                })
                              }
                              className="rounded border border-[#2c3d2f] bg-[#101812] px-2 py-1 text-[10px] text-white"
                            >
                              <option value="write">Write (Approval Gate)</option>
                              <option value="read">Read-Only</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                patchMcpServer(srv.id, {
                                  toolUpdates: [{ toolName: t.toolName, allowed: !t.allowed }],
                                })
                              }
                              className={`rounded border px-2.5 py-1 text-[10px] font-bold ${
                                t.allowed
                                  ? "border-[#c6f879] bg-[#213123] text-[#c6f879]"
                                  : "border-[#2c3d2f] bg-[#101812] text-[#8ea592]"
                              }`}
                            >
                              {t.allowed ? "Allowed" : "Blocked"}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Section 3: Server Tool Execution Permissions Matrix */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">
                Server Tool Execution Permissions
              </h2>
              <p className="mt-1 text-xs text-[#8ea592]">
                Enforced on every assistant &amp; API tool execution via server `ToolPermission` policies. External writes cannot bypass explicit confirmation (`ask` / `deny` only).
              </p>
            </div>
            <span className="font-mono-label rounded bg-[#141f16] px-2.5 py-1 text-[10px] text-[#9eb6a0]">
              {toolPermissions.length} TOOLS
            </span>
          </div>

          <div className="mt-4 max-h-[380px] divide-y divide-[#223025] overflow-y-auto pr-2">
            {toolPermissions.map((tool) => (
              <div
                key={tool.toolName}
                className="flex flex-wrap items-center justify-between gap-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-label text-xs font-bold text-white">
                      {tool.toolName}
                    </span>
                    <span
                      className={`font-mono-label rounded px-1.5 py-0.5 text-[9px] uppercase ${
                        tool.risk === "write" || tool.risk === "destructive"
                          ? "bg-amber-950/50 text-amber-300"
                          : "bg-[#1a281d] text-[#c6f879]"
                      }`}
                    >
                      {tool.risk}
                    </span>
                    {tool.requiredScopes.map((sc) => {
                      const granted = tool.scopeSatisfied ?? grantedSet.has(sc);
                      return (
                        <span
                          key={sc}
                          className={`font-mono-label rounded px-1.5 py-0.5 text-[9px] ${
                            granted
                              ? "bg-[#213123] text-[#c6f879]"
                              : "bg-[#1c1f1c] text-[#92a596]"
                          }`}
                        >
                          {sc.split("/").pop()} {granted ? "✓" : "(needs grant)"}
                        </span>
                      );
                    })}
                  </div>
                  <p className="mt-0.5 text-xs text-[#8ea592]">{tool.description}</p>
                </div>

                <div className="flex items-center gap-1.5">
                  {tool.writeLocked && (
                    <span
                      title="External writes always require approval or denial"
                      className="text-[#8ea592]"
                    >
                      <Lock size={12} />
                    </span>
                  )}
                  {(["allow", "ask", "deny"] as const).map((mode) => {
                    const disabled = tool.writeLocked && mode === "allow";
                    const selected = tool.policy === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        disabled={disabled}
                        onClick={() => updateToolPolicy(tool.toolName, mode)}
                        title={
                          disabled
                            ? "Write tools cannot be set to auto-allow"
                            : `Set policy to ${mode}`
                        }
                        className={`font-mono-label rounded-md border px-2.5 py-1 text-[10px] font-bold uppercase transition ${
                          selected
                            ? mode === "deny"
                              ? "border-rose-500/60 bg-rose-950/40 text-rose-200"
                              : "border-[#c6f879] bg-[#213123] text-[#c6f879]"
                            : "border-[#28382b] bg-[#0c120d] text-[#8ea592] hover:border-[#3e5642]"
                        } disabled:cursor-not-allowed disabled:opacity-35`}
                      >
                        {mode}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
