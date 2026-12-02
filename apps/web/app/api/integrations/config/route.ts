import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  clearWorkspaceIntegrationConfig,
  SaveIntegrationConfigSchema,
  saveWorkspaceIntegrationConfig,
  toggleWorkspaceIntegrationConfig,
} from "@matrix/tools/integrations/config";

const ClearConfigSchema = z.object({
  service: z.enum(["google_oauth_app", "web_search", "maps"]),
});

const ToggleConfigSchema = z.object({
  service: z.enum(["web_search", "maps"]),
  enabled: z.boolean(),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, SaveIntegrationConfigSchema);
  const saved = await saveWorkspaceIntegrationConfig(auth, requestId, body);
  return NextResponse.json({ ok: true, config: saved });
});

export const PATCH = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, ToggleConfigSchema);
  const res = await toggleWorkspaceIntegrationConfig(
    auth,
    requestId,
    body.service,
    body.enabled,
  );
  return NextResponse.json({ ok: true, ...res });
});

export const DELETE = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, ClearConfigSchema);
  const res = await clearWorkspaceIntegrationConfig(auth, requestId, body.service);
  return NextResponse.json(res);
});
