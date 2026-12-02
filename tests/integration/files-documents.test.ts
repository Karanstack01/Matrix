import { describe, expect, it } from "vitest";
import { exportDocumentBuffer } from "@matrix/documents/exporter";
import { buildStructuredMarkdownDocument } from "@matrix/documents/templates";
import { extractTextFromFileBuffer } from "@matrix/tools/files/processor";

describe("Document Generation, Multi-Format Export & Extraction", () => {
  it("exports validated Markdown, HTML, CSV (formula-injection safe), JSON, XLSX, DOCX, and PDF buffers", async () => {
    const md = buildStructuredMarkdownDocument({
      type: "sop",
      title: "Customer Complaint SOP",
      organization: "Matrix Corp",
      department: "Support",
      objective: "Resolve escalations within SLA.",
    });

    const mdOut = await exportDocumentBuffer({ title: "SOP", format: "md", markdownContent: md });
    const htmlOut = await exportDocumentBuffer({ title: "SOP", format: "html", markdownContent: md });
    const csvOut = await exportDocumentBuffer({
      title: "Tracker",
      format: "csv",
      markdownContent: md,
      rows: [{ item: "=CMD()", amount: 100 }],
    });
    const xlsxOut = await exportDocumentBuffer({
      title: "Cashflow",
      format: "xlsx",
      markdownContent: md,
      rows: [{ period: "M1", closing: 5000 }],
    });
    const docxOut = await exportDocumentBuffer({ title: "SOP", format: "docx", markdownContent: md });
    const pdfOut = await exportDocumentBuffer({ title: "SOP", format: "pdf", markdownContent: md });

    expect(mdOut.validated).toBe(true);
    expect(htmlOut.validated).toBe(true);
    expect(csvOut.buffer.toString("utf8")).toContain("'=CMD()"); // neutralized Excel formula injection
    expect(xlsxOut.validated).toBe(true);
    expect(docxOut.validated).toBe(true);
    expect(pdfOut.validated).toBe(true);
    expect(pdfOut.buffer.subarray(0, 4).toString("ascii")).toBe("%PDF");

    // Round-trip XLSX text extraction
    const extractedXlsx = await extractTextFromFileBuffer("cashflow.xlsx", xlsxOut.buffer);
    expect(extractedXlsx.status).toBe("ready");
    expect(extractedXlsx.text).toContain("5000");

    // Round-trip DOCX text extraction
    const extractedDocx = await extractTextFromFileBuffer("sop.docx", docxOut.buffer);
    expect(extractedDocx.status).toBe("ready");
    expect(extractedDocx.text).toContain("Customer Complaint SOP");
  });
});
