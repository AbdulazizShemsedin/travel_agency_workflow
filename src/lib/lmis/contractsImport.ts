/**
 * Ethiopian LMIS Contracts Bulk Import — Parser, Normalizer & Pre-Match Engine
 *
 * Accepts structured JSON (ethiopian_lmis_contracts_v1) or CSV/TSV exported/copied
 * from the Travel Agency Browser Extension.
 *
 * NOTE: Membership in the LMIS Contracts table implicitly indicates that the
 * source applicant is Issued. `return_status` is preserved purely as source metadata
 * and MUST NEVER be interpreted as LMIS status.
 */

import type { WorkspaceApplicantRow } from "@/types/workspace";

export const LMIS_CONTRACTS_EXPORT_FORMAT = "ethiopian_lmis_contracts_v1" as const;

export interface LmisContractImportRow {
  line: number;
  labor_name: string;
  labor_id: string;
  job_position: string;
  passport_no: string;
  return_status: string;
}

export interface ParsedLmisContractsInput {
  format: string;
  sourceHost?: string;
  sourceUrl?: string;
  exportedAt?: string;
  rows: LmisContractImportRow[];
  parseErrors: string[];
}

export type LmisPreMatchStatus =
  | "ready_to_issue"
  | "already_issued"
  | "unmatched"
  | "ambiguous"
  | "duplicate"
  | "conflict"
  | "invalid";

export interface LmisPreMatchRow {
  row: LmisContractImportRow;
  status: LmisPreMatchStatus;
  reason: string;
  matchedApplicantId?: string;
  matchedApplicantName?: string;
  matchedPlacementId?: string;
  matchedStepName?: string;
  matchedStepType?: string;
  existingLaborId?: string;
  existingLmisStatus?: string;
  destinationCountry?: string;
  nameMatchScore?: number;
}

export interface LmisPreMatchSummary {
  total: number;
  ready_to_issue: number;
  already_issued: number;
  unmatched: number;
  ambiguous: number;
  duplicate: number;
  conflict: number;
  invalid: number;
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

function normalizePersonName(name: unknown): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ");
}

function computeNameSimilarity(a: string, b: string): number {
  const na = normalizePersonName(a);
  const nb = normalizePersonName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const tokensA = new Set(na.split(" ").filter(Boolean));
  const tokensB = new Set(nb.split(" ").filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

const COLUMN_FIELD_ALIASES: Record<keyof Omit<LmisContractImportRow, "line">, string[]> = {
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
  passport_no: [
    "passport no",
    "passport number",
    "passport",
    "passport id",
    "pp no",
    "passport_no",
    "passport_number",
  ],
  return_status: [
    "return status",
    "return information",
    "return info",
    "return",
    "return_status",
  ],
};

function mapCanonicalHeader(rawHeader: string): keyof Omit<LmisContractImportRow, "line"> | null {
  const norm = normalizeHeaderToken(rawHeader);
  if (!norm) return null;
  for (const [field, aliases] of Object.entries(COLUMN_FIELD_ALIASES) as Array<
    [keyof Omit<LmisContractImportRow, "line">, string[]]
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
  field: keyof Omit<LmisContractImportRow, "line">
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

/**
 * Parses clipboard text or file contents from the extension JSON or delimited CSV/TSV format.
 */
export function parseLmisContractsInput(rawInput: string): ParsedLmisContractsInput {
  const trimmed = String(rawInput ?? "").trim();
  if (!trimmed) {
    return {
      format: "empty",
      rows: [],
      parseErrors: ["Paste extracted records or upload a JSON/CSV file exported by the extension."],
    };
  }

  // 1. JSON attempt
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      let rawRecords: unknown[] = [];
      let format = "json";
      let sourceHost: string | undefined;
      let sourceUrl: string | undefined;
      let exportedAt: string | undefined;

      if (Array.isArray(parsed)) {
        rawRecords = parsed;
      } else if (parsed && typeof parsed === "object") {
        const bundle = parsed as Record<string, unknown>;
        format = String(bundle.format || "json");
        sourceHost = typeof bundle.source_host === "string" ? bundle.source_host : undefined;
        sourceUrl = typeof bundle.source_url === "string" ? bundle.source_url : undefined;
        exportedAt = typeof bundle.exported_at === "string" ? bundle.exported_at : undefined;

        if (bundle.confirmed_contracts_table === false) {
          return {
            format,
            sourceHost,
            sourceUrl,
            exportedAt,
            rows: [],
            parseErrors: [
              "This extract was not confirmed as a valid Ethiopian LMIS Contracts table in the extension.",
            ],
          };
        }

        if (Array.isArray(bundle.records)) {
          rawRecords = bundle.records;
        } else if (Array.isArray(bundle.rows)) {
          rawRecords = bundle.rows;
        } else {
          return {
            format,
            sourceHost,
            sourceUrl,
            exportedAt,
            rows: [],
            parseErrors: ["JSON object must contain a 'records' array."],
          };
        }
      }

      const rows: LmisContractImportRow[] = [];
      const parseErrors: string[] = [];

      rawRecords.forEach((item, idx) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          parseErrors.push(`Row ${idx + 1} is not a valid object record.`);
          return;
        }
        const rec = item as Record<string, unknown>;
        const lineNum = Number(rec.line) > 0 ? Number(rec.line) : idx + 1;
        rows.push({
          line: lineNum,
          labor_name: extractFieldFromObject(rec, "labor_name"),
          labor_id: normalizeLaborId(extractFieldFromObject(rec, "labor_id")),
          job_position: extractFieldFromObject(rec, "job_position"),
          passport_no: normalizePassportNumber(extractFieldFromObject(rec, "passport_no")),
          return_status: extractFieldFromObject(rec, "return_status"),
        });
      });

      return { format, sourceHost, sourceUrl, exportedAt, rows, parseErrors };
    } catch {
      return {
        format: "invalid_json",
        rows: [],
        parseErrors: ["Input looks like JSON but could not be parsed cleanly."],
      };
    }
  }

  // 2. CSV / TSV attempt
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return {
      format: "delimited",
      rows: [],
      parseErrors: ["Tabular input must contain a header row and at least one data row."],
    };
  }

  const headerLine = lines[0];
  const tabCount = (headerLine.match(/\t/g) || []).length;
  const commaCount = (headerLine.match(/,/g) || []).length;
  const delimiter = tabCount >= commaCount && tabCount > 0 ? "\t" : ",";

  const headers = parseDelimitedLine(headerLine, delimiter);
  const colMap = headers.map((h) => mapCanonicalHeader(h));

  if (!colMap.includes("passport_no") && !colMap.includes("labor_id")) {
    return {
      format: delimiter === "\t" ? "tsv" : "csv",
      rows: [],
      parseErrors: [
        "Could not recognize Contracts table headers (expected Passport No, Labor ID, Labor Name, Job Position, Return Status).",
      ],
    };
  }

  const rows: LmisContractImportRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = parseDelimitedLine(lines[i], delimiter);
    if (cells.every((c) => !c)) continue;
    const row: LmisContractImportRow = {
      line: i,
      labor_name: "",
      labor_id: "",
      job_position: "",
      passport_no: "",
      return_status: "",
    };
    colMap.forEach((field, colIdx) => {
      if (!field) return;
      const val = cells[colIdx] || "";
      if (field === "passport_no") {
        row.passport_no = normalizePassportNumber(val);
      } else if (field === "labor_id") {
        row.labor_id = normalizeLaborId(val);
      } else {
        row[field] = val.trim();
      }
    });
    rows.push(row);
  }

  return {
    format: delimiter === "\t" ? "tsv" : "csv",
    rows,
    parseErrors: [],
  };
}

/**
 * Performs non-mutating client-side pre-match analysis against loaded workspace rows
 * so the staff member can review exact matches, already-Issued rows, duplicates,
 * conflicts, and missing records before confirming the bulk import.
 */
export function previewMatchLmisContractsRows(
  rows: LmisContractImportRow[],
  workspaceRows: WorkspaceApplicantRow[]
): { results: LmisPreMatchRow[]; summary: LmisPreMatchSummary } {
  const passportCounts = new Map<string, number>();
  const laborIdCounts = new Map<string, number>();

  for (const r of rows) {
    const pp = normalizePassportNumber(r.passport_no);
    if (pp) passportCounts.set(pp, (passportCounts.get(pp) || 0) + 1);
    const lid = normalizeLaborId(r.labor_id).toUpperCase();
    if (lid) laborIdCounts.set(lid, (laborIdCounts.get(lid) || 0) + 1);
  }

  // Index existing Labor IDs globally across loaded applicants
  const laborIdOwners = new Map<string, WorkspaceApplicantRow[]>();
  const byPassport = new Map<string, WorkspaceApplicantRow[]>();

  for (const appRow of workspaceRows) {
    const pp = normalizePassportNumber(appRow.passportNumber || (appRow.applicant as any)?.passport_number);
    if (pp) {
      const list = byPassport.get(pp) || [];
      list.push(appRow);
      byPassport.set(pp, list);
    }
    const existingLid = normalizeLaborId(appRow.laborId || (appRow.applicant as any)?.labor_id).toUpperCase();
    if (existingLid && !existingLid.startsWith("APP-")) {
      const list = laborIdOwners.get(existingLid) || [];
      list.push(appRow);
      laborIdOwners.set(existingLid, list);
    }
  }

  const results: LmisPreMatchRow[] = rows.map((row) => {
    const pp = normalizePassportNumber(row.passport_no);
    const lid = normalizeLaborId(row.labor_id);
    const lidUpper = lid.toUpperCase();

    if (!pp || !lid || !row.labor_name.trim()) {
      const missing: string[] = [];
      if (!row.labor_name.trim()) missing.push("Labor Name");
      if (!lid) missing.push("Labor ID");
      if (!pp) missing.push("Passport No");
      return {
        row,
        status: "invalid",
        reason: `Missing required field(s): ${missing.join(", ")}.`,
      };
    }

    if (lidUpper.startsWith("APP-")) {
      return {
        row,
        status: "invalid",
        reason: `Labor ID '${lid}' cannot be an internal Applicant ID (APP-*).`,
      };
    }

    if ((passportCounts.get(pp) || 0) > 1 || (laborIdCounts.get(lidUpper) || 0) > 1) {
      return {
        row,
        status: "duplicate",
        reason:
          (passportCounts.get(pp) || 0) > 1
            ? `Duplicate Passport No (${pp}) appears multiple times in this batch.`
            : `Duplicate Labor ID (${lid}) appears multiple times in this batch.`,
      };
    }

    const candidates = byPassport.get(pp) || [];
    if (candidates.length === 0) {
      return {
        row,
        status: "unmatched",
        reason: `No active applicant found with Passport No '${pp}'.`,
      };
    }

    if (candidates.length > 1) {
      return {
        row,
        status: "ambiguous",
        reason: `${candidates.length} records share Passport No '${pp}'. Manual investigation required.`,
      };
    }

    const matched = candidates[0];
    const nameScore = computeNameSimilarity(row.labor_name, matched.fullName || "");
    const existingLabor = normalizeLaborId(matched.laborId || (matched.applicant as any)?.labor_id);
    const stepName = matched.clearanceStepName || matched.lms?.name;
    const stepType = matched.lms?.step_type;
    const rawStepStatus = String(matched.lms?.status || matched.lmisStatus || "").trim();
    const isAlreadyIssued =
      rawStepStatus.toLowerCase() === "issued" ||
      String(matched.lmisStatus || "").trim().toUpperCase() === "ISSUED";
    const plcStatus = String(matched.placementStatus || (matched.plc as any)?.status || "").trim();

    if (plcStatus === "Departed" || plcStatus === "Cancelled") {
      return {
        row,
        status: "invalid",
        reason: `Placement ${matched.placementId || ""} is already ${plcStatus} and cannot be modified.`,
        matchedApplicantId: matched.applicantId,
        matchedApplicantName: matched.fullName,
        matchedPlacementId: matched.placementId,
        matchedStepName: stepName,
        matchedStepType: stepType,
        existingLaborId: existingLabor || undefined,
        existingLmisStatus: matched.lmisStatus || rawStepStatus || "Pending",
        destinationCountry: matched.destinationCountry,
        nameMatchScore: nameScore,
      };
    }

    if (!matched.placementId || !stepName) {
      return {
        row,
        status: "unmatched",
        reason: `Applicant ${matched.fullName} (${matched.applicantId}) does not have an active Processing placement with an LMIS Clearance Step yet.`,
        matchedApplicantId: matched.applicantId,
        matchedApplicantName: matched.fullName,
        matchedPlacementId: matched.placementId,
        existingLaborId: existingLabor || undefined,
        existingLmisStatus: matched.lmisStatus || "Not initialized",
        destinationCountry: matched.destinationCountry,
        nameMatchScore: nameScore,
      };
    }

    // Check Labor ID conflict against another applicant OR differing existing Labor ID
    const existingOwners = (laborIdOwners.get(lidUpper) || []).filter(
      (owner) => owner.applicantId !== matched.applicantId
    );
    if (existingOwners.length > 0) {
      return {
        row,
        status: "conflict",
        reason: `Labor ID '${lid}' is already assigned to another applicant (${existingOwners[0].fullName}, ${existingOwners[0].applicantId}).`,
        matchedApplicantId: matched.applicantId,
        matchedApplicantName: matched.fullName,
        matchedPlacementId: matched.placementId,
        matchedStepName: stepName,
        matchedStepType: stepType,
        existingLaborId: existingLabor || undefined,
        existingLmisStatus: matched.lmisStatus || rawStepStatus,
        destinationCountry: matched.destinationCountry,
        nameMatchScore: nameScore,
      };
    }

    if (existingLabor && existingLabor.toUpperCase() !== lidUpper && !existingLabor.toUpperCase().startsWith("APP-")) {
      return {
        row,
        status: "conflict",
        reason: `Applicant already has a different Labor ID ('${existingLabor}' vs imported '${lid}').`,
        matchedApplicantId: matched.applicantId,
        matchedApplicantName: matched.fullName,
        matchedPlacementId: matched.placementId,
        matchedStepName: stepName,
        matchedStepType: stepType,
        existingLaborId: existingLabor,
        existingLmisStatus: matched.lmisStatus || rawStepStatus,
        destinationCountry: matched.destinationCountry,
        nameMatchScore: nameScore,
      };
    }

    if (isAlreadyIssued) {
      return {
        row,
        status: "already_issued",
        reason: `LMIS status is already Issued${existingLabor ? ` (Labor ID: ${existingLabor})` : ""}. No update needed.`,
        matchedApplicantId: matched.applicantId,
        matchedApplicantName: matched.fullName,
        matchedPlacementId: matched.placementId,
        matchedStepName: stepName,
        matchedStepType: stepType,
        existingLaborId: existingLabor || undefined,
        existingLmisStatus: "ISSUED",
        destinationCountry: matched.destinationCountry,
        nameMatchScore: nameScore,
      };
    }

    const lowNameWarning =
      nameScore > 0 && nameScore < 0.4
        ? ` Note: name similarity with '${matched.fullName}' is low — verify before confirming.`
        : "";

    return {
      row,
      status: "ready_to_issue",
      reason: `Matched ${matched.fullName} (${matched.applicantId})${
        existingLabor ? "" : ` • Will assign Labor ID ${lid}`
      } • Will mark LMIS as Issued.${lowNameWarning}`,
      matchedApplicantId: matched.applicantId,
      matchedApplicantName: matched.fullName,
      matchedPlacementId: matched.placementId,
      matchedStepName: stepName,
      matchedStepType: stepType,
      existingLaborId: existingLabor || undefined,
      existingLmisStatus: matched.lmisStatus || rawStepStatus || "Pending",
      destinationCountry: matched.destinationCountry,
      nameMatchScore: nameScore,
    };
  });

  const summary: LmisPreMatchSummary = {
    total: results.length,
    ready_to_issue: results.filter((r) => r.status === "ready_to_issue").length,
    already_issued: results.filter((r) => r.status === "already_issued").length,
    unmatched: results.filter((r) => r.status === "unmatched").length,
    ambiguous: results.filter((r) => r.status === "ambiguous").length,
    duplicate: results.filter((r) => r.status === "duplicate").length,
    conflict: results.filter((r) => r.status === "conflict").length,
    invalid: results.filter((r) => r.status === "invalid").length,
  };

  return { results, summary };
}
