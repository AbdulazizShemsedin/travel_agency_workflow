/**
 * Adaptive Semantic Detector & Extractor for Ethiopian LMIS Contracts Tables.
 *
 * Designed so the exact same self-contained `scanPageDomForContracts` function
 * runs inside active Chrome tabs via `chrome.scripting.executeScript` and inside
 * Node/DOM unit tests without URL-path or rigid CSS-selector dependencies.
 */

import type { LmisColumnMapping, LmisContractFieldKey } from "./lmisConfig";

export interface ExtractedLmisContractRecord {
  line: number;
  labor_name: string;
  labor_id: string;
  job_position: string;
  passport_no: string;
  return_status: string;
}

export interface DetectedCandidateTable {
  candidateId: string;
  structureType: "html_table" | "aria_grid" | "div_grid";
  contextLabel: string;
  hasContractsContext: boolean;
  headers: string[];
  headerSignature: string;
  rowCount: number;
  rawRows: string[][];
  autoMapping: LmisColumnMapping;
  mappingSource: "auto" | "remembered";
  unresolvedRequiredFields: LmisContractFieldKey[];
  confidence: "high" | "needs_confirmation" | "needs_mapping" | "low";
  confidenceReasons: string[];
  score: number;
  paginationDetected: boolean;
  paginationControlLabel?: string;
  virtualScrollDetected: boolean;
}

export interface LmisDomScanResult {
  pageUrl: string;
  pageTitle: string;
  candidates: DetectedCandidateTable[];
  recommendedCandidateId: string | null;
}

export interface LmisContractsExportBundle {
  format: "ethiopian_lmis_contracts_v1";
  source: "ethiopian_lmis_contracts";
  exported_at: string;
  source_host: string;
  source_url: string;
  mapping_mode: "auto" | "remembered" | "manual_confirmed";
  confirmed_contracts_table: true;
  records: ExtractedLmisContractRecord[];
}

export const REQUIRED_CONTRACT_FIELDS: readonly LmisContractFieldKey[] = [
  "laborName",
  "laborId",
  "passportNo",
];

export const ALL_CONTRACT_FIELDS: readonly {
  key: LmisContractFieldKey;
  label: string;
  required: boolean;
}[] = [
  { key: "laborName", label: "Labor Name", required: true },
  { key: "laborId", label: "Labor ID", required: true },
  { key: "passportNo", label: "Passport No", required: true },
  { key: "jobPosition", label: "Job Position", required: false },
  { key: "returnStatus", label: "Return Status", required: false },
];

/**
 * Self-contained DOM scanner suitable for `chrome.scripting.executeScript({ func })`.
 * Pass a Document in unit tests; in Chrome tabs `rootDoc` defaults to `document`.
 */
export function scanPageDomForContracts(
  savedMappingsBySig: Record<string, LmisColumnMapping> = {},
  rootDoc?: Document
): LmisDomScanResult {
  const doc = rootDoc || document;

  const cleanText = (v: string | null | undefined): string =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim();

  const normalizeHeader = (h: string): string =>
    cleanText(h)
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/[^\w\s]/g, "")
      .replace(/\s+/g, " ");

  const ALIASES: Record<LmisContractFieldKey, string[]> = {
    laborName: [
      "labor name",
      "labour name",
      "worker name",
      "employee name",
      "candidate name",
      "applicant name",
      "full name",
      "worker",
      "employee",
      "name",
    ],
    laborId: [
      "labor id",
      "labour id",
      "worker id",
      "labor reference",
      "labour reference",
      "labor no",
      "labour no",
      "labor number",
      "labour number",
    ],
    jobPosition: [
      "job position",
      "occupation",
      "position",
      "job title",
      "profession",
      "job",
      "role",
    ],
    passportNo: [
      "passport no",
      "passport number",
      "passport",
      "passport id",
      "pp no",
      "pp number",
    ],
    returnStatus: [
      "return status",
      "return information",
      "return info",
      "return",
    ],
  };

  const matchHeaderToField = (headerText: string): LmisContractFieldKey | null => {
    const norm = normalizeHeader(headerText);
    if (!norm) return null;

    // Exact alias match first
    for (const key of Object.keys(ALIASES) as LmisContractFieldKey[]) {
      if (ALIASES[key].some((alias) => normalizeHeader(alias) === norm)) {
        return key;
      }
    }

    // Controlled phrase containment fallback (never map generic "id" alone to laborId)
    if (/\blabou?r\b/.test(norm) && /\b(id|ref|reference|no|number)\b/.test(norm)) {
      return "laborId";
    }
    if (/\bworker\b/.test(norm) && /\bid\b/.test(norm)) {
      return "laborId";
    }
    if (/\bpassport\b/.test(norm) && !/\b(issue|expiry|exp|date|place)\b/.test(norm)) {
      return "passportNo";
    }
    if (/\b(labou?r|worker|employee)\b/.test(norm) && /\bname\b/.test(norm)) {
      return "laborName";
    }
    if (/\b(job\s*position|occupation|profession)\b/.test(norm)) {
      return "jobPosition";
    }
    if (/\breturn\b/.test(norm) && /\b(status|info|information)\b/.test(norm)) {
      return "returnStatus";
    }
    return null;
  };

  const getContextForElement = (el: Element): { label: string; hasContractsContext: boolean } => {
    const snippets: string[] = [];

    if (el.tagName.toLowerCase() === "table") {
      const cap = el.querySelector("caption");
      if (cap?.textContent) snippets.push(cleanText(cap.textContent));
    }

    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) snippets.push(cleanText(ariaLabel));

    // Walk up up to 4 ancestors checking headings, active tabs, and breadcrumbs
    let cur: Element | null = el;
    for (let depth = 0; depth < 4 && cur; depth++) {
      let prev = cur.previousElementSibling;
      let checkedSibs = 0;
      while (prev && checkedSibs < 3) {
        if (/^H[1-6]$/.test(prev.tagName) || prev.getAttribute("role") === "heading") {
          const txt = cleanText(prev.textContent);
          if (txt) snippets.push(txt);
        } else {
          const innerHeading = prev.querySelector("h1,h2,h3,h4,[role='heading']");
          if (innerHeading?.textContent) snippets.push(cleanText(innerHeading.textContent));
        }
        prev = prev.previousElementSibling;
        checkedSibs++;
      }

      const ownHeading = cur.querySelector(
        ":scope > h1, :scope > h2, :scope > h3, :scope > .card-header, :scope > .panel-heading"
      );
      if (ownHeading?.textContent) {
        snippets.push(cleanText(ownHeading.textContent));
      }
      cur = cur.parentElement;
    }

    const activeNav = doc.querySelector(
      "[aria-current='page'], .active[role='tab'], .nav-link.active, .ant-tabs-tab-active"
    );
    if (activeNav?.textContent) snippets.push(cleanText(activeNav.textContent));
    if (doc.title) snippets.push(cleanText(doc.title));

    const uniqueSnippets = Array.from(new Set(snippets.filter(Boolean)));
    const label = uniqueSnippets[0] || "Detected Table";
    const combined = `${uniqueSnippets.join(" ")} ${doc.location?.pathname || ""}`.toLowerCase();
    const hasContractsContext = /\bcontracts?\b|\bemployment\s+requests?\b/.test(combined);

    return { label, hasContractsContext };
  };

  const detectPaginationAndScroll = (
    tableEl: Element
  ): {
    paginationDetected: boolean;
    paginationControlLabel?: string;
    virtualScrollDetected: boolean;
  } => {
    let container: Element | null = tableEl.parentElement;
    let virtualScrollDetected = false;
    for (let d = 0; d < 3 && container; d++) {
      const styleOverflow = (container as HTMLElement).style?.overflowY || "";
      if (
        styleOverflow === "auto" ||
        styleOverflow === "scroll" ||
        (container.scrollHeight > 0 &&
          container.clientHeight > 0 &&
          container.scrollHeight > container.clientHeight + 24)
      ) {
        virtualScrollDetected = true;
      }
      container = container.parentElement;
    }

    const searchScope: Element = tableEl.parentElement?.parentElement || tableEl.parentElement || doc.body;
    const controls = Array.from(
      searchScope.querySelectorAll("button, a, [role='button']")
    );
    for (const ctrl of controls) {
      if (ctrl.closest("table")) continue;
      const txt = cleanText(ctrl.textContent);
      const aria = cleanText(ctrl.getAttribute("aria-label"));
      const combined = `${txt} ${aria}`.trim().toLowerCase();
      if (
        /^(next|load more|show more|more rows|›|»|>)$/.test(combined) ||
        /\bnext page\b|\bload more\b/.test(combined)
      ) {
        const disabled =
          (ctrl as HTMLButtonElement).disabled ||
          ctrl.getAttribute("aria-disabled") === "true" ||
          ctrl.classList.contains("disabled");
        if (!disabled) {
          return {
            paginationDetected: true,
            paginationControlLabel: txt || aria || "Next",
            virtualScrollDetected,
          };
        }
      }
    }

    return { paginationDetected: false, virtualScrollDetected };
  };

  interface RawExtractedGrid {
    el: Element;
    structureType: "html_table" | "aria_grid" | "div_grid";
    headers: string[];
    rawRows: string[][];
  }

  const rawGrids: RawExtractedGrid[] = [];
  const seenElements = new Set<Element>();

  // 1. Standard HTML <table>
  for (const table of Array.from(doc.querySelectorAll("table"))) {
    if (seenElements.has(table)) continue;
    seenElements.add(table);

    let headers: string[] = [];
    const rawRows: string[][] = [];

    const theadHeaders = Array.from(table.querySelectorAll("thead tr")).pop();
    if (theadHeaders) {
      headers = Array.from(theadHeaders.querySelectorAll("th, td")).map((c) =>
        cleanText(c.textContent)
      );
    }

    const bodyRows = theadHeaders
      ? Array.from(table.querySelectorAll("tbody tr"))
      : Array.from(table.querySelectorAll("tr"));

    for (let rIdx = 0; rIdx < bodyRows.length; rIdx++) {
      const tr = bodyRows[rIdx];
      if (tr.closest("thead") || tr.closest("tfoot")) continue;
      const cells = Array.from(tr.querySelectorAll("th, td"));
      if (cells.length === 0) continue;

      if (headers.length === 0 && rIdx === 0) {
        const allTh = cells.every((c) => c.tagName.toLowerCase() === "th");
        if (allTh || cells.length >= 3) {
          headers = cells.map((c) => cleanText(c.textContent));
          continue;
        }
      }

      const rowVals = cells.map((c) => cleanText(c.textContent));
      if (rowVals.some(Boolean)) {
        rawRows.push(rowVals);
      }
    }

    if (headers.length >= 3 && rawRows.length > 0) {
      rawGrids.push({ el: table, structureType: "html_table", headers, rawRows });
    }
  }

  // 2. ARIA [role="table"], [role="grid"], [role="treegrid"]
  for (const grid of Array.from(
    doc.querySelectorAll("[role='table'], [role='grid'], [role='treegrid']")
  )) {
    if (seenElements.has(grid) || grid.closest("table")) continue;
    seenElements.add(grid);

    const headerCells = Array.from(grid.querySelectorAll("[role='columnheader']"));
    const headers = headerCells.map((c) => cleanText(c.textContent));
    const allAriaRows = Array.from(grid.querySelectorAll("[role='row']"));
    const rawRows: string[][] = [];

    for (const r of allAriaRows) {
      if (r.querySelector("[role='columnheader']")) continue;
      const cells = Array.from(r.querySelectorAll("[role='cell'], [role='gridcell']"));
      if (cells.length === 0) continue;
      const vals = cells.map((c) => cleanText(c.textContent));
      if (vals.some(Boolean)) rawRows.push(vals);
    }

    if (headers.length >= 3 && rawRows.length > 0) {
      rawGrids.push({ el: grid, structureType: "aria_grid", headers, rawRows });
    }
  }

  // 3. Structural DIV/flex/grid data tables not using <table> or ARIA grid
  for (const container of Array.from(
    doc.querySelectorAll("[data-table], .data-table, .contracts-table, [class*='table-container'], [class*='datagrid']")
  )) {
    if (
      seenElements.has(container) ||
      container.querySelector("table, [role='table'], [role='grid']")
    ) {
      continue;
    }
    const headerRow = container.querySelector("[data-row='header'], .table-header, .grid-header, thead");
    const dataRowEls = Array.from(
      container.querySelectorAll("[data-row='item'], .table-row, .grid-row")
    );
    if (!headerRow || dataRowEls.length === 0) continue;

    const headers = Array.from(headerRow.children).map((c) => cleanText(c.textContent));
    const rawRows = dataRowEls
      .map((r) => Array.from(r.children).map((c) => cleanText(c.textContent)))
      .filter((vals) => vals.some(Boolean));

    if (headers.length >= 3 && rawRows.length > 0) {
      seenElements.add(container);
      rawGrids.push({ el: container, structureType: "div_grid", headers, rawRows });
    }
  }

  const candidates: DetectedCandidateTable[] = rawGrids.map((grid, idx) => {
    const headerSignature = grid.headers.map(normalizeHeader).join("|");
    const remembered = savedMappingsBySig[headerSignature];

    let mapping: LmisColumnMapping = {};
    let mappingSource: "auto" | "remembered" = "auto";

    if (remembered && Object.keys(remembered).length > 0) {
      mapping = { ...remembered };
      mappingSource = "remembered";
    } else {
      const usedCols = new Set<number>();
      grid.headers.forEach((h, colIdx) => {
        const matched = matchHeaderToField(h);
        if (matched && mapping[matched] === undefined && !usedCols.has(colIdx)) {
          mapping[matched] = colIdx;
          usedCols.add(colIdx);
        }
      });
    }

    const unresolvedRequiredFields = (
      ["laborName", "laborId", "passportNo"] as LmisContractFieldKey[]
    ).filter((f) => mapping[f] === undefined);

    const { label, hasContractsContext } = getContextForElement(grid.el);
    const { paginationDetected, paginationControlLabel, virtualScrollDetected } =
      detectPaginationAndScroll(grid.el);

    const mappedCount = Object.keys(mapping).length;
    const hasPassportPattern =
      mapping.passportNo !== undefined &&
      grid.rawRows.some((r) => /^[A-Z]{1,2}\d{5,9}$/i.test((r[mapping.passportNo!] || "").replace(/[\s-]/g, "")));
    const hasLaborIdPattern =
      mapping.laborId !== undefined &&
      grid.rawRows.some((r) => /\d{4,}/.test(r[mapping.laborId!] || ""));

    let score = mappedCount * 15;
    if (hasContractsContext) score += 25;
    if (mapping.laborId !== undefined) score += 15;
    if (mapping.returnStatus !== undefined) score += 10;
    if (mapping.jobPosition !== undefined) score += 10;
    if (hasPassportPattern) score += 5;
    if (hasLaborIdPattern) score += 5;

    const reasons: string[] = [];
    if (hasContractsContext) {
      reasons.push("Contracts heading/context detected");
    } else {
      reasons.push("No explicit 'Contracts' heading context found");
    }
    if (unresolvedRequiredFields.length > 0) {
      reasons.push(`Unresolved required field(s): ${unresolvedRequiredFields.join(", ")}`);
    } else {
      reasons.push("All required columns (Labor Name, Labor ID, Passport No) mapped");
    }
    if (mappingSource === "remembered") {
      reasons.push("Using remembered host layout mapping");
    }

    let confidence: DetectedCandidateTable["confidence"];
    if (mappingSource === "remembered" && unresolvedRequiredFields.length === 0) {
      confidence = "high";
    } else if (
      unresolvedRequiredFields.length === 0 &&
      (hasContractsContext || (mapping.jobPosition !== undefined && mapping.returnStatus !== undefined))
    ) {
      confidence = "high";
    } else if (unresolvedRequiredFields.length === 0) {
      // Has all 3 required columns, but lacks Contracts context & secondary columns -> confirm before treating as Issued!
      confidence = "needs_confirmation";
    } else if (mappedCount >= 2 || hasContractsContext) {
      confidence = "needs_mapping";
    } else {
      confidence = "low";
    }

    return {
      candidateId: `table-${idx + 1}`,
      structureType: grid.structureType,
      contextLabel: label,
      hasContractsContext,
      headers: grid.headers,
      headerSignature,
      rowCount: grid.rawRows.length,
      rawRows: grid.rawRows,
      autoMapping: mapping,
      mappingSource,
      unresolvedRequiredFields,
      confidence,
      confidenceReasons: reasons,
      score,
      paginationDetected,
      paginationControlLabel,
      virtualScrollDetected,
    };
  });

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  const recommendedCandidateId =
    top && top.confidence !== "low" ? top.candidateId : null;

  return {
    pageUrl: doc.location?.href || "",
    pageTitle: cleanText(doc.title),
    candidates,
    recommendedCandidateId,
  };
}

/**
 * Maps a candidate table's raw rows into normalized Ethiopian LMIS Contracts records
 * using the verified column mapping. Preserves Return Status strictly as metadata.
 */
export function buildRecordsFromCandidate(
  candidate: DetectedCandidateTable,
  mapping: LmisColumnMapping
): {
  records: ExtractedLmisContractRecord[];
  unresolvedRequired: LmisContractFieldKey[];
} {
  const unresolvedRequired = REQUIRED_CONTRACT_FIELDS.filter(
    (field) => mapping[field] === undefined || mapping[field] === null || mapping[field]! < 0
  );

  if (unresolvedRequired.length > 0) {
    return { records: [], unresolvedRequired };
  }

  const readCell = (row: string[], colIdx: number | undefined): string => {
    if (colIdx === undefined || colIdx === null || colIdx < 0 || colIdx >= row.length) {
      return "";
    }
    return String(row[colIdx] ?? "").trim();
  };

  const records: ExtractedLmisContractRecord[] = [];
  const seenKeys = new Set<string>();

  candidate.rawRows.forEach((rawRow) => {
    const laborName = readCell(rawRow, mapping.laborName);
    const laborId = readCell(rawRow, mapping.laborId);
    const jobPosition = readCell(rawRow, mapping.jobPosition);
    const passportNo = readCell(rawRow, mapping.passportNo)
      .toUpperCase()
      .replace(/[\s-]+/g, "");
    const returnStatus = readCell(rawRow, mapping.returnStatus);

    if (!laborName && !laborId && !passportNo) return;

    const dedupeKey = `${passportNo}|${laborId}|${laborName.toUpperCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    records.push({
      line: records.length + 1,
      labor_name: laborName,
      labor_id: laborId,
      job_position: jobPosition,
      passport_no: passportNo,
      return_status: returnStatus,
    });
  });

  return { records, unresolvedRequired: [] };
}

/**
 * Merges newly scanned pages/scroll chunks into existing extracted records cleanly without duplicates.
 */
export function mergeExtractedContractRecords(
  existing: ExtractedLmisContractRecord[],
  incoming: ExtractedLmisContractRecord[]
): { merged: ExtractedLmisContractRecord[]; addedCount: number } {
  const seen = new Set(
    existing.map(
      (r) =>
        `${r.passport_no.toUpperCase()}|${r.labor_id.trim()}|${r.labor_name.trim().toUpperCase()}`
    )
  );
  const merged = [...existing];
  let addedCount = 0;

  for (const row of incoming) {
    const key = `${row.passport_no.toUpperCase()}|${row.labor_id.trim()}|${row.labor_name.trim().toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      ...row,
      line: merged.length + 1,
    });
    addedCount++;
  }

  return { merged, addedCount };
}

/**
 * Advances pagination ("Next" / "Load More") or scrolls the active candidate container on user request.
 */
export function advanceContractsTablePageInTab(rootDoc?: Document): {
  advanced: boolean;
  mode: "pagination" | "scroll" | "none";
  detail: string;
} {
  const doc = rootDoc || document;
  const cleanText = (v: string | null | undefined) =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim();

  const tables = Array.from(doc.querySelectorAll("table, [role='table'], [role='grid']"));
  for (const table of tables) {
    const scope = table.parentElement?.parentElement || table.parentElement || doc.body;
    const controls = Array.from(scope.querySelectorAll("button, a, [role='button']"));
    for (const ctrl of controls) {
      if (ctrl.closest("table")) continue;
      const combined = `${cleanText(ctrl.textContent)} ${cleanText(
        ctrl.getAttribute("aria-label")
      )}`.trim().toLowerCase();
      const isDisabled =
        (ctrl as HTMLButtonElement).disabled ||
        ctrl.getAttribute("aria-disabled") === "true" ||
        ctrl.classList.contains("disabled");
      if (
        !isDisabled &&
        (/^(next|load more|show more|›|»|>)$/.test(combined) ||
          /\bnext page\b|\bload more\b/.test(combined))
      ) {
        (ctrl as HTMLElement).click();
        return {
          advanced: true,
          mode: "pagination",
          detail: `Clicked '${cleanText(ctrl.textContent) || "Next"}'. Re-scanning rows...`,
        };
      }
    }

    let container: Element | null = table.parentElement;
    for (let d = 0; d < 3 && container; d++) {
      if (container.scrollHeight > container.clientHeight + 24) {
        const prevTop = container.scrollTop;
        container.scrollTop = Math.min(
          container.scrollHeight,
          container.scrollTop + Math.max(container.clientHeight * 0.85, 300)
        );
        if (container.scrollTop > prevTop) {
          return {
            advanced: true,
            mode: "scroll",
            detail: "Scrolled scrollable table container to load more rows.",
          };
        }
      }
      container = container.parentElement;
    }
  }

  return {
    advanced: false,
    mode: "none",
    detail: "No enabled Next Page, Load More, or scrollable container was found.",
  };
}

export function buildLmisContractsExportBundle(params: {
  sourceHost: string;
  sourceUrl: string;
  mappingMode: "auto" | "remembered" | "manual_confirmed";
  records: ExtractedLmisContractRecord[];
}): LmisContractsExportBundle {
  return {
    format: "ethiopian_lmis_contracts_v1",
    source: "ethiopian_lmis_contracts",
    exported_at: new Date().toISOString(),
    source_host: params.sourceHost,
    source_url: params.sourceUrl,
    mapping_mode: params.mappingMode,
    confirmed_contracts_table: true,
    records: params.records.map((r, i) => ({
      ...r,
      line: i + 1,
    })),
  };
}

function escapeCsvCell(val: string): string {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function buildLmisContractsCsv(records: ExtractedLmisContractRecord[]): string {
  const header = "Labor Name,Labor ID,Job Position,Passport No,Return Status";
  const lines = records.map((r) =>
    [
      escapeCsvCell(r.labor_name),
      escapeCsvCell(r.labor_id),
      escapeCsvCell(r.job_position),
      escapeCsvCell(r.passport_no),
      escapeCsvCell(r.return_status),
    ].join(",")
  );
  return [header, ...lines].join("\r\n");
}
