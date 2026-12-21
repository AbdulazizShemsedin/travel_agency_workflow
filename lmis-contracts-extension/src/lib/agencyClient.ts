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
import type {
  DepartureExtractionPayload,
  DepartureExtractionRecord,
} from "./departureDetailScanner";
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

export interface DepartureImportRowResult {
  line?: number;
  type?: "departure" | "ticket" | string;
  record_type?: "departure" | "ticket" | string;
  passport_no?: string;
  passport_number?: string;
  labor_name?: string;
  labor_id?: string;
  status?: string | null;
  departure_status?: string | null;
  ticket_status?: string | null;
  ticket_number?: string | null;
  flight_number?: string | null;
  result?: string;
  outcome?: string;
  reason?: string | null;
  error?: string | null;
  message?: string | null;
  applicant?: string | null;
  full_name?: string | null;
  placement?: string | null;
  updated_fields?: string[];
  [key: string]: unknown;
}

export interface DepartureImportSummary {
  total?: number;
  rows?: number;
  updated?: number;
  changed?: number;
  saved?: number;
  recorded?: number;
  persisted?: number;
  unchanged?: number;
  already_changed?: number;
  already_recorded?: number;
  already_departed?: number;
  already_ticketed?: number;
  already_issued?: number;
  not_found?: number;
  ambiguous?: number;
  conflict?: number;
  labor_id_conflict?: number;
  needs_attention?: number;
  needs_review?: number;
  invalid?: number;
  failed?: number;
  rejected?: number;
  blocked?: number;
  skipped?: number;
  [key: string]: number | undefined;
}

export interface DepartureImportResponse {
  ok?: boolean;
  success?: boolean;
  dry_run?: boolean | number;
  complete?: boolean;
  result?: string;
  error?: string | null;
  errors?: unknown[];
  message?: string | null;
  reason?: string | null;
  applicant?: string | null;
  full_name?: string | null;
  placement?: string | null;
  placement_status?: string | null;
  status?: string | null;
  departure_status?: string | null;
  ticket_status?: string | null;
  ticket_number?: string | null;
  flight_number?: string | null;
  airline?: string | null;
  flight_date?: string | null;
  flight_time?: string | null;
  departure_date?: string | null;
  departure_time?: string | null;
  departed_on?: string | null;
  updated_fields?: string[];
  summary?: DepartureImportSummary;
  rows?: DepartureImportRowResult[];
  warnings?: string[];
  [key: string]: unknown;
}

export type DepartureGroupOutcome = "updated" | "unchanged" | "failed" | "none";

export interface DepartureImportEvaluation {
  persisted: boolean;
  allSucceeded: boolean;
  partialFailure: boolean;
  isDryRun: boolean;
  departureOutcome: DepartureGroupOutcome;
  departureReason?: string;
  ticketOutcome: DepartureGroupOutcome;
  ticketReason?: string;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  errorMessage?: string;
  successSummaryText: string;
}

export interface ApiCallResult<T> {
  ok: boolean;
  statusCode: number;
  data?: T;
  message: string;
  evaluation?: DepartureImportEvaluation;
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

async function postAgencyRpc<T>(
  session: ExtensionAuthSession,
  methodPath:
    | "agency_tracking.api.clearance.write"
    | "agency_tracking.api.clearance.read"
    | "agency_tracking.api.placement.write"
    | "agency_tracking.api.applicant.read",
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
    const requestUrl = `${session.agencyOrigin}/api/method/${methodPath}?op=${encodeURIComponent(op)}`;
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
      stage: methodPath.endsWith(".read") ? "session_check" : "protected_write",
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
        return postAgencyRpc<T>(session, methodPath, op, body, true);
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
      parsed && typeof parsed === "object" && "message" in parsed && parsed.message !== undefined
        ? parsed.message
        : parsed;

    const payloadObj =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, any>)
        : null;

    // Catch Frappe / backend application errors even when HTTP status is 200
    const hasEmbeddedExc = Boolean(parsed?.exc || parsed?.exc_type || parsed?.exception);
    const hasPayloadFailureFlag =
      payloadObj !== null &&
      (payloadObj.ok === false ||
        payloadObj.success === false ||
        Boolean(payloadObj.error) ||
        (Array.isArray(payloadObj.errors) && payloadObj.errors.length > 0));

    if (hasEmbeddedExc || hasPayloadFailureFlag) {
      const embeddedErrMsg =
        (typeof payloadObj?.error === "string" && payloadObj.error.trim()) ||
        (Array.isArray(payloadObj?.errors) && payloadObj.errors.length > 0
          ? payloadObj.errors
              .map((e: unknown) =>
                typeof e === "string"
                  ? e
                  : (e as Record<string, any>)?.message ||
                    (e as Record<string, any>)?.reason ||
                    JSON.stringify(e)
              )
              .filter(Boolean)
              .join(" • ")
          : "") ||
        (typeof payloadObj?.reason === "string" && payloadObj.reason.trim()) ||
        (typeof payloadObj?.message === "string" && payloadObj.message.trim()) ||
        extractBackendErrorMessage(parsed, "") ||
        "The backend rejected this update.";
      return {
        ok: false,
        statusCode: res.status,
        data: payload as T,
        message: embeddedErrMsg,
      };
    }

    return {
      ok: true,
      statusCode: res.status,
      data: payload as T,
      message: "OK",
    };
  } catch {
    recordAuthDiagnostic({
      stage: methodPath.endsWith(".read") ? "session_check" : "protected_write",
      origin: session.agencyOrigin,
      rawUrl: `${session.agencyOrigin}/api/method/${methodPath}?op=${encodeURIComponent(op)}`,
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

async function postClearanceWrite<T>(
  session: ExtensionAuthSession,
  op: string,
  body: Record<string, unknown>
): Promise<ApiCallResult<T>> {
  return postAgencyRpc<T>(session, "agency_tracking.api.clearance.write", op, body);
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
 * text only when verification failed or no usable applicant name/identifier exists.
 * Never places `labor_id` or `unclassifiedReference` into `passport_no`.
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

  if (!passportNo && !laborId && (detailScan.needsAdditionalVerification || !laborName)) {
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

function normalizeIdToken(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/[\s-]+/g, "")
    .toUpperCase();
}

function normalizePersonName(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function extractLookupRows(payload: unknown): Record<string, any>[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const obj = payload as Record<string, any>;
  for (const key of ["rows", "applicants", "data", "items", "message"]) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return [];
}

function getCandidateDisplayName(item: Record<string, any>): string {
  return (
    String(item.full_name || "").trim() ||
    [item.first_name, item.middle_name, item.last_name]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(" ")
  );
}

function pickUniqueCandidate(
  candidates: Record<string, any>[],
  predicate: (item: Record<string, any>) => boolean
):
  | { status: "matched"; passportNo: string; displayName: string }
  | { status: "ambiguous" }
  | { status: "none" } {
  const distinct = new Map<string, { passportNo: string; displayName: string }>();
  for (const item of candidates) {
    if (!item || typeof item !== "object" || !predicate(item)) continue;
    const rawPassport = String(item.passport_number || "").trim();
    const normPassport = normalizeIdToken(rawPassport);
    if (!normPassport) continue;
    if (!distinct.has(normPassport)) {
      distinct.set(normPassport, {
        passportNo: rawPassport,
        displayName: getCandidateDisplayName(item),
      });
    }
  }
  if (distinct.size === 1) {
    const only = Array.from(distinct.values())[0];
    return { status: "matched", passportNo: only.passportNo, displayName: only.displayName };
  }
  if (distinct.size > 1) {
    return { status: "ambiguous" };
  }
  return { status: "none" };
}

function pickUniquePassport(
  candidates: Record<string, any>[],
  predicate: (item: Record<string, any>) => boolean
): { status: "matched"; passportNo: string } | { status: "ambiguous" } | { status: "none" } {
  const res = pickUniqueCandidate(candidates, predicate);
  if (res.status === "matched") {
    return { status: "matched", passportNo: res.passportNo };
  }
  return res;
}

function namesShareAnyToken(nameA: string, nameB: string): boolean {
  const tokensA = normalizePersonName(nameA)
    .split(" ")
    .filter((t) => t.length >= 2);
  const tokensB = new Set(
    normalizePersonName(nameB)
      .split(" ")
      .filter((t) => t.length >= 2)
  );
  if (tokensA.length === 0 || tokensB.size === 0) return true;
  return tokensA.some((t) => tokensB.has(t));
}

/**
 * When a structured `import_lmis_report` row (e.g. Mode B Applicant Detail with
 * "Show Passport No" hidden) omits `passport_no`, safely resolves the real
 * `passport_number` via backend read endpoints using:
 * 1) Exact `labor_id` match (`item.labor_id === row.labor_id`, NEVER against `passport_number`)
 * 2) Unique exact normalized `full_name` match (`item.full_name === row.labor_name`)
 * Rejects ambiguous multi-applicant name matches rather than guessing.
 */
async function resolveMissingPassportsInReportRows(
  session: ExtensionAuthSession,
  rows: unknown[]
): Promise<{ ok: true; rows: unknown[] } | { ok: false; statusCode: number; message: string }> {
  const needsResolution = rows.some(
    (item) =>
      Boolean(item) &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      !String((item as Record<string, unknown>).passport_no ?? (item as Record<string, unknown>).passport_number ?? "").trim() &&
      (Boolean(String((item as Record<string, unknown>).labor_id ?? "").trim()) ||
        Boolean(String((item as Record<string, unknown>).labor_name ?? (item as Record<string, unknown>).full_name ?? (item as Record<string, unknown>).name ?? "").trim()))
  );
  if (!needsResolution) {
    return { ok: true, rows };
  }

  const resolvedRows: unknown[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      resolvedRows.push(item);
      continue;
    }

    const row = item as Record<string, unknown>;
    const existingPassport = String(row.passport_no ?? row.passport_number ?? "").trim();
    if (existingPassport) {
      resolvedRows.push(row);
      continue;
    }

    const laborId = String(row.labor_id || "").trim();
    const normLaborId = normalizeIdToken(laborId);
    const laborName = String(row.labor_name || row.full_name || row.name || "").trim();
    const normLaborName = normalizePersonName(laborName);

    let matchedPassport = "";

    // 1. Strict Labor ID match against `labor_id` only (NEVER against passport_number)
    if (normLaborId) {
      const checksByIdRes = await postAgencyRpc<any>(
        session,
        "agency_tracking.api.clearance.read",
        "list_lmis_checks",
        {
          check_status: "all",
          issued: "all",
          search: laborId,
          include_departed: 1,
          start: 0,
          length: 50,
        }
      );
      if (checksByIdRes.statusCode === 401) {
        return { ok: false, statusCode: 401, message: checksByIdRes.message };
      }
      if (checksByIdRes.ok) {
        const pick = pickUniqueCandidate(
          extractLookupRows(checksByIdRes.data),
          (c) => normalizeIdToken(c.labor_id) === normLaborId
        );
        if (pick.status === "ambiguous") {
          return {
            ok: false,
            statusCode: 409,
            message: `Multiple applicants matched Labor ID "${laborId}". Enable Show Passport No on the LMIS page to identify the right applicant.`,
          };
        }
        if (pick.status === "matched") {
          if (
            normLaborName &&
            pick.displayName &&
            !namesShareAnyToken(laborName, pick.displayName)
          ) {
            return {
              ok: false,
              statusCode: 409,
              message: `Labor ID "${laborId}" is assigned to "${pick.displayName}" in the Travel Agency System, not "${laborName}". Enable Show Passport No on LMIS or correct the Labor ID.`,
            };
          }
          matchedPassport = pick.passportNo;
        }
      }
    }

    // 2. Exact normalized full-name match across LMIS queue (handles newly issued EF IDs not yet in DB)
    if (!matchedPassport && normLaborName) {
      const searchQueueByName = async (query: string) => {
        const res = await postAgencyRpc<any>(
          session,
          "agency_tracking.api.clearance.read",
          "list_lmis_checks",
          {
            check_status: "all",
            issued: "all",
            search: query,
            include_departed: 1,
            start: 0,
            length: 100,
          }
        );
        if (res.statusCode === 401) {
          return { authError: res.message, rows: [] as Record<string, any>[], ok: false };
        }
        return { authError: "", rows: res.ok ? extractLookupRows(res.data) : [], ok: res.ok };
      };

      const firstSearch = await searchQueueByName(laborName);
      if (firstSearch.authError) {
        return { ok: false, statusCode: 401, message: firstSearch.authError };
      }
      let pick = pickUniquePassport(
        firstSearch.rows,
        (c) => normalizePersonName(getCandidateDisplayName(c)) === normLaborName
      );
      if (pick.status === "none" && firstSearch.ok && laborName.includes(" ")) {
        const firstToken = laborName.split(/\s+/)[0];
        if (firstToken && firstToken.length >= 2) {
          const broader = await searchQueueByName(firstToken);
          if (broader.authError) {
            return { ok: false, statusCode: 401, message: broader.authError };
          }
          pick = pickUniquePassport(
            broader.rows,
            (c) => normalizePersonName(getCandidateDisplayName(c)) === normLaborName
          );
        }
      }
      if (pick.status === "ambiguous") {
        return {
          ok: false,
          statusCode: 409,
          message: `Multiple applicants share the name "${laborName}". Enable Show Passport No on the LMIS page to identify the right applicant.`,
        };
      }
      if (pick.status === "matched") {
        matchedPassport = pick.passportNo;
      }
    }

    // 3. Secondary applicant-registry read fallback so non-queue applicants still surface honest backend reasons
    if (!matchedPassport && (normLaborId || normLaborName)) {
      const filters = normLaborId
        ? JSON.stringify([["labor_id", "=", laborId]])
        : JSON.stringify([["full_name", "like", `%${laborName.split(/\s+/)[0]}%`]]);
      const applicantsRes = await postAgencyRpc<any>(
        session,
        "agency_tracking.api.applicant.read",
        "list_applicants",
        {
          filters,
          limit_page_length: 50,
        }
      );
      if (applicantsRes.ok) {
        const appRows = extractLookupRows(applicantsRes.data);
        if (normLaborId) {
          const byId = pickUniqueCandidate(
            appRows,
            (c) => normalizeIdToken(c.labor_id) === normLaborId
          );
          if (byId.status === "ambiguous") {
            return {
              ok: false,
              statusCode: 409,
              message: `Multiple applicants matched Labor ID "${laborId}". Enable Show Passport No on the LMIS page to identify the right applicant.`,
            };
          }
          if (byId.status === "matched") {
            if (
              normLaborName &&
              byId.displayName &&
              !namesShareAnyToken(laborName, byId.displayName)
            ) {
              return {
                ok: false,
                statusCode: 409,
                message: `Labor ID "${laborId}" is assigned to "${byId.displayName}" in the Travel Agency System, not "${laborName}". Enable Show Passport No on LMIS or correct the Labor ID.`,
              };
            }
            matchedPassport = byId.passportNo;
          }
        }
        if (!matchedPassport && normLaborName) {
          const byName = pickUniquePassport(
            appRows,
            (c) => normalizePersonName(getCandidateDisplayName(c)) === normLaborName
          );
          if (byName.status === "ambiguous") {
            return {
              ok: false,
              statusCode: 409,
              message: `Multiple applicants share the name "${laborName}". Enable Show Passport No on the LMIS page to identify the right applicant.`,
            };
          }
          if (byName.status === "matched") matchedPassport = byName.passportNo;
        }
      }
    }

    resolvedRows.push(matchedPassport ? { ...row, passport_no: matchedPassport } : row);
  }

  return { ok: true, rows: resolvedRows };
}

/**
 * Directly invokes `import_lmis_report` for ordinary LMIS status tables or
 * Applicant Detail pages. Rows with `status: "Issued"` and `labor_id` mark
 * the applicant's LMIS clearance step Issued (others only mark checked).
 */
export async function submitLmisReportImport(params: {
  session: ExtensionAuthSession;
  report: LmisReportPayload;
  dryRun: boolean;
}): Promise<ApiCallResult<ReportImportResponse>> {
  let normalizedReport = normalizeLmisReportPayload(params.report);
  const isEmpty =
    typeof normalizedReport === "string"
      ? normalizedReport.length === 0
      : Array.isArray(normalizedReport)
      ? normalizedReport.length === 0
      : Object.keys(normalizedReport || {}).length === 0;
  if (isEmpty) {
    return { ok: false, statusCode: 400, message: "No LMIS report content to submit." };
  }

  if (Array.isArray(normalizedReport)) {
    const resolved = await resolveMissingPassportsInReportRows(params.session, normalizedReport);
    if (!resolved.ok) {
      return resolved;
    }
    normalizedReport = resolved.rows as LmisReportPayload;
  }

  return postClearanceWrite<ReportImportResponse>(params.session, "import_lmis_report", {
    report: normalizedReport,
    ...(params.dryRun ? { dry_run: 1 } : {}),
  });
}

const UPDATED_RESULT_TOKENS = new Set([
  "updated",
  "changed",
  "saved",
  "recorded",
  "persisted",
  "issued",
  "ticketed",
  "departed",
  "completed",
  "success",
  "ok",
]);

const UNCHANGED_RESULT_TOKENS = new Set([
  "unchanged",
  "not_departed",
  "already_changed",
  "already_recorded",
  "already_departed",
  "already_ticketed",
  "already_issued",
  "replayed",
]);

const FAILED_RESULT_TOKENS = new Set([
  "not_found",
  "ambiguous",
  "conflict",
  "labor_id_conflict",
  "needs_attention",
  "needs_review",
  "invalid",
  "failed",
  "error",
  "rejected",
  "blocked",
  "skipped",
]);

function classifyRowResultToken(raw?: string | null): "updated" | "unchanged" | "failed" | "unknown" {
  const norm = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!norm) return "unknown";
  if (UPDATED_RESULT_TOKENS.has(norm)) return "updated";
  if (UNCHANGED_RESULT_TOKENS.has(norm)) return "unchanged";
  if (FAILED_RESULT_TOKENS.has(norm)) return "failed";
  return "unknown";
}

function inferSubmittedKindForLine(
  submitted: Record<string, unknown>[],
  lineNum?: number
): "departure" | "ticket" | null {
  if (!lineNum || lineNum < 1 || lineNum > submitted.length) return null;
  const item = submitted[lineNum - 1];
  if (!item) return null;
  return item.ticket_status || String(item.status || "") === "Ticketed"
    ? "ticket"
    : "departure";
}

function inferRowKind(
  row: DepartureImportRowResult,
  submitted: Record<string, unknown>[],
  idx: number
): "departure" | "ticket" | "unknown" {
  const explicitType = String(row.type || row.record_type || "")
    .trim()
    .toLowerCase();
  if (explicitType === "ticket" || explicitType === "flight_ticket") return "ticket";
  if (explicitType === "departure") return "departure";
  if (
    row.ticket_status !== undefined &&
    row.ticket_status !== null &&
    String(row.ticket_status).trim() !== ""
  ) {
    return "ticket";
  }
  if (
    row.ticket_number !== undefined &&
    row.ticket_number !== null &&
    String(row.ticket_number).trim() !== ""
  ) {
    return "ticket";
  }
  if (
    String(row.status || "")
      .trim()
      .toLowerCase() === "ticketed"
  ) {
    return "ticket";
  }
  const byLine = inferSubmittedKindForLine(submitted, Number(row.line || idx + 1));
  if (byLine) return byLine;
  return "unknown";
}

function combineGroupOutcomes(
  outcomes: Array<{ outcome: "updated" | "unchanged" | "failed"; reason?: string }>
): { outcome: DepartureGroupOutcome; reason?: string } {
  if (outcomes.length === 0) return { outcome: "none" };
  const failed = outcomes.find((o) => o.outcome === "failed");
  if (failed) {
    return { outcome: "failed", reason: failed.reason };
  }
  if (outcomes.some((o) => o.outcome === "updated")) {
    return { outcome: "updated" };
  }
  return { outcome: "unchanged" };
}

/**
 * Inspects the actual backend response from `placement.write?op=import_departure_report`
 * to confirm whether Departure / Ticket records actually persisted, failed per-row, or returned
 * a non-persisting dry-run/empty response. Never assumes HTTP 200 means database mutation.
 */
export function evaluateDepartureImportResponse(
  data: DepartureImportResponse | null | undefined,
  submittedRecords: Record<string, unknown>[] = []
): DepartureImportEvaluation {
  const wantDeparture = submittedRecords.some(
    (r) => !r.ticket_status && String(r.status || "") !== "Ticketed"
  );
  const wantTicket = submittedRecords.some(
    (r) => Boolean(r.ticket_status) || String(r.status || "") === "Ticketed"
  );

  if (!data || typeof data !== "object") {
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: false,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: "Backend returned an empty response and did not confirm saving changes.",
      successSummaryText: "",
    };
  }

  if (data.dry_run === true || data.dry_run === 1) {
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: true,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: "Backend returned a preview (dry run) without saving changes to the database.",
      successSummaryText: "",
    };
  }

  if (
    data.ok === false ||
    data.success === false ||
    Boolean(data.error) ||
    (Array.isArray(data.errors) && data.errors.length > 0)
  ) {
    const errText =
      (typeof data.error === "string" && data.error.trim()) ||
      (Array.isArray(data.errors) && data.errors.length > 0
        ? data.errors.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join(" • ")
        : "") ||
      String(data.message || data.reason || "").trim() ||
      "Backend rejected the Departure/Ticket update.";
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: false,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      departureReason: wantDeparture ? errText : undefined,
      ticketReason: wantTicket ? errText : undefined,
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: errText,
      successSummaryText: "",
    };
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  const summary =
    data.summary && typeof data.summary === "object" ? data.summary : undefined;

  if (rows.length > 0) {
    const depItems: Array<{ outcome: "updated" | "unchanged" | "failed"; reason?: string }> = [];
    const tktItems: Array<{ outcome: "updated" | "unchanged" | "failed"; reason?: string }> = [];
    const genericItems: Array<{ outcome: "updated" | "unchanged" | "failed"; reason?: string }> = [];
    const failureReasons: string[] = [];
    const persistedDescriptions: string[] = [];

    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;

    rows.forEach((row, idx) => {
      const cls = classifyRowResultToken(row.result || row.outcome || row.status);
      const rowReason = String(row.reason || row.error || row.message || "").trim();
      let mapped: "updated" | "unchanged" | "failed";
      if (cls === "updated") {
        mapped = "updated";
        updatedCount++;
      } else if (cls === "unchanged") {
        mapped = "unchanged";
        unchangedCount++;
      } else if (cls === "failed") {
        mapped = "failed";
        failedCount++;
      } else {
        // Unknown row result must NOT be treated as updated
        mapped = "failed";
        failedCount++;
      }

      if (mapped === "failed") {
        const prefix = row.result ? `${row.result}: ` : "";
        failureReasons.push(
          rowReason ? `${prefix}${rowReason}` : `${row.result || "unconfirmed"} on line ${row.line || idx + 1}`
        );
      } else {
        const labelParts = [
          row.departure_status ? `Departure: ${row.departure_status}` : "",
          row.ticket_status
            ? `Ticket: ${row.ticket_status}${row.ticket_number ? ` (${row.ticket_number}${row.flight_number ? ` • ${row.flight_number}` : ""})` : ""}`
            : "",
        ].filter(Boolean);
        if (labelParts.length > 0) {
          persistedDescriptions.push(labelParts.join(" • "));
        }
      }

      const kind = inferRowKind(row, submittedRecords, idx);
      const entry = { outcome: mapped, reason: rowReason || row.result || undefined };
      if (kind === "departure") depItems.push(entry);
      else if (kind === "ticket") tktItems.push(entry);
      else genericItems.push(entry);
    });

    const depRes =
      depItems.length > 0
        ? combineGroupOutcomes(depItems)
        : wantDeparture && genericItems.length > 0
        ? combineGroupOutcomes(genericItems)
        : wantDeparture
        ? { outcome: "none" as DepartureGroupOutcome }
        : { outcome: "none" as DepartureGroupOutcome };
    const tktRes =
      tktItems.length > 0
        ? combineGroupOutcomes(tktItems)
        : wantTicket && genericItems.length > 0
        ? combineGroupOutcomes(genericItems)
        : wantTicket
        ? { outcome: "none" as DepartureGroupOutcome }
        : { outcome: "none" as DepartureGroupOutcome };

    const successCount = updatedCount + unchangedCount;
    const persisted = successCount > 0;
    const allSucceeded = persisted && failedCount === 0;
    const partialFailure = persisted && failedCount > 0;
    const serverMsg = String(data.message || data.reason || "").trim();

    return {
      persisted,
      allSucceeded,
      partialFailure,
      isDryRun: false,
      departureOutcome: depRes.outcome,
      departureReason: depRes.reason,
      ticketOutcome: tktRes.outcome,
      ticketReason: tktRes.reason,
      updatedCount,
      unchangedCount,
      failedCount,
      errorMessage:
        failedCount > 0
          ? failureReasons.join(" • ") || serverMsg || "One or more records were not saved by backend."
          : undefined,
      successSummaryText:
        serverMsg ||
        persistedDescriptions.join(" • ") ||
        `${updatedCount} updated${unchangedCount > 0 ? `, ${unchangedCount} already up to date` : ""}`,
    };
  }

  if (summary) {
    const updatedCount = Number(
      summary.updated ??
        summary.changed ??
        summary.saved ??
        summary.recorded ??
        summary.persisted ??
        0
    );
    const unchangedCount = Number(
      summary.unchanged ??
        summary.not_departed ??
        summary.already_changed ??
        summary.already_recorded ??
        summary.already_departed ??
        summary.already_ticketed ??
        summary.already_issued ??
        0
    );
    const failedCount =
      Number(summary.not_found ?? 0) +
      Number(summary.ambiguous ?? 0) +
      Number(summary.conflict ?? 0) +
      Number(summary.labor_id_conflict ?? 0) +
      Number(summary.needs_attention ?? 0) +
      Number(summary.needs_review ?? 0) +
      Number(summary.invalid ?? 0) +
      Number(summary.failed ?? 0) +
      Number(summary.rejected ?? 0) +
      Number(summary.blocked ?? 0) +
      Number(summary.skipped ?? 0);

    const successCount = updatedCount + unchangedCount;
    const persisted = successCount > 0;
    const allSucceeded = persisted && failedCount === 0;
    const partialFailure = persisted && failedCount > 0;
    const serverMsg = String(data.message || data.reason || "").trim();

    const summaryFailParts: string[] = [];
    for (const k of [
      "not_found",
      "ambiguous",
      "conflict",
      "labor_id_conflict",
      "needs_attention",
      "needs_review",
      "invalid",
      "failed",
      "rejected",
      "blocked",
      "skipped",
    ]) {
      if (Number(summary[k] ?? 0) > 0) {
        summaryFailParts.push(`${summary[k]} ${k.replace(/_/g, " ")}`);
      }
    }

    return {
      persisted,
      allSucceeded,
      partialFailure,
      isDryRun: false,
      departureOutcome: wantDeparture
        ? allSucceeded
          ? updatedCount > 0
            ? "updated"
            : "unchanged"
          : persisted
          ? "unchanged"
          : "failed"
        : "none",
      ticketOutcome: wantTicket
        ? allSucceeded
          ? updatedCount > 0
            ? "updated"
            : "unchanged"
          : "failed"
        : "none",
      updatedCount,
      unchangedCount,
      failedCount: failedCount || (persisted ? 0 : submittedRecords.length || 1),
      errorMessage:
        !allSucceeded
          ? serverMsg ||
            summaryFailParts.join(", ") ||
            "Backend processed the request with 0 saved updates."
          : undefined,
      successSummaryText:
        serverMsg ||
        `${updatedCount} updated${unchangedCount > 0 ? `, ${unchangedCount} already up to date` : ""}`,
    };
  }

  // Flat single-record object response: require explicit positive confirmation fields
  const flatResultClass = classifyRowResultToken(data.result);
  const hasExplicitPersistenceSignal =
    flatResultClass === "updated" ||
    flatResultClass === "unchanged" ||
    (Array.isArray(data.updated_fields) && data.updated_fields.length > 0) ||
    (data.ok === true &&
      Boolean(
        data.placement ||
          data.applicant ||
          data.departure_status ||
          data.ticket_status ||
          data.ticket_number ||
          data.departed_on
      ));

  if (flatResultClass === "failed" || !hasExplicitPersistenceSignal) {
    const serverMsg = String(data.message || data.reason || "").trim();
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: false,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage:
        serverMsg ||
        "Backend returned HTTP 200 without confirming any database update.",
      successSummaryText: "",
    };
  }

  const outcomeKind: DepartureGroupOutcome =
    flatResultClass === "unchanged" ? "unchanged" : "updated";
  const serverMsg = String(data.message || data.reason || "").trim();
  const flatParts = [
    data.departure_status ? `Departure: ${data.departure_status}` : "",
    data.ticket_status
      ? `Ticket: ${data.ticket_status}${data.ticket_number ? ` (${data.ticket_number}${data.flight_number ? ` • ${data.flight_number}` : ""})` : ""}`
      : "",
  ].filter(Boolean);

  return {
    persisted: true,
    allSucceeded: true,
    partialFailure: false,
    isDryRun: false,
    departureOutcome: wantDeparture ? outcomeKind : "none",
    ticketOutcome: wantTicket ? outcomeKind : "none",
    updatedCount: outcomeKind === "updated" ? submittedRecords.length || 1 : 0,
    unchangedCount: outcomeKind === "unchanged" ? submittedRecords.length || 1 : 0,
    failedCount: 0,
    successSummaryText:
      serverMsg || flatParts.join(" • ") || "Saved to Travel Agency System.",
  };
}

function isTicketReportRow(row: Record<string, unknown>): boolean {
  return Boolean(
    String(row.ticket_status || "").trim() ||
      String(row.status || "")
        .trim()
        .toLowerCase() === "ticketed"
  );
}

function mergeGroupOutcomeValues(
  a: DepartureGroupOutcome,
  b: DepartureGroupOutcome
): DepartureGroupOutcome {
  if (a === "failed" || b === "failed") return "failed";
  if (a === "updated" || b === "updated") return "updated";
  if (a === "unchanged" || b === "unchanged") return "unchanged";
  return "none";
}

function mergeWaveEvaluations(
  evaluations: DepartureImportEvaluation[],
  wantedDeparture: boolean,
  wantedTicket: boolean
): DepartureImportEvaluation {
  if (evaluations.length === 1) {
    return evaluations[0];
  }

  let departureOutcome: DepartureGroupOutcome = "none";
  let ticketOutcome: DepartureGroupOutcome = "none";
  const departureReasons: string[] = [];
  const ticketReasons: string[] = [];
  const errorMessages: string[] = [];
  const successParts: string[] = [];
  let updatedCount = 0;
  let unchangedCount = 0;
  let failedCount = 0;
  let isDryRun = false;

  for (const ev of evaluations) {
    departureOutcome = mergeGroupOutcomeValues(departureOutcome, ev.departureOutcome);
    ticketOutcome = mergeGroupOutcomeValues(ticketOutcome, ev.ticketOutcome);
    if (ev.departureReason) departureReasons.push(ev.departureReason);
    if (ev.ticketReason) ticketReasons.push(ev.ticketReason);
    if (ev.errorMessage) errorMessages.push(ev.errorMessage);
    if (ev.successSummaryText) successParts.push(ev.successSummaryText);
    updatedCount += ev.updatedCount;
    unchangedCount += ev.unchangedCount;
    failedCount += ev.failedCount;
    if (ev.isDryRun) isDryRun = true;
  }

  if (wantedDeparture && departureOutcome === "none") departureOutcome = "failed";
  if (wantedTicket && ticketOutcome === "none") ticketOutcome = "failed";

  const persisted = updatedCount + unchangedCount > 0;
  const allSucceeded =
    persisted &&
    failedCount === 0 &&
    (!wantedDeparture || departureOutcome === "updated" || departureOutcome === "unchanged") &&
    (!wantedTicket || ticketOutcome === "updated" || ticketOutcome === "unchanged");
  const partialFailure = persisted && !allSucceeded;

  return {
    persisted,
    allSucceeded,
    partialFailure,
    isDryRun,
    departureOutcome,
    ...(departureReasons[0] ? { departureReason: departureReasons.join(" • ") } : {}),
    ticketOutcome,
    ...(ticketReasons[0] ? { ticketReason: ticketReasons.join(" • ") } : {}),
    updatedCount,
    unchangedCount,
    failedCount,
    ...(errorMessages.length > 0 ? { errorMessage: errorMessages.join(" • ") } : {}),
    successSummaryText: successParts.join(" • "),
  };
}

/**
 * Directly invokes `placement.write?op=import_departure_report` with `{ report: [...] }`
 * containing strictly separated Departure and/or Flight Ticket records matching the
 * backend schemas.
 *
 * Splits distinct record types (`ticket` wave first, `departure` wave second) into
 * independent `report` requests so the backend's per-batch duplicate-passport check
 * never collides a worker's Departure row against their own Ticket row, while still
 * keeping genuine same-type duplicates together for validation and handling multi-applicant
 * batches cleanly.
 */
export async function submitLmisDepartureImport(params: {
  session: ExtensionAuthSession;
  records?: DepartureExtractionRecord[];
  payload?: DepartureExtractionPayload | DepartureExtractionRecord;
}): Promise<ApiCallResult<DepartureImportResponse>> {
  const inputRecords: Array<DepartureExtractionRecord | DepartureExtractionPayload> =
    Array.isArray(params.records) && params.records.length > 0
      ? params.records
      : params.payload
      ? [params.payload]
      : [];

  if (inputRecords.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      message: "No complete Departure or Ticket record is ready to sync.",
    };
  }

  for (const rec of inputRecords) {
    const hasAnyId = Boolean(
      String(rec.passport_no || "").trim() ||
        String(rec.labor_id || "").trim() ||
        String(rec.labor_name || "").trim()
    );
    if (!hasAnyId) {
      return {
        ok: false,
        statusCode: 400,
        message: "Applicant identifier (Passport No or Labor ID) is required.",
      };
    }
  }

  let reportRows: Record<string, unknown>[] = inputRecords.map((r) => ({ ...r }));
  const needsLookup = reportRows.some((r) => !String(r.passport_no || "").trim());
  if (needsLookup) {
    const resolved = await resolveMissingPassportsInReportRows(params.session, reportRows);
    if (!resolved.ok) {
      return resolved;
    }
    reportRows = resolved.rows.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item)
    );
  }

  // Enforce passport matching (no name-only guessing) and preserve passport_no as string
  const missingPassportAfterLookup = reportRows.some(
    (r) => !String(r.passport_no || "").trim()
  );
  if (missingPassportAfterLookup) {
    return {
      ok: false,
      statusCode: 400,
      message:
        "Passport No is required to match this applicant safely; enable Show Passport No on LMIS or verify Labor ID in the Travel Agency System.",
    };
  }

  const ticketWave = reportRows.filter((r) => isTicketReportRow(r));
  const departureWave = reportRows.filter((r) => !isTicketReportRow(r));
  const waves: Array<{ kind: "ticket" | "departure"; rows: Record<string, unknown>[] }> = [];
  if (ticketWave.length > 0) waves.push({ kind: "ticket", rows: ticketWave });
  if (departureWave.length > 0) waves.push({ kind: "departure", rows: departureWave });

  const waveEvaluations: DepartureImportEvaluation[] = [];
  let lastSuccessData: DepartureImportResponse | undefined;
  let lastStatusCode = 200;

  for (const wave of waves) {
    const rpcRes = await postAgencyRpc<DepartureImportResponse>(
      params.session,
      "agency_tracking.api.placement.write",
      "import_departure_report",
      {
        report: wave.rows,
      }
    );
    lastStatusCode = rpcRes.statusCode;

    if (!rpcRes.ok) {
      // Auth failure aborts immediately without reporting partial save
      if (rpcRes.statusCode === 401 || rpcRes.statusCode === 403 || rpcRes.statusCode === 0) {
        return rpcRes;
      }
      waveEvaluations.push({
        persisted: false,
        allSucceeded: false,
        partialFailure: false,
        isDryRun: false,
        departureOutcome: wave.kind === "departure" ? "failed" : "none",
        ...(wave.kind === "departure" ? { departureReason: rpcRes.message } : {}),
        ticketOutcome: wave.kind === "ticket" ? "failed" : "none",
        ...(wave.kind === "ticket" ? { ticketReason: rpcRes.message } : {}),
        updatedCount: 0,
        unchangedCount: 0,
        failedCount: wave.rows.length,
        errorMessage: rpcRes.message,
        successSummaryText: "",
      });
      continue;
    }

    lastSuccessData = rpcRes.data;
    const ev = evaluateDepartureImportResponse(rpcRes.data, wave.rows);
    waveEvaluations.push(ev);
  }

  const evaluation = mergeWaveEvaluations(
    waveEvaluations,
    departureWave.length > 0,
    ticketWave.length > 0
  );

  if (!evaluation.persisted) {
    return {
      ok: false,
      statusCode: lastStatusCode,
      data: lastSuccessData,
      evaluation,
      message:
        evaluation.errorMessage ||
        "Backend did not save Departure or Ticket changes.",
    };
  }

  return {
    ok: true,
    statusCode: lastStatusCode,
    data: lastSuccessData,
    evaluation,
    message: evaluation.partialFailure
      ? evaluation.errorMessage || "Partial sync failure."
      : evaluation.successSummaryText,
  };
}
