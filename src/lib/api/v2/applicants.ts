/**
 * V2 Applicant Lifecycle API
 * 
 * Authoritative Backend Endpoints:
 * - POST /api/method/agency_tracking.api.applicant.write?op=create_applicant
 * - POST /api/method/agency_tracking.api.applicant.read?op=get_applicant
 * - POST /api/method/agency_tracking.api.applicant.read?op=list_applicants
 * - POST /api/method/agency_tracking.api.applicant.write?op=register_applicant
 * - POST /api/method/agency_tracking.api.applicant.write?op=update_applicant
 * - POST /api/method/agency_tracking.api.applicant.write?op=update_applicant_for_lmis
 * - POST /api/method/agency_tracking.api.applicant.write?op=cancel_applicant
 * - POST /api/method/agency_tracking.api.applicant.write?op=restart_applicant
 * - POST /api/method/agency_tracking.api.reversal.write?op=reverse_last_step (restore a cancelled applicant)
 * - POST /api/method/agency_tracking.api.country_ban.write?op=set_country_ban
 * - POST /api/method/agency_tracking.api.country_ban.read?op=list_country_bans
 * - POST /api/method/agency_tracking.api.country_ban.write?op=remove_country_ban
 * - POST /api/method/agency_tracking.applicant_api.log_applicant_fee
 */

import { requestV2, ApiV2Error, isV1Unavailable } from "./client";
import { cleanFileId } from "./documents";
import { reverseLastStepV2 } from "./undo";
import type { V2MedicalCurrent } from "./medical";
import {
  toClientCocStatus,
  toBackendCocStatus,
  CLIENT_COC_STATUS_OPTIONS,
} from "@/lib/validations/applicant.schema";

export { toClientCocStatus, toBackendCocStatus, CLIENT_COC_STATUS_OPTIONS };

export type V2ApplicantLifecycleStatus =
  | "Draft"
  | "Registered"
  | "CV Generated"
  | "Cancelled";

export interface V2CreateApplicantPayload {
  full_name: string;
  gender: "Male" | "Female" | "Other" | string;
  nationality: string;
  entry_track: "Standard" | "Muayena";
  destination_country?: string;
  muayena_agency?: string;
  video_key?: string;
  [key: string]: any;
}

export interface V2ApplicantDetails 
{
  medical_current?: V2MedicalCurrent;
  name: string;
  full_name: string;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  gender: string;
  nationality: string;
  entry_track?: "Standard" | "Muayena";
  muayena_agency?: string;
  status?: V2ApplicantLifecycleStatus | string;
  applicant_state?: string;
  destination_country?: string;
  passport_number?: string;
  passport_expiry?: string;
  phone_number?: string;
  phone?: string;
  target_job?: string;
  job_applied?: string;
  cycle_number?: number;
  national_id?: string;
  labor_id?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  coc_attachment?: string;
  has_active_ban?: number | boolean;
  registration_fee_status?: string;
  registration_fee_amount?: number;
  photograph?: string;
  photo_passport?: string;
  salary_amount?: number;
  salary?: number;
  salary_currency?: string;
  sponsor_name?: string;
  sponsor_id?: string;
  sponsor_phone?: string;
  contract_number?: string;
  contract_period?: string | number;
  visa_number?: string;
  contractor_name?: string;
  is_uploaded_to_musaned?: number | boolean;
  musaned_status?: string;
  musaned_reference_no?: string;
  video_url?: string;
  intro_video?: string;
  video?: string;
  creation?: string;
  modified?: string;
  [key: string]: any;
}

export interface V2LmisUpdatePayload {
  applicant_name: string;
  national_id?: string;
  labor_id?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  emergency_contact_address?: string;
  coc_attachment?: string;
  coc_status?: string;
  exam_date?: string;
  insurance_payment?: number | string;
  lmis_payment?: number | string;
  [key: string]: any;
}

export interface V2CountryBanRecord {
  name: string;
  applicant: string;
  full_name?: string;
  passport_number?: string;
  country: string;
  reason?: string;
  set_by?: string;
  set_by_name?: string;
  set_on?: string;
  active?: number;
  lifted_by?: string;
  lifted_by_name?: string;
  lifted_on?: string;
  lift_reason?: string;
  creation?: string;
  [key: string]: any;
}

/**
 * Authoritative check: Only an applicant whose experience_country is filled
 * with a real country (not empty, and not 'None' / 'First Time' / 'N/A')
 * is considered an experienced candidate.
 */
export function isExperiencedCountry(country?: string | null): boolean {
  if (!country) return false;
  const trimmed = country.trim().toLowerCase();
  if (!trimmed) return false;
  const nonCountries = [
    "none",
    "first time",
    "first time applicant",
    "none / first time",
    "none/first time",
    "first-time",
    "overseas",
    "n/a",
    "na",
    "no",
    "false",
    "nil",
    "not applicable",
    "none / first timer",
    "first timer",
  ];
  return !nonCountries.includes(trimmed);
}

export type BackendEducationLevel =
  | ""
  | "High School"
  | "Associate Degree"
  | "Bachelor's Degree"
  | "Master's Degree"
  | "Doctorate"
  | "Other";

/**
 * Maps arbitrary or legacy education/qualification strings into Frappe backend's
 * exact Select options for the `education` field:
 * "", "High School", "Associate Degree", "Bachelor's Degree", "Master's Degree", "Doctorate", "Other"
 */
export function mapEducationLevelToBackend(val?: string | null): BackendEducationLevel {
  if (!val) return "";
  const clean = String(val).trim();
  if (!clean) return "";

  const upper = clean.toUpperCase();

  // High School matches
  if (
    upper === "HIGH SCHOOL" ||
    upper === "SECONDARY LEVEL" ||
    upper === "PRIMARY LEVEL" ||
    upper === "ELEMENTARY" ||
    upper === "MIDDLE SCHOOL"
  ) {
    return "High School";
  }

  // Associate Degree matches
  if (
    upper === "ASSOCIATE DEGREE" ||
    upper === "ASSOCIATE" ||
    upper === "DIPLOMA" ||
    upper === "TVET" ||
    upper === "COLLEGE DIPLOMA"
  ) {
    return "Associate Degree";
  }

  // Bachelor's Degree matches
  if (
    upper === "BACHELOR'S DEGREE" ||
    upper === "BACHELORS DEGREE" ||
    upper === "BACHELOR" ||
    upper === "DEGREE" ||
    upper === "UNIVERSITY DEGREE"
  ) {
    return "Bachelor's Degree";
  }

  // Master's Degree matches
  if (
    upper === "MASTER'S DEGREE" ||
    upper === "MASTERS DEGREE" ||
    upper === "MASTER" ||
    upper === "POSTGRADUATE"
  ) {
    return "Master's Degree";
  }

  // Doctorate matches
  if (
    upper === "DOCTORATE" ||
    upper === "DOCTOR" ||
    upper === "PHD" ||
    upper === "PH.D"
  ) {
    return "Doctorate";
  }

  // Other matches
  if (upper === "OTHER" || upper === "NONE" || upper === "NOT SPECIFIED") {
    return "Other";
  }

  // Exact case match with allowed options
  const allowed: readonly BackendEducationLevel[] = [
    "High School",
    "Associate Degree",
    "Bachelor's Degree",
    "Master's Degree",
    "Doctorate",
    "Other",
  ];
  const matched = allowed.find((opt) => opt.toLowerCase() === clean.toLowerCase());
  if (matched) return matched;

  return "Other";
}

/**
 * Normalizes applicant fields between frontend aliases and Frappe DocType fields.
 * Ensures target_job, education, salary_amount, salary_currency, photograph, etc.
 * are always populated for Frappe's field-floor checks.
 */
export function normalizeApplicantFields<T extends Record<string, any>>(payload: T): T {
  if (!payload || typeof payload !== "object") return payload;
  const result: Record<string, any> = { ...payload };

  // 0. Full Name / First, Middle, Last Name derivation (always UPPERCASE)
  if (result.full_name) result.full_name = String(result.full_name).toUpperCase().trim();
  if (result.first_name) result.first_name = String(result.first_name).toUpperCase().trim();
  if (result.middle_name) result.middle_name = String(result.middle_name).toUpperCase().trim();
  if (result.last_name) result.last_name = String(result.last_name).toUpperCase().trim();

  if (result.full_name && (!result.first_name || !result.last_name)) {
    const parts = String(result.full_name).trim().split(/\s+/).filter(Boolean);
    if (parts.length > 0 && !result.first_name) {
      result.first_name = parts[0].toUpperCase();
    }
    if (parts.length > 1 && !result.middle_name) {
      result.middle_name = parts[1].toUpperCase();
    }
    if (parts.length > 2 && !result.last_name) {
      result.last_name = parts.slice(2).join(" ").toUpperCase();
    } else if (parts.length === 2 && !result.last_name) {
      result.last_name = parts[1].toUpperCase();
    }
  } else if (!result.full_name && (result.first_name || result.last_name)) {
    result.full_name = [result.first_name, result.middle_name, result.last_name].filter(Boolean).join(" ").trim().toUpperCase();
  }

  // 0.1 Entry Track Synchronization (canonical: entry_track: "Standard" | "Muayena")
  const rawTrack = result.entry_track || result.applicant_type;
  if (rawTrack) {
    const normalizedTrack = String(rawTrack).trim().toLowerCase() === "muayena" ? "Muayena" : "Standard";
    result.entry_track = normalizedTrack;
    result.applicant_type = normalizedTrack;
  }

  // 0.2 Muayena Agency Handling (only Muayena workers carry muayena_agency)
  if (result.entry_track === "Muayena" || result.applicant_type === "Muayena") {
    if (result.muayena_agency) {
      result.muayena_agency = String(result.muayena_agency).trim();
    }
  } else {
    delete result.muayena_agency;
  }

  // 1. Target Job / Position / Occupation
  const job = result.target_job || result.job_applied || result.occupation;
  if (job) {
    const jobNormalized =
      String(job).toUpperCase() === "HOUSE MAID" || job === "House maid" || job === "House Maid"
        ? "HOUSE WORKER"
        : job;
    result.target_job = jobNormalized;
    result.job_applied = jobNormalized;
    result.occupation = jobNormalized;
  } else if (result.entry_track !== "Muayena" && result.applicant_type !== "Muayena") {
    result.target_job = "HOUSE WORKER";
    result.job_applied = "HOUSE WORKER";
    result.occupation = "HOUSE WORKER";
  }

  // 2. Education / Qualification
  const edu = result.qualification || result.education || result.highest_education;
  if (edu) {
    const canonicalEdu = mapEducationLevelToBackend(edu);
    result.qualification = canonicalEdu;
    result.highest_education = canonicalEdu;
    result.education = canonicalEdu;
  } else if (result.entry_track !== "Muayena" && result.applicant_type !== "Muayena") {
    result.education = "High School";
    result.highest_education = "High School";
    result.qualification = "High School";
  }

  // 2.1 Religion (frontend default: Islam; Frappe Select compatibility: Muslim)
  if (result.video_key) {
    result.video_key = String(result.video_key).trim();
  }

  if (result.religion) {
    const rel = String(result.religion).trim();
    if (rel.toLowerCase() === "non-muslim") result.religion = "Non-Muslim";
    if (rel.toLowerCase() === "islam") {
      result.religion = "Muslim";
    }
  } else {
    result.religion = "Muslim";
  }

  if (!result.gender) result.gender = "Female";
  if (!result.marital_status) result.marital_status = "Single";
  if (!result.visa_type) result.visa_type = "Work";

  // 2.2 Language Levels (Frappe Select options: "", "None", "Basic", "Good", "Fluent")
  const normalizeLanguageLevel = (val: any): string => {
    if (val === undefined || val === null) return "";
    const str = String(val).trim();
    if (!str || str.toLowerCase() === "select..") return "";
    const lower = str.toLowerCase();
    if (lower === "none") return "None";
    if (lower === "basic") return "Basic";
    if (lower === "good") return "Good";
    if (lower === "fluent") return "Fluent";
    // Sanitize non-standard options like "Poor", "Fair", "Intermediate", "Medium", "Advanced"
    if (lower === "poor" || lower === "fair") return "Basic";
    if (lower === "intermediate" || lower === "medium") return "Good";
    if (lower === "advanced") return "Fluent";
    return "";
  };

  if (result.arabic_level !== undefined) {
    result.arabic_level = normalizeLanguageLevel(result.arabic_level);
  }
  if (result.english_level !== undefined) {
    result.english_level = normalizeLanguageLevel(result.english_level);
  }



  // 3. Salary Amount & Monthly Salary (Experienced = 1200 SAR, First Timer = 1000 SAR)
  // ONLY an applicant with experience_country filled with an actual country has default 1200 SAR.
  // If experience_country is not filled with a country, the default salary is 1000 SAR.
  const expCountry = String(result.experience_country || "").trim();
  const isExperiencedApplicant = isExperiencedCountry(expCountry);

  const rawSalary =
    result.salary_amount !== undefined && result.salary_amount !== null
      ? result.salary_amount
      : result.monthly_salary !== undefined && result.monthly_salary !== ""
      ? result.monthly_salary
      : result.salary;

  const standardSalary = isExperiencedApplicant ? 1200 : 1000;

  if (rawSalary !== undefined && rawSalary !== null && rawSalary !== "") {
    const num = Number(rawSalary);
    let validNum = !isNaN(num) && num > 0 ? num : standardSalary;
    // Auto-correct discrepancy: only experienced applicant defaults to 1200, first timers default to 1000
    if (isExperiencedApplicant && validNum === 1000) {
      validNum = 1200;
    } else if (!isExperiencedApplicant && validNum === 1200) {
      validNum = 1000;
    }
    result.salary_amount = validNum;
    result.salary = validNum;
    result.monthly_salary = String(validNum);
  } else if (result.entry_track !== "Muayena" && result.applicant_type !== "Muayena") {
    result.salary_amount = standardSalary;
    result.salary = standardSalary;
    result.monthly_salary = String(standardSalary);
  }

  // Clear fictitious experience years if applicant has no experience country
  if (!isExperiencedApplicant) {
    if (result.experience_country && !isExperiencedCountry(result.experience_country)) {
      result.experience_country = "";
    }
    result.experience_period = "";
    result.years_of_experience = undefined;
    result.has_experience = false;
    result.experience_type = "first_time";
  }

  // Clear or normalize optional graduation_year if invalid or 0
  if (result.graduation_year !== undefined) {
    const gyNum = Number(result.graduation_year);
    if (isNaN(gyNum) || gyNum < 1950) {
      delete result.graduation_year;
    } else {
      result.graduation_year = gyNum;
    }
  }

  // 4. Salary Currency
  if (!result.salary_currency || String(result.salary_currency).trim() === "") {
    const currencyMap: Record<string, string> = {
      "Saudi Arabia": "SAR",
      "Kuwait": "KWD",
      "United Arab Emirates": "AED",
      "Qatar": "QAR",
      "Oman": "USD",
      "Jordan": "USD",
    };
    const dest = result.destination_country || "";
    result.salary_currency = currencyMap[dest] || "SAR";
  }

  // 5. Photograph
  const photo =
    result.photograph ||
    result.photo_passport ||
    result.profile_photo_url ||
    result.photo_full_body ||
    result.photo;
  if (photo) {
    result.photograph = photo;
    result.photo_passport = photo;
  }

  // 5.1 Candidate Video / Interview Video (Go backend contract: experience_video)
  const videoVal =
    result.experience_video ||
    result.video_key ||
    result.video_url ||
    result.intro_video ||
    result.video;
  if (videoVal && typeof videoVal === "string") {
    // Ensure temporary storage URLs or blobs are never saved back to database file fields
    if (!videoVal.startsWith("http://") && !videoVal.startsWith("https://") && !videoVal.startsWith("blob:")) {
      result.experience_video = videoVal;
    }
  }
  delete result.video_key;

  // 6. Passport Expiry Date
  const expiry = result.passport_expiry_date || result.passport_expiry;
  if (expiry) {
    result.passport_expiry_date = expiry;
    result.passport_expiry = expiry;
  }

  // 7. Passport Issue Place
  const issuePlace = result.passport_issue_place || result.place_of_issue || "ADDIS ABABA";
  const upperIssue = String(issuePlace).toUpperCase();
  result.passport_issue_place = upperIssue;
  result.place_of_issue = upperIssue;

  // 7.1 Place of Birth (Prefers visual zone extraction, falls back to city)
  const pob = result.place_of_birth || result.birth_place;
  if (pob) {
    result.place_of_birth = String(pob).trim();
  }

  // 8. Phone
  const phoneVal = result.phone || result.phone_number;
  if (phoneVal) {
    result.phone = phoneVal;
    result.phone_number = phoneVal;
  }

  // 9. Labor ID & National ID
  const laborIdVal = result.labor_id || result.labour_id;
  if (laborIdVal) {
    const cleanLabor = String(laborIdVal).trim();
    result.labor_id = cleanLabor;
    result.labour_id = cleanLabor;
  }
  if (result.national_id !== undefined && result.national_id !== null) {
    result.national_id = String(result.national_id).trim();
  }

  // 9.1 COC Status & Exam Date
  const examDateVal = result.exam_date || result.certified_date;
  if (examDateVal) {
    const cleanDate = String(examDateVal).trim();
    result.exam_date = cleanDate;
    result.certified_date = cleanDate;
  }
  if (result.coc_status !== undefined && result.coc_status !== null) {
    result.coc_status = String(result.coc_status).trim();
  }

  // 10. Emergency Contact Person, Phone & Relationship Aliasing
  const contactName =
    result.contact_person_name ||
    result.emergency_contact_name ||
    result.contact_person ||
    result.next_of_kin_name;
  if (contactName) {
    result.contact_person_name = contactName;
    result.emergency_contact_name = contactName;
    result.contact_person = contactName;
  }

  const contactPhone =
    result.contact_person_phone ||
    result.emergency_contact_phone ||
    result.emergency_phone ||
    result.contact_phone ||
    result.next_of_kin_contact;
  if (contactPhone) {
    result.contact_person_phone = contactPhone;
    result.emergency_contact_phone = contactPhone;
  }

  const relationship =
    result.emergency_relationship ||
    result.contact_person_relation ||
    result.relationship ||
    result.emergency_contact_address ||
    result.next_of_kin_relationship;
  if (relationship) {
    result.emergency_relationship = relationship;
    result.contact_person_relation = relationship;
    result.relationship = relationship;
  }

  // 10.1 Second Contact Person (Broker / Delala)
  const secondContactName = result.second_contact_name || result.contact_person_2nd;
  if (secondContactName) {
    result.second_contact_name = String(secondContactName).trim();
    result.contact_person_2nd = String(secondContactName).trim();
  }
  const secondContactPhone = result.second_contact_phone || result.contact_phone_2nd;
  if (secondContactPhone) {
    result.second_contact_phone = String(secondContactPhone).trim();
    result.contact_phone_2nd = String(secondContactPhone).trim();
  }
  if (result.second_contact_address) {
    result.second_contact_address = String(result.second_contact_address).trim();
  }

  // 11. Complexion (Skin Color)
  if (result.complexion) {
    const compUpper = String(result.complexion).trim().toUpperCase();
    if (["FAIR", "MEDIUM", "DARK"].includes(compUpper)) {
      result.complexion = compUpper;
    }
  }

  // 11.1 Sanitize medical_status: backend only accepts "", "Pending", "FIT", "UNFIT"
  if (result.medical_status !== undefined && result.medical_status !== null) {
    const medUpper = String(result.medical_status).trim().toUpperCase();
    if (medUpper === "FIT") {
      result.medical_status = "FIT";
    } else if (medUpper === "UNFIT") {
      result.medical_status = "UNFIT";
    } else if (medUpper === "PENDING" || medUpper === "IN PROGRESS") {
      result.medical_status = "Pending";
    } else {
      // Map any unrecognized value like "NOT DONE", "NONE", or "" to ""
      result.medical_status = "";
    }
  }

  // 12. Optional date fields - strip empty string so backend date parser does not fail
  if (result.medical_expiry_date === "" || result.medical_expiry_date === null) {
    delete result.medical_expiry_date;
  }
  if (result.medical_issue_date === "" || result.medical_issue_date === null) {
    delete result.medical_issue_date;
  }
  if (result.exam_date === "" || result.exam_date === null) {
    delete result.exam_date;
  }
  if (result.certified_date === "" || result.certified_date === null) {
    delete result.certified_date;
  }

  // 13. Integer count fields — backend Applicant.children is Int; coerce form strings/aliases
  //     without injecting children: 0 onto partial updates that omit the field.
  if (
    result.children !== undefined ||
    result.number_of_children !== undefined ||
    result.children_count !== undefined
  ) {
    const rawChildren =
      result.children !== undefined && result.children !== null && result.children !== ""
        ? result.children
        : result.number_of_children !== undefined &&
            result.number_of_children !== null &&
            result.number_of_children !== ""
          ? result.number_of_children
          : result.children_count;
    if (rawChildren === "" || rawChildren === null || rawChildren === undefined) {
      result.children = 0;
    } else {
      const parsedChildren = Number(rawChildren);
      if (Number.isFinite(parsedChildren) && parsedChildren >= 0) {
        result.children = Math.trunc(parsedChildren);
      }
    }
  }

  return result as T;
}

/**
 * Permanently links an uploaded video file to an Applicant record in Frappe File registry.
 * Ensures persistence even when Applicant DocType lacks a dedicated video_url database column.
 */
/**
 * Legacy compatibility helper for attaching video.
 * On the Go backend, finish_video_upload directly attaches experience_video to the applicant.
 */
export async function attachVideoToApplicantV2(
  _applicantName: string,
  _videoUrl: string
): Promise<void> {
  // Direct upload and finish_video_upload manage video persistence natively.
}

/**
 * Opens a new Applicant file at Draft status.
 */
export async function createApplicantV2(
  payload: V2CreateApplicantPayload
): Promise<{ name?: string; message?: string; [key: string]: any }> {
  const cleanPayload = normalizeApplicantFields(payload);
  if (cleanPayload.coc_status !== undefined) {
    cleanPayload.coc_status = toBackendCocStatus(cleanPayload.coc_status);
  }
  const res = await requestV2<{ name?: string; message?: string; [key: string]: any }>(
    "/api/method/agency_tracking.api.applicant.write?op=create_applicant",
    {
      method: "POST",
      body: cleanPayload,
    }
  );

  const createdName = res?.name || (res as any)?.message?.name;
  const videoUrl = cleanPayload.video_url || cleanPayload.intro_video || cleanPayload.video;
  if (createdName && videoUrl) {
    await attachVideoToApplicantV2(createdName, videoUrl);
  }

  return res;
}

/**
 * Fetches a single Applicant's full document as a dictionary.
 */
export async function getApplicantV2(
  applicantName: string
): Promise<V2ApplicantDetails> {
  const result = await requestV2<V2ApplicantDetails>(
    "/api/method/agency_tracking.api.applicant.read?op=get_applicant",
    {
      method: "POST",
      body: { applicant_name: applicantName },
    }
  );

  // Normalization aliases
  if (result) {
    const normalized = normalizeApplicantFields(result);
    Object.assign(result, normalized);
    if (result.coc_status !== undefined) {
      result.coc_status = toClientCocStatus(result.coc_status);
    }
    if (result.status && !result.applicant_state) {
      result.applicant_state = result.status;
    }
  }

  return result;
}

/**
 * Lists Applicants the caller's role can read.
 * Authoritative V2 replacement for raw /api/resource/Applicant fallback.
 */
export async function listApplicantsV2(
  filters?: Record<string, any> | any[] | string,
  limitPageLength?: number,
  orderBy?: string,
  limitStart?: number,
  withTotal?: 0
): Promise<V2ApplicantDetails[]>;
export async function listApplicantsV2(
  filters: Record<string, any> | any[] | string | undefined,
  limitPageLength: number | undefined,
  orderBy: string | undefined,
  limitStart: number | undefined,
  withTotal: 1
): Promise<{ data: V2ApplicantDetails[]; total_count: number }>;
export async function listApplicantsV2(
  filters?: Record<string, any> | any[] | string,
  limitPageLength: number = 100,
  orderBy: string = "modified desc",
  limitStart: number = 0,
  withTotal: number = 0
): Promise<V2ApplicantDetails[] | { data: V2ApplicantDetails[]; total_count: number }> {
  // Guard against TanStack Query passing QueryFunctionContext ({ queryKey, signal }) as filters
  let cleanFilters = filters;
  if (
    cleanFilters &&
    typeof cleanFilters === "object" &&
    ("queryKey" in cleanFilters || "signal" in cleanFilters)
  ) {
    cleanFilters = undefined;
  }

  const filtersParam = typeof cleanFilters === "object" ? JSON.stringify(cleanFilters) : cleanFilters;
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.applicant.read?op=list_applicants",
    {
      method: "POST",
      body: {
        ...(filtersParam ? { filters: filtersParam } : {}),
        limit_page_length: limitPageLength,
        limit_start: limitStart,
        ...(withTotal ? { with_total: withTotal } : {}),
        order_by: orderBy,
      },
    }
  );

  const rawList = Array.isArray(result)
    ? result
    : result && Array.isArray(result.applicants)
    ? result.applicants
    : result && Array.isArray(result.data)
    ? result.data
    : result && Array.isArray(result.items)
    ? result.items
    : result && Array.isArray(result.message)
    ? result.message
    : [];

  const mapped = rawList.map((item: V2ApplicantDetails) => {
    const normalized = normalizeApplicantFields(item);
    Object.assign(item, normalized);
    if (item.coc_status !== undefined) {
      item.coc_status = toClientCocStatus(item.coc_status);
    }
    if (item.status && !item.applicant_state) {
      item.applicant_state = item.status;
    }
    if (!item.full_name && (item.first_name || item.last_name)) {
      item.full_name = `${item.first_name || ""} ${item.last_name || ""}`.trim();
    }
    return item;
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
 * Promotes an Applicant from Draft -> Registered.
 * Field-floor and medical checks run inside Applicant.validate() on backend.
 * Accepts optional Manager override for country bans.
 */
export async function registerApplicantV2(
  applicantName: string,
  overrideBan?: number,
  overrideReason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.applicant.write?op=register_applicant",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        ...(overrideBan ? { override_ban: overrideBan } : {}),
        ...(overrideReason ? { override_reason: overrideReason } : {}),
      },
    }
  );
}

/**
 * Edits an Applicant at Draft or Registered.
 * destination_country changes are validated against Applicant Country Ban.
 */
export async function updateApplicantV2(
  applicantName: string,
  extraFields?: Record<string, any>,
  overrideBan?: boolean,
  overrideReason?: string
): Promise<{ message?: string; [key: string]: any }> {
  const cleanFields = extraFields ? normalizeApplicantFields(extraFields) : {};
  if (cleanFields.coc_status !== undefined) {
    cleanFields.coc_status = toBackendCocStatus(cleanFields.coc_status);
  }
  const res = await requestV2<{ message?: string; [key: string]: any }>(
    "/api/method/agency_tracking.api.applicant.write?op=update_applicant",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        ...cleanFields,
        ...(overrideBan ? { override_ban: true, override_reason: overrideReason } : {}),
      },
    }
  );

  const videoUrl = cleanFields.video_url || cleanFields.intro_video || cleanFields.video;
  if (applicantName && videoUrl) {
    await attachVideoToApplicantV2(applicantName, videoUrl);
  }

  return res;
}

/**
 * CV Preparation sheet allowlisted field updates.
 * Backend: applicant_api.update_applicant_for_cv(applicant_name, ...)
 * Roles: CV, Manager, Admin.
 * Allowlist: phone, labor_id, religion, region, marital_status, children, years_of_experience, english_level, remarks
 * Applicant must be Registered or CV Generated.
 */
export async function updateApplicantForCvV2(
  applicantName: string,
  fields: {
    phone?: string;
    labor_id?: string;
    religion?: string;
    region?: string;
    marital_status?: string;
    children?: number;
    years_of_experience?: number;
    english_level?: string;
    remarks?: string;
    [key: string]: any;
  }
): Promise<{ message?: string; [key: string]: any }> {
  const allowlist = [
    "phone",
    "labor_id",
    "religion",
    "region",
    "marital_status",
    "children",
    "years_of_experience",
    "english_level",
    "remarks",
  ];
  const body: Record<string, any> = {
    applicant_name: applicantName,
  };
  for (const key of allowlist) {
    if (fields[key] !== undefined) {
      if (key === "children") {
        const raw: unknown = fields[key];
        if (raw === null || raw === undefined || String(raw).trim() === "") {
          body[key] = 0;
        } else {
          const parsed = Number(raw);
          body[key] =
            Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : raw;
        }
      } else {
        body[key] = fields[key];
      }
    }
  }
  return requestV2(
    "/api/method/agency_tracking.api.applicant.write?op=update_applicant_for_cv",
    {
      method: "POST",
      body,
    }
  );
}

/**
 * LMIS-stage allowlisted field updates (national_id, labor_id, emergency contact, COC).
 * Narrow allowlisted edit surface for candidate at LMIS clearance step.
 */
export async function updateApplicantForLmisV2(
  payload: V2LmisUpdatePayload
): Promise<{ message?: string; [key: string]: any }> {
  // Frappe DocType validation strictly allows: "", "Pending", "Issued", "Not Started"
  let sanitizedCocStatus: string | undefined = undefined;
  if (payload.coc_status !== undefined) {
    sanitizedCocStatus = toBackendCocStatus(payload.coc_status);
  }

  // Ensure applicant ID (APP-XXXXX) is never saved into labor_id
  let sanitizedLaborId = payload.labor_id;
  if (sanitizedLaborId && sanitizedLaborId.toUpperCase().startsWith("APP-")) {
    sanitizedLaborId = undefined;
  }

  const cleanPayload = {
    ...payload,
    ...(payload.coc_status !== undefined ? { coc_status: sanitizedCocStatus } : {}),
    ...(payload.labor_id !== undefined ? { labor_id: sanitizedLaborId } : {}),
  };

  // Enforce LMIS restriction: LMIS cannot edit national ID or emergency contact details
  delete (cleanPayload as any).national_id;
  delete (cleanPayload as any).emergency_contact;
  delete (cleanPayload as any).emergency_contact_name;
  delete (cleanPayload as any).emergency_contact_phone;
  delete (cleanPayload as any).emergency_phone;

  return requestV2(
    "/api/method/agency_tracking.api.applicant.write?op=update_applicant_for_lmis",
    {
      method: "POST",
      body: cleanPayload,
    }
  );
}

/**
 * Cancels an Applicant (global escape hatch from Registered/CV Generated).
 * Freezes active placement and linked clearance steps to Cancelled.
 */
export async function cancelApplicantV2(
  applicantName: string,
  reason: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.applicant.write?op=cancel_applicant",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        reason,
      },
    }
  );
}

export interface V2PreCancellationSnapshot {
  previousApplicantStage: "Draft" | "Registered" | "CV Generated" | string;
  previousPlacementStatus: "None" | "Selected" | "Processing" | "Stamped" | "Ticketed" | "Departed" | string;
  contractorName?: string;
  destinationCountry?: string;
  cycleNumber: number;
  cancellationReason?: string;
  isMuayena: boolean;
  hasContract: boolean;
  hasVisa: boolean;
  hasTicket: boolean;
  isDeparted: boolean;
  isMedicalUnfit: boolean;
  unfitSource?: "Applicant" | "SelectedMedical" | "PredepartureMedical";
}

/**
 * Derives the pre-cancellation workflow snapshot from authoritative applicant and placement records.
 */
export function getPreCancellationSnapshot(
  applicant?: V2ApplicantDetails | null,
  placements?: any[] | null
): V2PreCancellationSnapshot {
  const cycleNumber = Number(applicant?.cycle_number || 1);
  const isMuayena = Boolean(
    applicant?.entry_track === "Muayena" ||
    applicant?.applicant_type === "Muayena" ||
    (applicant as any)?.is_muayena
  );

  // Find the primary or most recent placement
  const placement = placements && placements.length > 0 ? placements[0] : null;

  // Derive previous placement status from archived fields
  let previousPlacementStatus = "None";
  const hasContract = Boolean(placement?.contract_file || placement?.contract_number);
  const hasVisa = Boolean(placement?.visa_file || placement?.visa_number || placement?.visa_reference_number);
  const hasTicket = Boolean(placement?.ticket_number || placement?.flight_date);
  const isDeparted = Boolean(placement?.departed_on || placement?.arrival_confirmed);

  if (placement) {
    if (isDeparted) {
      previousPlacementStatus = "Departed";
    } else if (hasTicket) {
      previousPlacementStatus = "Ticketed";
    } else if (hasVisa) {
      previousPlacementStatus = "Stamped";
    } else if (placement.medical_selected_status === "FIT" || placement.corridor_state || hasContract) {
      previousPlacementStatus = hasContract ? "Processing" : "Selected";
    } else if (placement.contractor || placement.contractor_name) {
      previousPlacementStatus = "Selected";
    } else {
      previousPlacementStatus = "Selected";
    }
  }

  // Derive previous applicant stage
  let previousApplicantStage: string = "Registered";
  if (isMuayena) {
    previousApplicantStage = placement ? "Selected" : "Registered";
  } else {
    const hasCv = Boolean(
      applicant?.cv_file ||
      applicant?.cv_url ||
      applicant?.cv_pdf ||
      (applicant as any)?.has_cv ||
      placement
    );
    if (hasCv) {
      previousApplicantStage = "CV Generated";
    } else if (applicant?.passport_number) {
      previousApplicantStage = "Registered";
    } else {
      previousApplicantStage = "Draft";
    }
  }

  // Check UNFIT medical flags across applicant and placement checkpoints
  let isMedicalUnfit = false;
  let unfitSource: "Applicant" | "SelectedMedical" | "PredepartureMedical" | undefined;
  if (applicant?.medical_status === "UNFIT") {
    isMedicalUnfit = true;
    unfitSource = "Applicant";
  } else if (placement?.medical_selected_status === "UNFIT") {
    isMedicalUnfit = true;
    unfitSource = "SelectedMedical";
  } else if (placement?.medical_2_status === "UNFIT") {
    isMedicalUnfit = true;
    unfitSource = "PredepartureMedical";
  }

  const cancellationReason =
    applicant?.remarks ||
    (applicant as any)?.cancel_reason ||
    (applicant as any)?.cancellation_reason ||
    (placement as any)?.cancel_reason ||
    (placement as any)?.remarks ||
    undefined;

  return {
    previousApplicantStage,
    previousPlacementStatus,
    contractorName: placement?.contractor_name || placement?.contractor || applicant?.contractor_name,
    destinationCountry: placement?.destination_country || applicant?.destination_country,
    cycleNumber,
    cancellationReason,
    isMuayena,
    hasContract,
    hasVisa,
    hasTicket,
    isDeparted,
    isMedicalUnfit,
    unfitSource,
  };
}

/**
 * Restores a Cancelled Applicant process back to its exact pre-cancellation state.
 * Unlike restart_applicant, this keeps the current cycle_number and brings back the
 * Placement and Clearance Steps the cancel closed, each to the status it had.
 * The backend does this as the undo of the cancel: reversal.reverse_last_step on the
 * Applicant, from Cancelled (Registrar or Manager).
 */
export async function restoreApplicantProcessV2(
  applicantName: string,
  reason: string
): Promise<{ message?: string; applicant?: V2ApplicantDetails; [key: string]: any }> {
  if (!reason || !reason.trim()) {
    throw new Error("A written restoration reason is required to restore a cancelled applicant process.");
  }
  return reverseLastStepV2("Applicant", applicantName, "Cancelled", reason.trim());
}

/**
 * Restarts a Cancelled Applicant back to Draft or Registered as a NEW attempt.
 * Automatically increments cycle_number. Previous Placement and Clearance Steps remain historical.
 */
export async function restartApplicantV2(
  applicantName: string,
  targetStatus: "Draft" | "Registered",
  overrideBan?: number,
  overrideReason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.applicant.write?op=restart_applicant",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        target_status: targetStatus,
        ...(overrideBan ? { override_ban: overrideBan } : {}),
        ...(overrideReason ? { override_reason: overrideReason } : {}),
      },
    }
  );
}

/**
 * Sets a permanent per-(Applicant, Country) ban.
 */
export async function setCountryBanV2(
  applicantName: string,
  country: string,
  reason: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.country_ban.write?op=set_country_ban",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        country,
        reason,
      },
    }
  );
}

/**
 * Lists country bans, optionally scoped to one Applicant.
 * Defaults to active_only=1; pass active_only=0 for full audit history.
 */
export async function listCountryBansV2(
  applicantName?: string,
  activeOnly: number = 1
): Promise<V2CountryBanRecord[]> {
  const result = await requestV2<V2CountryBanRecord[] | { bans?: V2CountryBanRecord[] }>(
    "/api/method/agency_tracking.api.country_ban.read?op=list_country_bans",
    {
      method: "POST",
      body: {
        ...(applicantName ? { applicant_name: applicantName } : {}),
        active_only: activeOnly,
      },
    }
  );

  if (Array.isArray(result)) return result;
  if (result && Array.isArray((result as any).bans)) return (result as any).bans;
  return [];
}

/**
 * Lifts a country ban (Manager / Admin only).
 * Backend returns {"lifted": ban_name, "status": "success" | "already_lifted" | "not_found"}.
 */
export async function removeCountryBanV2(
  banName: string,
  liftReason?: string
): Promise<{ lifted?: string; status?: string; message?: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.country_ban.write?op=remove_country_ban",
    {
      method: "POST",
      body: {
        ban_name: banName,
        ...(liftReason ? { lift_reason: liftReason } : {}),
      },
    }
  );
}

export interface V2CountryBanRequestItem {
  name: string;
  applicant: string;
  applicant_name?: string;
  full_name?: string;
  request_type: "Override" | "Lift";
  reason: string;
  action?: "Register" | "Generate CV" | "Restart" | "Change Destination";
  country?: string;
  status: "Pending" | "Approved" | "Rejected" | "Used";
  requested_by?: string;
  decided_by?: string;
  decided_on?: string;
  note?: string;
  creation?: string;
  [key: string]: any;
}

/**
 * Submits an exception request for a country ban (Registrars or non-managers).
 */
export async function requestCountryBanExceptionV2(
  applicantName: string,
  requestType: "Override" | "Lift",
  reason: string,
  action?: "Register" | "Generate CV" | "Restart" | "Change Destination",
  country?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.country_ban.write?op=request_country_ban_exception",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        request_type: requestType,
        reason,
        ...(action ? { action } : {}),
        ...(country ? { country } : {}),
      },
    }
  );
}

/**
 * Lists country ban exception requests (Managers see all, others see their own).
 */
export async function listCountryBanRequestsV2(
  status?: string,
  applicantName?: string
): Promise<V2CountryBanRequestItem[]> {
  const body: Record<string, any> = {};
  if (status) body.status = status;
  if (applicantName) body.applicant_name = applicantName;

  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.country_ban.read?op=list_country_ban_requests",
    {
      method: "POST",
      body,
    }
  );

  const payload = result?.message ?? result;
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.requests)) return payload.requests;
  return [];
}

/**
 * Decides a country ban exception request (Approve / Reject) with optional note (Manager / Admin).
 */
export async function decideCountryBanRequestV2(
  requestName: string,
  decision: "Approve" | "Reject",
  note?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.country_ban.write?op=decide_country_ban_request",
    {
      method: "POST",
      body: {
        request_name: requestName,
        decision,
        ...(note ? { note } : {}),
      },
    }
  );
}

/**
 * Undoes a lifted country ban, making the ban active again.
 * Authoritative Backend Endpoint: applicant_api.undo_country_ban_lift (New 2026-10-12)
 * Roles: Manager, Admin
 */
export async function undoCountryBanLiftV2(
  banName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.country_ban.write?op=undo_country_ban_lift",
    {
      method: "POST",
      body: {
        ban_name: banName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Undoes a country ban request decision (Approved / Rejected).
 * Authoritative Backend Endpoint: applicant_api.undo_country_ban_decision (New 2026-10-12)
 * Roles: Manager, Admin
 */
export async function undoCountryBanDecisionV2(
  requestName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.country_ban.write?op=undo_country_ban_decision",
    {
      method: "POST",
      body: {
        request_name: requestName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}


export interface UniquenessCheckResult {
  isConflict: boolean;
  conflictingApplicant?: {
    name: string;
    full_name?: string;
    first_name?: string;
    last_name?: string;
    passport_number?: string;
    national_id?: string;
    labor_id?: string;
  };
  message?: string;
}

// In-memory cache for live uniqueness checks (prevents redundant API calls)
const uniquenessCheckCache = new Map<string, { result: UniquenessCheckResult; timestamp: number }>();
const UNIQUENESS_CACHE_TTL_MS = 60000; // 60 seconds

/**
 * Checks in real-time whether a unique identifier (National ID / Fayda, Passport, or Labour ID)
 * is already registered to another applicant on the backend.
 */
export async function checkApplicantUniquenessV2(
  field: "passport_number" | "national_id" | "labour_id" | "labor_id",
  value: string,
  excludeApplicantName?: string
): Promise<UniquenessCheckResult> {
  const cleanVal = (value || "").trim();
  // Don't query backend for empty or partial short inputs (less than 4 characters)
  if (!cleanVal || cleanVal.length < 4) {
    return { isConflict: false };
  }

  const filterKey = field === "labour_id" ? "labor_id" : field;
  const cacheKey = `${filterKey}:${cleanVal.toLowerCase()}:${(excludeApplicantName || "").toLowerCase()}`;

  const cached = uniquenessCheckCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < UNIQUENESS_CACHE_TTL_MS) {
    return cached.result;
  }

  try {
    const matches = await listApplicantsV2(
      { [filterKey]: cleanVal },
      10
    );
    const rows = Array.isArray(matches) ? matches : (matches as any)?.data || [];
    const clash = rows.find((a: V2ApplicantDetails) => {
      const fieldVal = String((a as any)[filterKey] || (a as any)[field] || "").trim();
      if (!fieldVal || fieldVal.toLowerCase() !== cleanVal.toLowerCase()) return false;
      if (
        excludeApplicantName &&
        a.name?.toLowerCase().trim() === excludeApplicantName.toLowerCase().trim()
      ) {
        return false;
      }
      return true;
    });

    if (clash) {
      const ownerName =
        clash.full_name ||
        [clash.first_name, clash.last_name].filter(Boolean).join(" ") ||
        clash.name;
      const label =
        field === "passport_number"
          ? "Passport number"
          : field === "national_id"
          ? "National ID (Fayda)"
          : "Ministry Labour ID";

      const conflictResult: UniquenessCheckResult = {
        isConflict: true,
        conflictingApplicant: clash,
        message: `This ${label} is already used by ${ownerName} (${clash.name}). Please check the number or view their record.`,
      };
      uniquenessCheckCache.set(cacheKey, { result: conflictResult, timestamp: Date.now() });
      return conflictResult;
    }
  } catch (err) {
    console.warn("[V2 Applicant API] checkApplicantUniquenessV2 error:", err);
  }

  const freeResult: UniquenessCheckResult = { isConflict: false };
  uniquenessCheckCache.set(cacheKey, { result: freeResult, timestamp: Date.now() });
  return freeResult;
}

/**
 * Direct video upload protocol (Go /v1 contract):
 * 1. startVideoUploadV2(applicantName, filename, sizeBytes) -> POST /v1/applicants/{name}/video/start -> { upload_url, headers, file_id, method? }
 * 2. uploadVideoFileDirectly(upload_url, headers, file, onProgress, method) -> direct binary PUT to storage URL (bypasses 4.5MB proxy limit)
 * 3. finishVideoUploadV2(applicantName, fileId) -> POST /v1/applicants/{name}/video/finish -> attaches experience_video on backend
 * 4. getApplicantMediaUrlV2(applicantName, "experience_video") -> GET /v1/applicants/{name}/media/experience_video/url -> temporary signed URL
 */
export async function startVideoUploadV2(
  applicantName?: string | null,
  filename?: string,
  sizeBytes?: number
): Promise<{
  upload_url: string;
  method?: string;
  headers?: Record<string, string>;
  key: string;
  file_id: string;
  [key: string]: any;
}> {
  const trimmedName = typeof applicantName === "string" ? applicantName.trim() : "";
  if (!trimmedName && !isV1Unavailable()) {
    throw new ApiV2Error(
      "An existing applicant record ID is required to start video upload on /v1/applicants/{name}/video/start.",
      400,
      "ValidationError"
    );
  }
  const body: Record<string, any> = {
    filename,
    size: sizeBytes,
  };
  if (trimmedName) {
    body.applicant_name = trimmedName;
  }
  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.applicant.write?op=start_video_upload",
    {
      method: "POST",
      body,
    }
  );
  const payload = res?.message || res || {};
  const resolvedId = String(payload.file_id || payload.key || payload.id || "").trim();
  const uploadUrl = String(payload.upload_url || payload.url || "").trim();
  return {
    ...payload,
    upload_url: uploadUrl,
    key: resolvedId,
    file_id: resolvedId,
  };
}

export async function finishVideoUploadV2(
  applicantName?: string | null,
  fileIdOrKey?: string
): Promise<any> {
  const trimmedName = typeof applicantName === "string" ? applicantName.trim() : "";
  if (!trimmedName && !isV1Unavailable()) {
    throw new ApiV2Error(
      "An existing applicant record ID is required to finalize video upload on /v1/applicants/{name}/video/finish.",
      400,
      "ValidationError"
    );
  }
  const body: Record<string, any> = {};
  if (fileIdOrKey) {
    body.file_id = cleanFileId(fileIdOrKey) || fileIdOrKey;
  }
  if (trimmedName) {
    body.applicant_name = trimmedName;
  }
  const res = await requestV2<any>(
    "/api/method/agency_tracking.api.applicant.write?op=finish_video_upload",
    {
      method: "POST",
      body,
    }
  );
  return res?.message || res;
}

export async function getApplicantMediaUrlV2(
  applicantName: string,
  kind: string = "experience_video"
): Promise<{ url: string; expires_in?: number; [key: string]: any }> {
  if (!applicantName || !applicantName.trim()) {
    return { url: "" };
  }

  try {
    const res = await requestV2<any>(
      "/api/method/agency_tracking.api.applicant.read?op=get_applicant_media_url",
      {
        method: "POST",
        body: {
          applicant_name: applicantName.trim(),
          kind,
        },
      }
    );
    const payload = res?.message || res;
    if (payload?.url) {
      return payload;
    }
    return { url: "" };
  } catch (err: any) {
    const msg = String(err?.message || err || "").toLowerCase();
    // "No file on record" indicates this candidate has no video attached - this is normal, not an error to spam
    if (!msg.includes("no file on record") && !msg.includes("not found")) {
      console.warn("[getApplicantMediaUrlV2] Could not resolve media URL:", err?.message || err);
    }
    return { url: "" };
  }
}

export async function uploadVideoFileDirectly(
  uploadUrl: string,
  headers: Record<string, string> = {},
  file: File,
  onProgress?: (percent: number) => void,
  method: string = "PUT"
): Promise<void> {
  if (!uploadUrl || !uploadUrl.trim()) {
    throw new ApiV2Error("Storage upload URL was not returned by start_video_upload.", 502);
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open((method || "PUT").toUpperCase(), uploadUrl, true);

    if (headers) {
      const forbiddenHeaders = new Set(["host", "content-length", "connection", "origin"]);
      Object.entries(headers).forEach(([k, v]) => {
        if (!forbiddenHeaders.has(k.toLowerCase()) && v !== undefined && v !== null) {
          xhr.setRequestHeader(k, String(v));
        }
      });
    }

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const pct = Math.round((e.loaded / e.total) * 100);
          onProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        const snippet = String(xhr.responseText || "").replace(/\s+/g, " ").trim().slice(0, 160);
        reject(
          new Error(
            `Direct storage upload failed with status ${xhr.status}${xhr.statusText ? `: ${xhr.statusText}` : ""}${
              snippet ? ` (${snippet})` : ""
            }`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error("Network error during direct video storage upload."));
    };

    xhr.send(file);
  });
}

/**
 * Executes the full dedicated video upload workflow for an existing Applicant record:
 * start_video_upload -> direct PUT to presigned upload_url -> finish_video_upload.
 * Never falls back to generic document /v1/uploads or multipart /v1/files.
 */
export async function uploadApplicantVideoV2(
  applicantName: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ fileId: string; finishRes: any; uploadMeta: any }> {
  const uploadMeta = await startVideoUploadV2(applicantName, file.name, file.size);
  if (!uploadMeta?.upload_url) {
    throw new ApiV2Error(
      "Video upload start succeeded, but the server did not return a storage upload URL.",
      502
    );
  }
  const initialFileId = cleanFileId(uploadMeta.file_id || uploadMeta.key || uploadMeta.id);
  if (!initialFileId) {
    throw new ApiV2Error(
      "Video upload start succeeded, but the server did not return a file identifier.",
      502
    );
  }

  await uploadVideoFileDirectly(
    uploadMeta.upload_url,
    uploadMeta.headers || {},
    file,
    onProgress,
    uploadMeta.method || "PUT"
  );

  const finishRes = await finishVideoUploadV2(applicantName, initialFileId);
  const candidateExp = typeof finishRes?.experience_video === "string" ? finishRes.experience_video.trim() : "";
  const candidateNonUrlExp =
    candidateExp && !/^https?:\/\//i.test(candidateExp) && !candidateExp.startsWith("blob:")
      ? cleanFileId(candidateExp)
      : "";
  const resolvedId = cleanFileId(
    finishRes?.file_id || finishRes?.id || finishRes?.message?.file_id || finishRes?.message?.id || candidateNonUrlExp || initialFileId
  );

  return {
    fileId: resolvedId || initialFileId,
    finishRes,
    uploadMeta,
  };
}

