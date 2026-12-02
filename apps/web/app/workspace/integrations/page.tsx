"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Navigation,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
} from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { useWorkspace } from "@/components/WorkspaceProvider";

interface IntegrationItem {
  id: string;
  provider: string;
  accountEmail?: string | null;
  scopes: string;
  status: string;
  lastSyncedAt?: string | null;
}

interface ScopeCatalogItem {
  scope: string;
  id: string;
  label: string;
  service: "identity" | "gmail" | "calendar" | "drive";
  accessLevel: "read" | "draft" | "write";
  description: string;
  recommendedBaseline: boolean;
}

interface ToolPermissionItem {
  toolName: string;
  description: string;
  risk: "read" | "draft" | "write" | "destructive";
  requiredScopes: string[];
  policy: "allow" | "ask" | "deny";
  writeLocked: boolean;
}

interface ConnectorsStatus {
  googleOAuthClient: {
    configured: boolean;
    source: string;
    clientIdHint: string | null;
    redirectUri: string;
  };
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

export default function IntegrationsPage() {
  const {
    locationPermission,
    requestLocationPermission,
    revokeLocationPermission,
  } = useWorkspace();

  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [connectors, setConnectors] = useState<ConnectorsStatus | null>(null);
  const [scopeCatalog, setScopeCatalog] = useState<ScopeCatalogItem[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [toolPermissions, setToolPermissions] = useState<ToolPermissionItem[]>([]);

  const [message, setMessage] = useState<{ text: string; tone?: "ok" | "error" } | null>(null);
  const [verifyingGoogle, setVerifyingGoogle] = useState(false);
  const [showOAuthSetup, setShowOAuthSetup] = useState(false);

  // Encrypted workspace credential forms
  const [googleClientId, setGoogleClientId] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [googleRedirectUri, setGoogleRedirectUri] = useState(
    "http://localhost:3000/api/integrations/google/callback",
  );

  const [searchProvider, setSearchProvider] = useState<"tavily" | "serper" | "brave">("tavily");
  const [searchApiKey, setSearchApiKey] = useState("");
  const [searchBaseUrl, setSearchBaseUrl] = useState("");

  const [mapsProvider, setMapsProvider] = useState<"nominatim" | "google" | "mapbox">("nominatim");
  const [mapsApiKey, setMapsApiKey] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/integrations");
    if (!res.ok) return;
    const d = (await res.json()) as {
      integrations: IntegrationItem[];
      connectors: ConnectorsStatus;
      googleScopeCatalog: ScopeCatalogItem[];
      toolPermissions: ToolPermissionItem[];
    };

    const nextIntegrations = d.integrations ?? [];
    setIntegrations(nextIntegrations);
    setConnectors(d.connectors ?? null);
    setScopeCatalog(d.googleScopeCatalog ?? []);
    setToolPermissions(d.toolPermissions ?? []);

    if (d.connectors) {
      setGoogleRedirectUri(d.connectors.googleOAuthClient.redirectUri);
      setSearchProvider(d.connectors.webSearch.provider);
      setSearchBaseUrl(d.connectors.webSearch.baseUrl ?? "");
      setMapsProvider(d.connectors.maps.provider);
      if (!d.connectors.googleOAuthClient.configured) {
        setShowOAuthSetup(true);
      }
    }

    const googleRec = nextIntegrations.find((i) => i.provider === "google");
    const granted = googleRec?.scopes
      ? googleRec.scopes.split(/\s+/).filter(Boolean)
      : [];
    setSelectedScopes((prev) => {
      if (prev.length > 0) return prev;
      if (granted.length > 0) return granted;
      return (d.googleScopeCatalog ?? [])
        .filter((s) => s.recommendedBaseline)
        .map((s) => s.scope);
    });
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

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const connectGoogle = async () => {
    setMessage(null);
    const res = await fetch("/api/integrations/google/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scopes: selectedScopes,
        includeGrantedScopes: true,
      }),
    });
    const d = (await res.json()) as {
      authUrl?: string;
      error?: { message?: string };
    };
    if (!res.ok || !d.authUrl) {
      setShowOAuthSetup(true);
      setMessage({
        text: d.error?.message || "Google OAuth is not configured yet.",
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

  const disconnectGoogle = async () => {
    await fetch("/api/integrations/google/disconnect", { method: "POST" });
    setMessage({
      text: "Google OAuth token revoked with Google and wiped locally.",
      tone: "ok",
    });
    await load();
  };

  const saveGoogleClientCreds = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/integrations/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service: "google_oauth_app",
        clientId: googleClientId || undefined,
        clientSecret: googleClientSecret || undefined,
        redirectUri: googleRedirectUri || undefined,
      }),
    });
    const d = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setMessage({
        text: d.error?.message || "Failed to save Google OAuth Client credentials.",
        tone: "error",
      });
      return;
    }
    setGoogleClientId("");
    setGoogleClientSecret("");
    setMessage({
      text: "Encrypted Google OAuth Client credentials saved server-side. Click Connect Google OAuth to grant consent.",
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

  const clearConnector = async (service: "google_oauth_app" | "web_search" | "maps") => {
    await fetch("/api/integrations/config", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service }),
    });
    setMessage({ text: `Cleared workspace override for ${service}.`, tone: "ok" });
    await load();
  };

  const toggleConnector = async (service: "web_search" | "maps", enabled: boolean) => {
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

        {/* Section 1: Google OAuth Permissions & Credentials */}
        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#334737] bg-[#172319] text-[#c6f879]">
                <Mail size={20} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-white">
                    Google Account &amp; OAuth 2.0 Scopes
                  </h2>
                  <span
                    className={`font-mono-label rounded px-2 py-0.5 text-[10px] ${
                      googleRecord?.status === "connected"
                        ? "bg-[#213123] text-[#c6f879]"
                        : "bg-[#1a241b] text-[#92a596]"
                    }`}
                  >
                    {googleRecord?.status === "connected" ? "CONNECTED" : "DISCONNECTED"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8ea592]">
                  PKCE S256 + signed HMAC state + AES-256-GCM encrypted refresh tokens. Select exact least-privilege scopes before requesting Google consent.
                </p>
                <div className="font-mono-label mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[#9eb6a0]">
                  <span>
                    OAuth App:{" "}
                    {connectors?.googleOAuthClient.configured
                      ? `READY (${connectors.googleOAuthClient.source.toUpperCase()} · ${connectors.googleOAuthClient.clientIdHint || "configured"})`
                      : "UNCONFIGURED"}
                  </span>
                  {googleRecord?.accountEmail && (
                    <span>Account: {googleRecord.accountEmail}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowOAuthSetup((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#dce8da] hover:border-[#c6f879]/70 active:scale-95"
              >
                <KeyRound size={13} className="text-[#c6f879]" />
                OAuth App Keys
                <ChevronDown
                  size={13}
                  className={`transition-transform duration-150 ${showOAuthSetup ? "rotate-180" : ""}`}
                />
              </button>

              {googleRecord?.status === "connected" && (
                <button
                  type="button"
                  onClick={verifyGoogleLive}
                  disabled={verifyingGoogle}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#dce8da] hover:border-[#c6f879]/70 active:scale-95 disabled:opacity-60"
                >
                  <RefreshCw size={13} className={verifyingGoogle ? "animate-spin" : ""} />
                  Verify Live Scopes
                </button>
              )}

              <button
                type="button"
                onClick={connectGoogle}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a] transition hover:brightness-105 active:scale-95"
              >
                <PlugZap size={14} />
                {googleRecord?.status === "connected"
                  ? "Update Granted Permissions"
                  : "Connect Google OAuth"}
              </button>

              {googleRecord?.status === "connected" && (
                <button
                  type="button"
                  onClick={disconnectGoogle}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-950/30 active:scale-95"
                >
                  <Unplug size={13} /> Revoke
                </button>
              )}
            </div>
          </div>

          {/* Expandable Encrypted Google Cloud OAuth App Config */}
          {showOAuthSetup && (
            <form
              onSubmit={saveGoogleClientCreds}
              className="mt-5 space-y-3 rounded-xl border border-[#2a3b2c] bg-[#0c120d] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-white">
                  Google Cloud OAuth 2.0 Client Configuration (AES-256-GCM Encrypted)
                </div>
                {connectors?.googleOAuthClient.source === "workspace" && (
                  <button
                    type="button"
                    onClick={() => clearConnector("google_oauth_app")}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-300 hover:underline"
                  >
                    <Trash2 size={11} /> Clear Saved Credentials
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[#8ea592]">
                Enable <strong>Gmail API</strong>, <strong>Google Calendar API</strong>, and optionally{" "}
                <strong>Google Drive API</strong> in Google Cloud Console. Authorize exact redirect URI:{" "}
                <code className="rounded bg-[#141f16] px-1.5 py-0.5 text-[10px] text-[#c6f879]">
                  {connectors?.googleOAuthClient.redirectUri || googleRedirectUri}
                </code>
              </p>

              <div className="grid gap-3 md:grid-cols-3">
                <label className="text-xs">
                  <span className="text-[#8ea592]">Google Client ID</span>
                  <input
                    value={googleClientId}
                    onChange={(e) => setGoogleClientId(e.target.value)}
                    placeholder={connectors?.googleOAuthClient.clientIdHint || "xxxx.apps.googleusercontent.com"}
                    className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#090e0a] px-3 text-xs text-white"
                  />
                </label>

                <label className="text-xs">
                  <span className="text-[#8ea592]">Google Client Secret</span>
                  <input
                    type="password"
                    value={googleClientSecret}
                    onChange={(e) => setGoogleClientSecret(e.target.value)}
                    placeholder="GOCSPX-..."
                    className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#090e0a] px-3 text-xs text-white"
                  />
                </label>

                <label className="text-xs">
                  <span className="text-[#8ea592]">Authorized Redirect URI</span>
                  <input
                    value={googleRedirectUri}
                    onChange={(e) => setGoogleRedirectUri(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-[#2c3d2f] bg-[#090e0a] px-3 text-xs text-white"
                  />
                </label>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3.5 py-1.5 text-xs font-bold text-[#c6f879] hover:border-[#c6f879]"
              >
                <ShieldCheck size={13} /> Save Encrypted OAuth Client
              </button>
            </form>
          )}

          {/* Granular Google Scope Selector */}
          <div className="mt-5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono-label text-[10px] tracking-widest text-[#839a87] uppercase">
                Requested &amp; Granted Google API Permissions (Least Privilege)
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedScopes(
                      scopeCatalog
                        .filter((s) => s.recommendedBaseline)
                        .map((s) => s.scope),
                    )
                  }
                  className="font-mono-label rounded border border-[#2d4030] bg-[#141f16] px-2 py-1 text-[10px] font-bold text-[#9eb6a0] hover:border-[#c6f879]"
                >
                  Read-Only Baseline
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedScopes(scopeCatalog.map((s) => s.scope))}
                  className="font-mono-label rounded border border-[#2d4030] bg-[#141f16] px-2 py-1 text-[10px] font-bold text-[#c6f879] hover:border-[#c6f879]"
                >
                  Enable Full Gmail + Calendar + Drive
                </button>
              </div>
            </div>
            <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {scopeCatalog.map((item) => {
                const checked = selectedScopes.includes(item.scope);
                const isGranted = grantedSet.has(item.scope);
                return (
                  <label
                    key={item.scope}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                      checked
                        ? "border-[#c6f879]/60 bg-[#152117]"
                        : "border-[#253328] bg-[#0c120d] hover:border-[#354b38]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(item.scope)}
                      className="mt-0.5 accent-[#c6f879]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-white">{item.label}</span>
                        <span
                          className={`font-mono-label rounded px-1.5 py-0.5 text-[9px] uppercase ${
                            item.accessLevel === "write"
                              ? "bg-amber-950/50 text-amber-300"
                              : "bg-[#1a281d] text-[#9eb6a0]"
                          }`}
                        >
                          {item.accessLevel}
                        </span>
                        {isGranted && (
                          <span className="font-mono-label inline-flex items-center gap-0.5 rounded bg-[#213123] px-1.5 py-0.5 text-[9px] text-[#c6f879]">
                            <CheckCircle2 size={9} /> GRANTED
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#8ea592]">
                        {item.description}
                      </p>
                      <div className="font-mono-label mt-1 truncate text-[9px] text-[#6d8272]">
                        {item.scope}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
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
                      const granted = grantedSet.has(sc);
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
