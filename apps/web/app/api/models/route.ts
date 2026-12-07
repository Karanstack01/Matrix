import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { findModelDescriptor, KNOWN_MODELS } from "@matrix/model-gateway/capability-registry";
import { resolveConfiguredProvidersForUser } from "@matrix/model-gateway/gateway";

export const GET = withApiHandler(async (req) => {
  const auth = await requireApiAuth(req);
  const configured = await resolveConfiguredProvidersForUser(auth);
  const configuredMap = new Map(configured.map((c) => [c.providerId, c]));

  const catalog = Object.entries(KNOWN_MODELS)
    .flatMap(([providerId, models]) => {
      const entry = configuredMap.get(providerId as keyof typeof KNOWN_MODELS);
      const list = [...models];
      if (entry?.defaultModel && !list.some((m) => m.id === entry.defaultModel)) {
        const dynamicDesc = findModelDescriptor(entry.providerId, entry.defaultModel);
        if (dynamicDesc) list.unshift(dynamicDesc);
      }
      return list
        .filter((m) => m.capabilities.includes("text"))
        .map((m) => ({
          ...m,
          configured: Boolean(entry && entry.enabled),
          priority: entry?.priority ?? 100,
          isDefaultForProvider: entry?.defaultModel === m.id,
        }));
    })
    .sort((a, b) => {
      if (a.configured !== b.configured) return a.configured ? -1 : 1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.isDefaultForProvider !== b.isDefaultForProvider) {
        return a.isDefaultForProvider ? -1 : 1;
      }
      return 0;
    });

  return NextResponse.json({ models: catalog });
});
