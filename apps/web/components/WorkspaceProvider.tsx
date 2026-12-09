"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

export interface CachedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  language: "en" | "hinglish";
  memoryEnabled: boolean;
  retentionDays?: number;
  timezone?: string | null;
  quietHoursJson?: string | null;
  createdAt?: string;
}

export interface CachedTenant {
  id: string;
  name: string;
  slug?: string;
  plan: string;
}

export interface CachedAgent {
  id: string;
  name: string;
  description: string;
}

export interface CachedModel {
  id: string;
  providerId: string;
  displayName: string;
  capabilities: string[];
  configured: boolean;
  simulated?: boolean;
}

export interface CachedProject {
  id: string;
  name: string;
}

export interface CachedConversation {
  id: string;
  title: string;
  activeAgent: string;
  projectId?: string | null;
  updatedAt: string;
  _count?: { messages: number };
}

export type ThemeMode = "dark" | "light";

export interface LocationPermissionState {
  status: "unknown" | "granted" | "prompt" | "denied" | "unsupported";
  permitted: boolean;
  lat?: number;
  lon?: number;
  error?: string;
}

interface WorkspaceContextValue {
  user: CachedUser | null;
  tenant: CachedTenant | null;
  authChecked: boolean;
  agents: CachedAgent[];
  models: CachedModel[];
  projects: CachedProject[];
  conversations: CachedConversation[];
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  locationPermission: LocationPermissionState;
  requestLocationPermission: () => Promise<boolean>;
  revokeLocationPermission: () => void;
  refreshAccount: () => Promise<void>;
  refreshMetadata: (searchTerm?: string) => Promise<void>;
  setConversations: React.Dispatch<React.SetStateAction<CachedConversation[]>>;
  logout: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<CachedUser | null>(null);
  const [tenant, setTenant] = useState<CachedTenant | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [agents, setAgents] = useState<CachedAgent[]>([]);
  const [models, setModels] = useState<CachedModel[]>([]);
  const [projects, setProjects] = useState<CachedProject[]>([]);
  const [conversations, setConversations] = useState<CachedConversation[]>([]);

  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(false);
  const [locationPermission, setLocationPermission] = useState<LocationPermissionState>({
    status: "unknown",
    permitted: false,
  });

  // Hydrate persisted theme, sidebar collapse & inspect browser geolocation permission state (read-only)
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("matrix-theme");
      if (savedTheme === "light" || savedTheme === "dark") {
        setThemeState(savedTheme);
        document.documentElement.dataset.theme = savedTheme;
      } else {
        document.documentElement.dataset.theme = "dark";
      }

      const savedCollapsed = localStorage.getItem("matrix-sidebar-collapsed");
      if (savedCollapsed === "true") {
        setSidebarCollapsedState(true);
      }

      const savedLoc = sessionStorage.getItem("matrix-location-consent");
      if (savedLoc) {
        const parsed = JSON.parse(savedLoc) as { permitted?: boolean; lat?: number; lon?: number };
        if (parsed.permitted && typeof parsed.lat === "number" && typeof parsed.lon === "number") {
          setLocationPermission({
            status: "granted",
            permitted: true,
            lat: parsed.lat,
            lon: parsed.lon,
          });
        }
      }
    } catch {
      document.documentElement.dataset.theme = "dark";
    }

    if (typeof navigator !== "undefined") {
      if (!navigator.geolocation) {
        setLocationPermission((prev) => ({ ...prev, status: "unsupported", permitted: false }));
      } else if (navigator.permissions?.query) {
        navigator.permissions
          .query({ name: "geolocation" })
          .then((res) => {
            setLocationPermission((prev) => ({
              ...prev,
              status: res.state,
              permitted: res.state === "granted" ? prev.permitted : false,
            }));
          })
          .catch(() => undefined);
      }
    }
  }, []);

  const requestLocationPermission = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        setLocationPermission({
          status: "unsupported",
          permitted: false,
          error: "Browser geolocation API is unavailable in this environment.",
        });
        resolve(false);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const next: LocationPermissionState = {
            status: "granted",
            permitted: true,
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
          };
          setLocationPermission(next);
          try {
            sessionStorage.setItem("matrix-location-consent", JSON.stringify(next));
          } catch {
            // ignore
          }
          resolve(true);
        },
        (err) => {
          const denied = err.code === err.PERMISSION_DENIED;
          setLocationPermission({
            status: denied ? "denied" : "prompt",
            permitted: false,
            error: err.message || "Location permission was denied.",
          });
          resolve(false);
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
      );
    });
  }, []);

  const revokeLocationPermission = useCallback(() => {
    setLocationPermission({ status: "prompt", permitted: false });
    try {
      sessionStorage.removeItem("matrix-location-consent");
    } catch {
      // ignore
    }
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("matrix-theme", next);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("matrix-theme", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const setSidebarCollapsed = useCallback((collapsed: boolean) => {
    setSidebarCollapsedState(collapsed);
    try {
      localStorage.setItem("matrix-sidebar-collapsed", String(collapsed));
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsedState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("matrix-sidebar-collapsed", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const refreshMetadata = useCallback(async (searchTerm = "") => {
    const [convRes, agentRes, modelRes, projRes] = await Promise.all([
      fetch(`/api/conversations${searchTerm ? `?q=${encodeURIComponent(searchTerm)}` : ""}`),
      fetch("/api/agents"),
      fetch("/api/models"),
      fetch("/api/projects"),
    ]);

    if (convRes.ok) {
      const d = (await convRes.json()) as { conversations: CachedConversation[] };
      setConversations(d.conversations ?? []);
    }
    if (agentRes.ok) {
      const d = (await agentRes.json()) as { agents: CachedAgent[] };
      setAgents(d.agents ?? []);
    }
    if (modelRes.ok) {
      const d = (await modelRes.json()) as { models: CachedModel[] };
      setModels(d.models ?? []);
    }
    if (projRes.ok) {
      const d = (await projRes.json()) as { projects: CachedProject[] };
      setProjects(d.projects ?? []);
    }
  }, []);

  const refreshAccount = useCallback(async () => {
    const res = await fetch("/api/auth/me");
    if (res.status === 401) {
      router.replace("/login");
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as {
        user?: CachedUser;
        tenant?: CachedTenant;
      };
      setUser(data.user ?? null);
      setTenant(data.tenant ?? null);
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        const data = (await res.json()) as {
          user?: CachedUser;
          tenant?: CachedTenant;
        };
        if (active) {
          setUser(data.user ?? null);
          setTenant(data.tenant ?? null);
          setAuthChecked(true);
          refreshMetadata().catch(() => undefined);
        }
      })
      .catch(() => {
        if (active) setAuthChecked(true);
      });

    return () => {
      active = false;
    };
  }, [router, refreshMetadata]);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }, [router]);

  return (
    <WorkspaceContext.Provider
      value={{
        user,
        tenant,
        authChecked,
        agents,
        models,
        projects,
        conversations,
        theme,
        setTheme,
        toggleTheme,
        sidebarCollapsed,
        setSidebarCollapsed,
        toggleSidebar,
        locationPermission,
        requestLocationPermission,
        revokeLocationPermission,
        refreshAccount,
        refreshMetadata,
        setConversations,
        logout,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider");
  }
  return ctx;
}
