import net from "node:net";
import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { MatrixError } from "../../shared/errors";
import { resolveWebSearchConfig } from "../integrations/config";

export interface WebSearchResultItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedDate?: string;
}

export interface WebSearchResponse {
  configured: boolean;
  provider: string;
  query: string;
  retrievedAt: string;
  results: WebSearchResultItem[];
  disclosure?: string;
}

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}

export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new MatrixError({
      code: "VALIDATION_ERROR",
      message: "Invalid URL format.",
    });
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: "Only HTTP(S) URLs are allowed.",
    });
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "::" ||
    host === "metadata.google.internal" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new MatrixError({
      code: "POLICY_BLOCKED",
      message: "SSRF protection blocked access to local/internal network hostname.",
    });
  }

  const normalizedIp = host.startsWith("::ffff:") ? host.slice(7) : host;
  if (net.isIP(normalizedIp)) {
    if (
      normalizedIp === "0.0.0.0" ||
      normalizedIp.startsWith("10.") ||
      normalizedIp.startsWith("127.") ||
      normalizedIp.startsWith("169.254.") ||
      normalizedIp.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(normalizedIp) ||
      normalizedIp === "::1" ||
      normalizedIp === "::" ||
      normalizedIp.startsWith("fc") ||
      normalizedIp.startsWith("fd") ||
      normalizedIp.startsWith("fe80")
    ) {
      throw new MatrixError({
        code: "POLICY_BLOCKED",
        message: "SSRF protection blocked access to private IP address.",
      });
    }
  }

  return parsed;
}

export async function runWebSearch(
  query: string,
  maxResults = 6,
  ctx?: AuthContext,
): Promise<WebSearchResponse> {
  const cfg = await resolveWebSearchConfig(ctx);
  const retrievedAt = new Date().toISOString();

  if (!cfg.configured || !cfg.apiKey) {
    return {
      configured: false,
      provider: cfg.provider || "unconfigured",
      query,
      retrievedAt,
      results: [],
      disclosure:
        "Live web search is not configured (no workspace or env WEB_SEARCH_API_KEY). Configure Tavily, Serper, or Brave under Integrations or set WEB_SEARCH_API_KEY in .env.",
    };
  }

  const provider = cfg.provider;
  const apiKey = cfg.apiKey;

  if (provider === "tavily") {
    const endpoint = cfg.baseUrl || "https://api.tavily.com/search";
    const res = await fetchWithResilience(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: apiKey,
          query,
          max_results: maxResults,
          include_answer: false,
        }),
      },
      "web_search:tavily",
      { maxRetries: 1, timeoutMs: 15000 },
    );

    const data = (await res.json()) as {
      results?: Array<{
        title?: string;
        url?: string;
        content?: string;
        published_date?: string;
      }>;
    };

    const results: WebSearchResultItem[] = (data.results ?? [])
      .filter((r) => r.url && r.title)
      .map((r) => ({
        title: r.title!,
        url: r.url!,
        domain: extractDomain(r.url!),
        snippet: (r.content ?? "").slice(0, 600),
        publishedDate: r.published_date,
      }));

    return { configured: true, provider: "tavily", query, retrievedAt, results };
  }

  if (provider === "serper") {
    const endpoint = cfg.baseUrl || "https://google.serper.dev/search";
    const res = await fetchWithResilience(
      endpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": apiKey,
        },
        body: JSON.stringify({ q: query, num: maxResults }),
      },
      "web_search:serper",
      { maxRetries: 1, timeoutMs: 15000 },
    );

    const data = (await res.json()) as {
      organic?: Array<{
        title?: string;
        link?: string;
        snippet?: string;
        date?: string;
      }>;
    };

    const results: WebSearchResultItem[] = (data.organic ?? [])
      .filter((r) => r.link && r.title)
      .map((r) => ({
        title: r.title!,
        url: r.link!,
        domain: extractDomain(r.link!),
        snippet: (r.snippet ?? "").slice(0, 600),
        publishedDate: r.date,
      }));

    return { configured: true, provider: "serper", query, retrievedAt, results };
  }

  if (provider === "brave") {
    const base = cfg.baseUrl || "https://api.search.brave.com/res/v1/web/search";
    const res = await fetchWithResilience(
      `${base}?q=${encodeURIComponent(query)}&count=${maxResults}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "X-Subscription-Token": apiKey,
        },
      },
      "web_search:brave",
      { maxRetries: 1, timeoutMs: 15000 },
    );

    const data = (await res.json()) as {
      web?: {
        results?: Array<{
          title?: string;
          url?: string;
          description?: string;
          age?: string;
        }>;
      };
    };

    const results: WebSearchResultItem[] = (data.web?.results ?? [])
      .filter((r) => r.url && r.title)
      .map((r) => ({
        title: r.title!,
        url: r.url!,
        domain: extractDomain(r.url!),
        snippet: (r.description ?? "").slice(0, 600),
        publishedDate: r.age,
      }));

    return { configured: true, provider: "brave", query, retrievedAt, results };
  }

  throw new MatrixError({
    code: "VALIDATION_ERROR",
    message: `Unsupported WEB_SEARCH_PROVIDER "${provider}". Supported: tavily, serper, brave.`,
  });
}

export async function fetchWebPageSummary(rawUrl: string): Promise<{
  url: string;
  domain: string;
  title: string;
  textExcerpt: string;
  fetchedAt: string;
}> {
  const safeUrl = assertSafeExternalUrl(rawUrl);
  const res = await fetchWithResilience(
    safeUrl.toString(),
    {
      method: "GET",
      headers: {
        "User-Agent": "MATRIX-Research-Bot/1.0 (+https://matrix.local)",
        Accept: "text/html,text/plain,application/json",
      },
    },
    "web_fetch",
    { maxRetries: 1, timeoutMs: 12000 },
  );

  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] ?? safeUrl.hostname).replace(/\s+/g, " ").trim();

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 5000);

  return {
    url: safeUrl.toString(),
    domain: extractDomain(safeUrl.toString()),
    title,
    textExcerpt: stripped,
    fetchedAt: new Date().toISOString(),
  };
}
