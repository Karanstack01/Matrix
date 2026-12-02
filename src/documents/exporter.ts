import ExcelJS from "exceljs";
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from "docx";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type ExportFormat = "md" | "html" | "csv" | "json" | "xlsx" | "docx" | "pdf";

export interface ExportedFile {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  validated: boolean;
  byteLength: number;
}

function sanitizeBaseFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "matrix-document"
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineHtml(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*\s][^*]*?)\*/g, "<em>$1</em>");
}

function markdownToSimpleHtml(title: string, markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const t = line.trim();

    if (t === "") {
      i++;
      continue;
    }

    if (/^(-{2,}|\*{3,})$/.test(t)) {
      out.push("<hr/>");
      i++;
      continue;
    }

    const hm = t.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      const lvl = hm[1]!.length;
      out.push(`<h${lvl}>${renderInlineHtml(hm[2]!)}</h${lvl}>`);
      i++;
      continue;
    }

    // GFM Table
    if (
      t.includes("|") &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]{3,}\|?$/.test(lines[i + 1]!.trim())
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(line);
      out.push("<table><thead><tr>");
      for (const h of headers) out.push(`<th>${renderInlineHtml(h)}</th>`);
      out.push("</tr></thead><tbody>");
      i += 2;
      while (i < lines.length && lines[i]!.trim().includes("|")) {
        const cols = parseRow(lines[i]!);
        out.push("<tr>");
        for (let c = 0; c < headers.length; c++) {
          out.push(`<td>${renderInlineHtml(cols[c] ?? "")}</td>`);
        }
        out.push("</tr>");
        i++;
      }
      out.push("</tbody></table>");
      continue;
    }

    if (t.startsWith(">")) {
      out.push(`<blockquote>${renderInlineHtml(t.replace(/^>\s?/, ""))}</blockquote>`);
      i++;
      continue;
    }

    if (/^[-*+]\s+/.test(t)) {
      out.push("<ul>");
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]!.trim())) {
        out.push(`<li>${renderInlineHtml(lines[i]!.trim().replace(/^[-*+]\s+/, ""))}</li>`);
        i++;
      }
      out.push("</ul>");
      continue;
    }

    if (/^\d+[.)]\s+/.test(t)) {
      out.push("<ol>");
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i]!.trim())) {
        out.push(`<li>${renderInlineHtml(lines[i]!.trim().replace(/^\d+[.)]\s+/, ""))}</li>`);
        i++;
      }
      out.push("</ol>");
      continue;
    }

    out.push(`<p>${renderInlineHtml(t)}</p>`);
    i++;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: Manrope, system-ui, sans-serif; max-width: 880px; margin: 40px auto; padding: 0 24px; color: #111a13; line-height: 1.65; }
  h1, h2, h3, h4 { letter-spacing: -0.02em; color: #0b140a; margin-top: 1.4em; }
  h1 { border-bottom: 2px solid #c6f879; padding-bottom: 8px; }
  hr { border: 0; border-top: 1px solid #d7e2d5; margin: 20px 0; }
  ul, ol { padding-left: 22px; }
  li { margin: 4px 0; }
  code { background: #edf1eb; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
  blockquote { border-left: 3px solid #2f6c3a; background: #f3f7f2; padding: 8px 14px; margin: 12px 0; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px; }
  th, td { border: 1px solid #cdd9cc; padding: 8px 12px; text-align: left; }
  th { background: #edf1eb; font-weight: 700; }
</style>
</head>
<body>
${out.join("\n")}
</body>
</html>`;
}

export async function exportDocumentBuffer(params: {
  title: string;
  format: ExportFormat;
  markdownContent: string;
  rows?: Array<Record<string, unknown>>;
}): Promise<ExportedFile> {
  const base = sanitizeBaseFilename(params.title);

  switch (params.format) {
    case "md": {
      const buf = Buffer.from(params.markdownContent, "utf8");
      return {
        filename: `${base}.md`,
        mimeType: "text/markdown; charset=utf-8",
        buffer: buf,
        validated: buf.length > 0,
        byteLength: buf.length,
      };
    }
    case "html": {
      const html = markdownToSimpleHtml(params.title, params.markdownContent);
      const buf = Buffer.from(html, "utf8");
      return {
        filename: `${base}.html`,
        mimeType: "text/html; charset=utf-8",
        buffer: buf,
        validated: html.includes("<!doctype html>"),
        byteLength: buf.length,
      };
    }
    case "json": {
      const payload = JSON.stringify(
        {
          title: params.title,
          generatedAt: new Date().toISOString(),
          content: params.markdownContent,
          rows: params.rows ?? [],
        },
        null,
        2,
      );
      const buf = Buffer.from(payload, "utf8");
      return {
        filename: `${base}.json`,
        mimeType: "application/json; charset=utf-8",
        buffer: buf,
        validated: Boolean(JSON.parse(payload)),
        byteLength: buf.length,
      };
    }
    case "csv": {
      const rows: Array<Record<string, unknown>> =
        params.rows && params.rows.length > 0
          ? params.rows
          : params.markdownContent
              .split(/\r?\n/)
              .filter(Boolean)
              .map((line, i) => ({ line: i + 1, text: line }));
      const headers = Object.keys(rows[0] ?? { text: "" });
      const escapeCsv = (val: unknown) => {
        const s = String(val ?? "");
        // Prevent CSV spreadsheet formula injection
        const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const csv = [
        headers.map(escapeCsv).join(","),
        ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(",")),
      ].join("\n");
      const buf = Buffer.from(csv, "utf8");
      return {
        filename: `${base}.csv`,
        mimeType: "text/csv; charset=utf-8",
        buffer: buf,
        validated: buf.length > 0,
        byteLength: buf.length,
      };
    }
    case "xlsx": {
      const wb = new ExcelJS.Workbook();
      wb.creator = "MATRIX AI Operating System";
      wb.created = new Date();
      const ws = wb.addWorksheet("MATRIX Export");
      if (params.rows && params.rows.length > 0) {
        const headers = Object.keys(params.rows[0]!);
        ws.addRow(headers);
        ws.getRow(1).font = { bold: true };
        for (const r of params.rows) {
          ws.addRow(headers.map((h) => r[h] ?? ""));
        }
      } else {
        ws.addRow(["Section / Content"]);
        ws.getRow(1).font = { bold: true };
        for (const line of params.markdownContent.split(/\r?\n/)) {
          ws.addRow([line]);
        }
      }
      const arrayBuf = await wb.xlsx.writeBuffer();
      const buf = Buffer.from(arrayBuf);
      // Validate ZIP/OOXML magic header PK\x03\x04
      const validated = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
      return {
        filename: `${base}.xlsx`,
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: buf,
        validated,
        byteLength: buf.length,
      };
    }
    case "docx": {
      const paragraphs = params.markdownContent.split(/\r?\n/).map((line) => {
        if (line.startsWith("# ")) {
          return new Paragraph({
            text: line.slice(2),
            heading: HeadingLevel.HEADING_1,
          });
        }
        if (line.startsWith("## ")) {
          return new Paragraph({
            text: line.slice(3),
            heading: HeadingLevel.HEADING_2,
          });
        }
        return new Paragraph({
          children: [new TextRun(line)],
        });
      });

      const doc = new Document({
        sections: [{ children: paragraphs }],
      });
      const buf = await Packer.toBuffer(doc);
      const validated = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
      return {
        filename: `${base}.docx`,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: buf,
        validated,
        byteLength: buf.length,
      };
    }
    case "pdf": {
      const pdfDoc = await PDFDocument.create();
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      let page = pdfDoc.addPage([595, 842]);
      let y = 790;

      const drawWrapped = (text: string, isHeading = false) => {
        const clean = text.replace(/[^\x20-\x7E]/g, " ");
        const maxWidth = 505;
        const size = isHeading ? 14 : 10;
        const activeFont = isHeading ? bold : font;
        const words = clean.split(" ");
        let current = "";
        for (const w of words) {
          const candidate = current ? `${current} ${w}` : w;
          if (activeFont.widthOfTextAtSize(candidate, size) > maxWidth) {
            if (y < 60) {
              page = pdfDoc.addPage([595, 842]);
              y = 790;
            }
            page.drawText(current, {
              x: 45,
              y,
              size,
              font: activeFont,
              color: rgb(0.07, 0.1, 0.08),
            });
            y -= size + 5;
            current = w;
          } else {
            current = candidate;
          }
        }
        if (current) {
          if (y < 60) {
            page = pdfDoc.addPage([595, 842]);
            y = 790;
          }
          page.drawText(current, {
            x: 45,
            y,
            size,
            font: activeFont,
            color: rgb(0.07, 0.1, 0.08),
          });
          y -= size + 6;
        }
      };

      drawWrapped(params.title, true);
      y -= 6;
      for (const line of params.markdownContent.split(/\r?\n/)) {
        if (!line.trim()) {
          y -= 6;
          continue;
        }
        const isHeading = line.startsWith("#");
        drawWrapped(line.replace(/^#+\s*/, ""), isHeading);
      }

      const bytes = await pdfDoc.save();
      const buf = Buffer.from(bytes);
      const validated = buf.subarray(0, 4).toString("ascii") === "%PDF";
      return {
        filename: `${base}.pdf`,
        mimeType: "application/pdf",
        buffer: buf,
        validated,
        byteLength: buf.length,
      };
    }
  }
}
