import crypto from "node:crypto";
import path from "node:path";
import { z } from "zod";

const emptyToUndefined = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

const optString = z.preprocess(emptyToUndefined, z.string().optional());
const optBool = z.preprocess((val) => {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const lower = val.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0" || lower === "") return false;
  }
  return undefined;
}, z.boolean().optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().default("MATRIX"),
  APP_URL: z.string().default("http://localhost:3000"),
  APP_SECRET: optString,

  DATABASE_URL: optString,
  REDIS_URL: optString,

  AUTH_SECRET: optString,
  AUTH_URL: z.string().default("http://localhost:3000"),

  OPENAI_API_KEY: optString,
  OPENAI_BASE_URL: optString,
  OPENAI_DEFAULT_MODEL: optString,

  GOOGLE_GEMINI_API_KEY: optString,
  GEMINI_BASE_URL: optString,
  GEMINI_DEFAULT_MODEL: optString,

  ANTHROPIC_API_KEY: optString,
  ANTHROPIC_BASE_URL: optString,
  ANTHROPIC_DEFAULT_MODEL: optString,

  CUSTOM_LLM_API_KEY: optString,
  CUSTOM_LLM_BASE_URL: optString,
  CUSTOM_LLM_DEFAULT_MODEL: optString,

  MISTRAL_API_KEY: optString,
  MISTRAL_BASE_URL: optString,
  MISTRAL_DEFAULT_MODEL: optString,

  GROQ_API_KEY: optString,
  GROQ_BASE_URL: optString,
  GROQ_DEFAULT_MODEL: optString,

  DEEPSEEK_API_KEY: optString,
  DEEPSEEK_BASE_URL: optString,
  DEEPSEEK_DEFAULT_MODEL: optString,

  GOOGLE_CLIENT_ID: optString,
  GOOGLE_CLIENT_SECRET: optString,
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://localhost:3000/api/integrations/google/callback"),
  GOOGLE_OAUTH_SCOPES: optString,

  WEB_SEARCH_PROVIDER: optString,
  WEB_SEARCH_API_KEY: optString,
  WEB_SEARCH_BASE_URL: optString,

  MAPS_API_KEY: optString,
  MAPS_PROVIDER: optString,
  WEATHER_PROVIDER: z.string().default("open-meteo"),

  STORAGE_ENDPOINT: optString,
  STORAGE_REGION: optString,
  STORAGE_BUCKET: optString,
  STORAGE_ACCESS_KEY_ID: optString,
  STORAGE_SECRET_ACCESS_KEY: optString,
  LOCAL_STORAGE_DIR: z.string().default("./storage/uploads"),

  OTEL_EXPORTER_OTLP_ENDPOINT: optString,
  SENTRY_DSN: optString,
  ENCRYPTION_KEY: optString,
  CRON_SECRET: optString,
  MATRIX_ALLOW_MOCK_PROVIDER: optBool,
});

export type MatrixEnv = z.infer<typeof envSchema> & {
  resolvedDatabaseUrl: string;
  resolvedStorageDir: string;
  resolvedAuthSecret: string;
  resolvedEncryptionKey: string;
  ephemeralDevSecretsUsed: boolean;
};

let cachedEnv: MatrixEnv | null = null;
let ephemeralRandomKey: string | null = null;

function getProcessLocalFallbackSecret(): string {
  if (!ephemeralRandomKey) {
    // Deterministic within a dev machine directory ONLY when no secret is set,
    // or strictly random in production? In production we forbid missing secrets.
    ephemeralRandomKey = crypto.createHash("sha256")
      .update(`matrix-dev-only-${process.cwd()}`)
      .digest("hex");
  }
  return ephemeralRandomKey;
}

export function getEnv(forceReload = false): MatrixEnv {
  if (cachedEnv && !forceReload) return cachedEnv;

  const parsed = envSchema.parse(process.env);
  const isProd = parsed.NODE_ENV === "production";

  if (isProd && !parsed.ENCRYPTION_KEY) {
    throw new Error("ENCRYPTION_KEY is mandatory in production.");
  }
  if (isProd && !parsed.AUTH_SECRET) {
    throw new Error("AUTH_SECRET is mandatory in production.");
  }
  if (isProd && !parsed.DATABASE_URL) {
    throw new Error("DATABASE_URL is mandatory in production.");
  }

  const rootDir = findProjectRoot();
  const defaultSqlitePath = path.join(rootDir, "prisma", "dev.db").replace(/\\/g, "/");
  const resolvedDatabaseUrl = parsed.DATABASE_URL || `file:${defaultSqlitePath}`;
  const resolvedStorageDir = path.isAbsolute(parsed.LOCAL_STORAGE_DIR)
    ? parsed.LOCAL_STORAGE_DIR
    : path.resolve(rootDir, parsed.LOCAL_STORAGE_DIR);

  const ephemeralDevSecretsUsed = !parsed.ENCRYPTION_KEY || !parsed.AUTH_SECRET;
  const fallback = getProcessLocalFallbackSecret();

  cachedEnv = {
    ...parsed,
    resolvedDatabaseUrl,
    resolvedStorageDir,
    resolvedAuthSecret: parsed.AUTH_SECRET || parsed.APP_SECRET || fallback,
    resolvedEncryptionKey: parsed.ENCRYPTION_KEY || parsed.AUTH_SECRET || fallback,
    ephemeralDevSecretsUsed,
  };

  // Ensure Prisma reads resolvedDatabaseUrl when DATABASE_URL is blank in dev/test
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = resolvedDatabaseUrl;
  }

  return cachedEnv;
}

export function findProjectRoot(): string {
  // Handle running both from repository root and from apps/web
  const cwd = process.cwd();
  if (cwd.endsWith(path.join("apps", "web"))) {
    return path.resolve(cwd, "..", "..");
  }
  return cwd;
}

export function getConfiguredCapabilitiesSummary() {
  const env = getEnv();
  return {
    providers: {
      openai: Boolean(env.OPENAI_API_KEY),
      gemini: Boolean(env.GOOGLE_GEMINI_API_KEY),
      anthropic: Boolean(env.ANTHROPIC_API_KEY),
      customOpenAI: Boolean(env.CUSTOM_LLM_API_KEY && env.CUSTOM_LLM_BASE_URL),
      mistral: Boolean(env.MISTRAL_API_KEY),
      groq: Boolean(env.GROQ_API_KEY),
      deepseek: Boolean(env.DEEPSEEK_API_KEY),
      mockEnabled: Boolean(env.MATRIX_ALLOW_MOCK_PROVIDER),
    },
    integrations: {
      googleOAuth: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      webSearch: Boolean(env.WEB_SEARCH_API_KEY),
      maps: Boolean(env.MAPS_API_KEY || env.MAPS_PROVIDER === "nominatim"),
      weather: Boolean(env.WEATHER_PROVIDER),
    },
  };
}
