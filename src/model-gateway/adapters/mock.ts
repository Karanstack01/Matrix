import { KNOWN_MODELS } from "../capability-registry";
import type {
  AdapterHealthCheck,
  ModelAdapter,
  ModelDescriptor,
  ModelRequest,
  ModelResponse,
  ModelStreamChunk,
} from "../types";

/**
 * Explicit local mock adapter for automated test suites and explicit offline demos
 * (only enabled when MATRIX_ALLOW_MOCK_PROVIDER=true). Never masquerades as a real API.
 */
export class MockModelAdapter implements ModelAdapter {
  readonly providerId = "mock" as const;

  async listModels(): Promise<ModelDescriptor[]> {
    return KNOWN_MODELS.mock;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const lastUserMsg =
      [...request.messages]
        .reverse()
        .find((m) => m.role === "user")?.content ?? "";
    const userText =
      typeof lastUserMsg === "string"
        ? lastUserMsg
        : JSON.stringify(lastUserMsg);

    if (request.responseFormat === "json") {
      if (request.system?.includes("QUALITY AUDITOR")) {
        return {
          text: JSON.stringify({
            critical_failure: false,
            critical_reason: null,
            dimensions: {
              intent_fulfilment: { score: 9, evidence: "Mocked audit match", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              factual_accuracy_evidence: { score: 8, evidence: "Grounded in deterministic checks", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              completeness: { score: 9, evidence: "Addresses request scope", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              context_preservation: { score: 9, evidence: "User entities preserved", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              actionability: { score: 9, evidence: "Clear next actions", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              domain_relevance: { score: 9, evidence: "Specialist rules followed", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              clarity_structure: { score: 9, evidence: "Well formatted", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
              follow_up_relevance: { score: 8, evidence: "Contextual follow-ups", failure_or_omission: "none", severity: "none", recommended_correction: "none" },
            },
          }),
          usage: { inputTokens: 120, outputTokens: 140 },
          finishReason: "stop",
        };
      }

      if (request.system?.includes("Next Best Action recommender")) {
        return {
          text: JSON.stringify({
            suggestions: [
              {
                label: "Export structured deliverable",
                query: `Export the result for "${userText.slice(0, 60)}" as a formatted Markdown or HTML document`,
                category: "supporting_deliverable",
                reason: "Turns the response into a shareable artifact.",
                relevance_score: 82,
              },
            ],
          }),
          usage: { inputTokens: 90, outputTokens: 80 },
          finishReason: "stop",
        };
      }

      return {
        text: JSON.stringify({ status: "ok", simulated: true }),
        usage: { inputTokens: 60, outputTokens: 20 },
        finishReason: "stop",
      };
    }

    const simulatedText = [
      `> **[SIMULATED LOCAL ADAPTER]** Running on \`matrix-local-mock\` (no live LLM provider API key configured). Configure OpenAI, Gemini, Anthropic, or Custom OpenAI credentials in **Settings -> Providers** for live model generation.`,
      "",
      `### Summary for your request`,
      `Received request: **"${userText.slice(0, 220)}"**.`,
      "",
      "MATRIX's deterministic orchestration, security boundaries, tool permissions, finance/procurement calculations, document generators, quality gates, and contextual follow-up engine executed server-side.",
    ].join("\n");

    return {
      text: simulatedText,
      usage: {
        inputTokens: Math.max(20, Math.ceil(userText.length / 4)),
        outputTokens: Math.ceil(simulatedText.length / 4),
      },
      finishReason: "stop",
      rawProviderMetadata: { simulated: true },
    };
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const res = await this.generate(request);
    const words = (res.text ?? "").split(" ");
    for (let i = 0; i < words.length; i++) {
      const piece = (i === 0 ? "" : " ") + words[i];
      yield { type: "delta", text: piece };
    }
    yield { type: "done", response: res };
  }

  async healthCheck(): Promise<AdapterHealthCheck> {
    return {
      ok: true,
      latencyMs: 1,
      message: "Simulated local adapter active (test/demo only).",
    };
  }
}
