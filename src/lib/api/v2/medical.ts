import { differenceInCalendarDays, isValid, parseISO, startOfDay } from "date-fns";
import { requestV2 } from "./client";

/**
 * Parses a date string (including date-only "YYYY-MM-DD" strings) into the start
 * of that local calendar day so date-only values never suffer UTC-midnight
 * off-by-one expiration errors.
 */
export function parseLocalCalendarDay(dateStr?: string | null): Date | null {
  if (!dateStr || typeof dateStr !== "string") return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  const datePrefix = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (datePrefix) {
    const year = Number(datePrefix[1]);
    const monthIndex = Number(datePrefix[2]) - 1;
    const day = Number(datePrefix[3]);
    const localDate = new Date(year, monthIndex, day);
    if (
      localDate.getFullYear() === year &&
      localDate.getMonth() === monthIndex &&
      localDate.getDate() === day
    ) {
      return startOfDay(localDate);
    }
    return null;
  }

  const parsed = parseISO(trimmed);
  return isValid(parsed) ? startOfDay(parsed) : null;
}

/**
 * Returns integer calendar days remaining until `dateStr` (0 = expires today,
 * positive = future, negative = expired, null = missing/invalid).
 */
export function getCalendarDaysRemaining(
  dateStr?: string | null,
  referenceDate: Date = new Date()
): number | null {
  const target = parseLocalCalendarDay(dateStr);
  if (!target) return null;
  return differenceInCalendarDays(target, startOfDay(referenceDate));
}

/**
 * Returns non-negative integer calendar days elapsed since `dateStr`.
 * Returns `null` when missing, invalid, or in the future (never NaN or negative).
 */
export function calculateElapsedCalendarDays(
  dateStr?: string | null,
  referenceDate: Date = new Date()
): number | null {
  const start = parseLocalCalendarDay(dateStr);
  if (!start) return null;
  const elapsed = differenceInCalendarDays(startOfDay(referenceDate), start);
  if (!Number.isFinite(elapsed) || Number.isNaN(elapsed) || elapsed < 0) {
    return null;
  }
  return elapsed;
}

/**
 * Formats elapsed days safely (`"0 days"`, `"1 day"`, `"6 days"`, or `"—"`).
 */
export function formatElapsedDuration(days: number | null | undefined): string {
  if (typeof days !== "number" || !Number.isFinite(days) || Number.isNaN(days) || days < 0) {
    return "—";
  }
  return days === 1 ? "1 day" : `${days} days`;
}

/**
 * True when `dateStr` represents today or a future calendar date.
 */
export function isTodayOrFuture(
  dateStr?: string | null,
  referenceDate: Date = new Date()
): boolean {
  const days = getCalendarDaysRemaining(dateStr, referenceDate);
  return days !== null && days >= 0;
}

/**
 * Formats a Date as local YYYY-MM-DD without UTC day-shift.
 */
export function formatLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export interface V2MedicalCurrent {
  stage?: "Registration" | "Selection" | "Pre-departure" | string;
  status?: "Pending" | "FIT" | "UNFIT" | string | null;
  exam_date?: string | null;
  expiry_date?: string | null;
  expired?: boolean;
}

export interface V2MedicalStageRecord {
  status?: "Pending" | "FIT" | "UNFIT" | string | null;
  exam_date?: string | null;
  expiry_date?: string | null;
  expired?: boolean;
  medical_center?: string | null;
  notes?: string | null;
  [key: string]: any;
}

export interface V2MedicalStatusResponse {
  current?: V2MedicalCurrent;
  registration?: V2MedicalStageRecord | null;
  selection?: V2MedicalStageRecord | null;
  predeparture?: V2MedicalStageRecord | null;
  [key: string]: any;
}

export interface EffectiveMedicalResult {
  /** Effective display status: "FIT" | "UNFIT" | "Pending" | "FIT (expired)" | "" */
  status: "FIT" | "UNFIT" | "Pending" | "FIT (expired)" | "";
  /** Base status without expiration qualifier: "FIT" | "UNFIT" | "Pending" | "" */
  rawStatus: "FIT" | "UNFIT" | "Pending" | "";
  /** The stage that produced the effective result: "Registration" | "Selection" | "Pre-departure" | undefined */
  stage?: "Registration" | "Selection" | "Pre-departure" | string;
  /** Whether the FIT result is past its expiration date */
  isExpired: boolean;
  /** Examination/issue date of the effective medical stage */
  examDate?: string | null;
  /** Expiration date of the effective medical stage */
  expiryDate?: string | null;
  /** Days remaining until expiration (positive if active, negative if expired, null if no expiry) */
  daysRemaining?: number | null;
}

/**
 * Resolves the authoritative effective medical status according to the documented backend rules:
 * 1. The most recent medical stage with a FIT or UNFIT result determines the current medical result.
 * 2. Medical stages that are Pending or empty are skipped when looking for a completed result.
 * 3. If no medical stage has a completed result, the registration medical status is used.
 * 4. A FIT result that is past its expiry date remains FIT, but the UI must display "FIT (expired)".
 * 5. Distinguishes genuine Pending from missing/unloaded data.
 */
function pickAuthoritativeMedicalCurrent(
  applicant: any,
  placement?: any
): V2MedicalCurrent | null {
  const appMed = applicant?.medical_current;
  const plcMed = placement?.medical_current;
  const isCompleted = (m: any) => {
    const s = String(m?.status || "").toUpperCase().trim();
    return s === "FIT" || s === "UNFIT";
  };
  if (plcMed && isCompleted(plcMed)) return plcMed;
  if (appMed && isCompleted(appMed)) return appMed;
  return plcMed || appMed || null;
}

export function resolveEffectiveMedical(
  applicant: any,
  placement?: any
): EffectiveMedicalResult {
  if (!applicant && !placement) {
    return {
      status: "",
      rawStatus: "",
      isExpired: false,
      examDate: null,
      expiryDate: null,
      daysRemaining: null,
    };
  }

  // 1. Authoritative 0.-22: medical_current provided directly by backend
  const medCurrent = pickAuthoritativeMedicalCurrent(applicant, placement);
  if (medCurrent && medCurrent.status) {
    const raw = String(medCurrent.status).toUpperCase().trim();
    const stage = medCurrent.stage || "Registration";
    const examDate = medCurrent.exam_date || null;
    const expiryDate = medCurrent.expiry_date || null;
    const days = getCalendarDaysRemaining(expiryDate);
    const isExpired =
      raw === "FIT"
        ? expiryDate
          ? days !== null
            ? days < 0
            : Boolean(medCurrent.expired)
          : Boolean(medCurrent.expired)
        : false;
    if (raw === "FIT") {
      return {
        status: isExpired ? "FIT (expired)" : "FIT",
        rawStatus: "FIT",
        stage,
        isExpired,
        examDate,
        expiryDate,
        daysRemaining: days,
      };
    }
    if (raw === "UNFIT") {
      return {
        status: "UNFIT",
        rawStatus: "UNFIT",
        stage,
        isExpired: false,
        examDate,
        expiryDate,
        daysRemaining: days,
      };
    }
    // Per Rule 2: Pending stages never mask an earlier completed FIT/UNFIT result
  }

  // 2. Multi-stage hierarchical calculation per documented rules:
  // Stage 3: Pre-departure (Medical 2 on placement)
  const med2Raw = String(placement?.medical_2_status || applicant?.medical_2_status || "").toUpperCase().trim();
  if (med2Raw === "FIT" || med2Raw === "UNFIT") {
    const examDate =
      placement?.medical_2_examination_date ||
      placement?.medical_2_date ||
      applicant?.medical_2_examination_date ||
      null;
    return {
      status: med2Raw as "FIT" | "UNFIT",
      rawStatus: med2Raw as "FIT" | "UNFIT",
      stage: "Pre-departure",
      isExpired: false,
      examDate,
      expiryDate: null,
      daysRemaining: null,
    };
  }

  // Stage 2: Selection (Medical 1 on placement)
  const medSelRaw = String(
    placement?.medical_selected_status || applicant?.medical_selected_status || ""
  ).toUpperCase().trim();
  if (medSelRaw === "FIT" || medSelRaw === "UNFIT") {
    const examDate =
      placement?.medical_selected_examination_date ||
      placement?.medical_selected_date ||
      applicant?.medical_selected_examination_date ||
      null;
    const expiryDate =
      placement?.medical_selected_expiry_date ||
      applicant?.medical_selected_expiry_date ||
      null;
    const days = getCalendarDaysRemaining(expiryDate);
    const isExpired = Boolean(medSelRaw === "FIT" && days !== null && days < 0);
    return {
      status: isExpired ? "FIT (expired)" : (medSelRaw as "FIT" | "UNFIT"),
      rawStatus: medSelRaw as "FIT" | "UNFIT",
      stage: "Selection",
      isExpired,
      examDate,
      expiryDate,
      daysRemaining: days,
    };
  }

  // Stage 1: Registration
  const medRegRaw = String(applicant?.medical_status || "").toUpperCase().trim();
  if (medRegRaw === "FIT" || medRegRaw === "UNFIT") {
    const examDate = applicant?.exam_date || applicant?.medical_issue_date || null;
    const expiryDate = applicant?.medical_expiry_date || null;
    const days = getCalendarDaysRemaining(expiryDate);
    const isExpired = Boolean(medRegRaw === "FIT" && days !== null && days < 0);
    return {
      status: isExpired ? "FIT (expired)" : (medRegRaw as "FIT" | "UNFIT"),
      rawStatus: medRegRaw as "FIT" | "UNFIT",
      stage: "Registration",
      isExpired,
      examDate,
      expiryDate,
      daysRemaining: days,
    };
  }

  // If medCurrent explicitly reported Pending and no completed stage existed
  if (medCurrent && medCurrent.status) {
    const raw = String(medCurrent.status).toUpperCase().trim();
    if (raw === "PENDING" || raw === "IN PROGRESS") {
      const expiryDate = medCurrent.expiry_date || null;
      return {
        status: "Pending",
        rawStatus: "Pending",
        stage: medCurrent.stage || "Registration",
        isExpired: false,
        examDate: medCurrent.exam_date || null,
        expiryDate,
        daysRemaining: getCalendarDaysRemaining(expiryDate),
      };
    }
  }

  // Rule 3: If no medical stage has a completed result, registration medical status is used.
  if (medRegRaw === "PENDING" || medRegRaw === "IN PROGRESS") {
    const examDate = applicant?.exam_date || applicant?.medical_issue_date || null;
    const expiryDate = applicant?.medical_expiry_date || null;
    return {
      status: "Pending",
      rawStatus: "Pending",
      stage: "Registration",
      isExpired: false,
      examDate,
      expiryDate,
      daysRemaining: null,
    };
  }

  // If Selection or Pre-departure is explicitly "Pending" while registration was empty
  if (medSelRaw === "PENDING" || medSelRaw === "IN PROGRESS") {
    return {
      status: "Pending",
      rawStatus: "Pending",
      stage: "Selection",
      isExpired: false,
      examDate: placement?.medical_selected_examination_date || null,
      expiryDate: placement?.medical_selected_expiry_date || null,
      daysRemaining: null,
    };
  }

  // If no medical record at all, do not fabricate "Pending"
  return {
    status: "",
    rawStatus: "",
    isExpired: false,
    examDate: null,
    expiryDate: null,
    daysRemaining: null,
  };
}

export type SelectedMedicalReasonCode =
  | "selection_fit"
  | "covered_by_registration_fit"
  | "selection_unfit"
  | "selection_expired"
  | "registration_unfit"
  | "registration_expired"
  | "registration_missing_expiry"
  | "registration_not_fit"
  | "registration_missing";

export interface SelectedMedicalEligibilityResult {
  /** True when Selected -> Processing medical gate is satisfied (via Selected FIT or valid Registration FIT). */
  isEligible: boolean;
  /** True specifically when an unexpired Registration FIT (with today-or-future medical_expiry_date) covers Selection. */
  coveredByRegistrationMedical: boolean;
  /** True when a new Selected-stage medical examination is required before advancing to Processing. */
  requiresSelectedMedical: boolean;
  /** Authoritative source of the medical decision. */
  source: "selection" | "registration" | "none";
  status: "FIT" | "UNFIT" | "Pending" | "FIT (expired)" | "";
  isExpired: boolean;
  examDate?: string | null;
  expiryDate?: string | null;
  daysRemaining: number | null;
  reasonCode: SelectedMedicalReasonCode;
  summaryTitle: string;
  summaryDetail: string;
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

/**
 * Evaluates Selected -> Processing medical eligibility per the documented rule:
 * "A registration FIT that hasn't expired (`medical_expiry_date` today or later) also counts
 * for the after-selection medical. Selected -> Processing passes without a new exam, and
 * `record_selected_medical_result` is only needed when the registration medical is missing,
 * not FIT, has no expiry date, or has expired."
 */
export function resolveSelectedMedicalEligibility(
  applicant: any,
  placement?: any,
  referenceDate: Date = new Date()
): SelectedMedicalEligibilityResult {
  const medCurrent = pickAuthoritativeMedicalCurrent(applicant, placement);
  const medCurrentStage = String(medCurrent?.stage || "").trim().toLowerCase();
  const medCurrentStatus = String(medCurrent?.status || "").toUpperCase().trim();
  const medCurrentExpired = Boolean(medCurrent?.expired);

  const selectedRaw = String(
    firstNonEmptyString(
      placement?.medical_selected_status,
      applicant?.medical_selected_status,
      medCurrentStage === "selection" ? medCurrentStatus : null
    ) || ""
  )
    .toUpperCase()
    .trim();
  const selectedExamDate = firstNonEmptyString(
    placement?.medical_selected_examination_date,
    placement?.medical_selected_date,
    applicant?.medical_selected_examination_date,
    medCurrentStage === "selection" ? medCurrent?.exam_date : null
  );
  const selectedExpiry = firstNonEmptyString(
    placement?.medical_selected_expiry_date,
    applicant?.medical_selected_expiry_date,
    medCurrentStage === "selection" ? medCurrent?.expiry_date : null
  );

  const regRaw = String(
    firstNonEmptyString(
      applicant?.medical_status,
      medCurrentStage === "registration" ? medCurrentStatus : null
    ) || ""
  )
    .toUpperCase()
    .trim();
  const regExamDate = firstNonEmptyString(
    applicant?.medical_issue_date,
    applicant?.exam_date,
    medCurrentStage === "registration" ? medCurrent?.exam_date : null
  );
  const regExpiry = firstNonEmptyString(
    applicant?.medical_expiry_date,
    medCurrentStage === "registration" ? medCurrent?.expiry_date : null
  );

  // 1. UNFIT at any stage holds/blocks Processing
  if (medCurrentStage === "pre-departure" && medCurrentStatus === "UNFIT") {
    return {
      isEligible: false,
      coveredByRegistrationMedical: false,
      requiresSelectedMedical: true,
      source: "selection",
      status: "UNFIT",
      isExpired: false,
      examDate: medCurrent?.exam_date || placement?.medical_2_examination_date || null,
      expiryDate: null,
      daysRemaining: null,
      reasonCode: "selection_unfit",
      summaryTitle: "Pre-departure medical UNFIT",
      summaryDetail: "Pre-departure medical result is UNFIT. Candidate cannot depart.",
    };
  }

  if (selectedRaw === "UNFIT") {
    return {
      isEligible: false,
      coveredByRegistrationMedical: false,
      requiresSelectedMedical: true,
      source: "selection",
      status: "UNFIT",
      isExpired: false,
      examDate: selectedExamDate,
      expiryDate: selectedExpiry,
      daysRemaining: getCalendarDaysRemaining(selectedExpiry, referenceDate),
      reasonCode: "selection_unfit",
      summaryTitle: "Selected-stage medical UNFIT",
      summaryDetail: "Selected-stage medical result is UNFIT. Candidate cannot proceed to Processing.",
    };
  }

  if (regRaw === "UNFIT") {
    return {
      isEligible: false,
      coveredByRegistrationMedical: false,
      requiresSelectedMedical: true,
      source: "registration",
      status: "UNFIT",
      isExpired: false,
      examDate: regExamDate,
      expiryDate: regExpiry,
      daysRemaining: getCalendarDaysRemaining(regExpiry, referenceDate),
      reasonCode: "registration_unfit",
      summaryTitle: "Registration medical UNFIT",
      summaryDetail: "Registration medical result is UNFIT. Candidate cannot proceed to Processing.",
    };
  }

  // 2. Explicit Selected-stage FIT recorded on Placement
  if (selectedRaw === "FIT") {
    const selectedDays = getCalendarDaysRemaining(selectedExpiry, referenceDate);
    const selectedExpired = Boolean(
      (medCurrentStage === "selection" && medCurrentExpired) ||
        (selectedExpiry && selectedDays !== null && selectedDays < 0)
    );
    if (selectedExpired) {
      return {
        isEligible: false,
        coveredByRegistrationMedical: false,
        requiresSelectedMedical: true,
        source: "selection",
        status: "FIT (expired)",
        isExpired: true,
        examDate: selectedExamDate,
        expiryDate: selectedExpiry,
        daysRemaining: selectedDays,
        reasonCode: "selection_expired",
        summaryTitle: "Selected-stage medical expired",
        summaryDetail: `Selected-stage medical FIT expired on ${selectedExpiry}. Record a new Selected-stage medical examination before proceeding.`,
      };
    }

    return {
      isEligible: true,
      coveredByRegistrationMedical: false,
      requiresSelectedMedical: false,
      source: "selection",
      status: "FIT",
      isExpired: false,
      examDate: selectedExamDate,
      expiryDate: selectedExpiry,
      daysRemaining: selectedDays,
      reasonCode: "selection_fit",
      summaryTitle: "Selected-stage medical FIT",
      summaryDetail: selectedExpiry ? `FIT — Expires ${selectedExpiry}` : "FIT — Cleared at Selected stage",
    };
  }

  // 3. Valid Registration FIT with today-or-future medical_expiry_date
  if (regRaw === "FIT") {
    const regDays = getCalendarDaysRemaining(regExpiry, referenceDate);
    const markedExpiredByCurrent = medCurrentStage === "registration" && medCurrentStatus === "FIT" && medCurrentExpired;
    if (!markedExpiredByCurrent && regExpiry && regDays !== null && regDays >= 0) {
      return {
        isEligible: true,
        coveredByRegistrationMedical: true,
        requiresSelectedMedical: false,
        source: "registration",
        status: "FIT",
        isExpired: false,
        examDate: regExamDate,
        expiryDate: regExpiry,
        daysRemaining: regDays,
        reasonCode: "covered_by_registration_fit",
        summaryTitle: "Covered by registration medical",
        summaryDetail: `FIT — Expires ${regExpiry}`,
      };
    }

    if (!markedExpiredByCurrent && (!regExpiry || regDays === null)) {
      return {
        isEligible: false,
        coveredByRegistrationMedical: false,
        requiresSelectedMedical: true,
        source: "registration",
        status: "FIT",
        isExpired: false,
        examDate: regExamDate,
        expiryDate: null,
        daysRemaining: null,
        reasonCode: "registration_missing_expiry",
        summaryTitle: "Registration medical expiry date missing",
        summaryDetail:
          "Registration medical is marked FIT, but medical_expiry_date is missing. Another Selected-stage medical examination is required before advancing to Processing.",
      };
    }

    return {
      isEligible: false,
      coveredByRegistrationMedical: false,
      requiresSelectedMedical: true,
      source: "registration",
      status: "FIT (expired)",
      isExpired: true,
      examDate: regExamDate,
      expiryDate: regExpiry,
      daysRemaining: regDays,
      reasonCode: "registration_expired",
      summaryTitle: "Registration medical expired",
      summaryDetail: `Registration medical FIT expired on ${regExpiry}. Another Selected-stage medical examination is required before advancing to Processing.`,
    };
  }

  if (regRaw === "PENDING" || regRaw === "IN PROGRESS") {
    return {
      isEligible: false,
      coveredByRegistrationMedical: false,
      requiresSelectedMedical: true,
      source: "registration",
      status: "Pending",
      isExpired: false,
      examDate: regExamDate,
      expiryDate: regExpiry,
      daysRemaining: getCalendarDaysRemaining(regExpiry, referenceDate),
      reasonCode: "registration_not_fit",
      summaryTitle: "Selected-stage medical required",
      summaryDetail:
        "Registration medical is Pending (not FIT). Record a FIT Selected-stage medical examination before advancing to Processing.",
    };
  }

  return {
    isEligible: false,
    coveredByRegistrationMedical: false,
    requiresSelectedMedical: true,
    source: "none",
    status: "",
    isExpired: false,
    examDate: null,
    expiryDate: null,
    daysRemaining: null,
    reasonCode: "registration_missing",
    summaryTitle: "Selected-stage medical required",
    summaryDetail:
      "No valid FIT registration medical is on file. Record a FIT Selected-stage medical examination before advancing to Processing.",
  };
}

/**
 * Retrieves the authoritative 3-stage medical status (Registration, Selection, Pre-departure)
 * along with the current authoritative `medical_current` for an applicant or placement.
 * Backend RPC: POST /api/method/agency_tracking.api.applicant.read?op=get_medical_status
 */
export async function getMedicalStatusV2(params: {
  applicant_name?: string;
  placement_name?: string;
}): Promise<V2MedicalStatusResponse> {
  return requestV2<V2MedicalStatusResponse>(
    "/api/method/agency_tracking.api.applicant.read?op=get_medical_status",
    {
      method: "POST",
      body: params,
    }
  );
}

