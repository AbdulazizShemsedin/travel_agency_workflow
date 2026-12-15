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

export type V2LmisImportSummary = Record<"total" | LmisImportResult, number>;

export interface V2LmisImport {
  /** The saved import's name; null for a dry run. */
  import: string | null;
  batch_id: string;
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
