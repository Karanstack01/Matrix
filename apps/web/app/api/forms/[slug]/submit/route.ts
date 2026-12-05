import { NextResponse } from "next/server";
import { withDynamicApiHandler } from "@matrix/api/handlers";
import { enforceRateLimit } from "@matrix/auth/rate-limit";
import { getDb, type AuthContext } from "@matrix/database/client";
import { executeWorkflowFlow } from "@matrix/flows/engine";
import { extractFlowFormConfig, type FlowNode } from "@matrix/flows/types";
import { MatrixError } from "@matrix/shared/errors";

export const GET = withDynamicApiHandler<{ slug: string }>(async (_req, { params }) => {
  const flow = await getDb().workflowFlow.findUnique({
    where: { formSlug: params.slug },
  });
  if (!flow) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: "Hosted form not found.",
    });
  }

  const nodes = JSON.parse(flow.nodesJson) as FlowNode[];
  const formNode = extractFlowFormConfig(nodes);
  if (!formNode) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: "No form trigger configured for this flow.",
    });
  }

  return NextResponse.json({
    form: {
      slug: flow.formSlug,
      flowName: flow.name,
      acceptingResponses: flow.status === "active",
      title: formNode.config.formTitle || flow.name,
      description:
        formNode.config.formDescription ||
        "Submit your response to trigger this MATRIX automated workflow.",
      submitLabel: formNode.config.submitLabel || "Submit Response",
      fields: formNode.config.fields ?? [],
    },
  });
});

export const POST = withDynamicApiHandler<{ slug: string }>(async (req, { requestId, params }) => {
  const slug = params.slug;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

  enforceRateLimit({
    key: `forms:submit:${slug}:${ip}`,
    maxRequests: 30,
    windowMs: 60_000,
  });

  const flow = await getDb().workflowFlow.findUnique({
    where: { formSlug: slug },
    include: {
      user: {
        select: { id: true, email: true, name: true, role: true, language: true, memoryEnabled: true },
      },
    },
  });

  if (!flow) {
    throw new MatrixError({
      code: "NOT_FOUND",
      message: "Hosted form not found.",
    });
  }

  if (flow.status !== "active") {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: "This form is currently paused or in draft mode.",
    });
  }

  let payload: Record<string, unknown>;
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("invalid");
    }
    payload = raw as Record<string, unknown>;
  } catch {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Submission must be a JSON object.",
    });
  }

  const ownerAuth: AuthContext = {
    userId: flow.userId,
    tenantId: flow.tenantId,
    email: flow.user.email,
    name: flow.user.name,
    role: flow.user.role,
    language: flow.user.language,
    memoryEnabled: flow.user.memoryEnabled,
  };

  const result = await executeWorkflowFlow({
    flowId: flow.id,
    auth: ownerAuth,
    requestId,
    triggerType: "form",
    payload,
    isPublicFormSubmission: true,
  });

  return NextResponse.json(
    {
      submitted: true,
      runId: result.run.id,
      status: result.run.status,
      message: "Thank you — your response was logged and processed by MATRIX.",
    },
    { status: 201 },
  );
});
