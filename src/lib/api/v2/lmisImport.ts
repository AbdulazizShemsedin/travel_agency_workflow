/**
 * V2 Ethiopian LMIS Contracts Bulk Import API
 *
 * Proposed Backend Operations (clearance API):
 * - POST /api/method/agency_tracking.api.clearance.write?op=import_lmis_contracts
 * - POST /api/method/agency_tracking.api.clearance.read?op=list_lmis_import_batches
 *
 * NOTE: Currently not present in the deployed backend OpenAPI contract (`v1Routes.generated.ts`).
 * Calls propagate honest ApiV2Error exceptions without client-side mocking or manual fallback loops.
 */

import { requestV2, ApiV2Error } from "./client";
import type { LmisContractImportRow } from "@/lib/lmis/contractsImport";

export type LmisImportOutcome =
  | "issued"
  | "already_issued"
  | "unmatched"
  | "ambiguous"
  | "duplicate"
  | "conflict"
  | "invalid"
  | "error"
  | string;

export interface V2LmisImportRowResult {
  line: number;
  passport_no: string;
  labor_id: string;
  labor_name: string;
  job_position?: string;
  return_status?: string;
  outcome: LmisImportOutcome;
  applicant?: string | null;
  full_name?: string | null;
  placement?: string | null;
  clearance_step?: string | null;
  previous_lmis_status?: string | null;
  new_lmis_status?: string | null;
  previous_labor_id?: string | null;
  new_labor_id?: string | null;
  message?: string | null;
}

export interface V2LmisImportSummary {
  total_received: number;
  updated_to_issued: number;
  already_issued: number;
  unmatched: number;
  ambiguous: number;
  duplicate: number;
  conflict: number;
  invalid: number;
  requires_investigation: number;
}

export interface V2LmisImportBatchRecord {
  batch_id: string;
  imported_at: string;
  imported_by: string;
  imported_by_name?: string;
  source_host?: string;
  source_url?: string;
  format?: string;
  result_status: "Completed" | "Partial" | "Failed" | string;
  summary: V2LmisImportSummary;
  rows?: V2LmisImportRowResult[];
}

export interface V2LmisImportResponse {
  dry_run?: boolean;
  batch_id?: string;
  imported_at?: string;
  imported_by?: string;
  summary: V2LmisImportSummary;
  rows: V2LmisImportRowResult[];
}

export function isUnsupportedBackendBulkImportError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { statusCode?: number; status?: number; message?: string };
  const code = Number(e.statusCode ?? e.status ?? 0);
  const msg = String(e.message || "").toLowerCase();
  return (
    code === 404 ||
    code === 501 ||
    msg.includes("unknown operation") ||
    msg.includes("not found") ||
    msg.includes("has no attribute") ||
    msg.includes("does not exist")
  );
}

/**
 * Executes (or dry-runs) the authoritative backend bulk import of Ethiopian LMIS Contracts rows.
 */
export async function importLmisContractsV2(payload: {
  records: LmisContractImportRow[];
  format?: string;
  source_host?: string;
  source_url?: string;
  dry_run?: 0 | 1 | boolean;
}): Promise<V2LmisImportResponse> {
  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.clearance.write?op=import_lmis_contracts",
    {
      method: "POST",
      legacy: true,
      body: {
        format: payload.format || "ethiopian_lmis_contracts_v1",
        records: payload.records,
        ...(payload.source_host ? { source_host: payload.source_host } : {}),
        ...(payload.source_url ? { source_url: payload.source_url } : {}),
        ...(payload.dry_run !== undefined ? { dry_run: payload.dry_run ? 1 : 0 } : {}),
      },
    }
  );
  const data = res?.message && typeof res.message === "object" ? res.message : res;
  if (!data || typeof data !== "object" || !data.summary) {
    throw new ApiV2Error("Unexpected bulk LMIS import response from server.", 500);
  }
  return data as V2LmisImportResponse;
}

/**
 * Retrieves recorded LMIS bulk import audit batches from the backend.
 */
export async function listLmisImportBatchesV2(
  limit: number = 25
): Promise<V2LmisImportBatchRecord[]> {
  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.clearance.read?op=list_lmis_import_batches",
    {
      method: "POST",
      legacy: true,
      body: { limit },
    }
  );
  const data = res?.message ?? res;
  if (Array.isArray(data)) return data as V2LmisImportBatchRecord[];
  if (data && Array.isArray(data.items)) return data.items as V2LmisImportBatchRecord[];
  if (data && Array.isArray(data.batches)) return data.batches as V2LmisImportBatchRecord[];
  return [];
}
