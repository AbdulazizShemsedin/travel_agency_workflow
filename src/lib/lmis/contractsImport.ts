/**
 * Ethiopian LMIS Contracts bulk import: reads the copied JSON, CSV or TSV into records for
 * `import_lmis_contracts`.
 *
 * Every row of the LMIS Contracts table is an issued contract. Matching and results come from the
 * server (dry run, then import). Return Status is never read or sent.
 */

export const LMIS_CONTRACTS_SOURCE = "ethiopian_lmis_contracts" as const;
export const LMIS_CONTRACTS_FORMAT_VERSION = 1 as const;
/** The server refuses a call with more records than this. */
export const LMIS_IMPORT_MAX_RECORDS = 1000;

export interface LmisContractImportRow {
  labor_name: string;
  labor_id: string;
  job_position: string;
  passport_number: string;
}

export interface ParsedLmisContractsInput {
  /** The id the extension gave this copy; absent for CSV/TSV and older copies. */
  batchId?: string;
  extractedAt?: string;
  rows: LmisContractImportRow[];
  parseErrors: string[];
}

/** One id per copy. Reuse it only to retry the same copy: the server then returns the first result. */
export function newLmisBatchId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12);
  return `lmis-${Date.now()}-${random}`;
}

export function normalizePassportNumber(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function normalizeLaborId(value: unknown): string {
  return String(value ?? "").trim();
}

export function normalizeHeaderToken(header: unknown): string {
  return String(header ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ");
}

const COLUMN_FIELD_ALIASES: Record<keyof LmisContractImportRow, string[]> = {
  labor_name: [
    "labor name",
    "labour name",
    "worker name",
    "employee name",
    "candidate name",
    "applicant name",
    "full name",
    "labor_name",
    "labour_name",
  ],
  labor_id: [
    "labor id",
    "labour id",
    "worker id",
    "labor reference",
    "labor no",
    "labour no",
    "labor_id",
    "labour_id",
  ],
  job_position: [
    "job position",
    "occupation",
    "position",
    "job title",
    "profession",
    "job",
    "job_position",
  ],
  passport_number: [
    "passport no",
    "passport number",
    "passport",
    "passport id",
    "pp no",
    "passport_no",
    "passport_number",
  ],
};

function mapCanonicalHeader(rawHeader: string): keyof LmisContractImportRow | null {
  const norm = normalizeHeaderToken(rawHeader);
  if (!norm) return null;
  for (const [field, aliases] of Object.entries(COLUMN_FIELD_ALIASES) as Array<
    [keyof LmisContractImportRow, string[]]
  >) {
    if (aliases.some((alias) => normalizeHeaderToken(alias) === norm)) {
      return field;
    }
  }
  return null;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function extractFieldFromObject(
  obj: Record<string, unknown>,
  field: keyof LmisContractImportRow
): string {
  const direct = obj[field];
  if (direct !== undefined && direct !== null && String(direct).trim() !== "") {
    return String(direct).trim();
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (mapCanonicalHeader(k) === field) {
      return String(v).trim();
    }
  }
  return "";
}

/** Reads clipboard text or a file: the extension's JSON, or CSV/TSV with a header row. */
export function parseLmisContractsInput(rawInput: string): ParsedLmisContractsInput {
  const text = String(rawInput ?? "").replace(/^\uFEFF/, "");
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      rows: [],
      parseErrors: ["Paste extracted records or upload a JSON/CSV file exported by the extension."],
    };
  }
  const result =
    trimmed.startsWith("{") || trimmed.startsWith("[") ? parseJsonInput(trimmed) : parseDelimitedInput(text);
  if (result.rows.length > LMIS_IMPORT_MAX_RECORDS) {
    result.parseErrors.push(
      `At most ${LMIS_IMPORT_MAX_RECORDS} records can be imported at once (this has ${result.rows.length}). Copy the table in smaller parts.`
    );
  }
  return result;
}

function parseJsonInput(trimmed: string): ParsedLmisContractsInput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { rows: [], parseErrors: ["Input looks like JSON but could not be parsed cleanly."] };
  }

  let records: unknown[];
  let batchId: string | undefined;
  let extractedAt: string | undefined;
  if (Array.isArray(parsed)) {
    records = parsed;
  } else {
    const bundle = parsed as Record<string, unknown>;
    if (bundle.confirmed_contracts_table === false) {
      return {
        rows: [],
        parseErrors: [
          "This extract was not confirmed as a valid Ethiopian LMIS Contracts table in the extension.",
        ],
      };
    }
    if (!Array.isArray(bundle.records)) {
      return { rows: [], parseErrors: ["JSON object must contain a 'records' array."] };
    }
    records = bundle.records;
    if (typeof bundle.batch_id === "string") batchId = bundle.batch_id.trim() || undefined;
    const at = bundle.extracted_at ?? bundle.exported_at;
    if (typeof at === "string") extractedAt = at;
  }

  const rows: LmisContractImportRow[] = [];
  const parseErrors: string[] = [];
  records.forEach((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      parseErrors.push(`Row ${idx + 1} is not a valid object record.`);
      return;
    }
    const rec = item as Record<string, unknown>;
    rows.push({
      labor_name: extractFieldFromObject(rec, "labor_name"),
      labor_id: normalizeLaborId(extractFieldFromObject(rec, "labor_id")),
      job_position: extractFieldFromObject(rec, "job_position"),
      passport_number: normalizePassportNumber(extractFieldFromObject(rec, "passport_number")),
    });
  });
  return { batchId, extractedAt, rows, parseErrors };
}

function parseDelimitedInput(text: string): ParsedLmisContractsInput {
  // Lines are not trimmed: a leading tab is an empty first cell, and dropping it shifts the columns.
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) {
    return {
      rows: [],
      parseErrors: ["Tabular input must contain a header row and at least one data row."],
    };
  }

  const tabCount = (lines[0].match(/\t/g) || []).length;
  const commaCount = (lines[0].match(/,/g) || []).length;
  const delimiter = tabCount > 0 && tabCount >= commaCount ? "\t" : ",";
  const colMap = parseDelimitedLine(lines[0], delimiter).map((h) => mapCanonicalHeader(h));
  if (!colMap.includes("passport_number") || !colMap.includes("labor_id")) {
    return {
      rows: [],
      parseErrors: [
        "Could not recognize the Contracts table headers (expected Labor Name, Labor ID, Job Position, Passport No).",
      ],
    };
  }

  const rows: LmisContractImportRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = parseDelimitedLine(line, delimiter);
    if (cells.every((c) => !c)) continue;
    const row: LmisContractImportRow = {
      labor_name: "",
      labor_id: "",
      job_position: "",
      passport_number: "",
    };
    colMap.forEach((field, i) => {
      if (field) row[field] = (cells[i] || "").trim();
    });
    row.passport_number = normalizePassportNumber(row.passport_number);
    rows.push(row);
  }
  return { rows, parseErrors: [] };
}
