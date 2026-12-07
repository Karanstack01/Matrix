"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  KeyRound,
  Pencil,
  Power,
  RefreshCw,
  Save,
  Sparkles,
  TestTube2,
  Trash2,
  X,
} from "lucide-react";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { WorkspaceShell } from "@/components/WorkspaceShell";

interface ProviderUsageSummary {
  providerId: string;
  requests: number;
  successCount: number;
  failoverCount: number;
  errorCount: number;
  successRatePct: number;
  avgLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  last24hRequests: number;
  lastUsedAt: string | null;
  lastErrorCode: string | null;
  circuitState: "closed" | "open" | "half_open";
  circuitFailures: number;
}

interface ProviderTestDiagnostics {
  ok: boolean;
  latencyMs?: number;
  errorCode?: string;
  message?: string;
  modelTested?: string;
  keyValid?: boolean;
  inferenceOk?: boolean;
  availableModelsCount?: number;
  keySource?: "saved" | "env_fallback";
  rateLimit?: {
    remainingRequests?: string;
    remainingTokens?: string;
    resetRequests?: string;
  };
  sampleUsage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
  autoUpdatedModel?: string;
}

interface DiscoveredModelOption {
  id: string;
  displayName: string;
  capabilities: string[];
  contextWindow?: number;
}

interface SavedProvider {
  id: string;
  providerId: string;
  displayName: string;
  baseUrl?: string | null;
  defaultModel: string;
  enabled: boolean;
  allowFailover: boolean;
  priority?: number;
  keyHint?: string | null;
  keyStatus?: "saved" | "decrypt_error" | "env_fallback" | "missing";
  lastHealthStatus?: string | null;
  lastHealthMessage?: string | null;
  usageSummary?: ProviderUsageSummary | null;
}

const PROVIDER_DEFAULTS: Record<string, string> = {
  openai: "gpt-4.1-mini",
  gemini: "gemini-2.5-flash",
  anthropic: "claude-sonnet-4-20250514",
  custom_openai: "custom-model",
  groq: "llama-3.3-70b-versatile",
  mistral: "mistral-large-latest",
  deepseek: "deepseek-chat",
};

export default function SettingsPage() {
  const { refreshMetadata } = useWorkspace();
  const [providers, setProviders] = useState<SavedProvider[]>([]);
  const [envProviders, setEnvProviders] = useState<Record<string, boolean>>({});
  const [providerId, setProviderId] = useState("openai");
  const [displayName, setDisplayName] = useState("OpenAI");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [defaultModel, setDefaultModel] = useState("auto");
  const [customModelMode, setCustomModelMode] = useState(false);
  const [allowFailover, setAllowFailover] = useState(true);
  const [priority, setPriority] = useState<number>(10);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone?: "ok" | "error" } | null>(null);
  const [formDiscoveredModels, setFormDiscoveredModels] = useState<DiscoveredModelOption[]>([]);
  const [formDiscoveryMeta, setFormDiscoveryMeta] = useState<{
    source?: string;
    recommendedModelId?: string;
  } | null>(null);
  const [discoveringFormModels, setDiscoveringFormModels] = useState(false);

  // Per-provider inline editing, testing & delete confirm state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editDefaultModel, setEditDefaultModel] = useState("");
  const [editBaseUrl, setEditBaseUrl] = useState("");
  const [editApiKey, setEditApiKey] = useState("");
  const [editPriority, setEditPriority] = useState<number>(10);
  const [editAllowFailover, setEditAllowFailover] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResultsById, setTestResultsById] = useState<Record<string, ProviderTestDiagnostics>>({});
  const [discoveredModelsById, setDiscoveredModelsById] = useState<
    Record<string, DiscoveredModelOption[]>
  >({});
  const [discoveringEditId, setDiscoveringEditId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [language, setLanguage] = useState<"en" | "hinglish">("en");
  const [memoryEnabled, setMemoryEnabled] = useState(true);

  const load = useCallback(async (syncWorkspace = false) => {
    const [pRes, meRes] = await Promise.all([fetch("/api/providers"), fetch("/api/auth/me")]);
    if (pRes.ok) {
      const d = (await pRes.json()) as {
        providers: SavedProvider[];
        environmentConfigured: Record<string, boolean>;
      };
      const list = d.providers ?? [];
      setProviders(list);
      setEnvProviders(d.environmentConfigured ?? {});
      if (list.length > 0) {
        const maxPri = Math.max(...list.map((p) => p.priority ?? 10));
        setPriority(maxPri + 10);
      }
    }
    if (meRes.ok) {
      const d = (await meRes.json()) as {
        user?: { language: "en" | "hinglish"; memoryEnabled: boolean };
      };
      if (d.user) {
        setLanguage(d.user.language);
        setMemoryEnabled(d.user.memoryEnabled);
      }
    }
    if (syncWorkspace) {
      await refreshMetadata().catch(() => undefined);
    }
  }, [refreshMetadata]);

  useEffect(() => {
    load(false).catch(() => undefined);
  }, [load]);

  const discoverFormModels = async (overrideKey?: string) => {
    setDiscoveringFormModels(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/providers/discover-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId,
          apiKey: (overrideKey ?? apiKey).trim() || undefined,
          baseUrl: baseUrl.trim() || undefined,
        }),
      });
      const d = (await res.json()) as {
        ok?: boolean;
        source?: string;
        models?: DiscoveredModelOption[];
        recommendedModelId?: string;
        error?: string;
      };
      if (!res.ok) {
        setStatusMsg({ text: "Failed to check available models for this provider.", tone: "error" });
        return;
      }
      const models = d.models ?? [];
      setFormDiscoveredModels(models);
      setFormDiscoveryMeta({ source: d.source, recommendedModelId: d.recommendedModelId });
      if (d.ok && models.length > 0) {
        setStatusMsg({
          text: `Discovered ${models.length} compatible models via live ${providerId} API. Best match: ${d.recommendedModelId}.`,
          tone: "ok",
        });
      } else {
        setStatusMsg({
          text: d.error
            ? `Live model check fell back to catalog (${d.error}). Paste a valid API key or keep Auto-Select.`
            : "Loaded default catalog models. Paste an API key to query live available models.",
          tone: d.error ? "error" : "ok",
        });
      }
    } finally {
      setDiscoveringFormModels(false);
    }
  };

  const discoverSavedModels = async (p: SavedProvider) => {
    setDiscoveringEditId(p.id);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/providers/discover-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerRecordId: p.id,
          providerId: p.providerId,
          apiKey: editApiKey.trim() || undefined,
          baseUrl: editBaseUrl.trim() || undefined,
        }),
      });
      const d = (await res.json()) as {
        ok?: boolean;
        source?: string;
        models?: DiscoveredModelOption[];
        recommendedModelId?: string;
        error?: string;
      };
      if (!res.ok) {
        setStatusMsg({ text: "Failed to discover models for this provider.", tone: "error" });
        return;
      }
      const models = d.models ?? [];
      setDiscoveredModelsById((prev) => ({ ...prev, [p.id]: models }));
      if (d.recommendedModelId && (!editDefaultModel.trim() || editDefaultModel === "auto")) {
        setEditDefaultModel(d.recommendedModelId);
      }
      setStatusMsg({
        text: d.ok
          ? `Found ${models.length} live models on ${p.displayName}. Recommended: ${d.recommendedModelId}.`
          : `Could not query live models (${d.error || "using catalog fallback"}).`,
        tone: d.ok ? "ok" : "error",
      });
    } finally {
      setDiscoveringEditId(null);
    }
  };

  const saveProvider = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const trimmedModel = defaultModel.trim() || "auto";
    const res = await fetch("/api/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId,
        displayName,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        defaultModel: trimmedModel,
        autoSelectModel: trimmedModel.toLowerCase() === "auto",
        enabled: true,
        allowFailover,
        priority: Number(priority) || 10,
      }),
    });
    const d = (await res.json()) as {
      provider?: {
        defaultModel?: string;
        autoSelectedModel?: boolean;
      };
      error?: { message?: string };
    };
    if (!res.ok) {
      setStatusMsg({ text: d.error?.message || "Failed to save provider.", tone: "error" });
      return;
    }
    setApiKey("");
    setCustomModelMode(false);
    setDefaultModel("auto");
    setFormDiscoveredModels([]);
    setFormDiscoveryMeta(null);
    const selectedModel = d.provider?.defaultModel;
    setStatusMsg({
      text: d.provider?.autoSelectedModel && selectedModel
        ? `Saved & encrypted ${displayName}. Auto-verified best model: "${selectedModel}".`
        : `Saved & encrypted ${displayName} configuration (${selectedModel || trimmedModel}).`,
      tone: "ok",
    });
    await load(true);
  };

  const startEditing = (p: SavedProvider) => {
    setEditingId(p.id);
    setConfirmDeleteId(null);
    setEditDisplayName(p.displayName);
    setEditDefaultModel(p.defaultModel);
    setEditBaseUrl(p.baseUrl ?? "");
    setEditApiKey("");
    setEditPriority(p.priority ?? 10);
    setEditAllowFailover(p.allowFailover);
  };

  const saveEdit = async (id: string) => {
    setBusyId(id);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/providers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: editDisplayName.trim(),
          defaultModel: editDefaultModel.trim(),
          baseUrl: editBaseUrl.trim(),
          priority: Number(editPriority) || 10,
          allowFailover: editAllowFailover,
          ...(editApiKey.trim() ? { apiKey: editApiKey.trim() } : {}),
        }),
      });
      const d = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Failed to update provider.", tone: "error" });
        return;
      }
      setEditingId(null);
      setEditApiKey("");
      setStatusMsg({ text: "Provider settings updated.", tone: "ok" });
      await load(true);
    } finally {
      setBusyId(null);
    }
  };

  const toggleProviderEnabled = async (p: SavedProvider) => {
    setBusyId(p.id);
    setStatusMsg(null);
    try {
      const nextEnabled = !p.enabled;
      const res = await fetch(`/api/providers/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const d = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Failed to toggle provider.", tone: "error" });
        return;
      }
      setStatusMsg({
        text: `${p.displayName} ${nextEnabled ? "enabled for active routing & failover" : "disabled (key kept safely encrypted)"}.`,
        tone: "ok",
      });
      await load(true);
    } finally {
      setBusyId(null);
    }
  };

  const movePriority = async (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= providers.length) return;
    const current = providers[idx]!;
    const neighbor = providers[targetIdx]!;
    const curPri = current.priority ?? (idx + 1) * 10;
    const neiPri = neighbor.priority ?? (targetIdx + 1) * 10;
    const newCurPri = curPri === neiPri ? (direction < 0 ? Math.max(1, curPri - 1) : curPri + 1) : neiPri;
    const newNeiPri = curPri === neiPri ? curPri : curPri;

    setBusyId(current.id);
    try {
      await Promise.all([
        fetch(`/api/providers/${current.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority: newCurPri }),
        }),
        fetch(`/api/providers/${neighbor.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority: newNeiPri }),
        }),
      ]);
      await load(true);
    } finally {
      setBusyId(null);
    }
  };

  const deleteProvider = async (id: string, name: string) => {
    setBusyId(id);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
      const d = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Failed to delete provider.", tone: "error" });
        return;
      }
      setConfirmDeleteId(null);
      if (editingId === id) setEditingId(null);
      setStatusMsg({ text: `Deleted ${name} and its encrypted credentials.`, tone: "ok" });
      await load(true);
    } finally {
      setBusyId(null);
    }
  };

  const testProvider = async (id: string) => {
    setTestingId(id);
    setStatusMsg({ text: "Testing API key, live available models & quota usage...", tone: "ok" });
    try {
      const res = await fetch(`/api/providers/${id}/test`, { method: "POST" });
      const d = (await res.json()) as {
        health?: ProviderTestDiagnostics;
        usage?: ProviderUsageSummary | null;
        discoveredModels?: DiscoveredModelOption[];
        recommendedModelId?: string;
        discoverySource?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setStatusMsg({ text: d.error?.message || "Test failed.", tone: "error" });
      } else {
        if (d.health) {
          setTestResultsById((prev) => ({ ...prev, [id]: d.health! }));
        }
        if (d.discoveredModels && d.discoveredModels.length > 0) {
          setDiscoveredModelsById((prev) => ({ ...prev, [id]: d.discoveredModels! }));
        }
        if (d.health?.autoUpdatedModel && editingId === id) {
          setEditDefaultModel(d.health.autoUpdatedModel);
        }
        setStatusMsg({
          text: d.health?.ok
            ? d.health.autoUpdatedModel
              ? `Auto-switched to working model "${d.health.autoUpdatedModel}" and verified connection (${d.health.latencyMs}ms).`
              : `Connection & inference verified on ${d.health.modelTested || "model"} (${d.health.latencyMs}ms).`
            : `Connection test failed: ${d.health?.message}`,
          tone: d.health?.ok ? "ok" : "error",
        });
        await load(true);
      }
    } finally {
      setTestingId(null);
    }
  };

  const saveAccountPrefs = async () => {
    await fetch("/api/settings/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, memoryEnabled }),
    });
    setStatusMsg({ text: "Account preferences updated.", tone: "ok" });
  };

  const activeFailoverOrder = providers.filter(
    (p) => p.enabled && p.keyStatus !== "missing" && p.keyStatus !== "decrypt_error",
  );

  return (
    <WorkspaceShell
      title="Settings & Provider Gateway"
      subtitle="Configure encrypted BYOK provider keys, priority & failover order, enable/disable keys, and manage data controls"
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        {statusMsg && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs ${
              statusMsg.tone === "error"
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-[#354b38] bg-[#131d15] text-[#c6f879]"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <form
          onSubmit={saveProvider}
          autoComplete="off"
          className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6"
        >
          <div className="flex items-center gap-2 text-base font-bold">
            <KeyRound size={17} className="text-[#c6f879]" /> Add or Update AI Model Provider
          </div>
          <p className="text-xs text-[#8ea592]">
            Keys are encrypted with AES-256-GCM server-side and never returned to browser responses. Enabled providers automatically cascade in failover order when a primary provider errors or hits rate limits.
          </p>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs">
              <span className="text-[#8ea592]">Provider</span>
              <select
                value={providerId}
                onChange={(e) => {
                  const p = e.target.value;
                  setProviderId(p);
                  setDisplayName(
                    p === "openai"
                      ? "OpenAI"
                      : p === "gemini"
                        ? "Gemini"
                        : p === "anthropic"
                          ? "Anthropic"
                          : p === "custom_openai"
                            ? "Custom OpenAI"
                            : p.toUpperCase(),
                  );
                  setDefaultModel("auto");
                  setCustomModelMode(false);
                  setFormDiscoveredModels([]);
                  setFormDiscoveryMeta(null);
                  setBaseUrl("");
                }}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              >
                <option value="openai">OpenAI</option>
                <option value="gemini">Google Gemini</option>
                <option value="anthropic">Anthropic Claude</option>
                <option value="custom_openai">Custom OpenAI-Compatible</option>
                <option value="groq">Groq</option>
                <option value="mistral">Mistral</option>
                <option value="deepseek">DeepSeek</option>
              </select>
            </label>

            <label className="text-xs">
              <span className="text-[#8ea592]">
                Model Selection{" "}
                {formDiscoveryMeta?.source === "live_api" && formDiscoveredModels.length > 0
                  ? `(${formDiscoveredModels.length} live)`
                  : ""}
              </span>
              {!customModelMode ? (
                <select
                  value={defaultModel}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "__custom__") {
                      setCustomModelMode(true);
                      setDefaultModel(PROVIDER_DEFAULTS[providerId] || "");
                    } else {
                      setDefaultModel(val);
                    }
                  }}
                  className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
                >
                  <option value="auto">Auto-Select Best Working Model (Recommended)</option>
                  {formDiscoveredModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id === formDiscoveryMeta?.recommendedModelId
                        ? `★ ${m.displayName || m.id} (Best Live Match)`
                        : m.displayName && m.displayName !== m.id
                          ? `${m.displayName} (${m.id})`
                          : m.id}
                    </option>
                  ))}
                  {PROVIDER_DEFAULTS[providerId] &&
                    !formDiscoveredModels.some((m) => m.id === PROVIDER_DEFAULTS[providerId]) && (
                      <option value={PROVIDER_DEFAULTS[providerId]}>
                        Default: {PROVIDER_DEFAULTS[providerId]}
                      </option>
                    )}
                  <option value="__custom__">Enter Custom Model ID...</option>
                </select>
              ) : (
                <div className="mt-1 flex gap-1.5">
                  <input
                    required
                    value={defaultModel}
                    onChange={(e) => setDefaultModel(e.target.value)}
                    placeholder={PROVIDER_DEFAULTS[providerId] || "Enter model ID..."}
                    className="h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCustomModelMode(false);
                      setDefaultModel("auto");
                    }}
                    className="h-10 shrink-0 rounded-lg border border-[#2c3d2f] px-2.5 text-[11px] text-[#8ea592] hover:text-white"
                    title="Switch back to Auto-Select"
                  >
                    Auto
                  </button>
                </div>
              )}
            </label>

            <label className="text-xs">
              <span className="text-[#8ea592]">API Key (masked)</span>
              <input
                type="password"
                autoComplete="new-password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste provider API key..."
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <label className="text-xs">
              <span className="text-[#8ea592]">Failover Priority (1 = primary)</span>
              <input
                type="number"
                min={1}
                max={999}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) || 10)}
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <label className="text-xs sm:col-span-2 lg:col-span-3">
              <span className="text-[#8ea592]">Optional Base URL (required for custom OpenAI-compatible)</span>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="Leave blank for official API endpoint"
                className="mt-1 h-10 w-full rounded-lg border border-[#2c3d2f] bg-[#0a0f0b] px-3 text-white"
              />
            </label>

            <label className="flex items-center gap-2 pt-5 text-xs text-[#cad8ca]">
              <input
                type="checkbox"
                checked={allowFailover}
                onChange={(e) => setAllowFailover(e.target.checked)}
              />
              Allow capability-safe failover
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#c6f879] px-4 py-2 text-xs font-extrabold text-[#0b140a]">
              <Save size={14} /> Save Provider Encrypted
            </button>
            <button
              type="button"
              disabled={discoveringFormModels}
              onClick={() => discoverFormModels()}
              className="inline-flex items-center gap-2 rounded-lg border border-[#324635] bg-[#0b120d] px-4 py-2 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879] hover:text-[#c6f879] disabled:opacity-50"
            >
              {discoveringFormModels ? (
                <RefreshCw size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              Check Available Models
            </button>
          </div>
        </form>

        <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">Configured Workspace Providers</h2>
              <p className="mt-0.5 text-xs text-[#8ea592]">
                {activeFailoverOrder.length > 0
                  ? `Active fallback chain (${activeFailoverOrder.length}): ${activeFailoverOrder
                      .map((p) => `${p.displayName} (${p.defaultModel})`)
                      .join(" -> ")}`
                  : "No active keys enabled right now."}
              </p>
            </div>
          </div>

          <div className="mt-4 max-h-[420px] divide-y divide-[#223025] overflow-y-auto pr-1">
            {providers.length === 0 ? (
              <p className="py-4 text-xs text-[#7c9280]">
                No database-stored provider keys yet. Env status:{" "}
                {Object.entries(envProviders)
                  .filter(([, v]) => v)
                  .map(([k]) => k)
                  .join(", ") || "none configured"}
              </p>
            ) : (
              providers.map((p, idx) => {
                const isEditing = editingId === p.id;
                const isConfirmingDelete = confirmDeleteId === p.id;
                const isHealthy = p.lastHealthStatus === "ok";
                const keyUnusable =
                  p.keyStatus === "missing" || p.keyStatus === "decrypt_error";

                return (
                  <div
                    key={p.id}
                    className={`py-4 transition ${!p.enabled ? "opacity-70" : ""}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-label rounded bg-[#1b271d] px-1.5 py-0.5 text-[10px] text-[#9eb6a0]">
                            #{idx + 1} · P{p.priority ?? 10}
                          </span>
                          <strong className="text-sm text-white">{p.displayName}</strong>
                          <span className="font-mono-label text-[10px] text-[#c6f879]">
                            {p.defaultModel}
                          </span>
                          {p.keyHint && (
                            <span className="font-mono-label rounded bg-[#1b271d] px-2 py-0.5 text-[10px] text-[#9eb6a0]">
                              {p.keyHint}
                            </span>
                          )}
                          <span
                            className={`font-mono-label rounded px-2 py-0.5 text-[10px] ${
                              !p.enabled
                                ? "bg-[#1a241b] text-[#92a596]"
                                : keyUnusable
                                  ? "bg-amber-950 text-amber-300"
                                  : isHealthy
                                    ? "bg-[#213123] text-[#c6f879]"
                                    : p.lastHealthStatus
                                      ? "bg-rose-950 text-rose-300"
                                      : "bg-[#213123] text-[#c6f879]"
                            }`}
                          >
                            {!p.enabled
                              ? "DISABLED"
                              : p.keyStatus === "decrypt_error"
                                ? "RE-ENTER KEY"
                                : p.keyStatus === "missing"
                                  ? "NO KEY"
                                  : isHealthy
                                    ? "VERIFIED"
                                    : p.lastHealthStatus
                                      ? "FAILING"
                                      : "ENABLED"}
                          </span>
                          {!p.allowFailover && (
                            <span className="font-mono-label rounded bg-[#1b271d] px-2 py-0.5 text-[10px] text-[#8ea592]">
                              NO FAILOVER
                            </span>
                          )}
                        </div>

                        {p.keyStatus === "decrypt_error" && (
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-amber-300">
                            <AlertTriangle size={12} /> Server encryption key changed; click Edit to re-enter your API key.
                          </div>
                        )}
                        {p.keyStatus === "missing" && (
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-amber-300">
                            <AlertTriangle size={12} /> No API key attached to this provider. Click Edit to add one or Delete.
                          </div>
                        )}
                        {p.lastHealthMessage && p.keyStatus !== "decrypt_error" && (
                          <div
                            className={`mt-1 flex items-center gap-1.5 text-xs ${
                              isHealthy ? "text-[#8ea592]" : "text-rose-300"
                            }`}
                          >
                            {isHealthy ? (
                              <CheckCircle2 size={12} className="shrink-0 text-[#c6f879]" />
                            ) : (
                              <AlertTriangle size={12} className="shrink-0 text-rose-300" />
                            )}
                            <span className="break-words">{p.lastHealthMessage}</span>
                          </div>
                        )}

                        {p.usageSummary && (
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#9eb6a0]">
                            <span className="font-mono-label rounded border border-[#223025] bg-[#101812] px-2 py-0.5">
                              Calls: {p.usageSummary.requests} (24h: {p.usageSummary.last24hRequests})
                            </span>
                            <span className="font-mono-label rounded border border-[#223025] bg-[#101812] px-2 py-0.5 text-[#c6f879]">
                              Success: {p.usageSummary.successRatePct}%
                            </span>
                            <span className="font-mono-label rounded border border-[#223025] bg-[#101812] px-2 py-0.5">
                              Tokens: {(p.usageSummary.inputTokens + p.usageSummary.outputTokens).toLocaleString()}
                            </span>
                            {p.usageSummary.avgLatencyMs > 0 && (
                              <span className="font-mono-label rounded border border-[#223025] bg-[#101812] px-2 py-0.5">
                                Avg: {p.usageSummary.avgLatencyMs}ms
                              </span>
                            )}
                            <span className="font-mono-label rounded border border-[#223025] bg-[#101812] px-2 py-0.5">
                              Cost: ${p.usageSummary.estimatedCostUsd.toFixed(4)}
                            </span>
                            <span
                              className={`font-mono-label rounded border px-2 py-0.5 ${
                                p.usageSummary.circuitState === "open"
                                  ? "border-amber-500/40 bg-amber-950/30 text-amber-300"
                                  : "border-[#223025] bg-[#101812] text-[#8ea592]"
                              }`}
                            >
                              Circuit: {p.usageSummary.circuitState}
                            </span>
                          </div>
                        )}

                        {testResultsById[p.id] && (
                          <div className="mt-2 rounded-lg border border-[#2c3d2f] bg-[#101812] p-2.5 text-[11px]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-label font-bold text-[#c6f879]">
                                DIAGNOSTICS
                              </span>
                              <span>
                                Key: {testResultsById[p.id]!.keyValid ? "Valid ✓" : "Invalid ✗"}
                              </span>
                              <span>·</span>
                              <span>
                                Inference: {testResultsById[p.id]!.inferenceOk ? "Passed ✓" : "Failed ✗"}
                              </span>
                              {testResultsById[p.id]!.latencyMs !== undefined && (
                                <>
                                  <span>·</span>
                                  <span>{testResultsById[p.id]!.latencyMs}ms</span>
                                </>
                              )}
                              {testResultsById[p.id]!.availableModelsCount !== undefined && (
                                <>
                                  <span>·</span>
                                  <span>{testResultsById[p.id]!.availableModelsCount} models accessible</span>
                                </>
                              )}
                              {testResultsById[p.id]!.autoUpdatedModel && (
                                <>
                                  <span>·</span>
                                  <span className="text-[#c6f879]">
                                    Auto-switched to {testResultsById[p.id]!.autoUpdatedModel}
                                  </span>
                                </>
                              )}
                              {testResultsById[p.id]!.rateLimit?.remainingRequests && (
                                <>
                                  <span>·</span>
                                  <span>
                                    Quota left: {testResultsById[p.id]!.rateLimit?.remainingRequests} reqs
                                    {testResultsById[p.id]!.rateLimit?.remainingTokens
                                      ? ` / ${testResultsById[p.id]!.rateLimit?.remainingTokens} tok`
                                      : ""}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {providers.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0 || busyId === p.id}
                              onClick={() => movePriority(idx, -1)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#324635] text-[#dbe9d9] hover:border-[#c6f879] disabled:opacity-40"
                              title="Move higher in fallback order"
                              aria-label="Move up"
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === providers.length - 1 || busyId === p.id}
                              onClick={() => movePriority(idx, 1)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#324635] text-[#dbe9d9] hover:border-[#c6f879] disabled:opacity-40"
                              title="Move lower in fallback order"
                              aria-label="Move down"
                            >
                              <ArrowDown size={12} />
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => toggleProviderEnabled(p)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-bold transition ${
                            p.enabled
                              ? "border-[#324635] text-[#dbe9d9] hover:border-amber-400/60 hover:text-amber-300"
                              : "border-[#c6f879]/60 bg-[#1e3121] text-[#c6f879]"
                          }`}
                          title={p.enabled ? "Disable key without deleting" : "Enable key"}
                        >
                          <Power size={12} /> {p.enabled ? "Disable" : "Enable"}
                        </button>

                        <button
                          type="button"
                          onClick={() => (isEditing ? setEditingId(null) : startEditing(p))}
                          className="inline-flex items-center gap-1 rounded-md border border-[#324635] px-2.5 py-1.5 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879] hover:text-[#c6f879]"
                        >
                          <Pencil size={12} /> {isEditing ? "Close" : "Edit"}
                        </button>

                        <button
                          type="button"
                          disabled={testingId === p.id || keyUnusable}
                          onClick={() => testProvider(p.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#324635] px-2.5 py-1.5 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879] hover:text-[#c6f879] disabled:opacity-50"
                        >
                          {testingId === p.id ? (
                            <RefreshCw size={12} className="animate-spin" />
                          ) : (
                            <TestTube2 size={12} />
                          )}
                          Test
                        </button>

                        {isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => deleteProvider(p.id, p.displayName)}
                              className="rounded-md border border-rose-500/50 bg-rose-950/50 px-2.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-950"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-md border border-[#324635] px-2 py-1.5 text-xs text-[#9eb6a0]"
                              aria-label="Cancel delete"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(p.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 px-2.5 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-950/30"
                            title="Delete provider configuration and encrypted key"
                          >
                            <Trash2 size={12} /> Delete
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="mt-3 rounded-lg border border-[#2c3d2f] bg-[#0b110d] p-4">
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <label className="text-xs">
                            <span className="text-[#8ea592]">Display Name</span>
                            <input
                              value={editDisplayName}
                              onChange={(e) => setEditDisplayName(e.target.value)}
                              className="mt-1 h-9 w-full rounded-md border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                            />
                          </label>
                          <div className="text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#8ea592]">Default Model ID</span>
                              <button
                                type="button"
                                disabled={discoveringEditId === p.id}
                                onClick={() => discoverSavedModels(p)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#c6f879] hover:underline disabled:opacity-50"
                              >
                                {discoveringEditId === p.id ? (
                                  <RefreshCw size={11} className="animate-spin" />
                                ) : (
                                  <Sparkles size={11} />
                                )}
                                Check Live Models
                              </button>
                            </div>
                            {discoveredModelsById[p.id]?.length ? (
                              <div className="mt-1 space-y-1.5">
                                <select
                                  value={
                                    discoveredModelsById[p.id]!.some((m) => m.id === editDefaultModel)
                                      ? editDefaultModel
                                      : "__custom__"
                                  }
                                  onChange={(e) => {
                                    if (e.target.value !== "__custom__") {
                                      setEditDefaultModel(e.target.value);
                                    }
                                  }}
                                  className="h-9 w-full rounded-md border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                                >
                                  {discoveredModelsById[p.id]!.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.displayName && m.displayName !== m.id
                                        ? `${m.displayName} (${m.id})`
                                        : m.id}
                                    </option>
                                  ))}
                                  <option value="__custom__">Custom: {editDefaultModel}</option>
                                </select>
                                <input
                                  value={editDefaultModel}
                                  onChange={(e) => setEditDefaultModel(e.target.value)}
                                  className="h-8 w-full rounded-md border border-[#223025] bg-[#0a0f0b] px-2.5 text-[11px] text-[#cde1cc]"
                                  placeholder="Or type custom model ID..."
                                />
                              </div>
                            ) : (
                              <input
                                value={editDefaultModel}
                                onChange={(e) => setEditDefaultModel(e.target.value)}
                                className="mt-1 h-9 w-full rounded-md border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                              />
                            )}
                          </div>
                          <label className="text-xs">
                            <span className="text-[#8ea592]">New API Key (leave blank to keep existing)</span>
                            <input
                              type="password"
                              autoComplete="new-password"
                              value={editApiKey}
                              onChange={(e) => setEditApiKey(e.target.value)}
                              placeholder={p.keyHint || "Paste new API key..."}
                              className="mt-1 h-9 w-full rounded-md border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                            />
                          </label>
                          <label className="text-xs">
                            <span className="text-[#8ea592]">Priority (lower runs first)</span>
                            <input
                              type="number"
                              min={1}
                              max={999}
                              value={editPriority}
                              onChange={(e) => setEditPriority(Number(e.target.value) || 10)}
                              className="mt-1 h-9 w-full rounded-md border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                            />
                          </label>
                          <label className="text-xs sm:col-span-2 lg:col-span-3">
                            <span className="text-[#8ea592]">Optional Base URL</span>
                            <input
                              value={editBaseUrl}
                              onChange={(e) => setEditBaseUrl(e.target.value)}
                              placeholder="https://api.openai.com/v1"
                              className="mt-1 h-9 w-full rounded-md border border-[#2c3d2f] bg-[#0a0f0b] px-2.5 text-white"
                            />
                          </label>
                          <label className="flex items-center gap-2 pt-5 text-xs text-[#cad8ca]">
                            <input
                              type="checkbox"
                              checked={editAllowFailover}
                              onChange={(e) => setEditAllowFailover(e.target.checked)}
                            />
                            Allow failover
                          </label>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => saveEdit(p.id)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#c6f879] px-3 py-1.5 text-xs font-extrabold text-[#0b140a]"
                          >
                            <Save size={12} /> Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-md border border-[#324635] px-3 py-1.5 text-xs font-bold text-[#dbe9d9]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-[#8ea592]">Preferred Language:</span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as "en" | "hinglish")}
                className="rounded border border-[#2c3d2f] bg-[#0a0f0b] px-2 py-1 text-white"
              >
                <option value="en">English</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={memoryEnabled}
                onChange={(e) => setMemoryEnabled(e.target.checked)}
              />
              Enable MATRIX persistent memory
            </label>
            <button onClick={saveAccountPrefs} className="rounded-md bg-[#233425] px-3 py-1.5 font-bold text-[#c6f879]">
              Update Preferences
            </button>
          </div>
          <a
            href="/api/settings/account"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#324635] px-3 py-1.5 text-xs font-bold text-[#dbe9d9] hover:border-[#c6f879]"
          >
            <Download size={13} /> Export My Data (JSON)
          </a>
        </div>
      </div>
    </WorkspaceShell>
  );
}
