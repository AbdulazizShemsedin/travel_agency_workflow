import { ApiV2Error } from "@/lib/api/v2/client";
import { listApplicantsV2, type V2ApplicantDetails } from "@/lib/api/v2/applicants";
import { getPlacementV2, listPlacementsV2, type V2PlacementRecord } from "@/lib/api/v2/placements";
import { listLmisChecksV2, type V2LmisCheckRow } from "@/lib/api/v2/lmisImport";
import {
  calculateElapsedCalendarDays,
  formatLocalIsoDate,
  getCalendarDaysRemaining,
  parseLocalCalendarDay,
} from "@/lib/api/v2/medical";

export type DashboardAvailability = "ready" | "unavailable" | "error";

export interface DepartureUpcomingItem {
  applicantId: string;
  applicantName: string;
  placementName: string;
  flightDate: string;
  daysLeft: number;
  daysLeftLabel: string;
  isRescheduled: boolean;
  departureStatus: "Departed" | "Not departed";
  ticketNumber?: string;
}

export interface DepartureTodayItem {
  applicantId: string;
  applicantName: string;
  placementName: string;
  flightDate: string;
  isRescheduled: boolean;
  departureStatus: "Departed" | "Not departed";
}

export interface DepartureMissedItem {
  applicantId: string;
  applicantName: string;
  placementName: string;
  flightDate: string;
  daysAgo: number;
  missedSinceLabel: string;
  missedFullDate: string;
  ticketNumber?: string;
  isRescheduled: boolean;
  placementStatus: string;
}

export interface DepartureDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  soonToFly: DepartureUpcomingItem[];
  todayFlights: DepartureTodayItem[];
  missed: DepartureMissedItem[];
}

export type ExpiryUrgency = "expired" | "expiring_soon" | "pending";

export interface ExpiryDashboardRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  expiryDate?: string | null;
  daysRemaining: number | null;
  urgency: ExpiryUrgency;
  statusLabel: string;
}

export interface ExpiryDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  passport: ExpiryDashboardRow[];
  medical: ExpiryDashboardRow[];
}

export interface MusanedRecentlyImportedRow {
  applicantId: string;
  applicantName: string;
  placementName: string;
  agencyName: string;
  employerSponsor: string | null;
  importedOn: string;
}

export interface MusanedNotImportedRow {
  applicantId: string;
  applicantName: string;
  cvGeneratedOn: string;
  daysSinceCvGenerated: number;
  stageLabel: string;
}

export interface MusanedAttentionRow {
  applicantId: string;
  applicantName: string;
  reason: string;
}

export interface MusanedDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  lastImported: {
    availability: DashboardAvailability;
    label: string;
    dateStr: string | null;
    sourceNote: string;
  };
  recentlyImported: {
    availability: DashboardAvailability;
    rows: MusanedRecentlyImportedRow[];
    sourceNote: string;
  };
  notImported: {
    availability: DashboardAvailability;
    rows: MusanedNotImportedRow[];
    unavailableReason?: string;
  };
  needsAttention: MusanedAttentionRow[];
}

export interface LmisIssuedRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  issueDate: string | null;
  clearanceStep: string;
}

export interface LmisPendingRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  lastChecked: string | null;
  clearanceStep: string;
}

export interface LmisOtherStatusRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  actualStatus: string;
  lastChecked: string | null;
  clearanceStep: string;
}

export interface LmisUncheckedRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  daysUnchecked: number | null;
  dateStarted: string | null;
  clearanceStep: string;
}

export interface LmisDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  checkedTotal: number;
  uncheckedTotal: number;
  issued: LmisIssuedRow[];
  pending: LmisPendingRow[];
  otherChecked: LmisOtherStatusRow[];
  unchecked: LmisUncheckedRow[];
}

export interface OperationsDashboardSnapshot {
  departure: DepartureDashboardData;
  expiry: ExpiryDashboardData;
  musaned: MusanedDashboardData;
  lmis: LmisDashboardData;
  generatedAt: string;
}

export function formatDdMmYyyy(dateStr?: string | null): string {
  const parsed = parseLocalCalendarDay(dateStr);
  if (!parsed) return "—";
  const dd = String(parsed.getDate()).padStart(2, "0");
  const mm = String(parsed.getMonth() + 1).padStart(2, "0");
  const yyyy = parsed.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatRelativeDaysLeft(days: number): string {
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === 2) return "After tomorrow";
  return `${days} days left`;
}

export function formatMissedSince(flightDate: string, daysAgo: number): { label: string; fullDate: string } {
  const fullDate = formatDdMmYyyy(flightDate);
  if (daysAgo <= 7) {
    return {
      label: daysAgo <= 1 ? "1 day ago" : `${daysAgo} days ago`,
      fullDate,
    };
  }
  return { label: fullDate, fullDate };
}

export function formatRelativeElapsed(daysAgo: number): string {
  if (daysAgo <= 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return `${daysAgo} days ago`;
}

function resolveApplicantDisplayName(
  applicant?: Partial<V2ApplicantDetails> | null,
  placement?: Partial<V2PlacementRecord> | null
): string {
  const direct =
    applicant?.full_name ||
    [applicant?.first_name, applicant?.middle_name, applicant?.last_name]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    placement?.applicant_name ||
    placement?.full_name ||
    applicant?.name ||
    placement?.applicant;
  return String(direct || "Unnamed Applicant").trim();
}

/**
 * Deduplicates non-cancelled placements per unique applicant (preferring active non-departed
 * or most recently modified placement).
 */
export function selectPrimaryPlacementPerApplicant(
  placements: V2PlacementRecord[]
): Map<string, V2PlacementRecord> {
  const byApplicant = new Map<string, V2PlacementRecord>();
  const priorityScore = (status?: string) => {
    const s = String(status || "").toLowerCase().trim();
    if (s === "cancelled") return 0;
    if (s === "departed") return 1;
    return 2;
  };

  for (const plc of placements) {
    if (!plc || String(plc.status || "").toLowerCase().trim() === "cancelled") continue;
    const key = String(plc.applicant || plc.name || "").trim().toLowerCase();
    if (!key) continue;

    const existing = byApplicant.get(key);
    if (!existing) {
      byApplicant.set(key, plc);
      continue;
    }

    const newScore = priorityScore(plc.status);
    const oldScore = priorityScore(existing.status);
    if (newScore > oldScore) {
      byApplicant.set(key, plc);
      continue;
    }
    if (newScore === oldScore) {
      const newMod = String(plc.modified || plc.creation || "");
      const oldMod = String(existing.modified || existing.creation || "");
      if (newMod.localeCompare(oldMod) > 0) {
        byApplicant.set(key, plc);
      }
    }
  }
  return byApplicant;
}

function findApplicantInMap(
  applicantsById: Map<string, V2ApplicantDetails>,
  lowercaseKey: string,
  rawId?: string | null
): V2ApplicantDetails | undefined {
  return (
    applicantsById.get(lowercaseKey) ||
    (rawId
      ? applicantsById.get(rawId) ||
        applicantsById.get(String(rawId).trim().toLowerCase())
      : undefined)
  );
}

export function buildDepartureDashboardData(params: {
  placements: V2PlacementRecord[];
  applicantsById: Map<string, V2ApplicantDetails>;
  referenceDate?: Date;
  availability?: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
}): DepartureDashboardData {
  const {
    placements,
    applicantsById,
    referenceDate = new Date(),
    availability = "ready",
    errorMessage,
    truncatedNote,
  } = params;

  if (availability !== "ready") {
    return {
      availability,
      errorMessage,
      soonToFly: [],
      todayFlights: [],
      missed: [],
    };
  }

  const uniqueByApplicant = selectPrimaryPlacementPerApplicant(placements);
  const soonToFly: DepartureUpcomingItem[] = [];
  const todayFlights: DepartureTodayItem[] = [];
  const missed: DepartureMissedItem[] = [];

  for (const [appKey, plc] of uniqueByApplicant.entries()) {
    const status = String(plc.status || "").trim();
    const statusLower = status.toLowerCase();
    if (statusLower === "cancelled") continue;

    const flightDate = String(plc.flight_date || "").trim().split(" ")[0];
    if (!flightDate) continue;

    const daysLeft = getCalendarDaysRemaining(flightDate, referenceDate);
    if (daysLeft === null) continue;

    const app = findApplicantInMap(applicantsById, appKey, plc.applicant);
    const applicantId = String(plc.applicant || app?.name || "").trim();
    const applicantName = resolveApplicantDisplayName(app, plc);
    const isRescheduled = Boolean(plc.is_rescheduled);
    const isDeparted = statusLower === "departed";
    const departureStatus: "Departed" | "Not departed" = isDeparted ? "Departed" : "Not departed";

    // Today filter covers everyone scheduled to depart today (Departed or Ticketed/Not departed)
    if (daysLeft === 0 && (statusLower === "ticketed" || isDeparted)) {
      todayFlights.push({
        applicantId,
        applicantName,
        placementName: plc.name,
        flightDate,
        isRescheduled,
        departureStatus,
      });
    }

    // Soon to fly: Ticketed (not yet departed) with flight between today and today + 7 days
    if (statusLower === "ticketed" && daysLeft >= 0 && daysLeft <= 7) {
      soonToFly.push({
        applicantId,
        applicantName,
        placementName: plc.name,
        flightDate,
        daysLeft,
        daysLeftLabel: formatRelativeDaysLeft(daysLeft),
        isRescheduled,
        departureStatus,
        ticketNumber: plc.ticket_number || undefined,
      });
    }

    // Missed: Ticketed (not Departed, not Cancelled) whose flight_date has strictly passed (< today)
    if (statusLower === "ticketed" && daysLeft < 0) {
      const daysAgo = Math.abs(daysLeft);
      const { label, fullDate } = formatMissedSince(flightDate, daysAgo);
      missed.push({
        applicantId,
        applicantName,
        placementName: plc.name,
        flightDate,
        daysAgo,
        missedSinceLabel: label,
        missedFullDate: fullDate,
        ticketNumber: plc.ticket_number || undefined,
        isRescheduled,
        placementStatus: status,
      });
    }
  }

  soonToFly.sort((a, b) => a.daysLeft - b.daysLeft || a.applicantName.localeCompare(b.applicantName));
  todayFlights.sort((a, b) => {
    if (a.departureStatus !== b.departureStatus) {
      return a.departureStatus === "Not departed" ? -1 : 1;
    }
    return a.applicantName.localeCompare(b.applicantName);
  });
  missed.sort((a, b) => a.daysAgo - b.daysAgo || a.applicantName.localeCompare(b.applicantName));

  return {
    availability: "ready",
    truncatedNote,
    soonToFly,
    todayFlights,
    missed,
  };
}

function classifySingleExpiry(
  expiryDate?: string | null,
  explicitPending?: boolean,
  referenceDate: Date = new Date()
): { include: boolean; urgency: ExpiryUrgency; daysRemaining: number | null; statusLabel: string } {
  const cleanDate = String(expiryDate || "").trim();
  const daysRemaining = cleanDate ? getCalendarDaysRemaining(cleanDate, referenceDate) : null;

  if (daysRemaining === null) {
    return {
      include: true,
      urgency: "pending",
      daysRemaining: null,
      statusLabel: explicitPending ? "Pending" : "Unknown / Pending",
    };
  }

  if (daysRemaining < 0) {
    const abs = Math.abs(daysRemaining);
    return {
      include: true,
      urgency: "expired",
      daysRemaining,
      statusLabel: abs === 1 ? "Expired 1 day ago" : `Expired ${abs} days ago`,
    };
  }

  if (daysRemaining <= 7) {
    const label =
      daysRemaining === 0
        ? "Expires today"
        : daysRemaining === 1
        ? "Expires tomorrow"
        : `Expires in ${daysRemaining} days`;
    return {
      include: true,
      urgency: "expiring_soon",
      daysRemaining,
      statusLabel: label,
    };
  }

  return {
    include: false,
    urgency: "pending",
    daysRemaining,
    statusLabel: `Expires in ${daysRemaining} days`,
  };
}

function sortExpiryRows(rows: ExpiryDashboardRow[]): ExpiryDashboardRow[] {
  const rank = (u: ExpiryUrgency) => (u === "expired" ? 0 : u === "expiring_soon" ? 1 : 2);
  return [...rows].sort((a, b) => {
    const ra = rank(a.urgency);
    const rb = rank(b.urgency);
    if (ra !== rb) return ra - rb;
    if (a.daysRemaining !== null && b.daysRemaining !== null && a.daysRemaining !== b.daysRemaining) {
      return a.daysRemaining - b.daysRemaining;
    }
    return a.applicantName.localeCompare(b.applicantName);
  });
}

export function buildExpiryDashboardData(params: {
  applicants: V2ApplicantDetails[];
  placementsByApplicant: Map<string, V2PlacementRecord>;
  referenceDate?: Date;
  availability?: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
}): ExpiryDashboardData {
  const {
    applicants,
    placementsByApplicant,
    referenceDate = new Date(),
    availability = "ready",
    errorMessage,
    truncatedNote,
  } = params;

  if (availability !== "ready") {
    return {
      availability,
      errorMessage,
      passport: [],
      medical: [],
    };
  }

  const seenPassport = new Set<string>();
  const seenMedical = new Set<string>();
  const passport: ExpiryDashboardRow[] = [];
  const medical: ExpiryDashboardRow[] = [];

  for (const app of applicants) {
    const appKey = String(app.name || "").trim().toLowerCase();
    if (!appKey) continue;

    const appStatus = String(app.status || app.applicant_state || "").toLowerCase().trim();
    const plc = placementsByApplicant.get(appKey);
    const plcStatus = String(plc?.status || "").toLowerCase().trim();
    if (appStatus === "cancelled" || plcStatus === "cancelled" || plcStatus === "departed") {
      continue;
    }

    const applicantName = resolveApplicantDisplayName(app, plc);

    // 1. Passport Expiry (tracked separately — NO Visa expiry here)
    if (!seenPassport.has(appKey)) {
      const pEval = classifySingleExpiry(app.passport_expiry, false, referenceDate);
      if (pEval.include) {
        seenPassport.add(appKey);
        passport.push({
          applicantId: app.name,
          applicantName,
          passportNumber: String(app.passport_number || "").trim() || "—",
          expiryDate: app.passport_expiry || null,
          daysRemaining: pEval.daysRemaining,
          urgency: pEval.urgency,
          statusLabel: pEval.statusLabel,
        });
      }
    }

    // 2. Medical Expiry (authoritative Applicant / medical_current fields)
    if (!seenMedical.has(appKey)) {
      const medExpiry =
        (app as any).medical_expiry_date ||
        app.medical_current?.expiry_date ||
        null;
      const medStatus = String(
        (app as any).medical_status || app.medical_current?.status || ""
      )
        .trim()
        .toLowerCase();
      const mEval = classifySingleExpiry(medExpiry, medStatus === "pending", referenceDate);
      if (mEval.include) {
        seenMedical.add(appKey);
        medical.push({
          applicantId: app.name,
          applicantName,
          expiryDate: medExpiry,
          daysRemaining: mEval.daysRemaining,
          urgency: mEval.urgency,
          statusLabel: mEval.statusLabel,
        });
      }
    }
  }

  return {
    availability: "ready",
    truncatedNote,
    passport: sortExpiryRows(passport),
    medical: sortExpiryRows(medical),
  };
}

export function buildMusanedDashboardData(params: {
  applicants: V2ApplicantDetails[];
  placements: V2PlacementRecord[];
  applicantsById: Map<string, V2ApplicantDetails>;
  placementsAvailability?: DashboardAvailability;
  applicantsAvailability?: DashboardAvailability;
  errorMessage?: string;
  referenceDate?: Date;
}): MusanedDashboardData {
  const {
    applicants,
    placements,
    applicantsById,
    placementsAvailability = "ready",
    applicantsAvailability = "ready",
    errorMessage,
    referenceDate = new Date(),
  } = params;

  if (placementsAvailability !== "ready" && applicantsAvailability !== "ready") {
    return {
      availability: placementsAvailability,
      errorMessage,
      lastImported: {
        availability: placementsAvailability,
        label: "Unavailable",
        dateStr: null,
        sourceNote: errorMessage || "Could not load placement import data.",
      },
      recentlyImported: {
        availability: placementsAvailability,
        rows: [],
        sourceNote: "",
      },
      notImported: {
        availability: applicantsAvailability,
        rows: [],
        unavailableReason: errorMessage,
      },
      needsAttention: [],
    };
  }

  // Only examine authoritative `musaned_imported_on` (never `modified` or `creation`)
  let latestImportDateStr: string | null = null;
  let latestElapsed: number | null = null;
  const recentRows: MusanedRecentlyImportedRow[] = [];
  const seenRecentApplicants = new Set<string>();
  const placementByAppKey = selectPrimaryPlacementPerApplicant(placements);

  for (const plc of placements) {
    if (!plc || String(plc.status || "").toLowerCase().trim() === "cancelled") continue;
    const importedOnRaw = String(plc.musaned_imported_on || "").trim();
    if (!importedOnRaw) continue;

    const elapsed = calculateElapsedCalendarDays(importedOnRaw, referenceDate);
    if (elapsed === null) continue;

    if (latestElapsed === null || elapsed < latestElapsed) {
      latestElapsed = elapsed;
      latestImportDateStr = importedOnRaw.split(" ")[0];
    }

    if (elapsed >= 0 && elapsed <= 30) {
      const appKey = String(plc.applicant || plc.name || "").trim().toLowerCase();
      if (!seenRecentApplicants.has(appKey)) {
        seenRecentApplicants.add(appKey);
        const app = findApplicantInMap(applicantsById, appKey, plc.applicant);
        const sponsor = String(plc.employer_name || app?.sponsor_name || "").trim();
        const agency = String(
          plc.contractor_name || app?.muayena_agency || app?.contractor_name || ""
        ).trim();
        recentRows.push({
          applicantId: String(plc.applicant || app?.name || ""),
          applicantName: resolveApplicantDisplayName(app, plc),
          placementName: plc.name,
          agencyName: agency || "—",
          employerSponsor: sponsor || null,
          importedOn: importedOnRaw.split(" ")[0],
        });
      }
    }
  }

  recentRows.sort((a, b) => b.importedOn.localeCompare(a.importedOn));

  const lastImportedLabel =
    latestElapsed === null ? "Never imported" : formatRelativeElapsed(latestElapsed);

  // Not imported: Muayena / Selected / Processing without Musaned doc imported and CV >= 30 calendar days old
  const hasAuthoritativeCvTimestamp = applicants.some(
    (app) => Boolean(String((app as any).cv_generated_on || (app as any).generated_on || "").trim())
  );

  const notImportedRows: MusanedNotImportedRow[] = [];
  const needsAttention: MusanedAttentionRow[] = [];

  for (const app of applicants) {
    const appKey = String(app.name || "").trim().toLowerCase();
    if (!appKey) continue;
    const plc = placementByAppKey.get(appKey);
    const appStatus = String(app.status || app.applicant_state || "").trim();
    const plcStatus = String(plc?.status || "").trim();
    const effectiveStage = plcStatus || appStatus;
    const stageLower = effectiveStage.toLowerCase();
    const trackLower = String(app.entry_track || (app as any).applicant_type || "").toLowerCase();

    if (stageLower === "cancelled" || stageLower === "departed") continue;

    // Surface actionable Musaned-origin issues under "Needs attention"
    const musanedReqStatus = String(plc?.musaned_request_status || "").toLowerCase();
    if (musanedReqStatus.includes("reject") || musanedReqStatus.includes("cancel") || musanedReqStatus.includes("fail")) {
      needsAttention.push({
        applicantId: app.name,
        applicantName: resolveApplicantDisplayName(app, plc),
        reason: `Musaned request status: ${plc?.musaned_request_status}`,
      });
    } else if (
      Boolean((app as any).from_musaned) &&
      (!(app as any).passport_scan ||
        !(app as any).place_of_issue ||
        (!(app as any).photo_passport && !(app as any).profile_photo_url && !(app as any).photo_full_body))
    ) {
      needsAttention.push({
        applicantId: app.name,
        applicantName: resolveApplicantDisplayName(app, plc),
        reason: "Imported via Musaned report — missing photo, passport scan, or issue place",
      });
    }

    const isEligiblePopulation =
      stageLower === "cv generated" ||
      trackLower === "muayena" ||
      stageLower === "selected" ||
      stageLower === "processing";
    if (!isEligiblePopulation) continue;

    const alreadyHasMusanedDoc = Boolean(
      String(plc?.musaned_imported_on || "").trim() || String(plc?.musaned_file || "").trim()
    );
    if (alreadyHasMusanedDoc) continue;

    const cvDate = String((app as any).cv_generated_on || (app as any).generated_on || "").trim();
    if (!cvDate) continue;

    const elapsedCv = calculateElapsedCalendarDays(cvDate, referenceDate);
    if (elapsedCv !== null && elapsedCv >= 30) {
      notImportedRows.push({
        applicantId: app.name,
        applicantName: resolveApplicantDisplayName(app, plc),
        cvGeneratedOn: cvDate.split(" ")[0],
        daysSinceCvGenerated: elapsedCv,
        stageLabel: effectiveStage,
      });
    }
  }

  notImportedRows.sort((a, b) => b.daysSinceCvGenerated - a.daysSinceCvGenerated);

  return {
    availability: "ready",
    lastImported: {
      availability: placementsAvailability,
      label: placementsAvailability === "ready" ? lastImportedLabel : "Unavailable",
      dateStr: latestImportDateStr,
      sourceNote:
        "Derived from Placement `musaned_imported_on`; a dedicated batch-level `list_musaned_imports` API is requested in the backend handoff.",
    },
    recentlyImported: {
      availability: placementsAvailability,
      rows: recentRows,
      sourceNote:
        "Reflects placements with an actual Musaned document/report import timestamp (`musaned_imported_on`) within 30 days, distinct from manual selection events.",
    },
    notImported:
      applicantsAvailability !== "ready"
        ? {
            availability: applicantsAvailability,
            rows: [],
            unavailableReason: errorMessage,
          }
        : !hasAuthoritativeCvTimestamp
        ? {
            availability: "unavailable",
            rows: [],
            unavailableReason:
              "Backend `list_applicants` does not yet return authoritative CV generation timestamp (`CV Record.generated_on` / `cv_generated_on`).",
          }
        : {
            availability: "ready",
            rows: notImportedRows,
          },
    needsAttention,
  };
}

export function buildLmisDashboardData(params: {
  checkRows: V2LmisCheckRow[];
  availability?: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  referenceDate?: Date;
}): LmisDashboardData {
  const {
    checkRows,
    availability = "ready",
    errorMessage,
    truncatedNote,
    referenceDate = new Date(),
  } = params;

  if (availability !== "ready") {
    return {
      availability,
      errorMessage,
      checkedTotal: 0,
      uncheckedTotal: 0,
      issued: [],
      pending: [],
      otherChecked: [],
      unchecked: [],
    };
  }

  const seenApplicants = new Set<string>();
  const issued: LmisIssuedRow[] = [];
  const pending: LmisPendingRow[] = [];
  const otherChecked: LmisOtherStatusRow[] = [];
  const unchecked: LmisUncheckedRow[] = [];

  for (const row of checkRows) {
    // Population rule (Section 9.1): applicants in Processing stage
    const plcStatus = String(row.placement_status || "").trim().toLowerCase();
    if (plcStatus !== "processing") continue;

    const uniqueKey = String(row.applicant || row.clearance_step || "").trim().toLowerCase();
    if (!uniqueKey || seenApplicants.has(uniqueKey)) continue;
    seenApplicants.add(uniqueKey);

    const applicantId = String(row.applicant || "");
    const applicantName = String(row.full_name || row.applicant || "Unnamed Applicant").trim();
    const checkStatus = String(row.lmis_check_status || "").trim().toLowerCase();
    const actualStatusRaw = String(row.lmis_status || row.step_status || "").trim();
    const actualStatusLower = actualStatusRaw.toLowerCase();

    if (checkStatus === "checked") {
      if (actualStatusLower === "issued") {
        issued.push({
          applicantId,
          applicantName,
          passportNumber: row.passport_number || undefined,
          issueDate: row.lmis_issue_date ? String(row.lmis_issue_date).split(" ")[0] : null,
          clearanceStep: row.clearance_step,
        });
      } else if (!actualStatusLower || actualStatusLower === "pending") {
        pending.push({
          applicantId,
          applicantName,
          passportNumber: row.passport_number || undefined,
          lastChecked: row.lmis_checked_on || null,
          clearanceStep: row.clearance_step,
        });
      } else {
        otherChecked.push({
          applicantId,
          applicantName,
          passportNumber: row.passport_number || undefined,
          actualStatus: actualStatusRaw,
          lastChecked: row.lmis_checked_on || null,
          clearanceStep: row.clearance_step,
        });
      }
    } else {
      const startDate = row.date_started ? String(row.date_started).split(" ")[0] : null;
      const computedElapsed = startDate
        ? calculateElapsedCalendarDays(startDate, referenceDate)
        : typeof row.days_open === "number" && Number.isFinite(row.days_open)
        ? Math.max(0, Math.trunc(row.days_open))
        : null;

      unchecked.push({
        applicantId,
        applicantName,
        passportNumber: row.passport_number || undefined,
        daysUnchecked: computedElapsed,
        dateStarted: startDate,
        clearanceStep: row.clearance_step,
      });
    }
  }

  issued.sort((a, b) => a.applicantName.localeCompare(b.applicantName));
  pending.sort((a, b) => a.applicantName.localeCompare(b.applicantName));
  otherChecked.sort((a, b) => a.applicantName.localeCompare(b.applicantName));
  unchecked.sort((a, b) => (b.daysUnchecked ?? -1) - (a.daysUnchecked ?? -1) || a.applicantName.localeCompare(b.applicantName));

  return {
    availability: "ready",
    truncatedNote,
    checkedTotal: issued.length + pending.length + otherChecked.length,
    uncheckedTotal: unchecked.length,
    issued,
    pending,
    otherChecked,
    unchecked,
  };
}

async function fetchPaginatedApplicants(maxPages = 10): Promise<{
  items: V2ApplicantDetails[];
  truncatedNote?: string;
}> {
  const pageSize = 100;
  const items: V2ApplicantDetails[] = [];
  let totalCount = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const res = await listApplicantsV2(undefined, pageSize, "modified desc", page * pageSize, 1);
    const batch = Array.isArray(res) ? res : res?.data || [];
    totalCount = Array.isArray(res) ? batch.length : Number(res?.total_count ?? batch.length);
    items.push(...batch);
    if (batch.length < pageSize || items.length >= totalCount) {
      break;
    }
  }

  const truncatedNote =
    totalCount > items.length
      ? `Showing ${items.length} of ${totalCount} applicants (backend dashboard aggregation endpoint recommended).`
      : undefined;

  return { items, truncatedNote };
}

async function fetchPaginatedPlacements(maxPages = 10): Promise<{
  items: V2PlacementRecord[];
  truncatedNote?: string;
}> {
  const pageSize = 100;
  const items: V2PlacementRecord[] = [];
  let totalCount = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const res = await listPlacementsV2(undefined, pageSize, "modified desc", page * pageSize, 1);
    const batch = Array.isArray(res) ? res : res?.data || [];
    totalCount = Array.isArray(res) ? batch.length : Number(res?.total_count ?? batch.length);
    items.push(...batch);
    if (batch.length < pageSize || items.length >= totalCount) {
      break;
    }
  }

  // Hydrate missing `musaned_imported_on` / `is_rescheduled` / `employer_name` for recent active placements if omitted
  const toHydrate = items
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => {
      const s = String(p.status || "").toLowerCase();
      if (s === "cancelled") return false;
      const missingMusaned =
        (s === "selected" || s === "processing" || Boolean(p.is_muayena)) &&
        !("musaned_imported_on" in p);
      const missingTicketMeta = s === "ticketed" && !("is_rescheduled" in p);
      return Boolean(p.name && (missingMusaned || missingTicketMeta));
    })
    .slice(0, 60);

  const chunkSize = 8;
  for (let i = 0; i < toHydrate.length; i += chunkSize) {
    await Promise.all(
      toHydrate.slice(i, i + chunkSize).map(async ({ p, idx }) => {
        const full = await getPlacementV2(p.name).catch(() => null);
        if (full) {
          items[idx] = { ...p, ...full };
        }
      })
    );
  }

  const truncatedNote =
    totalCount > items.length
      ? `Showing ${items.length} of ${totalCount} placements.`
      : undefined;

  return { items, truncatedNote };
}

function classifyApiError(err: unknown): { availability: DashboardAvailability; message: string } {
  if (err instanceof ApiV2Error && (err.statusCode === 401 || err.statusCode === 403)) {
    return {
      availability: "unavailable",
      message: "Your current role does not have permission to load this card's data.",
    };
  }
  return {
    availability: "error",
    message: err instanceof Error && err.message ? err.message : "Failed to load dashboard data from server.",
  };
}

export async function fetchOperationsDashboardSnapshotV2(): Promise<OperationsDashboardSnapshot> {
  const [applicantsRes, placementsRes, lmisChecksRes] = await Promise.allSettled([
    fetchPaginatedApplicants(),
    fetchPaginatedPlacements(),
    listLmisChecksV2({
      check_status: "all",
      issued: "all",
      include_departed: 0,
      start: 0,
      length: 500,
    }),
  ]);

  const applicantsOk = applicantsRes.status === "fulfilled";
  const placementsOk = placementsRes.status === "fulfilled";
  const lmisOk = lmisChecksRes.status === "fulfilled";

  const applicants = applicantsOk ? applicantsRes.value.items : [];
  const placements = placementsOk ? placementsRes.value.items : [];

  const applicantsById = new Map<string, V2ApplicantDetails>();
  for (const app of applicants) {
    if (app.name) applicantsById.set(String(app.name).trim().toLowerCase(), app);
  }
  const placementsByApplicant = selectPrimaryPlacementPerApplicant(placements);

  const appErr = !applicantsOk ? classifyApiError(applicantsRes.reason) : null;
  const plcErr = !placementsOk ? classifyApiError(placementsRes.reason) : null;
  const lmisErr = !lmisOk ? classifyApiError(lmisChecksRes.reason) : null;

  const departure = buildDepartureDashboardData({
    placements,
    applicantsById,
    availability: plcErr ? plcErr.availability : "ready",
    errorMessage: plcErr?.message,
    truncatedNote: placementsOk ? placementsRes.value.truncatedNote : undefined,
  });

  const expiry = buildExpiryDashboardData({
    applicants,
    placementsByApplicant,
    availability: appErr ? appErr.availability : "ready",
    errorMessage: appErr?.message,
    truncatedNote: applicantsOk ? applicantsRes.value.truncatedNote : undefined,
  });

  const musaned = buildMusanedDashboardData({
    applicants,
    placements,
    applicantsById,
    placementsAvailability: plcErr ? plcErr.availability : "ready",
    applicantsAvailability: appErr ? appErr.availability : "ready",
    errorMessage: plcErr?.message || appErr?.message,
  });

  const lmisRows = lmisOk ? lmisChecksRes.value.rows || [] : [];
  const lmisSummaryTotal = lmisOk ? lmisChecksRes.value.summary?.total : undefined;
  const lmisTruncated =
    typeof lmisSummaryTotal === "number" && lmisSummaryTotal > lmisRows.length
      ? `Showing ${lmisRows.length} of ${lmisSummaryTotal} LMIS steps.`
      : undefined;

  const lmis = buildLmisDashboardData({
    checkRows: lmisRows,
    availability: lmisErr ? lmisErr.availability : "ready",
    errorMessage: lmisErr?.message,
    truncatedNote: lmisTruncated,
  });

  return {
    departure,
    expiry,
    musaned,
    lmis,
    generatedAt: formatLocalIsoDate(),
  };
}
