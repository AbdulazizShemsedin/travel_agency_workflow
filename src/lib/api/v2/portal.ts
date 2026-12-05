/**
 * V2 Foreign Agency Portal API
 * 
 * Endpoints:
 * - POST /api/method/agency_tracking.api.portal.read?op=list_portal_candidates
 * - POST /api/method/agency_tracking.api.portal.write?op=select_candidate
 * - POST /api/method/agency_tracking.api.portal.read?op=list_my_wakala_requests
 */

import { requestV2 } from "./client";
import { getCurrentUserV2 } from "./auth";

/**
 * Candidate item presented on Foreign Agency Candidate Directory.
 * Note: Non-PII fields only per backend specification.
 */
export interface V2PortalCandidate {
  name: string;
  applicant_name?: string;
  full_name?: string;
  first_name?: string;
  last_name?: string;
  gender?: string;
  age?: number;
  nationality?: string;
  job_applied?: string;
  destination_country?: string;
  experience_period?: string;
  experience_country?: string;
  prior_experience_country?: string;
  prior_experience_duration?: string;
  photo_passport?: string;
  photo_full_body?: string;
  cv_file_url?: string;
  religion?: string;
  arabic_level?: string;
  english_level?: string;
  complexion?: string;
  marital_status?: string;
  children?: number;
  monthly_salary?: string | number;
  medical_status?: string;
  medical_issue_date?: string;
  place_of_birth?: string;
  [key: string]: any;
}

export interface V2SelectCandidateResponse {
  placement_name?: string;
  status?: string;
  message?: string;
  [key: string]: any;
}

export interface V2WakalaRequestItem {
  clearance_step_name: string;
  placement_name?: string;
  applicant_name?: string;
  full_name?: string;
  passport_number?: string;
  status?: string;
  creation?: string;
  due_date?: string;
  [key: string]: any;
}

/**
 * Browses standard-track CV Generated candidates available for foreign agency selection.
 */
export async function listPortalCandidatesV2(
  limitStart?: number,
  limitPageLength?: number,
  withTotal?: 0
): Promise<V2PortalCandidate[]>;
export async function listPortalCandidatesV2(
  limitStart: number | undefined,
  limitPageLength: number | undefined,
  withTotal: 1
): Promise<{ data: V2PortalCandidate[]; total_count: number }>;
export async function listPortalCandidatesV2(
  limitStart: number = 0,
  limitPageLength?: number,
  withTotal: number = 0
): Promise<V2PortalCandidate[] | { data: V2PortalCandidate[]; total_count: number }> {
  const body: Record<string, any> = {};
  if (limitStart > 0) body.limit_start = limitStart;
  if (limitPageLength !== undefined) body.limit_page_length = limitPageLength;
  if (withTotal) body.with_total = withTotal;

  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.portal.read?op=list_portal_candidates",
    { method: "POST", body }
  );

  let list: V2PortalCandidate[] = [];
  if (Array.isArray(result)) {
    list = result;
  } else if (result && Array.isArray((result as any).data)) {
    list = (result as any).data;
  } else if (result && Array.isArray((result as any).candidates)) {
    list = (result as any).candidates;
  } else if (result && Array.isArray((result as any).message)) {
    list = (result as any).message;
  }

  const mapped = list.map((cand) => {
    let computedAge = Number(cand.age) || 0;
    if (!computedAge && cand.date_of_birth) {
      const birth = new Date(cand.date_of_birth);
      if (!isNaN(birth.getTime())) {
        const today = new Date();
        let age = today.getFullYear() - birth.getFullYear();
        const m = today.getMonth() - birth.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
          age--;
        }
        if (age > 0) computedAge = age;
      }
    }
    const rawFullName = cand.full_name || cand.applicant_name || [cand.first_name, cand.last_name].filter(Boolean).join(" ") || cand.name || "";
    const fullName = String(rawFullName).trim().toUpperCase();
    return {
      ...cand,
      full_name: fullName,
      first_name: cand.first_name ? String(cand.first_name).toUpperCase() : undefined,
      last_name: cand.last_name ? String(cand.last_name).toUpperCase() : undefined,
      job_applied: cand.job_applied || (cand as any).target_job || "Housemaid",
      passport_number: cand.passport_number || (cand as any).passport_no || "",
      monthly_salary: cand.salary_amount || cand.monthly_salary || "",
      medical_status: cand.medical_status === "FIT" ? "FIT" : "",
      medical_issue_date: cand.medical_issue_date || (cand as any)?.medical_date || "",
      place_of_birth: cand.place_of_birth || (cand as any)?.birth_place || "",
      age: computedAge || cand.age,
      photo_passport: (() => {
        const raw = cand.photo_passport || (cand as any).photograph || (cand as any).photo || (cand as any).profile_photo_url || "";
        return typeof raw === "string" && !raw.toLowerCase().includes("dummy") ? raw.trim() : "";
      })(),
      photo_full_body: (() => {
        const raw = cand.photo_full_body || (cand as any).photo_portrait || (cand as any).full_body_photo || "";
        return typeof raw === "string" && !raw.toLowerCase().includes("dummy") ? raw.trim() : "";
      })(),
    };
  });

  if (withTotal) {
    return {
      data: mapped,
      total_count: Number(result?.total_count ?? mapped.length),
    };
  }

  return mapped;
}

/**
 * Fetches full profile details for a single candidate upon card expansion.
 * Calls sanctioned portal RPC: agency_tracking.portal_api.get_candidate_detail
 */
export async function getCandidateDetailV2(applicantName: string): Promise<any> {
  const result = await requestV2<{ message?: any } | any>(
    "/api/method/agency_tracking.api.portal.read?op=get_candidate_detail",
    {
      method: "POST",
      body: { applicant_name: applicantName },
    }
  );
  return result?.message || result;
}

/**
 * Requests selection of a candidate by a pure foreign agency (creates a Placement in status "Requested").
 * Binds the placement to the authenticated foreign agency session and records the placement strictly
 * in status "Requested" awaiting internal staff review and approval (/selection-requests).
 *
 * Per confirmed Go backend contract:
 * Pure foreign agency MUST NOT supply contractor_name or contractor. The backend infers the contractor
 * from the authenticated user's session and creates the Placement in status "Requested".
 */
export async function requestCandidateSelectionV2(
  applicantName: string,
  replacementFor?: string
): Promise<V2SelectCandidateResponse> {
  const body: Record<string, any> = {
    applicant_name: applicantName,
  };
  if (replacementFor && typeof replacementFor === "string" && replacementFor.trim()) {
    const trimmed = replacementFor.trim();
    body.replacement_for = trimmed;
    body.free_replacement_for_complaint = trimmed;
  }
  return requestV2<V2SelectCandidateResponse>(
    "/api/method/agency_tracking.api.portal.write?op=select_candidate",
    {
      method: "POST",
      body,
    }
  );
}

/**
 * Directly selects a candidate for an agency by internal staff (Manager, Admin, System Manager, or Administrator).
 * Per backend contract, passing `contractor_name` from an authorized staff account
 * bypasses the "Requested" review step and creates the placement directly in status "Selected".
 * Endpoint: POST /api/method/agency_tracking.api.portal.write?op=select_candidate
 */
export async function selectCandidateDirectlyV2(
  applicantName: string,
  contractorName: string,
  replacementFor?: string
): Promise<V2SelectCandidateResponse> {
  if (!contractorName || !contractorName.trim()) {
    throw new Error("Contractor/Agency name is required for direct staff selection.");
  }
  const body: Record<string, any> = {
    applicant_name: applicantName,
    contractor_name: contractorName.trim(),
  };
  if (replacementFor && typeof replacementFor === "string" && replacementFor.trim()) {
    const trimmed = replacementFor.trim();
    body.replacement_for = trimmed;
    body.free_replacement_for_complaint = trimmed;
  }
  return requestV2<V2SelectCandidateResponse>(
    "/api/method/agency_tracking.api.portal.write?op=select_candidate",
    {
      method: "POST",
      body,
    }
  );
}

/**
 * General selection wrapper preserving backwards compatibility.
 * When contractorName is supplied (or when contractorOrReplacement is an agency name),
 * forwards contractor_name to selectCandidateDirectlyV2. Otherwise forwards to requestCandidateSelectionV2.
 */
export async function selectCandidateV2(
  applicantName: string,
  contractorOrReplacement?: string,
  contractorName?: string
): Promise<V2SelectCandidateResponse> {
  if (contractorName) {
    return selectCandidateDirectlyV2(applicantName, contractorName, contractorOrReplacement);
  }
  if (
    contractorOrReplacement &&
    !contractorOrReplacement.startsWith("PLM-") &&
    !contractorOrReplacement.startsWith("CMP-") &&
    !contractorOrReplacement.startsWith("APP-")
  ) {
    return selectCandidateDirectlyV2(applicantName, contractorOrReplacement);
  }
  return requestCandidateSelectionV2(applicantName, contractorOrReplacement);
}

export async function listMyWakalaRequestsV2(contractorName?: string): Promise<V2WakalaRequestItem[]> {
  const body: Record<string, any> = {};
  if (contractorName) {
    body.contractor_name = contractorName;
  }
  const result = await requestV2<V2WakalaRequestItem[] | { requests?: V2WakalaRequestItem[] }>(
    "/api/method/agency_tracking.api.portal.read?op=list_my_wakala_requests",
    {
      method: "POST",
      body: Object.keys(body).length > 0 ? body : undefined,
    }
  );

  if (Array.isArray(result)) return result;
  if (result && Array.isArray((result as any).requests)) return (result as any).requests;
  return [];
}

/**
 * Returns the sanctioned portal endpoint to load a candidate photo as an <img> src.
 * The backend streams the file locally or 302-redirects to an R2 URL; the raw file URL
 * fields on candidate responses are NOT readable by a foreign agency session, so <img> tags
 * must point here instead.
 * Endpoints: portal_api.get_candidate_photo(applicant_name, kind="photograph"|"photo_full_body")
 */
export function getCandidatePhotoUrl(
  applicantName: string,
  kind: "photograph" | "photo_full_body" = "photograph"
): string {
  if (!applicantName) return "";
  // The proxy forwards this to /v1/portal/candidates/<name>/photo when the backend serves /v1.
  return `/api/method/agency_tracking.api.portal.read?op=get_candidate_photo&applicant_name=${encodeURIComponent(
    applicantName
  )}&kind=${kind}`;
}

export interface V2MyOwedCommissionItem {
  placement: string;
  full_name: string;
  passport_number: string;
  target_job?: string;
  amount_original: number;
  currency_original: string;
  creation: string;
}

export interface V2MyComplaintItem {
  name: string;
  display_no?: number;
  placement: string;
  applicant: string;
  full_name: string;
  passport_number: string;
  target_job?: string;
  status: string;
  creation: string;
  description?: string;
  resolution_notes?: string;
  [key: string]: any;
}

/**
 * Lists commissions owed to the current agency that are not yet on an invoice.
 * POST /api/method/agency_tracking.api.portal.read?op=get_my_owed_commissions
 */
export async function getMyOwedCommissionsV2(): Promise<V2MyOwedCommissionItem[]> {
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.portal.read?op=get_my_owed_commissions",
    { method: "POST" }
  );
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.data)) return result.data;
  if (result && Array.isArray(result.message)) return result.message;
  return [];
}

/**
 * Lists complaints filed by or associated with the current agency.
 * POST /api/method/agency_tracking.api.portal.read?op=list_my_complaints
 */
export async function listMyComplaintsV2(status?: string, contractorName?: string): Promise<V2MyComplaintItem[]> {
  const body: Record<string, any> = {};
  if (status) body.status = status;
  if (contractorName) {
    body.contractor_name = contractorName;
  }
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.portal.read?op=list_my_complaints",
    { method: "POST", body: Object.keys(body).length > 0 ? body : undefined }
  );
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.data)) return result.data;
  if (result && Array.isArray(result.message)) return result.message;
  return [];
}

/**
 * Marks Wakala paid on an Embassy clearance step from the agency portal or staff preview.
 * POST /api/method/agency_tracking.api.portal.write?op=mark_wakala_paid
 */
export async function markWakalaPaidV2(
  clearanceStepName: string,
  referenceNo?: string,
  paidDate?: string
): Promise<any> {
  const body: Record<string, any> = {
    clearance_step_name: clearanceStepName,
  };
  if (referenceNo) body.reference_no = referenceNo;
  if (paidDate) body.paid_date = paidDate;

  return await requestV2<any>(
    "/api/method/agency_tracking.api.portal.write?op=mark_wakala_paid",
    {
      method: "POST",
      body,
    }
  );
}

export interface V2ReplacementOwedItem {
  name: string; // placement ID
  full_name: string;
  passport_number: string;
  target_job?: string;
  employer_name?: string;
  sponsor_name?: string;
  departed_on?: string;
  flight_outcome_date?: string;
  flight_outcome_reason?: string;
  days_waiting?: number;
  contractor?: string;
  contractor_name?: string;
  replacement_waived?: number | boolean;
  replacement_waived_reason?: string;
  replacement_waived_by?: string;
  replacement_waived_at?: string;
  [key: string]: any;
}

/**
 * Lists candidates who returned and are owed replacements without new commission.
 * When removed=1 is passed, returns removed/waived replacement cases.
 * POST /api/method/agency_tracking.api.portal.read?op=list_replacements_owed
 */
export async function listReplacementsOwedV2(
  contractorName?: string,
  removed?: number
): Promise<V2ReplacementOwedItem[]> {
  const body: Record<string, any> = {};
  if (contractorName) body.contractor_name = contractorName;
  if (removed !== undefined) body.removed = removed;
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.portal.read?op=list_replacements_owed",
    {
      method: "POST",
      body: Object.keys(body).length > 0 ? body : undefined,
    }
  );
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.data)) return result.data;
  if (result && Array.isArray(result.message)) return result.message;
  return [];
}

export interface V2MyMuayenaWorkerItem {
  applicant: string;
  full_name: string;
  passport_number: string;
  target_job?: string;
  destination_country?: string;
  registered_on?: string;
  waiting_for: "contract" | string;
  [key: string]: any;
}

/**
 * Lists Muayena workers allocated to the foreign agency upon registration, waiting for contract creation.
 * POST /api/method/agency_tracking.api.portal.read?op=list_my_muayena_workers
 */
export async function listMyMuayenaWorkersV2(
  contractorName?: string
): Promise<V2MyMuayenaWorkerItem[]> {
  const body: Record<string, any> = {};
  if (contractorName) body.contractor_name = contractorName;
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.portal.read?op=list_my_muayena_workers",
    {
      method: "POST",
      body: Object.keys(body).length > 0 ? body : undefined,
    }
  );
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.data)) return result.data;
  if (result && Array.isArray(result.message)) return result.message;
  return [];
}



export interface V2ChatContact {
  user: string;
  full_name: string;
}

/**
 * The staff an agency may start a conversation with: acting Communication Managers (the chat rule
 * refuses anyone else). Agencies cannot read the employee roster.
 * Backend: portal.read?op=list_chat_contacts
 */
export async function listChatContactsV2(): Promise<V2ChatContact[]> {
  const result = await requestV2<V2ChatContact[]>("/api/method/agency_tracking.api.portal.read?op=list_chat_contacts", {
    method: "POST",
  });
  return Array.isArray(result) ? result : [];
}

export interface SelectionQueryClientLike {
  setQueryData?: <T = unknown>(
    queryKey: unknown[],
    updater: (oldData: T | undefined) => T | undefined
  ) => unknown;
  invalidateQueries: (filters: {
    queryKey: unknown[];
    refetchType?: "active" | "inactive" | "all" | "none";
  }) => Promise<void> | void;
}

export interface SelectionCacheSyncOptions {
  applicantName?: string;
  placementResponse?: unknown;
  contractorName?: string;
  destinationCountry?: string;
}

type SelectionRecord = Record<string, unknown>;

function unwrapPlacementResponse(response: unknown): SelectionRecord | null {
  if (!response || typeof response !== "object") return null;
  const obj = response as SelectionRecord;
  if (obj.placement && typeof obj.placement === "object") {
    return obj.placement as SelectionRecord;
  }
  if (obj.message && typeof obj.message === "object") {
    return obj.message as SelectionRecord;
  }
  return obj;
}

/**
 * Synchronizes React Query caches across Applicant Directory, Foreign Agency Portal,
 * and Placement views immediately after selecting a candidate or undoing a selection.
 */
export async function syncSelectionQueryCaches(
  queryClient: SelectionQueryClientLike,
  options: SelectionCacheSyncOptions = {}
): Promise<void> {
  const rawResponse = unwrapPlacementResponse(options.placementResponse);

  const placementName = String(
    rawResponse?.name || rawResponse?.placement_name || ""
  ).trim();
  const applicantName = String(
    rawResponse?.applicant || options.applicantName || ""
  ).trim();
  const resolvedStatus = String(rawResponse?.status || "").trim();

  if (queryClient.setQueryData && applicantName && placementName && resolvedStatus) {
    const resolvedContractor = String(
      rawResponse?.contractor ||
        rawResponse?.contractor_name ||
        options.contractorName ||
        ""
    );
    const resolvedContractorName = String(
      rawResponse?.contractor_name ||
        rawResponse?.contractor ||
        options.contractorName ||
        ""
    );
    const optimisticPlacement: SelectionRecord = {
      ...rawResponse,
      name: placementName,
      applicant: applicantName,
      contractor: resolvedContractor,
      contractor_name: resolvedContractorName,
      destination_country:
        rawResponse?.destination_country || options.destinationCountry || "",
      status: resolvedStatus,
      modified: rawResponse?.modified || new Date().toISOString(),
    };

    queryClient.setQueryData<SelectionRecord[]>(["applicants-placement-join"], (old) => {
      if (!Array.isArray(old)) return old;
      const lowerPlc = placementName.toLowerCase();
      const filtered = old.filter(
        (p) => String(p?.name || "").toLowerCase().trim() !== lowerPlc
      );
      return [optimisticPlacement, ...filtered];
    });

    queryClient.setQueryData<SelectionRecord[]>(["applicants"], (old) => {
      if (!Array.isArray(old)) return old;
      const lowerApp = applicantName.toLowerCase();
      return old.map((row) => {
        if (String(row?.name || "").toLowerCase().trim() !== lowerApp) return row;
        return {
          ...row,
          active_placement: placementName,
          contractor_name:
            optimisticPlacement.contractor_name || row.contractor_name,
          modified: optimisticPlacement.modified,
        };
      });
    });
  }

  const keysToInvalidate: unknown[][] = [
    ["applicant"],
    ["applicants"],
    ["applicants-placement-join"],
    ["placement"],
    ["placements"],
    ["applicant-placements"],
    ["dashboard-clearance-steps"],
    ["operational_workspace_v2"],
    ["agency-pipeline"],
    ["agency-reserved-candidates"],
    ["portal-available-candidates"],
    ["v2_selection_requests_list"],
    ["v2_selection_requests_count"],
    ["selection-requests"],
    ["v2_applicant_doc_center"],
    ["v2_placements_for_doc_center"],
    ["undoable_step"],
  ];

  await Promise.all(
    keysToInvalidate.map((queryKey) =>
      Promise.resolve(
        queryClient.invalidateQueries({ queryKey, refetchType: "active" })
      )
    )
  );
}
