"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[#28392b] bg-[#0a0f0b]">
      <div className="flex items-center justify-between border-b border-[#223025] bg-[#101812] px-3 py-1.5">
        <span className="font-mono-label text-[10px] uppercase tracking-wider text-[#8ea592]">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="font-mono-label inline-flex items-center gap-1 rounded border border-[#2d4030] px-2 py-0.5 text-[10px] text-[#9eb6a0] transition hover:border-[#c6f879] hover:text-[#c6f879]"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono-label text-xs leading-relaxed text-[#e1ede0]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function normalizePlainMathNoise(line: string): string {
  // Preserve inline code spans while cleaning accidental LLM LaTeX wraps like `$10\%$` -> `10%`
  return line
    .split(/(`[^`\n]+`)/g)
    .map((segment, i) =>
      i % 2 === 1
        ? segment
        : segment
            .replace(/\$\s*([+-]?\d+(?:[.,]\d+)?)\s*\\%\s*\$/g, "$1%")
            .replace(/\$\s*([+-]?\d+(?:[.,]\d+)?)\s*\$/g, "$1")
            .replace(/\\%/g, "%"),
    )
    .join("");
}

/**
 * Single-pass inline markdown tokenizer (code, links, bold, italic, strikethrough).
 * Never injects raw HTML strings; emits strictly React elements with safe link protocols.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const cleaned = normalizePlainMathNoise(text);
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /`([^`\n]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)|\*\*([^*\n]+(?:\*(?!\*)[^*\n]*)*)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\s][^*\n]*?[^*\s]|[^*\s])\*/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(cleaned.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${idx++}`;
    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="font-mono-label rounded border border-[#28382b] bg-[#0b110d] px-1.5 py-0.5 text-[0.84em] text-[#c6f879]"
        >
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      nodes.push(
        <a
          key={key}
          href={match[3]}
          target="_blank"
          rel="noreferrer noopener"
          className="font-semibold text-[#c6f879] underline decoration-[#c6f879]/45 underline-offset-2 hover:decoration-[#c6f879]"
        >
          {renderInline(match[2], `${key}-a`)}
        </a>,
      );
    } else if (match[4] !== undefined || match[5] !== undefined) {
      const boldText = match[4] ?? match[5] ?? "";
      nodes.push(
        <strong key={key} className="font-bold text-[#eef6ea]">
          {renderInline(boldText, `${key}-b`)}
        </strong>,
      );
    } else if (match[6] !== undefined) {
      nodes.push(
        <del key={key} className="opacity-70">
          {match[6]}
        </del>,
      );
    } else if (match[7] !== undefined) {
      nodes.push(
        <em key={key} className="italic text-[#dce7da]">
          {match[7]}
        </em>,
      );
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    nodes.push(cleaned.slice(lastIndex));
  }
  return nodes;
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  const cells = splitTableCells(trimmed);
  return (
    cells.length >= 1 &&
    cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s+/g, "")))
  );
}

function getTableAlignments(line: string): Array<"left" | "center" | "right"> {
  return splitTableCells(line).map((cell) => {
    const clean = cell.replace(/\s+/g, "");
    if (clean.startsWith(":") && clean.endsWith(":")) return "center";
    if (clean.endsWith(":")) return "right";
    return "left";
  });
}

function isHrLine(line: string): boolean {
  const t = line.trim();
  return /^(-{2,}|\*{3,}|_{3,})$/.test(t);
}

interface ListEntry {
  indent: number;
  ordered: boolean;
  content: string;
  checked?: boolean;
}

export function MarkdownRenderer({
  content,
  className = "",
}: {
  content: string;
  className?: string;
}) {
  if (!content.trim()) return null;

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === "") {
      i++;
      continue;
    }

    // 1. Fenced code block ```lang
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length && lines[i]!.trim().startsWith("```")) i++;
      blocks.push(<CodeBlock key={`code-${i}`} language={lang} code={codeLines.join("\n")} />);
      continue;
    }

    // 2. Headings (# through ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const headingText = headingMatch[2]!;
      const k = `h-${i}`;
      if (level === 1) {
        blocks.push(
          <h1
            key={k}
            className="mt-4 mb-2 border-b border-[#243427] pb-2 text-lg font-extrabold tracking-tight text-white first:mt-0"
          >
            {renderInline(headingText, k)}
          </h1>,
        );
      } else if (level === 2) {
        blocks.push(
          <h2
            key={k}
            className="mt-4 mb-1.5 text-[15px] font-bold tracking-tight text-[#eef6ea] first:mt-0"
          >
            {renderInline(headingText, k)}
          </h2>,
        );
      } else if (level === 3) {
        blocks.push(
          <h3
            key={k}
            className="mt-3 mb-1 text-sm font-bold text-[#c6f879] first:mt-0"
          >
            {renderInline(headingText, k)}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={k} className="mt-2.5 mb-1 text-xs font-bold uppercase tracking-wider text-[#9eb6a0]">
            {renderInline(headingText, k)}
          </h4>,
        );
      }
      i++;
      continue;
    }

    // 3. Horizontal rule (-- / --- / ***)
    if (isHrLine(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3.5 border-[#243227]" />);
      i++;
      continue;
    }

    // 4. GFM Table (header row + separator row)
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1]!)
    ) {
      const headers = splitTableCells(line);
      const alignments = getTableAlignments(lines[i + 1]!);
      const rows: string[][] = [];
      const tableKey = `tbl-${i}`;
      i += 2;

      while (i < lines.length && lines[i]!.trim().includes("|") && !isHrLine(lines[i]!)) {
        rows.push(splitTableCells(lines[i]!));
        i++;
      }

      blocks.push(
        <div
          key={tableKey}
          className="my-3 overflow-x-auto rounded-xl border border-[#263629] bg-[#0b110d]"
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#243427] bg-[#131d15]">
                {headers.map((h, colIdx) => {
                  const align = alignments[colIdx] || "left";
                  return (
                    <th
                      key={`${tableKey}-th-${colIdx}`}
                      style={{ textAlign: align }}
                      className="px-3 py-2 font-bold text-[#eef6ea]"
                    >
                      {renderInline(h, `${tableKey}-h-${colIdx}`)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1f2c22]">
              {rows.map((row, rIdx) => (
                <tr key={`${tableKey}-r-${rIdx}`} className="hover:bg-[#141d16]">
                  {headers.map((_, colIdx) => {
                    const align = alignments[colIdx] || "left";
                    return (
                      <td
                        key={`${tableKey}-c-${rIdx}-${colIdx}`}
                        style={{ textAlign: align }}
                        className="px-3 py-2 align-top leading-relaxed text-[#dce7da]"
                      >
                        {renderInline(row[colIdx] ?? "", `${tableKey}-rc-${rIdx}-${colIdx}`)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // 5. Blockquotes (> quote)
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      const qKey = `q-${i}`;
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={qKey}
          className="my-2.5 rounded-r-lg border-l-2 border-[#c6f879] bg-[#121b14] px-3.5 py-2 text-xs leading-relaxed text-[#cad8ca]"
        >
          {quoteLines.map((ql, idx) => (
            <p key={`${qKey}-${idx}`} className={idx > 0 ? "mt-1" : ""}>
              {renderInline(ql, `${qKey}-l-${idx}`)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // 6. Lists (*, -, +, or 1.) including task checkboxes and indented nested sub-items
    const parseListLine = (rawLine: string): ListEntry | null => {
      const ulMatch = rawLine.match(/^(\s*)([-*+])\s+(.*)$/);
      if (ulMatch) {
        const body = ulMatch[3]!;
        const checkMatch = body.match(/^\[([ xX])\]\s+(.*)$/);
        return {
          indent: ulMatch[1]!.length,
          ordered: false,
          content: checkMatch ? checkMatch[2]! : body,
          checked: checkMatch ? checkMatch[1]!.toLowerCase() === "x" : undefined,
        };
      }
      const olMatch = rawLine.match(/^(\s*)\d+[.)]\s+(.*)$/);
      if (olMatch) {
        return {
          indent: olMatch[1]!.length,
          ordered: true,
          content: olMatch[2]!,
        };
      }
      return null;
    };

    const firstList = parseListLine(line);
    if (firstList) {
      const entries: ListEntry[] = [firstList];
      const listKey = `list-${i}`;
      i++;
      while (i < lines.length) {
        const nextRaw = lines[i]!;
        if (nextRaw.trim() === "") break;
        const parsed = parseListLine(nextRaw);
        if (parsed) {
          entries.push(parsed);
          i++;
          continue;
        }
        // Continuation line indented under previous bullet
        if (/^\s{2,}\S/.test(nextRaw) && entries.length > 0) {
          const prev = entries[entries.length - 1]!;
          prev.content = `${prev.content} ${nextRaw.trim()}`;
          i++;
          continue;
        }
        break;
      }

      const baseIndent = entries[0]!.indent;
      const isOrdered = entries[0]!.ordered;
      const Tag = isOrdered ? "ol" : "ul";

      blocks.push(
        <Tag
          key={listKey}
          className={`my-2 space-y-1.5 pl-5 text-sm leading-relaxed text-[#e6efe4] ${
            isOrdered ? "list-decimal marker:font-semibold marker:text-[#c6f879]" : "list-disc marker:text-[#c6f879]"
          }`}
        >
          {entries.map((entry, idx) => {
            const nested = entry.indent - baseIndent >= 2;
            return (
              <li
                key={`${listKey}-${idx}`}
                className={nested ? "ml-5 list-[circle]" : ""}
              >
                {entry.checked !== undefined && (
                  <span
                    className={`mr-2 inline-flex h-3.5 w-3.5 items-center justify-center rounded border align-middle text-[9px] font-bold ${
                      entry.checked
                        ? "border-[#c6f879] bg-[#213123] text-[#c6f879]"
                        : "border-[#3c5640]"
                    }`}
                  >
                    {entry.checked ? "✓" : ""}
                  </span>
                )}
                {renderInline(entry.content, `${listKey}-li-${idx}`)}
              </li>
            );
          })}
        </Tag>,
      );
      continue;
    }

    // 7. Standard paragraph (gather consecutive non-block lines)
    const paraLines: string[] = [trimmed];
    const pKey = `p-${i}`;
    i++;
    while (i < lines.length) {
      const next = lines[i]!;
      const nt = next.trim();
      if (
        nt === "" ||
        nt.startsWith("```") ||
        /^(#{1,4})\s+/.test(nt) ||
        isHrLine(nt) ||
        nt.startsWith(">") ||
        parseListLine(next) !== null ||
        (nt.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(nt);
      i++;
    }

    blocks.push(
      <p key={pKey} className="my-2 text-sm leading-[1.7] text-[#e6efe4] first:mt-0 last:mb-0">
        {renderInline(paraLines.join(" "), pKey)}
      </p>,
    );
  }

  return <div className={`matrix-markdown space-y-1 ${className}`}>{blocks}</div>;
}
