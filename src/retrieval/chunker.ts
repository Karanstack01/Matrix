export interface DocumentChunk {
  chunkIndex: number;
  content: string;
  tokenCount: number;
}

export function chunkTextDeterministically(
  text: string,
  maxChars = 1200,
  overlapChars = 160,
): DocumentChunk[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];

  const chunks: DocumentChunk[] = [];
  let start = 0;
  let index = 0;

  while (start < cleaned.length) {
    let end = Math.min(cleaned.length, start + maxChars);
    if (end < cleaned.length) {
      const lastParagraph = cleaned.lastIndexOf("\n\n", end);
      const lastNewline = cleaned.lastIndexOf("\n", end);
      const lastSpace = cleaned.lastIndexOf(" ", end);
      if (lastParagraph > start + maxChars * 0.5) {
        end = lastParagraph;
      } else if (lastNewline > start + maxChars * 0.5) {
        end = lastNewline;
      } else if (lastSpace > start + maxChars * 0.5) {
        end = lastSpace;
      }
    }

    const slice = cleaned.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push({
        chunkIndex: index++,
        content: slice,
        tokenCount: Math.max(1, Math.ceil(slice.length / 4)),
      });
    }

    if (end >= cleaned.length) break;
    start = Math.max(end - overlapChars, start + 1);
  }

  return chunks;
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "what", "when", "where", "which", "how",
  "why", "can", "will", "into", "about", "your", "our", "their", "you", "all",
]);

export function tokenizeForSearch(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

export function scoreChunkRelevance(query: string, chunkContent: string): number {
  const queryTerms = tokenizeForSearch(query);
  if (queryTerms.length === 0) return 0;

  const lowerChunk = chunkContent.toLowerCase();
  const chunkTokens = tokenizeForSearch(chunkContent);
  const chunkFreq = new Map<string, number>();
  for (const t of chunkTokens) {
    chunkFreq.set(t, (chunkFreq.get(t) ?? 0) + 1);
  }

  let score = 0;
  for (const term of queryTerms) {
    const tf = chunkFreq.get(term) ?? 0;
    if (tf > 0) {
      score += 1 + Math.log1p(tf);
    } else if (lowerChunk.includes(term)) {
      score += 0.5;
    }
  }

  // Normalize slightly by chunk length
  return Number((score / Math.max(1, Math.log2(chunkTokens.length + 2))).toFixed(4));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
