export type ModelCapability =
  | "text"
  | "vision"
  | "tool_calling"
  | "json_mode"
  | "streaming"
  | "embeddings"
  | "audio_input"
  | "audio_output";

export type ProviderId =
  | "openai"
  | "gemini"
  | "anthropic"
  | "custom_openai"
  | "groq"
  | "mistral"
  | "deepseek"
  | "mock";

export interface ModelMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: unknown;
  name?: string;
  toolCallId?: string;
  toolCalls?: ModelToolCall[];
}

export interface ModelToolDefinition {
  name: string;
  description: string;
  parametersSchema: Record<string, unknown>;
}

export interface ModelRequest {
  model: string;
  system?: string;
  messages: ModelMessage[];
  tools?: ModelToolDefinition[];
  temperature?: number;
  maxOutputTokens?: number;
  responseFormat?: "text" | "json";
  signal?: AbortSignal;
  idempotent?: boolean;
}

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: unknown;
  /** Preserved for Gemini 2.5+/3 multi-turn tool calling (`thoughtSignature` part field). */
  thoughtSignature?: string;
}

export interface ModelResponse {
  text?: string;
  toolCalls?: ModelToolCall[];
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
  finishReason?: string;
  rawProviderMetadata?: Record<string, unknown>;
}

export type ModelStreamChunk =
  | { type: "delta"; text: string }
  | { type: "tool_call"; toolCall: ModelToolCall }
  | { type: "done"; response: ModelResponse };

export interface ModelDescriptor {
  id: string;
  providerId: ProviderId;
  displayName: string;
  capabilities: ModelCapability[];
  contextWindow?: number;
  inputCostPerMillionUsd?: number;
  outputCostPerMillionUsd?: number;
  simulated?: boolean;
}

export interface AdapterHealthCheck {
  ok: boolean;
  latencyMs?: number;
  errorCode?: string;
  message?: string;
  modelTested?: string;
  keyValid?: boolean;
  inferenceOk?: boolean;
  availableModelsCount?: number;
  rateLimit?: {
    remainingRequests?: string;
    remainingTokens?: string;
    resetRequests?: string;
  };
  sampleUsage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface ModelAdapter {
  providerId: ProviderId;
  listModels(): Promise<ModelDescriptor[]>;
  generate(request: ModelRequest): Promise<ModelResponse>;
  stream?(request: ModelRequest): AsyncIterable<ModelStreamChunk>;
  healthCheck(): Promise<AdapterHealthCheck>;
}
