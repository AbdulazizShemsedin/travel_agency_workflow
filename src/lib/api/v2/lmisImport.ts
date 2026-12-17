/**
 * Ethiopian LMIS Contracts bulk import (clearance API):
 * - clearance.write?op=import_lmis_contracts
 * - clearance.read?op=list_lmis_imports
 * - clearance.read?op=get_lmis_import
 *
 * This import is the only way an LMIS step becomes Issued.
 */

import { requestV2, ApiV2Error } from "./client";
import {
  LMIS_CONTRACTS_FORMAT_VERSION,
  LMIS_CONTRACTS_SOURCE,
  type LmisContractImportRow,
  type LmisImportSourceMode,
} from "@/lib/lmis/contractsImport";

export type LmisImportResult =
  | "changed"
  | "updated"
  | "labor_id_replaced"
  | "already_changed"
  | "already_issued"
  | "not_found"
  | "ambiguous"
  | "needs_attention"
  | "needs_review"
  | "labor_id_conflict"
  | "no_issued_evidence"
  | "invalid"
  | "failed";

export interface V2LmisImportRow {
  line: number;
  passport_number: string;
  labor_name: string;
  labor_id: string;
  previous_labor_id?: string | null;
  old_labor_id?: string | null;
  labor_id_replaced?: boolean;
  labor_id_conflict?: boolean;
  updated_fields?: string[];
  lmis_status?: string | null;
  previous_lmis_status?: string | null;
  report_status?: string | null;
  issued_now?: boolean;
  already_issued?: boolean;
  job_position: string;
  result: LmisImportResult;
  reason: string;
  warnings: string[];
  applicant: string | null;
  full_name: string | null;
  placement: string | null;
  clearance_step: string | null;
  previous_status: string | null;
}

export type LmisImportHistoryResult =
  | LmisImportResult
  | LmisReportResult
  | "changed"
  | "unchanged";

export type V2LmisImportSummary = { total?: number; rows?: number } & Partial<
  Record<LmisImportHistoryResult, number>
>;

export interface V2LmisImport {
  /** The saved import's name; null for a dry run. */
  import: string | null;
  batch_id: string;
  source?: string | null;
  import_type?: string | null;
  extracted_at: string | null;
  imported_by: string;
  imported_on: string;
  dry_run: boolean;
  /** This batch was already imported: the rows are the first result and nothing changed now. */
  replayed: boolean;
  /** True when no row needs attention. */
  complete: boolean;
  message: string | null;
  summary: V2LmisImportSummary;
  rows: V2LmisImportRow[];
}

export interface V2LmisImportListItem {
  name: string;
  batch_id: string;
  source?: string | null;
  import_type?: string | null;
  extracted_at: string | null;
  imported_by: string;
  imported_on: string;
  total: number;
  summary: V2LmisImportSummary;
}

async function callLmisImport(endpoint: string, body: Record<string, unknown>): Promise<V2LmisImport> {
  const data = await requestV2<V2LmisImport>(endpoint, { method: "POST", legacy: true, body });
  if (!data?.summary || !Array.isArray(data.rows)) {
    throw new ApiV2Error("Unexpected LMIS import response from server.", 500);
  }
  return data;
}

/** Imports the extracted LMIS records. With `dryRun` the server returns the same result and saves nothing. */
export function importLmisContractsV2(params: {
  batchId: string;
  extractedAt?: string;
  sourceMode?: LmisImportSourceMode;
  records: LmisContractImportRow[];
  dryRun?: boolean;
}): Promise<V2LmisImport> {
  const sanitizedRecords = params.records.map((r) => ({
    labor_name: r.labor_name,
    labor_id: r.labor_id,
    job_position: r.job_position,
    passport_number: r.passport_number,
    ...(params.sourceMode === "applicant_detail" && r.issued_date
      ? { issued_date: r.issued_date }
      : {}),
  }));

  return callLmisImport("/api/method/agency_tracking.api.clearance.write?op=import_lmis_contracts", {
    source: LMIS_CONTRACTS_SOURCE,
    format_version: LMIS_CONTRACTS_FORMAT_VERSION,
    batch_id: params.batchId,
    ...(params.extractedAt ? { extracted_at: params.extractedAt } : {}),
    records: sanitizedRecords,
    ...(params.dryRun ? { dry_run: 1 } : {}),
  });
}

/** Past imports, newest first, without their rows. */
export async function listLmisImportsV2(): Promise<V2LmisImportListItem[]> {
  const res = await requestV2<V2LmisImportListItem[]>(
    "/api/method/agency_tracking.api.clearance.read?op=list_lmis_imports",
    { method: "POST", legacy: true, body: {} }
  );
  return Array.isArray(res) ? res : [];
}

/** One past import with its rows. */
export function getLmisImportV2(name: string): Promise<V2LmisImport> {
  return callLmisImport("/api/method/agency_tracking.api.clearance.read?op=get_lmis_import", { import: name });
}

// ==========================================
// 2. General LMIS Status Report Import
// ==========================================

export type LmisReportResult =
  | "checked"
  | "issued"
  | "issued_in_lmis"
  | "not_found"
  | "needs_attention";

export interface V2LmisReportRow {
  line: number;
  passport_number: string;
  name?: string;
  labor_id?: string;
  previous_labor_id?: string | null;
  labor_id_replaced?: boolean;
  labor_id_conflict?: boolean;
  updated_fields?: string[];
  source_text?: string;
  report_status?: string;
  report_date?: string | null;
  report_reason?: string;
  lmis_status?: string;
  previous_lmis_status?: string;
  lmis_issue_date?: string | null;
  lmis_check_status?: "checked" | "unchecked" | string;
  was_checked?: boolean;
  issued_now?: boolean;
  already_issued?: boolean;
  result: LmisReportResult;
  reason?: string;
  warnings?: string[];
  applicant?: string | null;
  full_name?: string | null;
  placement?: string | null;
  clearance_step?: string | null;
}

export interface V2LmisReportSummary {
  rows: number;
  checked: number;
  issued: number;
  issued_in_lmis: number;
  not_found: number;
  needs_attention: number;
  changed?: number;
  unchanged?: number;
  [key: string]: number | undefined;
}

export interface V2LmisReportImport {
  dry_run: boolean;
  format: "json" | "table" | "lines" | string;
  unmapped_columns: string[];
  summary: V2LmisReportSummary;
  rows: V2LmisReportRow[];
  message?: string | null;
}

/**
 * Imports a copied LMIS page or structured JSON report to update working LMIS statuses
 * (never marks steps Issued; issued/approved rows return `issued_in_lmis`).
 * Pass `dryRun: true` for preview (`dry_run: 1`), then resend the exact same `report` without `dry_run`.
 */
export async function importLmisReportV2(params: {
  report: string | unknown[] | Record<string, unknown>;
  dryRun?: boolean;
}): Promise<V2LmisReportImport> {
  let payloadReport: string | unknown[] | Record<string, unknown> = params.report;
  if (typeof params.report === "string") {
    const trimmed = params.report.trim();
    payloadReport = trimmed;
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed) || (parsed && typeof parsed === "object")) {
          payloadReport = parsed;
        }
      } catch {
        // Keep raw plain-text report when not valid JSON
      }
    }
  }

  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.clearance.write?op=import_lmis_report",
    {
      method: "POST",
      legacy: true,
      body: {
        report: payloadReport,
        ...(params.dryRun ? { dry_run: 1 } : {}),
      },
    }
  );

  const data = (res?.message && typeof res.message === "object" ? res.message : res) as V2LmisReportImport;
  if (!data?.summary || !Array.isArray(data.rows)) {
    throw new ApiV2Error("Unexpected LMIS report import response from server.", 500);
  }
  return {
    ...data,
    unmapped_columns: Array.isArray(data.unmapped_columns) ? data.unmapped_columns : [],
  };
}

// ==========================================
// 3. LMIS Checked / Not Checked Queue
// ==========================================

export interface V2LmisCheckRow {
  clearance_step: string;
  step_type: "LMIS Clearance" | "Kuwait LMIS" | string;
  step_status: string;
  lmis_status?: string | null;
  lmis_rejection_reasons?: string | string[] | null;
  lmis_other_status?: string | null;
  lmis_check_status: "checked" | "unchecked" | string;
  lmis_checked_on?: string | null;
  lmis_checked_by?: string | null;
  lmis_checked_via?: "lmis_report" | "lmis_contracts" | string | null;
  date_started?: string | null;
  lmis_issue_date?: string | null;
  placement?: string | null;
  placement_status?: string | null;
  destination_country?: string | null;
  applicant?: string | null;
  full_name?: string | null;
  passport_number?: string | null;
  labor_id?: string | null;
  days_open?: number | null;
}

export interface V2LmisCheckListResponse {
  summary: {
    total: number;
    checked: number;
    unchecked: number;
    not_checked?: number;
  };
  start: number;
  length: number;
  rows: V2LmisCheckRow[];
}

export async function listLmisChecksV2(params: {
  check_status?: "checked" | "unchecked" | "all";
  issued?: "1" | "0" | "all";
  step_type?: "LMIS Clearance" | "Kuwait LMIS" | "";
  search?: string;
  include_departed?: 0 | 1 | boolean;
  start?: number;
  length?: number;
} = {}): Promise<V2LmisCheckListResponse> {
  const safeLength = Math.min(500, Math.max(1, Number(params.length ?? 100)));
  const body: Record<string, unknown> = {
    check_status: params.check_status || "unchecked",
    issued: params.issued ?? "0",
    search: (params.search || "").trim(),
    include_departed: params.include_departed ? 1 : 0,
    start: Math.max(0, Number(params.start ?? 0)),
    length: safeLength,
  };
  if (params.step_type) {
    body.step_type = params.step_type;
  }

  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.clearance.read?op=list_lmis_checks",
    {
      method: "POST",
      legacy: true,
      body,
    }
  );
  const data = (res?.message && typeof res.message === "object" ? res.message : res) as V2LmisCheckListResponse;
  const rawSummary = (data?.summary || {}) as Record<string, unknown>;
  return {
    summary: {
      total: Number(rawSummary.total ?? 0),
      checked: Number(rawSummary.checked ?? 0),
      unchecked: Number(rawSummary.unchecked ?? rawSummary.not_checked ?? 0),
    },
    start: Number(data?.start ?? body.start),
    length: Number(data?.length ?? safeLength),
    rows: Array.isArray(data?.rows) ? data.rows : [],
  };
}

// ==========================================
// 4. Dashboard LMIS Card (clearance.read?op=list_lmis_card)
// ==========================================

export interface V2LmisCardRow {
  clearance_step: string;
  step_type: "LMIS Clearance" | "Kuwait LMIS" | string;
  step_status: string;
  date_started?: string | null;
  lmis_issue_date?: string | null;
  last_checked_on?: string | null;
  lmis_checked_via?: "lmis_report" | "lmis_contracts" | string | null;
  placement?: string | null;
  placement_status?: string | null;
  destination_country?: string | null;
  musaned_imported_on?: string | null;
  applicant?: string | null;
  full_name?: string | null;
  passport_number?: string | null;
  labor_id?: string | null;
  days_waiting?: number | null;
  unchecked_duration?: string | null;
  unchecked_minutes?: number | null;
  unchecked_since?: string | null;
}

export interface V2LmisCardSummary {
  issued: number;
  issued_all: number;
  pending: number;
  unchecked: number;
  checked: number;
  issued_since?: string | null;
}

export interface V2LmisCardResponse {
  view: "unchecked" | "pending" | "issued" | string;
  issued_scope: "recent" | "all" | string;
  summary: V2LmisCardSummary;
  start: number;
  length: number;
  rows: V2LmisCardRow[];
}

/**
 * Fetches server-computed Dashboard LMIS card counts and rows (`view: "unchecked" | "pending" | "issued"`).
 * Endpoint: POST /api/method/agency_tracking.api.clearance.read?op=list_lmis_card
 */
export async function listLmisCardV2(params: {
  view?: "unchecked" | "pending" | "issued";
  issued_scope?: "recent" | "all";
  search?: string;
  start?: number;
  length?: number;
} = {}): Promise<V2LmisCardResponse> {
  const safeLength = Math.min(500, Math.max(1, Number(params.length ?? 100)));
  const view = params.view || "unchecked";
  const issuedScope = params.issued_scope || "recent";
  const res = await requestV2<
    { message?: Partial<V2LmisCardResponse> } & Partial<V2LmisCardResponse>
  >("/api/method/agency_tracking.api.clearance.read?op=list_lmis_card", {
    method: "POST",
    legacy: true,
    body: {
      view,
      issued_scope: issuedScope,
      search: (params.search || "").trim(),
      start: Math.max(0, Number(params.start ?? 0)),
      length: safeLength,
    },
  });
  const data = (
    res?.message && typeof res.message === "object" ? res.message : res
  ) as Partial<V2LmisCardResponse>;
  const rawSummary = (data?.summary || {}) as Partial<V2LmisCardSummary>;
  return {
    view: String(data?.view || view),
    issued_scope: String(data?.issued_scope || issuedScope),
    summary: {
      issued: Number(rawSummary.issued ?? 0),
      issued_all: Number(rawSummary.issued_all ?? rawSummary.issued ?? 0),
      pending: Number(rawSummary.pending ?? 0),
      unchecked: Number(rawSummary.unchecked ?? 0),
      checked: Number(rawSummary.checked ?? 0),
      issued_since: rawSummary.issued_since ?? null,
    },
    start: Number(data?.start ?? params.start ?? 0),
    length: Number(data?.length ?? safeLength),
    rows: Array.isArray(data?.rows) ? data.rows : [],
  };
}
