/**
 * Extension -> Travel Agency Backend API Client
 *
 * Uses the two official backend LMIS import endpoints directly via the user's
 * browser session cookies + X-Frappe-CSRF-Token:
 * 1. POST /api/method/agency_tracking.api.clearance.write?op=import_lmis_contracts
 *    (Contracts table ONLY; marks LMIS steps Issued after dry_run=1 preview + confirmation)
 * 2. POST /api/method/agency_tracking.api.clearance.write?op=import_lmis_report
 *    (General status report tables OR Applicant Detail fallback pages; NEVER marks Issued)
 */

import type { CollectedContractRow } from "./contractsDomScanner";
import type { ApplicantDetailScanResult } from "./applicantDetailScanner";
import {
  ensureSessionCsrfToken,
  extractBackendErrorMessage,
  isApprovedAgencyOrigin,
  recordAuthDiagnostic,
  type ExtensionAuthSession,
} from "./extensionAuth";

export type LmisSourceMode = "contracts_table" | "applicant_detail";

export interface UnifiedLmisRecord {
  labor_name: string;
  labor_id: string;
  job_position: string;
  passport_number: string;
  issued_date?: string;
  unclassified_reference?: string;
}

export interface UnifiedLmisPackage {
  source: "ethiopian_lmis_contracts";
  source_mode: LmisSourceMode;
  format_version: 1;
  batch_id: string;
  extracted_at: string;
  source_host: string;
  source_url: string;
  mapping_mode?: string;
  confirmed_contracts_table?: boolean;
  source_evidence: {
    issued_milestone_state?: "completed" | "pending" | "unknown";
    issued_date?: string;
    reasons?: string[];
    needs_additional_verification?: boolean;
  };
  records: UnifiedLmisRecord[];
}

export interface ContractsImportSummary {
  total: number;
  changed: number;
  updated?: number;
  labor_id_replaced?: number;
  already_changed: number;
  already_issued?: number;
  not_found: number;
  ambiguous?: number;
  labor_id_conflict?: number;
  needs_attention: number;
  needs_review?: number;
  invalid?: number;
  failed?: number;
}

export interface ContractsImportRowResult {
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
  issued_now?: boolean;
  already_issued?: boolean;
  job_position: string;
  result:
    | "changed"
    | "updated"
    | "labor_id_replaced"
    | "already_changed"
    | "already_issued"
    | "not_found"
    | "ambiguous"
    | "labor_id_conflict"
    | "needs_attention"
    | "needs_review"
    | "invalid"
    | "failed"
    | string;
  reason?: string;
  warnings?: string[];
  applicant?: string | null;
  full_name?: string | null;
  placement?: string | null;
  clearance_step?: string | null;
  previous_status?: string | null;
}

export interface ContractsImportResponse {
  import: string | null;
  batch_id: string;
  dry_run: boolean;
  replayed: boolean;
  complete: boolean;
  message: string | null;
  summary: ContractsImportSummary;
  rows: ContractsImportRowResult[];
}

export interface ReportImportRowResult {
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
  result:
    | "checked"
    | "issued"
    | "issued_in_lmis"
    | "not_found"
    | "needs_attention"
    | "changed"
    | "unchanged"
    | string;
  reason?: string;
  warnings?: string[];
  applicant?: string | null;
  full_name?: string | null;
  placement?: string | null;
  clearance_step?: string | null;
}

export interface ReportImportResponse {
  dry_run: boolean;
  format: "json" | "table" | "lines" | string;
  unmapped_columns: string[];
  summary: {
    rows: number;
    checked: number;
    issued: number;
    issued_in_lmis: number;
    not_found: number;
    needs_attention: number;
    changed?: number;
    unchanged?: number;
  };
  rows: ReportImportRowResult[];
}

export interface ApiCallResult<T> {
  ok: boolean;
  statusCode: number;
  data?: T;
  message: string;
}

function generateBatchId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12);
  return `lmis-${Date.now()}-${rand}`;
}

export function buildUnifiedContractsPackage(params: {
  sourceHost: string;
  sourceUrl: string;
  mappingMode: "remembered" | "auto" | "manual_confirmed";
  records: CollectedContractRow[];
}): UnifiedLmisPackage {
  return {
    source: "ethiopian_lmis_contracts",
    source_mode: "contracts_table",
    format_version: 1,
    batch_id: generateBatchId(),
    extracted_at: new Date().toISOString(),
    source_host: params.sourceHost,
    source_url: params.sourceUrl,
    mapping_mode: params.mappingMode,
    confirmed_contracts_table: true,
    source_evidence: {
      issued_milestone_state: "completed",
      reasons: ["Extracted from verified Ethiopian LMIS Contracts table."],
    },
    records: params.records.map((r) => ({
      labor_name: String(r.labor_name || "").trim(),
      labor_id: String(r.labor_id || "").trim(),
      job_position: String(r.job_position || "").trim(),
      passport_number: String(r.passport_no || "").trim(),
    })),
  };
}

export function buildUnifiedDetailPackage(params: {
  sourceHost: string;
  scan: ApplicantDetailScanResult;
}): UnifiedLmisPackage {
  const { scan } = params;
  return {
    source: "ethiopian_lmis_contracts",
    source_mode: "applicant_detail",
    format_version: 1,
    batch_id: generateBatchId(),
    extracted_at: new Date().toISOString(),
    source_host: params.sourceHost,
    source_url: scan.pageUrl,
    mapping_mode: "detail_page",
    confirmed_contracts_table: false,
    source_evidence: {
      issued_milestone_state: scan.issuedMilestoneState,
      ...(scan.issuedDate ? { issued_date: scan.issuedDate } : {}),
      reasons: scan.issuedEvidenceReasons,
      needs_additional_verification: scan.needsAdditionalVerification,
    },
    records:
      scan.issuedMilestoneState === "completed"
        ? [
            {
              labor_name: scan.applicant.fullName,
              labor_id: scan.applicant.laborId,
              job_position: scan.applicant.jobPosition,
              passport_number: scan.applicant.passportNumber,
              ...(scan.issuedDate ? { issued_date: scan.issuedDate } : {}),
              ...(scan.applicant.unclassifiedReference
                ? { unclassified_reference: scan.applicant.unclassifiedReference }
                : {}),
            },
          ]
        : [],
  };
}

async function postClearanceWrite<T>(
  session: ExtensionAuthSession,
  op: string,
  body: Record<string, unknown>,
  isCsrfRetry = false
): Promise<ApiCallResult<T>> {
  if (!isApprovedAgencyOrigin(session.agencyOrigin)) {
    return {
      ok: false,
      statusCode: 0,
      message: "Unapproved Travel Agency System origin.",
    };
  }

  try {
    const hadCachedToken = Boolean(session.csrfToken);
    const csrfToken = await ensureSessionCsrfToken(session, isCsrfRetry);
    // Keep op exclusively in query string (?op=<op>) so it is never duplicated in JSON body.
    const requestUrl = `${session.agencyOrigin}/api/method/agency_tracking.api.clearance.write?op=${encodeURIComponent(op)}`;
    const res = await fetch(requestUrl, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(csrfToken ? { "X-Frappe-CSRF-Token": csrfToken } : {}),
      },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    const rawMsg = extractBackendErrorMessage(parsed, "");
    const isCsrfError =
      res.status === 400 &&
      (parsed?.exc_type === "CSRFTokenError" || rawMsg.toLowerCase().includes("invalid request"));

    recordAuthDiagnostic({
      stage: "protected_write",
      origin: session.agencyOrigin,
      rawUrl: requestUrl,
      method: "POST",
      status: res.status,
      contentType: res.headers.get("content-type"),
      errorType: res.ok
        ? null
        : isCsrfError
        ? "CSRFTokenError"
        : parsed?.exc_type || `HTTP_${res.status}`,
      redirectedPath: res.redirected && res.url ? res.url : null,
      credentialsIncluded: true,
      csrfHeaderSent: Boolean(csrfToken),
      tokenRefreshAttempted: isCsrfRetry,
      userState: res.status === 401 ? "guest" : "authenticated",
      source: res.redirected ? "proxy" : "backend",
    });

    // Only retry once on CSRFTokenError (aborted before execution) when a genuinely different token is obtained.
    if (isCsrfError && !isCsrfRetry) {
      const previousToken = csrfToken;
      session.csrfToken = undefined;
      const freshToken = await ensureSessionCsrfToken(session, true);
      if (freshToken && (!hadCachedToken || freshToken !== previousToken)) {
        return postClearanceWrite<T>(session, op, body, true);
      }
      return {
        ok: false,
        statusCode: 400,
        message: "We could not verify your session. Please sign in again.",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.status,
        message:
          res.status === 400 && isCsrfError
            ? "We could not verify your session. Please sign in again."
            : res.status === 401
            ? "Your sign-in session has expired. Please sign in again."
            : res.status === 403
            ? "Your account does not have permission to use this feature."
            : rawMsg ||
              (res.status >= 500
                ? "The agency service is temporarily unavailable."
                : "We could not complete the request. Please try again."),
      };
    }

    const payload =
      parsed && typeof parsed === "object" && "message" in parsed && parsed.message
        ? parsed.message
        : parsed;

    return {
      ok: true,
      statusCode: res.status,
      data: payload as T,
      message: "OK",
    };
  } catch {
    recordAuthDiagnostic({
      stage: "protected_write",
      origin: session.agencyOrigin,
      rawUrl: `${session.agencyOrigin}/api/method/agency_tracking.api.clearance.write?op=${encodeURIComponent(op)}`,
      method: "POST",
      status: 0,
      contentType: null,
      errorType: "NetworkError",
      redirectedPath: null,
      credentialsIncluded: true,
      csrfHeaderSent: Boolean(session.csrfToken),
      tokenRefreshAttempted: isCsrfRetry,
      userState: "unknown",
      source: "network",
    });
    return {
      ok: false,
      statusCode: 0,
      message: "Unable to connect to your agency account. Check your connection and try again.",
    };
  }
}

/**
 * Directly invokes `import_lmis_contracts` (Contracts Table ONLY).
 * Pass `dryRun: true` for preview, then resend identical batch without `dry_run`.
 */
export async function submitLmisContractsImport(params: {
  session: ExtensionAuthSession;
  pkg: UnifiedLmisPackage;
  dryRun: boolean;
}): Promise<ApiCallResult<ContractsImportResponse>> {
  if (params.pkg.source_mode !== "contracts_table" || !params.pkg.confirmed_contracts_table) {
    return {
      ok: false,
      statusCode: 400,
      message: "Only confirmed LMIS Contracts tables can use Contracts Import (Issued).",
    };
  }
  if (params.pkg.records.length === 0) {
    return { ok: false, statusCode: 400, message: "No contract records to import." };
  }
  if (params.pkg.records.length > 1000) {
    return { ok: false, statusCode: 400, message: "Maximum 1000 records per call." };
  }

  return postClearanceWrite<ContractsImportResponse>(params.session, "import_lmis_contracts", {
    source: "ethiopian_lmis_contracts",
    format_version: 1,
    batch_id: params.pkg.batch_id,
    extracted_at: params.pkg.extracted_at,
    records: params.pkg.records.map((r) => ({
      labor_name: r.labor_name,
      labor_id: r.labor_id,
      job_position: r.job_position,
      passport_number: r.passport_number,
    })),
    ...(params.dryRun ? { dry_run: 1 } : {}),
  });
}

export type LmisReportPayload =
  | string
  | Array<Record<string, unknown>>
  | Record<string, unknown>;

/**
 * Unwraps structured JSON report strings into native JSON arrays/objects so the
 * HTTP request sends clean JSON (`"report": [{ ... }]`) instead of an escaped
 * stringified JSON string, while leaving plain-text reports intact.
 */
export function normalizeLmisReportPayload(report: LmisReportPayload): LmisReportPayload {
  if (typeof report !== "string") {
    return report;
  }
  const trimmed = report.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed) || (parsed && typeof parsed === "object")) {
        return parsed;
      }
    } catch {
      // Plain text fallback (e.g. copied page lines starting with bracketed text)
    }
  }
  return trimmed;
}

/**
 * Formats an Applicant Detail page scan into a clean structured 1-row JSON array
 * matching `import_lmis_report`'s documented row keys, falling back to raw page
 * text only when neither `passport_no` nor verified `labor_id` could be extracted.
 */
export function buildStructuredDetailReportPayload(params: {
  detailScan?: ApplicantDetailScanResult | null;
  fallbackText?: string | null;
}): string {
  const { detailScan, fallbackText } = params;
  const fallback = String(fallbackText || "").trim();
  if (!detailScan?.isApplicantDetailPage) {
    return fallback;
  }

  const passportNo = String(detailScan.applicant?.passportNumber || "").trim();
  const laborId = String(detailScan.applicant?.laborId || "").trim();
  const laborName = String(detailScan.applicant?.fullName || "").trim();
  const issuedDate = String(detailScan.issuedDate || "").trim();

  if (!passportNo && !laborId) {
    return fallback;
  }

  const row: Record<string, string> = {};
  if (passportNo) row.passport_no = passportNo;
  if (laborName) row.labor_name = laborName;
  if (laborId) row.labor_id = laborId;

  if (detailScan.issuedMilestoneState === "completed") {
    row.status = "Issued";
    if (issuedDate) row.date = issuedDate;
  } else {
    row.status = "Pending";
  }

  return JSON.stringify([row], null, 2);
}

/**
 * Directly invokes `import_lmis_report` for ordinary LMIS status tables or
 * Applicant Detail pages. Never marks clearance steps Issued.
 */
export async function submitLmisReportImport(params: {
  session: ExtensionAuthSession;
  report: LmisReportPayload;
  dryRun: boolean;
}): Promise<ApiCallResult<ReportImportResponse>> {
  const normalizedReport = normalizeLmisReportPayload(params.report);
  const isEmpty =
    typeof normalizedReport === "string"
      ? normalizedReport.length === 0
      : Array.isArray(normalizedReport)
      ? normalizedReport.length === 0
      : Object.keys(normalizedReport || {}).length === 0;
  if (isEmpty) {
    return { ok: false, statusCode: 400, message: "No LMIS report content to submit." };
  }

  return postClearanceWrite<ReportImportResponse>(params.session, "import_lmis_report", {
    report: normalizedReport,
    ...(params.dryRun ? { dry_run: 1 } : {}),
  });
}
