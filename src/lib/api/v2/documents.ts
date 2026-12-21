/**
 * V2 Document Parsing & File Upload API
 * 
 * Endpoints:
 * - POST /api/method/upload_file
 * - POST /api/method/agency_tracking.api.document.write?op=parse_passport_file
 * - POST /api/method/agency_tracking.api.document.write?op=parse_contract_file
 * - POST /api/method/agency_tracking.api.document.write?op=parse_visa_file
 */

import { requestV2, ApiV2Error } from "./client";

export interface V2FileUploadResponse {
  id?: string;
  file_id?: string;
  file_url: string;
  file_name?: string;
  name?: string;
  size?: number;
  content_type?: string;
  is_private?: boolean;
}

export interface V2FileInfo {
  id: string;
  name: string;
  size?: number | null;
  content_type?: string;
  is_private?: boolean;
  uploaded_by?: string;
  created?: string;
}

export interface V2ContractExtractionMetadata {
  status: "ok" | "no_fields" | "no_text" | "file_unreadable" | "reader_missing" | string;
  method?: "text" | "ocr" | string;
  format?: "Saudi" | "Kuwait" | string | null;
  fields_found?: string[];
  message?: string | null;
}

export interface V2ParsedPassportData {
  status?: string;
  message?: string;
  passport_number?: string;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  full_name?: string;
  gender?: string;
  nationality?: string;
  date_of_birth?: string;
  passport_issue_date?: string;
  passport_expiry?: string;
  place_of_issue?: string;
  place_of_birth?: string;
  needs_passport_review?: number | boolean;
  raw_mrz?: string;
  [key: string]: any;
}

export interface V2MusanedAgencyMatchInfo {
  name?: string;
  contractor?: string;
  state?: "existing" | "created" | "would_create" | "not_registered" | string;
  [key: string]: any;
}

export interface V2MusanedConflictItem {
  doctype?: string;
  field?: string;
  current?: unknown;
  in_file?: unknown;
  [key: string]: any;
}

export interface V2MusanedStageMove {
  from?: string;
  to?: string;
  moved?: boolean;
  reason?: string | null;
}

export interface V2MusanedImportRow {
  line?: number;
  passport_number?: string;
  candidate_name?: string;
  status?: "matched" | "created" | "would_create" | "not_found" | "ambiguous" | "duplicate" | "invalid" | string;
  opens_case?: boolean;
  applicant?: string;
  full_name?: string;
  placement?: string;
  agency?: V2MusanedAgencyMatchInfo;
  applicant_updates?: Record<string, unknown>;
  placement_updates?: Record<string, unknown>;
  stage?: V2MusanedStageMove | null;
  conflicts?: V2MusanedConflictItem[];
  warnings?: string[];
  [key: string]: any;
}

export interface V2MusanedImportSummary {
  rows?: number;
  matched?: number;
  created?: number;
  would_create?: number;
  cases_opened?: number;
  not_found?: number;
  ambiguous?: number;
  duplicate?: number;
  invalid?: number;
  agencies_created?: string[];
  agencies_not_registered?: string[];
  moved_to_processing?: number;
  held_at_selected?: number;
  [key: string]: any;
}

export interface V2MusanedContinuity {
  is_first_import?: boolean;
  previous_import?: string | null;
  previous_imported_on?: string | null;
  previous_imported_by?: string | null;
  shared_candidates?: number;
  shared_with_previous?: number;
  overlap_count?: number;
  gap_allowed?: boolean;
  allow_gap?: boolean;
  gap_reason?: string | null;
  message?: string | null;
  [key: string]: any;
}

export interface V2MusanedImportResponse {
  dry_run?: boolean;
  format?: string;
  file_url?: string;
  unmapped_columns?: string[];
  continuity?: V2MusanedContinuity | null;
  summary?: V2MusanedImportSummary;
  rows?: V2MusanedImportRow[];
  [key: string]: any;
}

export interface V2ParsedContractData {
  status?: string;
  message?: string;
  extraction?: V2ContractExtractionMetadata;
  format?: string;
  rows?: V2MusanedImportRow[];
  unmapped_columns?: string[];
  candidate_name?: string;
  passport_number?: string;
  agency_name?: string;
  applicant_fields?: Record<string, any>;
  matched_musaned_row?: V2MusanedImportRow | null;
  contract_number?: string;
  contract_signed_date?: string;
  contract_date?: string;
  visa_number?: string;
  employer_name?: string;
  sponsor_name?: string;
  employer_national_id?: string;
  sponsor_id?: string;
  employer_address?: string;
  contractor_name?: string;
  saudi_agency_name?: string;
  saudi_agency_license?: string;
  kuwait_agency_name?: string;
  kuwait_agency_license?: string;
  salary?: number | string;
  salary_amount?: number | string;
  contract_salary_amount?: number | string;
  salary_currency?: string;
  contract_salary_currency?: string;
  contract_period?: string | number;
  duration?: string | number;
  contract_duration?: string | number;
  work_site?: string;
  employment_site?: string;
  [key: string]: any;
}

export interface V2ParsedVisaData {
  status?: string;
  message?: string;
  visa_number?: string;
  visa_type?: string;
  visa_issue_date?: string;
  issue_date?: string;
  visa_expiry_date?: string;
  expiry_date?: string;
  sponsor_name?: string;
  employer_name?: string;
  sponsor_id?: string;
  civil_id?: string;
  employer_national_id?: string;
  dates?: string;
  reference?: string;
  reference_number?: string;
  [key: string]: any;
}

/**
 * Resolves a technical file ID, relative path, or remote URL to an authoritative download URL.
 * Go backend file-ID contract:
 * - Technical file IDs (e.g. "file_9f3c2a71d04be85a6c1d") resolve to:
 *   /api/method/agency_tracking.api.file.read?op=download_file&file_id=<ID>
 *   (the proxy forwards it to /v1/files/<ID> when the backend serves /v1)
 * - Existing absolute or relative HTTP/API addresses (including agency portal photo URLs)
 *   are preserved without modification.
 */
export function getFileDownloadUrl(fileIdOrUrl?: string | null): string {
  if (!fileIdOrUrl || typeof fileIdOrUrl !== "string") return "";
  const s = fileIdOrUrl.trim();
  if (!s || s === "null" || s === "undefined") return "";

  // Direct internal S3/R2 staging key: never treat as relative URL in browser
  if (s.startsWith("uploads/")) {
    return "";
  }

  // Already a full or relative API endpoint, blob, data URL, or external URL
  if (
    s.startsWith("http://") ||
    s.startsWith("https://") ||
    s.startsWith("blob:") ||
    s.startsWith("data:") ||
    s.startsWith("/v1/") ||
    s.startsWith("/api/") ||
    s.startsWith("/files/") ||
    s.startsWith("/private/files/")
  ) {
    return s;
  }

  // Go backend file ID pattern: starts with "file_" or is a technical hash without path slashes
  // Directly resolves to canonical /v1/files/:id to avoid redundant 307 proxy redirects
  if (s.startsWith("file_") || (!s.startsWith("/") && !s.includes("/"))) {
    return `/v1/files/${encodeURIComponent(s)}`;
  }

  // Relative file paths without leading slash
  if (s.startsWith("files/") || s.startsWith("private/files/")) {
    return `/${s}`;
  }

  // Legacy path (e.g. /private/files/... or /files/...)
  return s;
}

/**
 * Strips any wrapping download URL or query string to extract the raw technical file ID.
 * Examples:
 * - "file_9f3c2a71d04be85a6c1d" -> "file_9f3c2a71d04be85a6c1d"
 * - "/api/method/agency_tracking.api.file.read?op=download_file&file_id=file_9f3c2a71d04be85a6c1d" -> "file_9f3c2a71d04be85a6c1d"
 * - "/v1/files/file_9f3c2a71d04be85a6c1d" -> "file_9f3c2a71d04be85a6c1d"
 * - "/private/files/contract.pdf" -> "/private/files/contract.pdf"
 */
export function cleanFileId(idOrUrl?: string | null): string {
  if (!idOrUrl || typeof idOrUrl !== "string") return "";
  const s = idOrUrl.trim();
  if (!s || s === "null" || s === "undefined") return "";

  const v1 = s.match(/\/v1\/files\/([^/?#]+)/);
  if (v1 && v1[1]) {
    return decodeURIComponent(v1[1]).trim();
  }

  if (s.includes("file_id=")) {
    const match = s.match(/file_id=([^&]+)/);
    if (match && match[1]) {
      return decodeURIComponent(match[1]).trim();
    }
  }

  return s;
}

/**
 * Returns true when `value` is a Frappe file path or URL (e.g. `/private/files/...`)
 * rather than a native `file_...` ID.
 */
export function isFilePathOrUrl(value?: string | null): boolean {
  const s = String(value || "").trim();
  if (!s) return false;
  return (
    s.startsWith("/") ||
    s.startsWith("http://") ||
    s.startsWith("https://") ||
    s.startsWith("files/") ||
    s.startsWith("private/files/")
  );
}

/**
 * Maps a file reference into `{ file_url }` for Frappe `upload_file` paths or
 * `{ file_id }` for native `Uploaded File` IDs.
 */
export function buildFileRefArgs(
  fileIdOrUrl?: string | null
): { file_id: string } | { file_url: string } | Record<string, never> {
  const clean = cleanFileId(fileIdOrUrl);
  if (!clean) return {};
  if (isFilePathOrUrl(clean)) {
    return { file_url: clean };
  }
  return { file_id: clean };
}

/**
 * Looks up metadata (name, size, content_type) for files by their technical IDs.
 * Accepts at most 200 IDs per request.
 * Backend Endpoint: GET agency_tracking.api.file.read?op=get_file_info&file_ids=...
 */
export async function getFileInfoV2(fileIds: string[]): Promise<Record<string, V2FileInfo>> {
  if (!Array.isArray(fileIds) || fileIds.length === 0) return {};
  const cleanIds = Array.from(new Set(fileIds.map((id) => String(id || "").trim()).filter(Boolean))).slice(0, 200);
  if (cleanIds.length === 0) return {};

  try {
    const res = await requestV2<any>(
      `/api/method/agency_tracking.api.file.read?op=get_file_info&file_ids=${encodeURIComponent(cleanIds.join(","))}`,
      { method: "GET" }
    );
    const data = res?.message || res || {};
    return typeof data === "object" && data !== null ? data : {};
  } catch (err) {
    console.warn("[getFileInfoV2] Error fetching file info:", err);
    return {};
  }
}

/**
 * Uploads a file using direct storage flow (start_upload -> PUT -> finish_upload)
 * with graceful fallback to multipart /api/method/upload_file.
 * Retains file_id as technical reference while preserving original human-readable filename.
 */
export async function uploadFileV2(
  file: File,
  isPrivate: boolean = true,
  doctype?: string,
  docname?: string
): Promise<V2FileUploadResponse> {
  // Step 1: Direct storage upload flow (bypasses proxy 4.5MB limit for files up to 20MB)
  try {
    const startRes = await requestV2<any>(
      "/api/method/agency_tracking.api.file.write?op=start_upload",
      {
        method: "POST",
        body: {
          op: "start_upload",
          filename: file.name,
          size: file.size,
          is_private: isPrivate ? 1 : 0,
          ...(doctype && docname && typeof docname === "string" && docname.trim()
            ? { doctype: doctype.trim(), docname: docname.trim() }
            : {}),
        },
      }
    );
    const startPayload = (startRes && "message" in startRes && startRes.message) ? startRes.message : startRes;
    const fileId = startPayload?.file_id || startPayload?.id;

    if (startPayload?.upload_url && fileId) {
      // Step 2: PUT directly to Cloudflare R2 / storage
      const putHeaders: Record<string, string> = {
        ...(startPayload.headers || {}),
      };
      const putRes = await fetch(startPayload.upload_url, {
        method: startPayload.method || "PUT",
        headers: putHeaders,
        body: file,
      });

      if (!putRes.ok) {
        throw new Error(`Direct storage upload failed with status ${putRes.status}`);
      }

      // Step 3: Finish upload using file_id (Go backend file-ID contract)
      const finishRes = await requestV2<any>(
        "/api/method/agency_tracking.api.file.write?op=finish_upload",
        {
          method: "POST",
          body: {
            op: "finish_upload",
            file_id: fileId,
          },
        }
      );
      const finishPayload = (finishRes && "message" in finishRes && finishRes.message) ? finishRes.message : finishRes;
      const backendId = String(finishPayload?.id || finishPayload?.file_id || finishPayload?.file_url || fileId || "").trim();
      const effectiveId = backendId;
      const fileUrl = String(finishPayload?.file_url || effectiveId || "").trim();
      const fileName = finishPayload?.name || finishPayload?.file_name || file.name;

      return {
        id: effectiveId,
        file_id: effectiveId,
        file_url: fileUrl,
        file_name: fileName,
        name: fileName,
        size: finishPayload?.size ?? file.size,
        content_type: finishPayload?.content_type || file.type,
        is_private: finishPayload?.is_private ?? isPrivate,
      };
    }
  } catch (err: any) {
    const msg = String(err?.message || "");
    const msgLower = msg.toLowerCase();
    const status = err?.statusCode ?? err?.status;

    // Never fall back to multipart upload when rejected for business/validation/permission rules
    // unrelated to unconfigured direct storage.
    const isR2NotConfigured =
      (status === 417 &&
        (msgLower.includes("not configured") || msgLower.includes("r2") || msgLower.includes("storage"))) ||
      msg.includes("Cloudflare R2 is not configured");
    const isMethodMissing =
      status === 404 ||
      msg.includes("upload_guard") ||
      msgLower.includes("unknown op");

    if (isR2NotConfigured || isMethodMissing) {
      if (file.size <= 4.5 * 1024 * 1024) {
        console.warn("[Upload] Direct upload unavailable, using legacy upload_file fallback for small file:", msg);
      } else {
        throw new ApiV2Error(
          `Direct storage is not configured on this environment (HTTP 417). The file (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.5 MB server proxy limit and cannot be uploaded via the legacy fallback. Please configure storage or upload a file under 4.5 MB.`,
          417
        );
      }
    } else {
      // Honest error propagation for dedicated video endpoint rejections, file size, MIME kind, or permissions
      throw err;
    }
  }

  // Fallback 1: agency_tracking.api.file.write?op=upload_file (creates Uploaded File + file_id when supported)
  try {
    const wrappedFormData = new FormData();
    wrappedFormData.append("op", "upload_file");
    wrappedFormData.append("file", file);
    wrappedFormData.append("is_private", isPrivate ? "1" : "0");
    if (doctype && docname && typeof docname === "string" && docname.trim()) {
      wrappedFormData.append("doctype", doctype.trim());
      wrappedFormData.append("docname", docname.trim());
    }

    const wrappedRes = await requestV2<any>(
      "/api/method/agency_tracking.api.file.write?op=upload_file",
      {
        method: "POST",
        body: wrappedFormData,
        isMultipart: true,
      }
    );
    const wrappedPayload =
      wrappedRes && "message" in wrappedRes && wrappedRes.message ? wrappedRes.message : wrappedRes;
    const wrappedId = String(
      wrappedPayload?.id || wrappedPayload?.file_id || wrappedPayload?.file_url || ""
    ).trim();
    const wrappedUrl = String(
      wrappedPayload?.file_url || wrappedPayload?.url || wrappedId || ""
    ).trim();
    if (wrappedId || wrappedUrl) {
      const wrappedName = wrappedPayload?.file_name || wrappedPayload?.name || file.name;
      return {
        id: wrappedId || wrappedUrl,
        file_id: wrappedId || wrappedUrl,
        file_url: wrappedUrl,
        file_name: wrappedName,
        name: wrappedName,
        size: wrappedPayload?.size ?? file.size,
        content_type: wrappedPayload?.content_type || file.type,
        is_private: wrappedPayload?.is_private ?? isPrivate,
      };
    }
  } catch (wrappedErr: any) {
    const wMsg = String(wrappedErr?.message || "").toLowerCase();
    const wStatus = wrappedErr?.statusCode ?? wrappedErr?.status;
    const canFallbackToRawFrappe =
      wStatus === 404 ||
      wStatus === 405 ||
      wMsg.includes("unknown op") ||
      (wStatus === 417 &&
        (wMsg.includes("not configured") || wMsg.includes("r2") || wMsg.includes("storage")));
    if (!canFallbackToRawFrappe) {
      throw wrappedErr;
    }
  }

  // Fallback 2: standard Frappe multipart /api/method/upload_file (returns File with file_url)
  const formData = new FormData();
  formData.append("file", file);
  formData.append("is_private", isPrivate ? "1" : "0");
  if (doctype && docname && typeof docname === "string" && docname.trim()) {
    formData.append("doctype", doctype.trim());
    formData.append("docname", docname.trim());
  }

  const rawRes = await requestV2<any>("/api/method/upload_file", {
    method: "POST",
    body: formData,
    isMultipart: true,
    legacy: true,
  });

  const payload = (rawRes && "message" in rawRes && rawRes.message) ? rawRes.message : rawRes;
  const resolvedUrl = String(payload?.file_url || payload?.url || payload?.id || payload?.file_id || "").trim();
  const effectiveId = String(payload?.id || payload?.file_id || payload?.file_url || "").trim();
  const fileName = payload?.file_name || payload?.name || file.name;

  return {
    id: effectiveId,
    file_id: effectiveId,
    file_url: resolvedUrl,
    file_name: fileName,
    name: fileName,
    size: payload?.size ?? file.size,
    content_type: payload?.content_type || file.type,
    is_private: payload?.is_private ?? isPrivate,
  };
}

/**
 * Standard Frappe multipart upload (`upload_file`) returning `file_url` (e.g. `/private/files/x.xlsx`).
 * Falls back to `uploadFileV2` for large files exceeding the 4.5 MB proxy limit.
 */
export async function uploadMultipartFileV2(
  file: File,
  isPrivate: boolean = true,
  doctype?: string,
  docname?: string
): Promise<V2FileUploadResponse> {
  if (file.size <= 4.5 * 1024 * 1024) {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("is_private", isPrivate ? "1" : "0");
    if (doctype && docname && typeof docname === "string" && docname.trim()) {
      formData.append("doctype", doctype.trim());
      formData.append("docname", docname.trim());
    }

    const rawRes = await requestV2<any>("/api/method/upload_file", {
      method: "POST",
      body: formData,
      isMultipart: true,
      legacy: true,
    });
    const payload = (rawRes && "message" in rawRes && rawRes.message) ? rawRes.message : rawRes;
    const resolvedUrl = String(payload?.file_url || payload?.url || payload?.id || payload?.file_id || "").trim();
    const effectiveId = String(payload?.id || payload?.file_id || resolvedUrl).trim();
    const fileName = payload?.file_name || payload?.name || file.name;

    return {
      id: effectiveId,
      file_id: effectiveId,
      file_url: resolvedUrl,
      file_name: fileName,
      name: fileName,
      size: payload?.size ?? file.size,
      content_type: payload?.content_type || file.type,
      is_private: payload?.is_private ?? isPrivate,
    };
  }

  return uploadFileV2(file, isPrivate, doctype, docname);
}

/**
 * Backend-driven Musaned "employment requests report" Excel import (.xlsx).
 * Calls `POST /api/method/agency_tracking.api.document.write?op=import_musaned_report`.
 * Pass `dryRun: true` for preview (`dry_run: 1`), then omit `dry_run` to confirm import.
 * Managers/Admins can pass `allowGap: true` (plus optional `gapReason`) to override overlap checks.
 */
export async function importMusanedReportV2(
  fileUrl: string,
  options: { dryRun?: boolean; allowGap?: boolean; gapReason?: string } = {}
): Promise<V2MusanedImportResponse> {
  const cleanUrl = String(fileUrl || "").trim();
  if (!cleanUrl) {
    throw new ApiV2Error("A valid uploaded spreadsheet file URL is required for Musaned import.", 400);
  }
  const cleanReason = typeof options.gapReason === "string" ? options.gapReason.trim() : "";
  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.document.write?op=import_musaned_report",
    {
      method: "POST",
      legacy: true,
      body: {
        op: "import_musaned_report",
        file_url: cleanUrl,
        ...(options.dryRun ? { dry_run: 1 } : {}),
        ...(options.allowGap ? { allow_gap: 1 } : {}),
        ...(options.allowGap && cleanReason ? { gap_reason: cleanReason } : {}),
      },
    }
  );
  return (res && typeof res === "object" && "message" in res && res.message && typeof res.message === "object"
    ? res.message
    : res) as V2MusanedImportResponse;
}

/**
 * Extracts ICAO 9303 MRZ fields and visual zone details (including place_of_birth)
 * from a passport scan file using async enqueue + poll with synchronous fallback.
 * Sends the file_id.
 */
export async function parsePassportFileV2(fileIdOrUrl: string): Promise<V2ParsedPassportData> {
  const fileId = cleanFileId(fileIdOrUrl);
  const fileArgs = buildFileRefArgs(fileId);
  let rawData: any = null;

  try {
    // 1. Primary path: Enqueue async background job (OCR.space / backend pipeline)
    const enqueueRes = await requestV2<any>(
      "/api/method/agency_tracking.api.document.write?op=enqueue_parse_passport_file",
      {
        method: "POST",
        body: {
          op: "enqueue_parse_passport_file",
          ...fileArgs,
        },
      }
    );

    const jobName = enqueueRes?.message?.job_name || enqueueRes?.message?.job || enqueueRes?.job_name || enqueueRes?.job || enqueueRes?.message?.name;
    if (jobName) {
      // Poll background_jobs.get_job_status
      const maxAttempts = 30; // 30 x 1500ms = 45s max
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const jobStatusRes = await requestV2<any>(
          "/api/method/agency_tracking.api.system.read?op=get_job_status",
          {
            method: "POST",
            body: { job_name: jobName },
          }
        );

        const job = jobStatusRes?.message || jobStatusRes || {};
        const status = (job.status || "").toLowerCase();

        if (status === "completed" || status === "finished" || status === "success") {
          rawData = job.result || job.data || {};
          break;
        } else if (status === "failed") {
          throw new ApiV2Error(
            job.error || "Passport parsing failed on server. Please verify the uploaded image is clear.",
            417
          );
        }
      }
    }
  } catch (err: any) {
    const errMsgLower = String(err?.message || "").toLowerCase();
    const isFileRefRejection = errMsgLower.includes("valid uploaded file");
    // Propagate real OCR/worker 417 failures directly; allow sync fallback if enqueue rejected the file ref shape
    if (err instanceof ApiV2Error && err.statusCode === 417 && !isFileRefRejection) {
      throw err;
    }
    // Otherwise fallback to synchronous parse_passport_file
    console.warn("[parsePassportFileV2] Async enqueue failed or timed out, falling back to sync parser:", err);
  }

  // 2. Synchronous fallback if async did not produce rawData
  if (!rawData) {
    const raw = await requestV2<any>(
      "/api/method/agency_tracking.api.document.write?op=parse_passport_file",
      {
        method: "POST",
        body: {
          op: "parse_passport_file",
          ...fileArgs,
        },
      }
    );
    rawData = raw?.message && typeof raw.message === "object" ? raw.message : raw || {};
  }

  const data = rawData || {};
  const expiry = data.passport_expiry || data.passport_expiry_date || data.expiry_date || "";
  const dob = data.date_of_birth || data.dob || data.birth_date || "";
  const issueDate = data.passport_issue_date || data.issue_date || "";
  const placeOfIssue = data.place_of_issue || data.passport_issue_place || "";
  const placeOfBirth = data.place_of_birth || data.birth_place || "";
  const needsReview = Boolean(data.needs_passport_review);

  return {
    status: "success",
    message: "Passport parsed successfully",
    ...data,
    passport_expiry: expiry,
    passport_expiry_date: expiry,
    date_of_birth: dob,
    dob: dob,
    passport_issue_date: issueDate,
    place_of_issue: placeOfIssue,
    passport_issue_place: placeOfIssue,
    place_of_birth: placeOfBirth,
    needs_passport_review: needsReview,
  };
}

/**
 * Extracts structured fields from an uploaded contract file.
 * Supports async job enqueue with status polling and graceful synchronous fallback.
 * Sends the file_id.
 * Preserves the authoritative Go backend extraction metadata block without discarding it.
 */
export async function parseContractFileV2(
  fileIdOrUrl: string,
  destinationCountry?: "Saudi Arabia" | "Kuwait" | string,
  targetPassport?: string
): Promise<V2ParsedContractData> {
  const fileId = cleanFileId(fileIdOrUrl);
  const fileArgs = buildFileRefArgs(fileId);
  let rawResult: any = null;

  try {
    // 1. Primary path: Enqueue async background job if backend supports background parsing
    const enqueueRes = await requestV2<any>(
      "/api/method/agency_tracking.api.document.write?op=enqueue_parse_contract_file",
      {
        method: "POST",
        body: {
          op: "enqueue_parse_contract_file",
          ...fileArgs,
          ...(destinationCountry ? { destination_country: destinationCountry } : {}),
        },
      }
    );

    const jobName = enqueueRes?.message?.job_name || enqueueRes?.message?.job || enqueueRes?.job_name || enqueueRes?.job || enqueueRes?.message?.name;
    if (jobName) {
      const maxAttempts = 30; // 30 x 1500ms = 45s max
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const jobStatusRes = await requestV2<any>(
          "/api/method/agency_tracking.api.system.read?op=get_job_status",
          {
            method: "POST",
            body: { op: "get_job_status", job_name: jobName },
          }
        );

        const job = jobStatusRes?.message || jobStatusRes || {};
        const status = (job.status || "").toLowerCase();

        if (status === "completed" || status === "finished" || status === "success") {
          rawResult = job.result || job.data || {};
          break;
        } else if (status === "failed") {
          throw new ApiV2Error(
            job.error || "Contract parsing failed on server. Please verify the document.",
            417
          );
        }
      }
    } else if (enqueueRes && typeof enqueueRes === "object" && (enqueueRes.message || enqueueRes.data)) {
      rawResult = enqueueRes;
    }
  } catch (err: any) {
    const isFileRefRejection = String(err?.message || "").toLowerCase().includes("valid uploaded file");
    if (err instanceof ApiV2Error && err.statusCode === 417 && !isFileRefRejection) {
      throw err;
    }
    // Fallback to synchronous parse_contract_file
  }

  // 2. Synchronous fallback if async did not produce result
  if (!rawResult) {
    const syncRes = await requestV2<any>(
      "/api/method/agency_tracking.api.document.write?op=parse_contract_file",
      {
        method: "POST",
        body: {
          op: "parse_contract_file",
          ...fileArgs,
          ...(destinationCountry ? { destination_country: destinationCountry } : {}),
        },
      }
    );
    rawResult = syncRes;
  }

  let data: Record<string, any> = {};
  if (rawResult && typeof rawResult === "object") {
    if (rawResult.data && typeof rawResult.data === "object") {
      data = rawResult.data;
    } else if (rawResult.parsed_data && typeof rawResult.parsed_data === "object") {
      data = rawResult.parsed_data;
    } else if (rawResult.parsed_contract && typeof rawResult.parsed_contract === "object") {
      data = rawResult.parsed_contract;
    } else if (rawResult.message && typeof rawResult.message === "object") {
      const msg = rawResult.message;
      if (msg.data && typeof msg.data === "object") {
        data = msg.data;
      } else if (msg.parsed_data && typeof msg.parsed_data === "object") {
        data = msg.parsed_data;
      } else if (msg.parsed_contract && typeof msg.parsed_contract === "object") {
        data = msg.parsed_contract;
      } else {
        data = msg;
      }
    } else {
      data = rawResult;
    }
  }

  const isMusanedFormat = String(data.format || "").toLowerCase() === "musaned";
  const musanedRows: V2MusanedImportRow[] | undefined = Array.isArray(data.rows) ? data.rows : undefined;
  let matchedMusanedRow: V2MusanedImportRow | null = null;
  if (isMusanedFormat && musanedRows && musanedRows.length > 0) {
    const cleanTargetPassport = String(targetPassport || "").trim().toUpperCase();
    if (cleanTargetPassport) {
      matchedMusanedRow =
        musanedRows.find(
          (r) => String(r?.passport_number || "").trim().toUpperCase() === cleanTargetPassport
        ) || null;
    } else if (musanedRows.length === 1) {
      matchedMusanedRow = musanedRows[0];
    }
  }

  // Merge matched row fields when parsing a multi-row Musaned .xlsx for a specific candidate passport
  const effectiveData: Record<string, any> =
    matchedMusanedRow && (musanedRows?.length || 0) > 1
      ? {
          ...data,
          ...matchedMusanedRow,
          ...(matchedMusanedRow.placement_updates || {}),
          candidate_name: matchedMusanedRow.candidate_name || matchedMusanedRow.full_name || data.candidate_name,
          passport_number: matchedMusanedRow.passport_number || data.passport_number,
          agency_name: matchedMusanedRow.agency?.contractor || matchedMusanedRow.agency?.name || matchedMusanedRow.agency_name || data.agency_name,
          applicant_fields: matchedMusanedRow.applicant_updates || matchedMusanedRow.applicant_fields || data.applicant_fields,
        }
      : data;

  const extraction: V2ContractExtractionMetadata | undefined =
    effectiveData.extraction ||
    rawResult?.extraction ||
    rawResult?.message?.extraction ||
    rawResult?.result?.extraction;

  const contractSignedDate = effectiveData.contract_signed_date || effectiveData.contract_date || effectiveData.signed_date || effectiveData.date || "";
  const contractNumber = effectiveData.contract_number || effectiveData.contract_no || effectiveData.musaned_contract_number || "";
  const visaNumber = effectiveData.visa_number || effectiveData.visa_no || "";
  const employerName = effectiveData.employer_name || effectiveData.sponsor_name || effectiveData.employer || "";
  const employerId = effectiveData.employer_national_id || effectiveData.sponsor_id || effectiveData.employer_id || effectiveData.national_id || "";
  const employerAddress = effectiveData.employer_address || effectiveData.sponsor_address || effectiveData.address || "";
  const saudiAgencyName = effectiveData.saudi_agency_name || effectiveData.agency_name || effectiveData.contractor_name || effectiveData.saudi_agency || "";
  const saudiAgencyLicense = effectiveData.saudi_agency_license || effectiveData.agency_license || "";
  const kuwaitAgencyName = effectiveData.kuwait_agency_name || effectiveData.agency_name || effectiveData.contractor_name || effectiveData.kuwait_agency || "";
  const kuwaitAgencyLicense = effectiveData.kuwait_agency_license || effectiveData.agency_license || "";
  const salary = effectiveData.salary_amount ?? effectiveData.contract_salary_amount ?? effectiveData.salary ?? "";
  let salaryCurrency = effectiveData.salary_currency || effectiveData.contract_salary_currency || effectiveData.currency || "";
  if (String(salaryCurrency).toUpperCase() === "KD") {
    salaryCurrency = "KWD";
  }
  const workSite = effectiveData.employment_site || effectiveData.work_site || effectiveData.site || "";
  const duration = effectiveData.contract_duration || effectiveData.duration || effectiveData.contract_period || "";

  return {
    status: extraction?.status || (typeof rawResult?.message === "string" ? rawResult.message : "success"),
    message: extraction?.message || (typeof rawResult?.message === "string" ? rawResult.message : "Contract document parsed successfully"),
    extraction,
    matched_musaned_row: matchedMusanedRow,
    ...effectiveData,
    contract_signed_date: contractSignedDate,
    contract_date: contractSignedDate,
    contract_number: contractNumber,
    visa_number: visaNumber,
    employer_name: employerName,
    sponsor_name: employerName,
    employer_national_id: employerId,
    sponsor_id: employerId,
    employer_address: employerAddress,
    saudi_agency_name: saudiAgencyName,
    saudi_agency_license: saudiAgencyLicense,
    kuwait_agency_name: kuwaitAgencyName,
    kuwait_agency_license: kuwaitAgencyLicense,
    salary_amount: salary,
    contract_salary_amount: salary,
    salary: salary,
    salary_currency: salaryCurrency,
    contract_salary_currency: salaryCurrency,
    employment_site: workSite,
    work_site: workSite,
    contract_duration: duration,
    duration: duration,
    contract_period: duration,
  };
}

/**
 * Extracts fields from a Kuwait eVisa document.
 * Supports async job enqueue with status polling and graceful synchronous fallback.
 * Sends the file_id.
 */
export async function parseVisaFileV2(fileIdOrUrl: string): Promise<V2ParsedVisaData> {
  const fileId = cleanFileId(fileIdOrUrl);
  const fileArgs = buildFileRefArgs(fileId);
  let rawResult: any = null;

  try {
    // 1. Primary path: Enqueue async background job if backend supports background parsing
    const enqueueRes = await requestV2<any>(
      "/api/method/agency_tracking.api.document.write?op=enqueue_parse_visa_file",
      {
        method: "POST",
        body: {
          op: "enqueue_parse_visa_file",
          ...fileArgs,
        },
      }
    );

    const jobName = enqueueRes?.message?.job || enqueueRes?.job || enqueueRes?.message?.name;
    if (jobName) {
      const maxAttempts = 30; // 30 x 1500ms = 45s max
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const jobStatusRes = await requestV2<any>(
          "/api/method/agency_tracking.api.system.read?op=get_job_status",
          {
            method: "POST",
            body: { job_name: jobName },
          }
        );

        const job = jobStatusRes?.message || jobStatusRes || {};
        const status = (job.status || "").toLowerCase();

        if (status === "completed") {
          rawResult = job.result || {};
          break;
        } else if (status === "failed") {
          throw new ApiV2Error(
            job.error || "Visa parsing failed on server. Please verify the document.",
            417
          );
        }
      }
    } else if (enqueueRes && typeof enqueueRes === "object" && (enqueueRes.message || enqueueRes.data)) {
      rawResult = enqueueRes;
    }
  } catch (err: any) {
    const isFileRefRejection = String(err?.message || "").toLowerCase().includes("valid uploaded file");
    if (err instanceof ApiV2Error && err.statusCode === 417 && !isFileRefRejection) {
      throw err;
    }
    // Fallback to synchronous parse_visa_file
  }

  // 2. Synchronous fallback if async did not produce rawResult
  if (!rawResult) {
    const syncRes = await requestV2<any>(
      "/api/method/agency_tracking.api.document.write?op=parse_visa_file",
      {
        method: "POST",
        body: {
          op: "parse_visa_file",
          ...fileArgs,
        },
      }
    );
    rawResult = syncRes;
  }

  let data: Record<string, any> = {};
  if (rawResult && typeof rawResult === "object") {
    if (rawResult.data && typeof rawResult.data === "object") {
      data = rawResult.data;
    } else if (rawResult.parsed_data && typeof rawResult.parsed_data === "object") {
      data = rawResult.parsed_data;
    } else if (rawResult.parsed_visa && typeof rawResult.parsed_visa === "object") {
      data = rawResult.parsed_visa;
    } else if (rawResult.message && typeof rawResult.message === "object") {
      const msg = rawResult.message;
      if (msg.data && typeof msg.data === "object") {
        data = msg.data;
      } else if (msg.parsed_data && typeof msg.parsed_data === "object") {
        data = msg.parsed_data;
      } else if (msg.parsed_visa && typeof msg.parsed_visa === "object") {
        data = msg.parsed_visa;
      } else {
        data = msg;
      }
    } else {
      data = rawResult;
    }
  }

  const visaNumber = data.visa_number || data.visa_no || "";
  const visaType = data.visa_type || data.type || "";
  const issueDate = data.visa_issue_date || data.issue_date || data.dates?.issue || "";
  const expiryDate = data.visa_expiry_date || data.expiry_date || data.dates?.expiry || "";
  const sponsorName = data.sponsor_name || data.employer_name || data.sponsor || "";
  const sponsorId = data.sponsor_id || data.civil_id || data.employer_national_id || data.national_id || "";
  const reference = data.reference || data.reference_number || data.ref || "";

  return {
    status: "success",
    message: typeof rawResult?.message === "string" ? rawResult.message : "Visa parsed successfully",
    ...data,
    visa_number: visaNumber,
    visa_type: visaType,
    visa_issue_date: issueDate,
    issue_date: issueDate,
    visa_expiry_date: expiryDate,
    expiry_date: expiryDate,
    sponsor_name: sponsorName,
    employer_name: sponsorName,
    sponsor_id: sponsorId,
    civil_id: sponsorId,
    employer_national_id: sponsorId,
    reference: reference,
    reference_number: reference,
  };
}
