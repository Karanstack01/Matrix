import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import type { ProviderId } from "@matrix/model-gateway/types";
import type { SpecialistAgentId } from "@matrix/orchestrator/intent-classifier";
import {
  runMatrixOrchestrator,
  type OrchestratorStreamEvent,
} from "@matrix/orchestrator/orchestrator";

const ChatRequestSchema = z.object({
  conversationId: z.string().optional(),
  replaceUserMessageId: z.string().optional(),
  projectId: z.string().optional(),
  message: z.string().min(1).max(20000),
  agentId: z
    .enum([
      "general",
      "research",
      "email",
      "calendar",
      "finance",
      "procurement",
      "hr",
      "sales",
      "marketing",
      "operations",
      "it_coding",
      "customer_support",
    ])
    .optional(),
  providerId: z
    .enum([
      "openai",
      "gemini",
      "anthropic",
      "custom_openai",
      "groq",
      "mistral",
      "deepseek",
      "mock",
    ])
    .optional(),
  modelId: z.string().optional(),
  attachedFileIds: z.array(z.string()).optional(),
  userLocation: z
    .object({
      city: z.string().optional(),
      lat: z.number().optional(),
      lon: z.number().optional(),
      permitted: z.boolean().default(false),
    })
    .optional(),
  stream: z.boolean().default(true),
});

export const POST = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const body = await parseValidatedBody(req, ChatRequestSchema);

  if (!body.stream) {
    const result = await runMatrixOrchestrator({
      auth,
      conversationId: body.conversationId,
      replaceUserMessageId: body.replaceUserMessageId,
      projectId: body.projectId,
      message: body.message,
      explicitAgent: body.agentId as SpecialistAgentId | undefined,
      preferredProviderId: body.providerId as ProviderId | undefined,
      preferredModelId: body.modelId,
      attachedFileIds: body.attachedFileIds,
      userLocation: body.userLocation,
      signal: req.signal,
    });
    return NextResponse.json(result);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (evt: OrchestratorStreamEvent) => {
        controller.enqueue(
          encoder.encode(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`),
        );
      };

      try {
        await runMatrixOrchestrator({
          auth,
          conversationId: body.conversationId,
          replaceUserMessageId: body.replaceUserMessageId,
          projectId: body.projectId,
          message: body.message,
          explicitAgent: body.agentId as SpecialistAgentId | undefined,
          preferredProviderId: body.providerId as ProviderId | undefined,
          preferredModelId: body.modelId,
          attachedFileIds: body.attachedFileIds,
          userLocation: body.userLocation,
          signal: req.signal,
          onEvent: send,
        });
      } catch (err) {
        send({
          type: "error",
          code:
            err instanceof Error && "code" in err
              ? String((err as { code: unknown }).code)
              : "INTERNAL_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "Unexpected streaming error occurred.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Request-Id": requestId,
    },
  });
});
