import { repairXlsHeader } from "./repairXls";

/**
 * Universal Report Export Utility for CSV/Excel & Printable PDF
 */

export interface ExportColumn<T> {
  header: string;
  accessor: keyof T | ((row: T) => string | number | boolean | null | undefined);
}

/**
 * Exports tabular data as a downloadable CSV/Excel compatible file
 */
export function exportToCSV<T extends Record<string, any>>(
  filename: string,
  columns: ExportColumn<T>[],
  data: T[],
  title?: string,
  metadata?: Record<string, string | number>
) {
  const lines: string[] = [];

  // Optional Title & Metadata Header
  if (title) {
    lines.push(`"${title.replace(/"/g, '""')}"`);
    lines.push(`"Exported At:","${new Date().toLocaleString()}"`);
    if (metadata) {
      for (const [k, v] of Object.entries(metadata)) {
        lines.push(`"${k.replace(/"/g, '""')}","${String(v).replace(/"/g, '""')}"`);
      }
    }
    lines.push(""); // empty separator line
  }

  // Header Row
  const headerRow = columns.map((col) => `"${col.header.replace(/"/g, '""')}"`).join(",");
  lines.push(headerRow);

  // Data Rows
  for (const row of data) {
    const rowValues = columns.map((col) => {
      let val: any;
      if (typeof col.accessor === "function") {
        val = col.accessor(row);
      } else {
        val = row[col.accessor];
      }

      if (val === null || val === undefined) {
        return '""';
      }
      const strVal = String(val).replace(/"/g, '""');
      return `"${strVal}"`;
    });
    lines.push(rowValues.join(","));
  }

  // UTF-8 BOM for proper Excel encoding
  const csvContent = "\uFEFF" + lines.join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `${filename.endsWith(".csv") ? filename : `${filename}.csv`}`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Triggers a clean print-ready report preview window with styled table & metadata
 */
export function exportToPrintPDF<T extends Record<string, any>>(
  reportTitle: string,
  columns: ExportColumn<T>[],
  data: T[],
  summaryCards?: Array<{ label: string; value: string | number }>,
  filtersSummary?: string
) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    alert("Please allow popups to export printable PDF reports.");
    return;
  }

  const tableHeaderHtml = columns
    .map((col) => `<th style="padding: 8px 10px; border: 1px solid #e2e8f0; background: #f8fafc; font-size: 11px; text-transform: uppercase; text-align: left;">${col.header}</th>`)
    .join("");

  const tableRowsHtml = data
    .map((row, idx) => {
      const cells = columns
        .map((col) => {
          let val: any;
          if (typeof col.accessor === "function") {
            val = col.accessor(row);
          } else {
            val = row[col.accessor];
          }
          return `<td style="padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 11px;">${val ?? "—"}</td>`;
        })
        .join("");
      const bg = idx % 2 === 0 ? "#ffffff" : "#fbfcfe";
      return `<tr style="background: ${bg};">${cells}</tr>`;
    })
    .join("");

  const summaryCardsHtml = summaryCards
    ? `<div style="display: flex; gap: 12px; margin-bottom: 20px; flex-wrap: wrap;">
        ${summaryCards
          .map(
            (c) => `
          <div style="flex: 1; min-width: 140px; padding: 10px 14px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc;">
            <div style="font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 600;">${c.label}</div>
            <div style="font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 2px;">${c.value}</div>
          </div>
        `
          )
          .join("")}
      </div>`
    : "";

  const htmlContent = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>${reportTitle} - Official Export</title>
        <meta charset="utf-8" />
        <style>
          @page { size: A4 landscape; margin: 15mm; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1e293b; margin: 0; padding: 15px; }
          .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; border-bottom: 2px solid #047857; padding-bottom: 10px; }
          .title { font-size: 20px; font-weight: 800; color: #065f46; margin: 0 0 4px 0; }
          .subtitle { font-size: 11px; color: #64748b; margin: 0; }
          .meta { text-align: right; font-size: 11px; color: #475569; }
          table { width: 100%; border-collapse: collapse; margin-top: 10px; }
          .footer { margin-top: 24px; font-size: 10px; color: #94a3b8; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 8px; }
          @media print {
            body { padding: 0; }
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <h1 class="title">${reportTitle}</h1>
            <p class="subtitle">Operational Report</p>
            ${filtersSummary ? `<p style="font-size: 10px; color: #047857; margin: 4px 0 0 0; font-weight: 600;">Active Filter: ${filtersSummary}</p>` : ""}
          </div>
          <div class="meta">
            <div><strong>Generated:</strong> ${new Date().toLocaleString()}</div>
            <div><strong>Total Records:</strong> ${data.length}</div>
          </div>
        </div>

        ${summaryCardsHtml}

        <table>
          <thead>
            <tr>${tableHeaderHtml}</tr>
          </thead>
          <tbody>
            ${tableRowsHtml || `<tr><td colspan="${columns.length}" style="text-align: center; padding: 20px; color: #64748b;">No records match the selected filter criteria.</td></tr>`}
          </tbody>
        </table>

        <div class="footer">
          Confidential • Applicant Processing & Operations Report • Page 1 of 1
        </div>

        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 300);
          };
        </script>
      </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(htmlContent);
  printWindow.document.close();
}

export interface BackendSpreadsheetDownloadResult {
  filename: string;
  format: "xlsx" | "xls" | "csv" | "pdf";
}

function base64ToUint8Array(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/^data:[^;]+;base64,/i, "").trim();
    if (!clean || !/^[A-Za-z0-9+/=\r\n]+$/.test(clean)) return null;
    const bin = typeof atob === "function" ? atob(clean) : Buffer.from(clean, "base64").toString("binary");
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function isByteArray(val: unknown): val is number[] {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    val.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 255)
  );
}

/**
 * Resolves the true binary/text format and filename for a backend spreadsheet or document blob,
 * preventing extension/format mismatches (e.g., an OOXML .xlsx stream downloaded with a .xls name,
 * or a UTF-8 BOM corrupting a binary BIFF .xls stream).
 */
export async function prepareBackendSpreadsheetDownload(
  blob: Blob,
  fallbackBaseName = "commissions_report"
): Promise<{ blob: Blob; filename: string; format: "xlsx" | "xls" | "csv" | "pdf" }> {
  const serverFilename = (blob as any)?.filename as string | undefined;
  let workingBlob = blob;

  // 0. Guard against JSON envelopes or JSON-serialized byte arrays mistakenly wrapped as a Blob
  try {
    const headBytes = new Uint8Array(await workingBlob.slice(0, 64).arrayBuffer());
    const headText = new TextDecoder("utf-8", { fatal: false }).decode(headBytes).trimStart();
    if (headText.startsWith("{") || headText.startsWith("[")) {
      const fullText = (await workingBlob.text()).trim();
      const parsed = JSON.parse(fullText);
      if (isByteArray(parsed)) {
        workingBlob = new Blob([new Uint8Array(parsed)]);
      } else if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const errText =
          parsed.detail ||
          parsed.error ||
          parsed.exception ||
          (parsed.exc_type ? parsed.message : undefined);
        if (typeof errText === "string" && errText.trim()) {
          throw new Error(errText);
        }
        const candidate = parsed.filecontent ?? parsed.content ?? parsed.data ?? parsed.message;
        if (isByteArray(candidate)) {
          workingBlob = new Blob([new Uint8Array(candidate)]);
        } else if (typeof candidate === "string") {
          const decoded = base64ToUint8Array(candidate);
          if (decoded) {
            workingBlob = new Blob([decoded as BlobPart]);
          }
        }
      }
    }
  } catch (err: any) {
    if (err instanceof Error && !(err instanceof SyntaxError)) {
      throw err;
    }
  }

  // Inspect leading bytes for magic signatures & text markers
  let headerBytes = new Uint8Array(0);
  let headerText = "";
  try {
    headerBytes = new Uint8Array(await workingBlob.slice(0, 512).arrayBuffer());
    headerText = new TextDecoder("utf-8", { fatal: false }).decode(headerBytes).trimStart().toLowerCase();
  } catch {
    headerBytes = new Uint8Array(0);
    headerText = "";
  }

  // 1. Check if the blob is a PDF (%PDF)
  const isPdf =
    workingBlob.type.includes("pdf") ||
    serverFilename?.toLowerCase().endsWith(".pdf") ||
    (headerBytes.length >= 4 &&
      headerBytes[0] === 0x25 &&
      headerBytes[1] === 0x50 &&
      headerBytes[2] === 0x44 &&
      headerBytes[3] === 0x46);

  if (isPdf) {
    const base = (serverFilename || fallbackBaseName).replace(/\.(xlsx?|csv|txt|pdf)$/i, "");
    return { blob: workingBlob, filename: `${base}.pdf`, format: "pdf" };
  }

  // 2. Detect OOXML XLSX (PK\x03\x04 ZIP header or OpenXML MIME)
  const isZipXlsx =
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x50 &&
    headerBytes[1] === 0x4b &&
    headerBytes[2] === 0x03 &&
    headerBytes[3] === 0x04;

  // 3. Detect legacy BIFF .xls (OLE2 compound header D0 CF 11 E0) or HTML/SpreadsheetML XML .xls
  const isOle2Xls =
    headerBytes.length >= 4 &&
    headerBytes[0] === 0xd0 &&
    headerBytes[1] === 0xcf &&
    headerBytes[2] === 0x11 &&
    headerBytes[3] === 0xe0;

  const isHtmlOrXmlXls =
    headerText.startsWith("<html") ||
    headerText.startsWith("<!doctype html") ||
    headerText.startsWith("<table") ||
    headerText.startsWith("<?xml") ||
    headerText.startsWith("<workbook");

  let format: "xlsx" | "xls" | "csv";
  if (
    isZipXlsx ||
    (!isOle2Xls &&
      !isHtmlOrXmlXls &&
      (workingBlob.type.includes("openxmlformats") || workingBlob.type.includes("spreadsheetml")))
  ) {
    format = "xlsx";
  } else if (isOle2Xls || isHtmlOrXmlXls) {
    format = "xls";
  } else {
    format = "csv";
  }

  const expectedExt = `.${format}`;
  const rawName = serverFilename || fallbackBaseName;
  const base = rawName.replace(/\.(xlsx?|csv|txt|pdf)$/i, "");
  const filename = `${base}${expectedExt}`;

  let finalBlob = workingBlob;
  // 4. A binary .xls with the backend's header faults is made openable
  if (isOle2Xls && format === "xls") {
    const repaired = repairXlsHeader(new Uint8Array(await workingBlob.arrayBuffer()));
    if (repaired) finalBlob = new Blob([repaired], { type: "application/vnd.ms-excel" });
  }
  // 5. For CSV only, ensure UTF-8 BOM (\uFEFF) is present for Microsoft Excel rendering
  if (format === "csv") {
    const hasBom =
      headerBytes.length >= 3 &&
      headerBytes[0] === 0xef &&
      headerBytes[1] === 0xbb &&
      headerBytes[2] === 0xbf;

    if (!hasBom) {
      finalBlob = new Blob(["\uFEFF", workingBlob], { type: "text/csv;charset=utf-8;" });
    }
  }

  return { blob: finalBlob, filename, format };
}

/**
 * Downloads a raw binary blob exactly as received from the backend,
 * extracting filename from Content-Disposition if present, without
 * performing any CSV conversions, BOM additions, or text re-wrapping.
 */
export function downloadDirectBlob(
  blob: Blob,
  fallbackBaseName = "report_export",
  defaultExt?: string
): string {
  const serverFilename = (blob as any)?.filename as string | undefined;
  let filename = serverFilename || fallbackBaseName;

  if (defaultExt) {
    const ext = defaultExt.startsWith(".") ? defaultExt : `.${defaultExt}`;
    if (!filename.toLowerCase().endsWith(ext.toLowerCase())) {
      filename = `${filename}${ext}`;
    }
  }

  if (typeof window !== "undefined") {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }

  return filename;
}

/**
 * Downloads a spreadsheet or document stream returned by the backend.
 * Detects PDF, OOXML (.xlsx), BIFF/HTML/XML (.xls), and CSV formats from payload bytes
 * and aligns the downloaded extension so Excel opens it cleanly without corruption warnings.
 */
export async function downloadBackendSpreadsheet(
  blob: Blob,
  fallbackBaseName = "commissions_report"
): Promise<BackendSpreadsheetDownloadResult> {
  const { blob: finalBlob, filename, format } = await prepareBackendSpreadsheetDownload(
    blob,
    fallbackBaseName
  );

  if (typeof window !== "undefined") {
    const url = window.URL.createObjectURL(finalBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }

  return { filename, format };
}

