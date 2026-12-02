import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { z } from "zod";
import { findProjectRoot } from "../config/env";
import type { ModelCapability } from "../model-gateway/types";

const PromptFrontmatterSchema = z.object({
  id: z.string(),
  version: z.string().default("1.0.0"),
  role: z.string(),
  requiredCapabilities: z
    .array(
      z.enum([
        "text",
        "vision",
        "tool_calling",
        "json_mode",
        "streaming",
        "embeddings",
        "audio_input",
        "audio_output",
      ]),
    )
    .default(["text"]),
  outputFormat: z.string().default("adaptive_markdown"),
  temperature: z.number().min(0).max(2).default(0.3),
  maxContextTokens: z.number().int().positive().optional(),
  fallbackStrategy: z.string().optional(),
  conditions: z.record(z.string(), z.string()).optional(),
});

export interface LoadedPrompt {
  id: string;
  version: string;
  role: string;
  requiredCapabilities: ModelCapability[];
  outputFormat: string;
  temperature: number;
  maxContextTokens?: number;
  fallbackStrategy?: string;
  conditions?: Record<string, string>;
  body: string;
  filePath: string;
}

const promptCache = new Map<string, LoadedPrompt>();

export function loadPromptFile(relativePath: string, bypassCache = false): LoadedPrompt {
  if (!bypassCache && promptCache.has(relativePath)) {
    return promptCache.get(relativePath)!;
  }

  const rootDir = findProjectRoot();
  const fullPath = path.resolve(rootDir, "prompts", relativePath);
  const raw = fs.readFileSync(fullPath, "utf8");

  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    throw new Error(`Prompt file "${relativePath}" is missing required YAML frontmatter.`);
  }

  const frontmatterRaw = yaml.load(match[1] ?? "");
  const meta = PromptFrontmatterSchema.parse(frontmatterRaw);
  const loaded: LoadedPrompt = {
    ...meta,
    body: (match[2] ?? "").trim(),
    filePath: relativePath,
  };

  promptCache.set(relativePath, loaded);
  return loaded;
}

/**
 * Wraps untrusted external content (emails, web pages, uploaded files) inside strict
 * XML quarantine boundaries to defeat prompt injection attempts.
 */
export function wrapUntrustedExternalData(
  sourceType: "email" | "calendar" | "web" | "file" | "tool_output",
  sourceLabel: string,
  content: string,
): string {
  const sanitizedLabel = sourceLabel.replace(/["<>]/g, "");
  const escapedContent = content
    .replace(/<\/untrusted_external_data>/gi, "&lt;/untrusted_external_data&gt;")
    .trim();

  return [
    `<untrusted_external_data source_type="${sourceType}" label="${sanitizedLabel}" trust="untrusted">`,
    escapedContent,
    `</untrusted_external_data>`,
  ].join("\n");
}

export function clearPromptCacheForTests() {
  promptCache.clear();
}
