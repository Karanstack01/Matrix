import type { z } from "zod";
import type { AuthContext } from "../../database/client";

export type ToolRisk = "read" | "draft" | "write" | "destructive";

export interface ToolContext {
  auth: AuthContext;
  requestId: string;
  conversationId?: string;
  approvedActionId?: string;
  confirmedByUser?: boolean;
  flowMeta?: {
    flowId: string;
    flowRunId: string;
    flowNodeId: string;
  };
  missionMeta?: {
    missionId: string;
    missionStepId: string;
  };
  userLocation?: {
    city?: string;
    lat?: number;
    lon?: number;
    permitted: boolean;
  };
}

export interface ToolActionPreview {
  title: string;
  summary: string;
  target: string;
  consequences: string[];
  payload: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface MatrixTool<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  risk: ToolRisk;
  inputSchema: z.ZodType<TInput, z.ZodTypeDef, unknown>;
  jsonParametersSchema: Record<string, unknown>;
  requiredScopes: string[];
  requiredAnyScopes?: string[];
  /** Execution timeout in milliseconds enforced by Permission Gateway (default 30s). */
  timeoutMs?: number;
  /** Whether retrying this tool is safe without side-effect duplication (default true for reads). */
  idempotent?: boolean;
  buildPreview?: (input: TInput) => ToolActionPreview;
  execute: (input: TInput, context: ToolContext) => Promise<TOutput>;
}
