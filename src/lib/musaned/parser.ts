import ExcelJS from "exceljs";

export type MusanedCanonicalField =
  | "passport_number"
  | "national_id"
  | "labor_id"
  | "application_number"
  | "musaned_reference_no"
  | "musaned_status"
  | "full_name"
  | "contract_number"
  | "visa_number"
  | "salary_amount"
  | "salary_currency"
  | "target_job"
  | "destination_country"
  | "phone"
  | "agency_name"
  | "agency_country"
  | "agency_email"
  | "agency_phone"
  | "agency_contact_person";

export const MUSANED_COLUMN_ALIASES: Record<MusanedCanonicalField, readonly string[]> = {
  passport_number: [
    "passport_number",
    "passport_no",
    "passport no",
    "passport #",
    "passport",
    "pp no",
    "رقم الجواز",
    "جواز السفر",
    "رقم جواز السفر",
  ],
  national_id: [
    "national_id",
    "national id",
    "id number",
    "id no",
    "iqama",
    "iqama no",
    "fayda",
    "identity no",
    "رقم الهوية",
    "الهوية الوطنية",
    "رقم الاقامة",
  ],
  labor_id: [
    "labor_id",
    "labour_id",
    "labor id",
    "labour id",
    "worker id",
    "enjaz id",
    "رقم العامل",
    "رقم البطاقة العمالية",
  ],
  application_number: [
    "application_number",
    "application no",
    "application #",
    "e_number",
    "e-number",
    "e number",
    "enumber",
    "request number",
    "رقم الطلب",
    "رقم التاشيرة الالكترونية",
  ],
  musaned_reference_no: [
    "musaned_reference_no",
    "musaned ref",
    "musaned reference",
    "musaned id",
    "musaned no",
    "musaned number",
    "musaned request no",
    "رقم مساند",
    "مرجع مساند",
    "رقم الطلب في مساند",
  ],
  musaned_status: [
    "musaned_status",
    "musaned status",
    "platform status",
    "musaned state",
    "حالة مساند",
    "حالة الطلب في مساند",
  ],
  full_name: [
    "full_name",
    "full name",
    "applicant name",
    "candidate name",
    "worker name",
    "employee name",
    "name",
    "الاسم",
    "الاسم الكامل",
    "اسم العامل",
    "اسم العاملة",
  ],
  contract_number: [
    "contract_number",
    "contract no",
    "contract #",
    "musaned contract",
    "contract ref",
    "رقم العقد",
  ],
  visa_number: [
    "visa_number",
    "visa no",
    "visa #",
    "رقم التأشيرة",
    "رقم التاشيرة",
  ],
  salary_amount: [
    "salary_amount",
    "salary",
    "monthly salary",
    "basic salary",
    "الراتب",
  ],
  salary_currency: [
    "salary_currency",
    "currency",
    "العملة",
  ],
  target_job: [
    "target_job",
    "job_applied",
    "occupation",
    "profession",
    "job title",
    "position",
    "المهنة",
  ],
  destination_country: [
    "destination_country",
    "destination",
    "dest country",
    "دولة الوصول",
    "جهة السفر",
  ],
  phone: [
    "phone",
    "phone_number",
    "mobile",
    "contact phone",
    "رقم الجوال",
    "رقم الهاتف",
  ],
  agency_name: [
    "agency_name",
    "foreign agency",
    "recruitment agency",
    "agency",
    "contractor",
    "contractor_name",
    "office name",
    "foreign office",
    "company_name",
    "partner agency",
    "المكتب الخارجي",
    "مكتب الاستقدام",
    "الوكالة",
    "اسم المكتب",
  ],
  agency_country: [
    "agency_country",
    "agency country",
    "office country",
    "country",
    "الدولة",
  ],
  agency_email: [
    "agency_email",
    "agency email",
    "office email",
    "email",
    "البريد الالكتروني للمكتب",
  ],
  agency_phone: [
    "agency_phone",
    "agency phone",
    "office phone",
    "هاتف المكتب",
  ],
  agency_contact_person: [
    "agency_contact_person",
    "agency contact",
    "contact person",
    "agency representative",
    "الشخص المسؤول",
  ],
};

export type MusanedCanonicalStatus =
  | "Not Registered"
  | "Pending Verification"
  | "Registered"
  | "Rejected";

export interface MusanedParsedRow {
  rowId: string;
  sheetName: string;
  rowNumber: number;
  rawValues: Record<string, string>;
  unmappedValues: Record<string, string>;
  extracted: Partial<Record<MusanedCanonicalField, string>>;
  normalizedMusanedStatus?: MusanedCanonicalStatus;
  validationErrors: string[];
  duplicateOfRowId?: string;
  isDuplicateConflicting?: boolean;
}

export interface MusanedParsedSheet {
  sheetName: string;
  headerRowNumber: number;
  headers: string[];
  mappedColumns: Partial<Record<MusanedCanonicalField, string>>;
  unmappedHeaders: string[];
  rows: MusanedParsedRow[];
  emptyRowCount: number;
}

export interface MusanedWorkbookParseResult {
  fileName: string;
  format: "xlsx" | "csv" | "html-xls";
  sheets: MusanedParsedSheet[];
  defaultSheetName: string;
}

function normalizeHeaderToken(header: string): string {
  return String(header || "")
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchHeaderToField(header: string): MusanedCanonicalField | null {
  const norm = normalizeHeaderToken(header);
  if (!norm) return null;

  for (const [field, aliases] of Object.entries(MUSANED_COLUMN_ALIASES) as Array<
    [MusanedCanonicalField, readonly string[]]
  >) {
    if (aliases.some((alias) => normalizeHeaderToken(alias) === norm)) {
      return field;
    }
  }
  return null;
}

function formatDateIso(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function extractCellString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) return formatDateIso(val);
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  if (typeof val === "boolean") return val ? "1" : "0";
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => String((part as { text?: unknown } | null)?.text || ""))
        .join("")
        .trim();
    }
    if (obj.result !== undefined) {
      return extractCellString(obj.result);
    }
    if (typeof obj.text === "string") {
      return obj.text.trim();
    }
    if (typeof obj.hyperlink === "string" && !obj.text) {
      return obj.hyperlink.trim();
    }
  }
  return String(val).replace(/\s+/g, " ").trim();
}

export function normalizeMusanedStatusValue(raw?: string | null): {
  status?: MusanedCanonicalStatus;
  error?: string;
} {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return {};
  const lower = trimmed.toLowerCase();

  if (
    lower === "registered" ||
    lower === "uploaded" ||
    lower === "approved" ||
    lower === "verified" ||
    lower === "active" ||
    lower === "completed" ||
    lower === "complete" ||
    lower === "yes" ||
    lower === "true" ||
    lower === "1" ||
    lower === "مسجل" ||
    lower === "تم التسجيل" ||
    lower === "مقبول"
  ) {
    return { status: "Registered" };
  }
  if (
    lower === "pending verification" ||
    lower === "pending" ||
    lower === "in progress" ||
    lower === "under review" ||
    lower === "submitted" ||
    lower === "قيد التحقق" ||
    lower === "قيد المراجعة"
  ) {
    return { status: "Pending Verification" };
  }
  if (
    lower === "rejected" ||
    lower === "declined" ||
    lower === "failed" ||
    lower === "cancelled" ||
    lower === "canceled" ||
    lower === "مرفوض"
  ) {
    return { status: "Rejected" };
  }
  if (
    lower === "not registered" ||
    lower === "none" ||
    lower === "no" ||
    lower === "false" ||
    lower === "0" ||
    lower === "غير مسجل"
  ) {
    return { status: "Not Registered" };
  }

  return { error: `Unrecognized Musaned status "${trimmed}".` };
}

function buildParsedSheetFromGrid(
  sheetName: string,
  grid: Array<{ rowNumber: number; cells: string[] }>
): MusanedParsedSheet {
  // Detect header row among first 15 non-empty rows by highest known alias match count
  let bestIndex = 0;
  let bestScore = -1;

  for (let i = 0; i < Math.min(grid.length, 15); i++) {
    const cells = grid[i].cells;
    const nonEmptyCount = cells.filter(Boolean).length;
    if (nonEmptyCount === 0) continue;
    let score = 0;
    for (const c of cells) {
      if (matchHeaderToField(c)) score += 10;
      else if (c.length > 0 && c.length < 40) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  const headerEntry = grid[bestIndex];
  if (!headerEntry) {
    return {
      sheetName,
      headerRowNumber: 1,
      headers: [],
      mappedColumns: {},
      unmappedHeaders: [],
      rows: [],
      emptyRowCount: 0,
    };
  }

  // Deduplicate blank/duplicate column headers cleanly
  const seenHeaders = new Map<string, number>();
  const headers: string[] = [];
  const columnFieldMap: Array<MusanedCanonicalField | null> = [];
  const mappedColumns: Partial<Record<MusanedCanonicalField, string>> = {};
  const unmappedHeaders: string[] = [];

  for (let colIdx = 0; colIdx < headerEntry.cells.length; colIdx++) {
    const rawH = String(headerEntry.cells[colIdx] || "").trim();
    if (!rawH) {
      headers.push("");
      columnFieldMap.push(null);
      continue;
    }
    const count = (seenHeaders.get(rawH) || 0) + 1;
    seenHeaders.set(rawH, count);
    const uniqueH = count > 1 ? `${rawH} (${count})` : rawH;
    headers.push(uniqueH);

    const matched = matchHeaderToField(rawH);
    if (matched && !mappedColumns[matched]) {
      mappedColumns[matched] = uniqueH;
      columnFieldMap.push(matched);
    } else {
      unmappedHeaders.push(uniqueH);
      columnFieldMap.push(null);
    }
  }

  const rows: MusanedParsedRow[] = [];
  let emptyRowCount = 0;
  const seenByIdentity = new Map<string, MusanedParsedRow>();

  for (let r = bestIndex + 1; r < grid.length; r++) {
    const entry = grid[r];
    const hasAnyValue = entry.cells.some((c) => Boolean(String(c || "").trim()));
    if (!hasAnyValue) {
      emptyRowCount += 1;
      continue;
    }

    const rawValues: Record<string, string> = {};
    const unmappedValues: Record<string, string> = {};
    const extracted: Partial<Record<MusanedCanonicalField, string>> = {};

    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      if (!h) continue;
      const val = String(entry.cells[c] ?? "").trim();
      if (!val) continue;
      rawValues[h] = val;
      const mappedField = columnFieldMap[c];
      if (mappedField) {
        extracted[mappedField] = val;
      } else {
        unmappedValues[h] = val;
      }
    }

    if (Object.keys(rawValues).length === 0) {
      emptyRowCount += 1;
      continue;
    }

    const validationErrors: string[] = [];
    let normalizedMusanedStatus: MusanedCanonicalStatus | undefined;

    if (extracted.musaned_status) {
      const statusCheck = normalizeMusanedStatusValue(extracted.musaned_status);
      if (statusCheck.error) {
        validationErrors.push(statusCheck.error);
      } else {
        normalizedMusanedStatus = statusCheck.status;
      }
    }

    if (extracted.salary_amount) {
      const numericSalary = Number(extracted.salary_amount.replace(/[,_\s]/g, ""));
      if (!Number.isFinite(numericSalary) || numericSalary <= 0) {
        validationErrors.push(`Invalid salary amount "${extracted.salary_amount}".`);
      } else {
        extracted.salary_amount = String(numericSalary);
      }
    }

    const parsedRow: MusanedParsedRow = {
      rowId: `${sheetName}#${entry.rowNumber}`,
      sheetName,
      rowNumber: entry.rowNumber,
      rawValues,
      unmappedValues,
      extracted,
      normalizedMusanedStatus,
      validationErrors,
    };

    const dedupKey =
      (extracted.passport_number && `PP:${extracted.passport_number.toUpperCase().replace(/\s+/g, "")}`) ||
      (extracted.national_id && `NID:${extracted.national_id.toUpperCase().replace(/\s+/g, "")}`) ||
      (extracted.labor_id && `LID:${extracted.labor_id.toUpperCase().replace(/\s+/g, "")}`) ||
      (extracted.musaned_reference_no && `MREF:${extracted.musaned_reference_no.toUpperCase().replace(/\s+/g, "")}`) ||
      (extracted.application_number && `APPNO:${extracted.application_number.toUpperCase().replace(/\s+/g, "")}`) ||
      "";

    if (dedupKey) {
      const prior = seenByIdentity.get(dedupKey);
      if (prior) {
        parsedRow.duplicateOfRowId = prior.rowId;
        const priorSig = JSON.stringify(prior.extracted);
        const currSig = JSON.stringify(parsedRow.extracted);
        parsedRow.isDuplicateConflicting = priorSig !== currSig;
      } else {
        seenByIdentity.set(dedupKey, parsedRow);
      }
    }

    rows.push(parsedRow);
  }

  return {
    sheetName,
    headerRowNumber: headerEntry.rowNumber,
    headers: headers.filter(Boolean),
    mappedColumns,
    unmappedHeaders,
    rows,
    emptyRowCount,
  };
}

function parseCsvText(csvText: string): Array<{ rowNumber: number; cells: string[] }> {
  const clean = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell.trim());
      currentCell = "";
    } else if (ch === "\r" && next === "\n") {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows.map((cells, idx) => ({ rowNumber: idx + 1, cells }));
}

function parseHtmlTableRows(html: string): Array<{ rowNumber: number; cells: string[] }> {
  const stripTags = (s: string) =>
    s
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/\s+/g, " ")
      .trim();

  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  return trMatches.map((tr, idx) => {
    const cellMatches = tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || [];
    return {
      rowNumber: idx + 1,
      cells: cellMatches.map(stripTags),
    };
  });
}

/**
 * Parses an uploaded Musaned Excel (.xlsx), CSV, or HTML-table .xls workbook locally
 * in memory without transmitting raw files to third-party services.
 */
export async function parseMusanedWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): Promise<MusanedWorkbookParseResult> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    throw new Error("The uploaded file is empty.");
  }

  // Signature / format validation
  const isPdf = bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  if (isPdf) {
    throw new Error("PDF files cannot be parsed as Musaned Excel workbooks. Please upload the .xlsx export.");
  }

  const isLegacyOle2 =
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1;
  if (isLegacyOle2) {
    throw new Error(
      "Legacy binary Excel 97-2003 (.xls) format is not supported directly. Please open it in Excel and save as .xlsx before uploading."
    );
  }

  const isZipOoxml = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const headText = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 512)).trimStart();
  const isHtmlOrXml =
    headText.startsWith("<") &&
    (/<html/i.test(headText) || /<table/i.test(headText) || /<workbook/i.test(headText));
  const lowerName = String(fileName || "").toLowerCase();

  if (isHtmlOrXml) {
    const fullText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const grid = parseHtmlTableRows(fullText);
    const parsedSheet = buildParsedSheetFromGrid("Musaned Export", grid);
    if (parsedSheet.rows.length === 0) {
      throw new Error("No data rows were found in this Musaned spreadsheet.");
    }
    return {
      fileName,
      format: "html-xls",
      sheets: [parsedSheet],
      defaultSheetName: parsedSheet.sheetName,
    };
  }

  if (!isZipOoxml && (lowerName.endsWith(".csv") || (!lowerName.endsWith(".xlsx") && headText.includes(",")))) {
    const fullText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const grid = parseCsvText(fullText);
    const parsedSheet = buildParsedSheetFromGrid("CSV Sheet", grid);
    if (parsedSheet.rows.length === 0) {
      throw new Error("No data rows were found in this CSV file.");
    }
    return {
      fileName,
      format: "csv",
      sheets: [parsedSheet],
      defaultSheetName: parsedSheet.sheetName,
    };
  }

  if (!isZipOoxml) {
    throw new Error("Unsupported file format. Please upload a valid Musaned .xlsx (or .csv) workbook.");
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);

  const sheets: MusanedParsedSheet[] = [];
  for (const ws of workbook.worksheets) {
    const grid: Array<{ rowNumber: number; cells: string[] }> = [];
    const maxCols = Math.max(ws.columnCount || 0, ws.actualColumnCount || 0);
    ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const cells: string[] = [];
      const rowLen = Math.max(maxCols, row.cellCount || 0);
      for (let c = 1; c <= rowLen; c++) {
        cells.push(extractCellString(row.getCell(c).value));
      }
      grid.push({ rowNumber, cells });
    });

    const parsedSheet = buildParsedSheetFromGrid(ws.name, grid);
    if (parsedSheet.headers.length > 0 || parsedSheet.rows.length > 0) {
      sheets.push(parsedSheet);
    }
  }

  if (sheets.length === 0 || sheets.every((s) => s.rows.length === 0)) {
    throw new Error("The workbook contains no non-empty data rows across any worksheet.");
  }

  // Pick sheet with most mapped fields and non-empty rows
  const ranked = [...sheets].sort((a, b) => {
    const mapDiff = Object.keys(b.mappedColumns).length - Object.keys(a.mappedColumns).length;
    if (mapDiff !== 0) return mapDiff;
    return b.rows.length - a.rows.length;
  });

  return {
    fileName,
    format: "xlsx",
    sheets,
    defaultSheetName: ranked[0].sheetName,
  };
}
