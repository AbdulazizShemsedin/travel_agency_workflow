/**
 * General LMIS Status Report & Detail-Page Text Scanner
 *
 * Self-contained inside `scanPageForLmisReport` so `chrome.scripting.executeScript`
 * can inject it cleanly without closure dependencies.
 *
 * Purpose:
 * - Extracts structured JSON rows when an ordinary LMIS status/report table is visible
 *   (or copies visible page text as a report payload for detail-page / line-parser fallback).
 * - Used exclusively with `agency_tracking.api.clearance.write?op=import_lmis_report`
 *   (NEVER marks clearance steps Issued).
 */

export interface LmisReportScanResult {
  hasReportTable: boolean;
  pageUrl: string;
  pageTitle: string;
  detectedColumns: string[];
  structuredRows: Array<Record<string, string>>;
  pageText: string;
  /** Payload sent verbatim to `import_lmis_report` (`report` field). */
  reportPayload: string;
  previewSummaryText: string;
}

export function scanPageForLmisReport(rootDoc?: Document): LmisReportScanResult {
  const doc = rootDoc || document;
  const cleanText = (v: unknown): string =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim();

  const pageUrl = doc.location?.href || "";
  const pageTitle = cleanText(doc.title);

  // Extract structured table rows if a report/status table with known headers is present
  const KNOWN_REPORT_HEADER_TOKENS = [
    "passport",
    "status",
    "application status",
    "reason",
    "remark",
    "labor name",
    "labour name",
    "full name",
    "labor id",
    "labour id",
    "agency",
    "taken by",
    "phone",
    "date",
  ];

  const structuredRows: Array<Record<string, string>> = [];
  let detectedColumns: string[] = [];

  const queryRoot: any =
    typeof doc.querySelectorAll === "function"
      ? doc
      : doc.body || doc.documentElement;
  const tables: Element[] =
    queryRoot && typeof queryRoot.querySelectorAll === "function"
      ? Array.from(queryRoot.querySelectorAll("table"))
      : [];
  for (const tbl of tables) {
    const headerRow =
      tbl.querySelector("thead tr") || tbl.querySelector("tr");
    if (!headerRow) continue;
    const headers = Array.from(headerRow.querySelectorAll("th, td")).map((c) =>
      cleanText(c.textContent)
    );
    if (headers.length < 2) continue;

    const lowerHeaders = headers.map((h) => h.toLowerCase());
    const hasPassport = lowerHeaders.some((h) => h.includes("passport"));
    const hasStatusOrReason = lowerHeaders.some(
      (h) => h.includes("status") || h.includes("reason") || h.includes("remark")
    );
    const matchesKnown = lowerHeaders.filter((h) =>
      KNOWN_REPORT_HEADER_TOKENS.some((tok) => h.includes(tok))
    ).length;

    if (!hasPassport || (!hasStatusOrReason && matchesKnown < 3)) {
      continue;
    }

    const bodyRows = tbl.querySelector("tbody")
      ? Array.from(tbl.querySelectorAll("tbody tr"))
      : Array.from(tbl.querySelectorAll("tr")).slice(1);

    if (bodyRows.length === 0) continue;

    detectedColumns = headers;
    for (const tr of bodyRows) {
      const cells = Array.from(tr.querySelectorAll("td, th")).map((c) =>
        cleanText(c.textContent)
      );
      if (cells.length === 0 || cells.every((c) => !c)) continue;
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h) obj[h] = cells[i] ?? "";
      });
      structuredRows.push(obj);
    }
    break;
  }

  const bodyEl = doc.body || doc.documentElement;
  const rawInnerText = bodyEl
    ? String((bodyEl as HTMLElement).innerText || bodyEl.textContent || "").trim()
    : "";
  // Normalize excessive blank lines while keeping single newlines & tabs intact for line/table parsing
  const pageText = rawInnerText
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const hasReportTable = structuredRows.length > 0;
  const reportPayload = hasReportTable
    ? JSON.stringify(structuredRows)
    : pageText;

  return {
    hasReportTable,
    pageUrl,
    pageTitle,
    detectedColumns,
    structuredRows,
    pageText,
    reportPayload,
    previewSummaryText: hasReportTable
      ? `Found status report table (${structuredRows.length} rows).`
      : "Prepared page text for status report check.",
  };
}
