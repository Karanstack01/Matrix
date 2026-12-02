import {
  findModelDescriptor,
  modelSupportsCapabilities,
} from "../capability-registry";
import type {
  ModelAdapter,
  ModelCapability,
  ModelDescriptor,
  ProviderId,
} from "../types";

export interface ConfiguredProviderEntry {
  providerId: ProviderId;
  adapter: ModelAdapter;
  defaultModel: string;
  enabled: boolean;
  allowFailover: boolean;
  priority?: number;
  lastHealthStatus?: string | null;
  residencyZone?: string;
  taskRouting?: Partial<Record<string, string>>;
}

export interface RoutingQuery {
  taskType: string;
  requiredCapabilities: ModelCapability[];
  preferredProviderId?: ProviderId;
  preferredModelId?: string;
  requiredResidencyZone?: string;
  allowCrossProviderFailover?: boolean;
  excludeProviderIds?: Set<ProviderId>;
}

function isKnownFailingHealth(status?: string | null): boolean {
  return Boolean(status && status !== "ok");
}

export interface RouteCandidate {
  providerId: ProviderId;
  modelId: string;
  descriptor: ModelDescriptor;
  adapter: ModelAdapter;
  reason: string;
}

export interface RoutingResult {
  primary: RouteCandidate | null;
  fallbacks: RouteCandidate[];
  rejectedReasons: Array<{ providerId: ProviderId; modelId: string; reason: string }>;
}

/**
 * Capability-first model router (Blueprint Section 6.3).
 * Never silently pretends an incapable model satisfies required capabilities.
 */
export function selectModelRoutes(
  providers: ConfiguredProviderEntry[],
  query: RoutingQuery,
): RoutingResult {
  const candidates: RouteCandidate[] = [];
  const rejectedReasons: Array<{
    providerId: ProviderId;
    modelId: string;
    reason: string;
  }> = [];

  const enabledProviders = providers.filter((p) => p.enabled);
  const nonExcluded =
    query.excludeProviderIds && query.excludeProviderIds.size > 0
      ? enabledProviders.filter((p) => !query.excludeProviderIds!.has(p.providerId))
      : enabledProviders;

  // If every enabled provider was temporarily marked failed in this turn, keep full list as last resort
  const pool = nonExcluded.length > 0 ? nonExcluded : enabledProviders;

  const ordered = [...pool].sort((a, b) => {
    if (query.preferredProviderId) {
      if (a.providerId === query.preferredProviderId && b.providerId !== query.preferredProviderId) {
        return -1;
      }
      if (b.providerId === query.preferredProviderId && a.providerId !== query.preferredProviderId) {
        return 1;
      }
    }
    // Prefer real configured providers over mock fallback unless requested
    if (a.providerId === "mock" && b.providerId !== "mock") return 1;
    if (b.providerId === "mock" && a.providerId !== "mock") return -1;

    // Prefer verified/healthy or untested providers ahead of known-failing ones
    const aFail = isKnownFailingHealth(a.lastHealthStatus);
    const bFail = isKnownFailingHealth(b.lastHealthStatus);
    if (aFail !== bFail) return aFail ? 1 : -1;

    // Respect explicit user-configured fallback priority (smaller number = higher priority)
    const aPri = a.priority ?? 100;
    const bPri = b.priority ?? 100;
    if (aPri !== bPri) return aPri - bPri;

    return 0;
  });

  for (const entry of ordered) {
    if (
      query.requiredResidencyZone &&
      entry.residencyZone &&
      entry.residencyZone !== query.requiredResidencyZone
    ) {
      rejectedReasons.push({
        providerId: entry.providerId,
        modelId: entry.defaultModel,
        reason: `Residency mismatch (requires ${query.requiredResidencyZone}, provider is ${entry.residencyZone})`,
      });
      continue;
    }

    const chosenModelId =
      (entry.providerId === query.preferredProviderId && query.preferredModelId) ||
      entry.taskRouting?.[query.taskType] ||
      entry.defaultModel;

    const descriptor = findModelDescriptor(entry.providerId, chosenModelId);
    if (!descriptor) {
      rejectedReasons.push({
        providerId: entry.providerId,
        modelId: chosenModelId,
        reason: "Unknown model descriptor",
      });
      continue;
    }

    const capCheck = modelSupportsCapabilities(
      descriptor,
      query.requiredCapabilities,
    );
    if (!capCheck.ok) {
      rejectedReasons.push({
        providerId: entry.providerId,
        modelId: chosenModelId,
        reason: `Missing required capabilities: ${capCheck.missing.join(", ")}`,
      });
      continue;
    }

    candidates.push({
      providerId: entry.providerId,
      modelId: chosenModelId,
      descriptor,
      adapter: entry.adapter,
      reason:
        entry.providerId === query.preferredProviderId
          ? "Selected user-preferred provider/model matching capabilities"
          : `Matched task "${query.taskType}" capabilities [${query.requiredCapabilities.join(", ")}]`,
    });
  }

  const primary = candidates[0] ?? null;
  let fallbacks: RouteCandidate[] = [];

  if (primary && query.allowCrossProviderFailover !== false) {
    fallbacks = candidates.slice(1).filter((c) => {
      const sourceProvider = providers.find(
        (p) => p.providerId === primary.providerId,
      );
      if (sourceProvider && !sourceProvider.allowFailover) return false;
      // Never silently fail over from a real provider to mock unless explicitly allowed
      if (primary.providerId !== "mock" && c.providerId === "mock") return false;
      return true;
    });
  }

  return { primary, fallbacks, rejectedReasons };
}
