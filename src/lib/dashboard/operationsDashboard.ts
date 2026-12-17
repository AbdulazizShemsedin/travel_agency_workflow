import { ApiV2Error } from "@/lib/api/v2/client";
import {
  listExpiryWatchV2,
  listMusanedCardV2,
  type V2ApplicantDetails,
  type V2ExpiryWatchResponse,
  type V2ExpiryWatchRow,
  type V2MusanedCardProblemRow,
  type V2MusanedCardRecentRow,
  type V2MusanedCardResponse,
} from "@/lib/api/v2/applicants";
import {
  getPlacementV2,
  listDeparturesV2,
  listPlacementsV2,
  type V2DepartureWatchResponse,
  type V2PlacementRecord,
} from "@/lib/api/v2/placements";
import {
  listLmisCardV2,
  type V2LmisCardResponse,
  type V2LmisCardRow,
  type V2LmisCheckRow,
} from "@/lib/api/v2/lmisImport";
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
  soonCount?: number;
  missedCount?: number;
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
  shortForFlight?: boolean;
  flightDate?: string | null;
  placementName?: string | null;
}

export interface ExpiryKindSummary {
  expired: number;
  soon: number;
  windowDays?: number;
}

export interface ExpiryDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  passportSummary?: ExpiryKindSummary;
  medicalSummary?: ExpiryKindSummary;
  passport: ExpiryDashboardRow[];
  medical: ExpiryDashboardRow[];
}

export interface MusanedRecentlyImportedRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  placementName: string;
  placementStatus?: string | null;
  musanedContractNumber?: string | null;
  kind?: "new" | "updated" | string | null;
  agencyName: string;
  employerSponsor: string | null;
  importedOn: string;
}

export interface MusanedNotImportedRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  cvGeneratedOn: string;
  daysSinceCvGenerated: number;
  stageLabel: string;
}

export interface MusanedDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  recentCount?: number;
  newCount?: number;
  updatedCount?: number;
  problemCount?: number;
  problemAfterDays?: number;
  lastImported: {
    availability: DashboardAvailability;
    label: string;
    dateStr: string | null;
    exactTooltip: string;
    hasTime: boolean;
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
}

export interface LmisIssuedRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  laborId?: string | null;
  issueDate: string | null;
  stepType?: string | null;
  clearanceStep: string;
}

export interface LmisPendingRow {
  applicantId: string;
  applicantName: string;
  passportNumber?: string;
  lastChecked: string | null;
  daysWaiting?: number | null;
  stepType?: string | null;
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
  uncheckedDuration?: string | null;
  uncheckedMinutes?: number | null;
  uncheckedSince?: string | null;
  dateStarted: string | null;
  musanedImportedOn?: string | null;
  stepType?: string | null;
  clearanceStep: string;
}

export interface LmisDashboardData {
  availability: DashboardAvailability;
  errorMessage?: string;
  truncatedNote?: string;
  checkedTotal: number;
  uncheckedTotal: number;
  issuedCount?: number;
  issuedAllCount?: number;
  pendingCount?: number;
  issuedSince?: string | null;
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

export const ADDIS_ABABA_TIMEZONE = "Africa/Addis_Ababa";

export interface ParsedImportTimestamp {
  instant: Date;
  hasTime: boolean;
  rawDateOnly?: string;
}

/**
 * Parses backend Musaned import timestamps strictly:
 * - Full UTC / offset datetimes are parsed once into a UTC instant.
 * - Naive datetimes (`YYYY-MM-DD HH:MM:SS`) without offset are treated as UTC.
 * - Date-only strings (`YYYY-MM-DD`) preserve `hasTime: false` so they are never mistaken for full timestamps.
 */
export function parseMusanedImportTimestamp(raw?: string | null): ParsedImportTimestamp | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const probe = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }
    return { instant: probe, hasTime: false, rawDateOnly: trimmed };
  }

  const dtMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:([Zz]|[+-]\d{2}:?\d{2}))?$/
  );
  if (!dtMatch) return null;

  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]);
  const day = Number(dtMatch[3]);
  const hour = Number(dtMatch[4]);
  const minute = Number(dtMatch[5]);
  const second = dtMatch[6] ? Number(dtMatch[6]) : 0;
  const calProbe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    calProbe.getUTCFullYear() !== year ||
    calProbe.getUTCMonth() !== month - 1 ||
    calProbe.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  let isoString = trimmed.replace(" ", "T");
  const tzSuffix = dtMatch[7];
  if (!tzSuffix) {
    isoString += "Z";
  } else if (/^[+-]\d{4}$/.test(tzSuffix)) {
    isoString = isoString.slice(0, -4) + tzSuffix.slice(0, 3) + ":" + tzSuffix.slice(3);
  }

  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return null;
  return { instant: parsed, hasTime: true };
}

export function formatTimestampInAddisAbaba(
  rawOrDate?: string | Date | null,
  includeTime = true
): string {
  if (!rawOrDate) return "—";
  if (typeof rawOrDate === "string") {
    const parsed = parseMusanedImportTimestamp(rawOrDate);
    if (!parsed) return "—";
    if (!parsed.hasTime && parsed.rawDateOnly) {
      return formatDdMmYyyy(parsed.rawDateOnly);
    }
    return formatTimestampInAddisAbaba(parsed.instant, includeTime && parsed.hasTime);
  }
  if (Number.isNaN(rawOrDate.getTime())) return "—";

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ADDIS_ABABA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(includeTime
      ? {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }
      : {}),
  }).formatToParts(rawOrDate);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  const datePart = `${get("day")}/${get("month")}/${get("year")}`;
  if (!includeTime) return datePart;
  return `${datePart}, ${get("hour")}:${get("minute")}`;
}

/**
 * Formats a `last_checked_on` value as date-only (`DD/MM/YYYY`) without time.
 * Naive Frappe datetimes (`YYYY-MM-DD HH:MM:SS.ffffff`) keep their calendar date directly;
 * explicit timezone/UTC datetimes convert to the user's timezone (or supplied `timeZone`).
 */
export function formatLastCheckedTimestamp(
  raw?: string | null,
  timeZone?: string
): string {
  if (!raw || typeof raw !== "string" || !raw.trim()) return "Not recorded";
  const trimmed = raw.trim();

  const hasExplicitOffset = /(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(trimmed);
  if (hasExplicitOffset) {
    const parsed = parseMusanedImportTimestamp(trimmed);
    if (!parsed) return trimmed;
    const parts = new Intl.DateTimeFormat("en-GB", {
      ...(timeZone ? { timeZone } : {}),
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(parsed.instant);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
    return `${get("day")}/${get("month")}/${get("year")}`;
  }

  const parsed = parseMusanedImportTimestamp(trimmed);
  if (!parsed) return trimmed;
  return formatDdMmYyyy(trimmed.split(/[T ]/)[0]);
}

export function formatMusanedLastImported(
  raw?: string | null,
  referenceDate: Date = new Date()
): { label: string; exactTooltip: string; dateStr: string | null; hasTime: boolean } {
  if (!raw || typeof raw !== "string" || !raw.trim()) {
    return {
      label: "Never imported",
      exactTooltip: "No Musaned import recorded yet",
      dateStr: null,
      hasTime: false,
    };
  }

  const parsed = parseMusanedImportTimestamp(raw);
  if (!parsed) {
    return {
      label: "Unavailable",
      exactTooltip: "Import timestamp unavailable or invalid",
      dateStr: null,
      hasTime: false,
    };
  }

  if (!parsed.hasTime && parsed.rawDateOnly) {
    const formattedDate = formatDdMmYyyy(parsed.rawDateOnly);
    return {
      label: formattedDate,
      exactTooltip: `${formattedDate} (${ADDIS_ABABA_TIMEZONE} — time not provided)`,
      dateStr: parsed.rawDateOnly,
      hasTime: false,
    };
  }

  const exactFormatted = formatTimestampInAddisAbaba(parsed.instant, true);
  const diffMs = referenceDate.getTime() - parsed.instant.getTime();
  if (diffMs < -300_000) {
    return {
      label: "Unavailable",
      exactTooltip: `${exactFormatted} (${ADDIS_ABABA_TIMEZONE})`,
      dateStr: parsed.instant.toISOString(),
      hasTime: true,
    };
  }

  let label: string;
  if (diffMs < 60_000) {
    label = "Just now";
  } else if (diffMs < 3_600_000) {
    const mins = Math.floor(diffMs / 60_000);
    label = mins === 1 ? "1 minute ago" : `${mins} minutes ago`;
  } else if (diffMs < 86_400_000) {
    const hours = Math.floor(diffMs / 3_600_000);
    label = hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  } else {
    const days = Math.floor(diffMs / 86_400_000);
    if (days <= 30) {
      label = days === 1 ? "1 day ago" : `${days} days ago`;
    } else {
      label = formatTimestampInAddisAbaba(parsed.instant, false);
    }
  }

  return {
    label,
    exactTooltip: `${exactFormatted} (${ADDIS_ABABA_TIMEZONE})`,
    dateStr: parsed.instant.toISOString(),
    hasTime: true,
  };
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
  missingStatusLabel = "Missing expiry date",
  referenceDate: Date = new Date()
): { include: boolean; urgency: ExpiryUrgency; daysRemaining: number | null; statusLabel: string } {
  const cleanDate = String(expiryDate || "").trim();
  const daysRemaining = cleanDate ? getCalendarDaysRemaining(cleanDate, referenceDate) : null;

  if (daysRemaining === null) {
    return {
      include: true,
      urgency: "pending",
      daysRemaining: null,
      statusLabel: missingStatusLabel,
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
    const passportNo = String(app.passport_no || app.passport_number || "").trim();

    // 1. Passport Expiry (tracked separately — NO Visa expiry here)
    if (!seenPassport.has(appKey)) {
      const pEval = classifySingleExpiry(app.passport_expiry, "Missing passport expiry date", referenceDate);
      if (pEval.include) {
        seenPassport.add(appKey);
        passport.push({
          applicantId: app.name,
          applicantName,
          passportNumber: passportNo || "—",
          expiryDate: app.passport_expiry || null,
          daysRemaining: pEval.daysRemaining,
          urgency: pEval.urgency,
          statusLabel: pEval.statusLabel,
        });
      }
    }

    // 2. Medical Expiry (authoritative Applicant / medical_current fields)
    if (!seenMedical.has(appKey)) {
      const appExtra = app as V2ApplicantDetails & {
        medical_expiry_date?: string | null;
        medical_status?: string | null;
      };
      const medExpiry =
        appExtra.medical_expiry_date ||
        app.medical_current?.expiry_date ||
        null;
      const medStatus = String(
        appExtra.medical_status || app.medical_current?.status || ""
      )
        .trim()
        .toLowerCase();
      const missingMedicalLabel =
        medStatus === "pending"
          ? "Pending medical result"
          : medStatus === "unfit"
            ? "Medical UNFIT — no expiry date"
            : medStatus === "fit"
              ? "Missing medical expiry date"
              : "Medical status & expiry unknown";
      const mEval = classifySingleExpiry(medExpiry, missingMedicalLabel, referenceDate);
      if (mEval.include) {
        seenMedical.add(appKey);
        medical.push({
          applicantId: app.name,
          applicantName,
          passportNumber: passportNo || undefined,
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
        exactTooltip: errorMessage || "Could not load import data.",
        hasTime: false,
        sourceNote: errorMessage || "Could not load import data.",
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
    };
  }

  // Only examine authoritative `musaned_imported_on` (never generic `modified` or `creation`)
  let latestImportRaw: string | null = null;
  let latestImportMs: number | null = null;
  const recentRows: MusanedRecentlyImportedRow[] = [];
  const seenRecentApplicants = new Set<string>();
  const placementByAppKey = selectPrimaryPlacementPerApplicant(placements);

  for (const plc of placements) {
    if (!plc || String(plc.status || "").toLowerCase().trim() === "cancelled") continue;
    const importedOnRaw = String(plc.musaned_imported_on || "").trim();
    if (!importedOnRaw) continue;

    const parsed = parseMusanedImportTimestamp(importedOnRaw);
    if (!parsed) continue;

    const instantMs = parsed.instant.getTime();
    if (latestImportMs === null || instantMs > latestImportMs) {
      latestImportMs = instantMs;
      latestImportRaw = importedOnRaw;
    }

    const diffMs = referenceDate.getTime() - instantMs;
    const isWithin30Days = parsed.hasTime
      ? diffMs >= -300_000 && diffMs <= 30 * 86_400_000
      : (() => {
        const calElapsed = calculateElapsedCalendarDays(importedOnRaw, referenceDate);
        return calElapsed !== null && calElapsed >= 0 && calElapsed <= 30;
      })();

    if (isWithin30Days) {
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
          importedOn: importedOnRaw.split(/[T ]/)[0],
        });
      }
    }
  }

  recentRows.sort((a, b) => b.importedOn.localeCompare(a.importedOn));

  const lastImportedFormatted = formatMusanedLastImported(latestImportRaw, referenceDate);

  // Not imported: Muayena / Selected / Processing / CV Generated without Musaned import and CV >= 30 calendar days old
  type ApplicantMusanedExtras = V2ApplicantDetails & {
    cv_generated_on?: string | null;
    generated_on?: string | null;
    applicant_type?: string | null;
  };
  const hasAuthoritativeCvTimestamp = applicants.some((app) => {
    const ext = app as ApplicantMusanedExtras;
    return Boolean(String(ext.cv_generated_on || ext.generated_on || "").trim());
  });

  const notImportedRows: MusanedNotImportedRow[] = [];

  for (const app of applicants) {
    const ext = app as ApplicantMusanedExtras;
    const appKey = String(app.name || "").trim().toLowerCase();
    if (!appKey) continue;
    const plc = placementByAppKey.get(appKey);
    const appStatus = String(app.status || app.applicant_state || "").trim();
    const plcStatus = String(plc?.status || "").trim();
    const effectiveStage = plcStatus || appStatus;
    const stageLower = effectiveStage.toLowerCase();
    const trackLower = String(app.entry_track || ext.applicant_type || "").toLowerCase();

    if (stageLower === "cancelled" || stageLower === "departed") continue;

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

    const cvDate = String(ext.cv_generated_on || ext.generated_on || "").trim();
    if (!cvDate) continue;

    const elapsedCv = calculateElapsedCalendarDays(cvDate, referenceDate);
    if (elapsedCv !== null && elapsedCv >= 30) {
      notImportedRows.push({
        applicantId: app.name,
        applicantName: resolveApplicantDisplayName(app, plc),
        cvGeneratedOn: cvDate.split(/[T ]/)[0],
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
      label: placementsAvailability === "ready" ? lastImportedFormatted.label : "Unavailable",
      dateStr: lastImportedFormatted.dateStr,
      exactTooltip:
        placementsAvailability === "ready"
          ? lastImportedFormatted.exactTooltip
          : errorMessage || "Could not load import data.",
      hasTime: lastImportedFormatted.hasTime,
      sourceNote: "Based on the latest Musaned import timestamp recorded on applicant files.",
    },
    recentlyImported: {
      availability: placementsAvailability,
      rows: recentRows,
      sourceNote: "Applicants imported from Musaned within the last 30 days.",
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
              "CV creation dates are not available in the applicant list yet, so overdue cases cannot be listed here.",
          }
          : {
            availability: "ready",
            rows: notImportedRows,
          },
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
        (!("musaned_imported_on" in p) || (Boolean(p.musaned_imported_on) && !("employer_name" in p)));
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
      ? `Showing ${items.length} of ${totalCount} records.`
      : undefined;

  return { items, truncatedNote };
}

function classifyApiError(err: unknown): { availability: DashboardAvailability; message: string } {
  if (err instanceof ApiV2Error && (err.statusCode === 401 || err.statusCode === 403)) {
    return {
      availability: "unavailable",
      message: "Your account does not have permission to view this section.",
    };
  }
  return {
    availability: "error",
    message: err instanceof Error && err.message ? err.message : "Could not load records right now. Please try again.",
  };
}

export function formatDaysLeftLabel(daysRemaining: number): string {
  if (daysRemaining < 0) {
    const abs = Math.abs(daysRemaining);
    return abs === 1 ? "Expired 1 day ago" : `Expired ${abs} days ago`;
  }
  if (daysRemaining === 0) return "Expires today";
  if (daysRemaining === 1) return "Expires tomorrow";
  return `Expires in ${daysRemaining} days`;
}

export function buildDepartureFromWatchV2(params: {
  soonRes?: V2DepartureWatchResponse | null;
  missedRes?: V2DepartureWatchResponse | null;
  placements?: V2PlacementRecord[];
  referenceDate?: Date;
  availability?: DashboardAvailability;
  errorMessage?: string;
}): DepartureDashboardData {
  const {
    soonRes,
    missedRes,
    placements = [],
    referenceDate = new Date(),
    availability = "ready",
    errorMessage,
  } = params;

  if (availability !== "ready" || (!soonRes && !missedRes)) {
    return {
      availability,
      errorMessage,
      soonCount: 0,
      missedCount: 0,
      soonToFly: [],
      todayFlights: [],
      missed: [],
    };
  }

  const soonRows = soonRes?.rows || [];
  const missedRows = missedRes?.rows || [];
  const summarySoon = soonRes?.summary?.soon ?? missedRes?.summary?.soon ?? soonRows.length;
  const summaryMissed = missedRes?.summary?.missed ?? soonRes?.summary?.missed ?? missedRows.length;

  const soonToFly: DepartureUpcomingItem[] = soonRows.map((row) => {
    const daysLeft = Math.max(0, Number(row.days_to_flight ?? 0));
    return {
      applicantId: String(row.applicant || ""),
      applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
      placementName: String(row.placement || ""),
      flightDate: String(row.flight_date || "").split(/[T ]/)[0],
      daysLeft,
      daysLeftLabel: formatRelativeDaysLeft(daysLeft),
      isRescheduled: Boolean(row.is_rescheduled),
      departureStatus:
        String(row.placement_status || "").toLowerCase().trim() === "departed"
          ? "Departed"
          : "Not departed",
      ticketNumber: row.ticket_number || undefined,
    };
  });

  const missed: DepartureMissedItem[] = missedRows.map((row) => {
    const flightDate = String(row.flight_date || "").split(/[T ]/)[0];
    const daysAgo = Math.max(1, Math.abs(Number(row.days_to_flight ?? 1)));
    const { label, fullDate } = formatMissedSince(flightDate, daysAgo);
    return {
      applicantId: String(row.applicant || ""),
      applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
      placementName: String(row.placement || ""),
      flightDate,
      daysAgo,
      missedSinceLabel: label,
      missedFullDate: fullDate,
      ticketNumber: row.ticket_number || undefined,
      isRescheduled: Boolean(row.is_rescheduled),
      placementStatus: String(row.placement_status || "Ticketed"),
    };
  });

  const seenTodayKeys = new Set<string>();
  const todayFlights: DepartureTodayItem[] = [];
  for (const row of soonRows) {
    if (Number(row.days_to_flight) === 0) {
      const key = String(row.placement || row.applicant || "").toLowerCase();
      seenTodayKeys.add(key);
      todayFlights.push({
        applicantId: String(row.applicant || ""),
        applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
        placementName: String(row.placement || ""),
        flightDate: String(row.flight_date || "").split(/[T ]/)[0],
        isRescheduled: Boolean(row.is_rescheduled),
        departureStatus:
          String(row.placement_status || "").toLowerCase().trim() === "departed"
            ? "Departed"
            : "Not departed",
      });
    }
  }

  // Supplement Today filter with already-Departed cases scheduled today (list_departures omits Departed)
  const todayServerIso = String(soonRes?.from || "").trim();
  for (const plc of selectPrimaryPlacementPerApplicant(placements).values()) {
    if (String(plc.status || "").toLowerCase().trim() !== "departed") continue;
    const fDate = String(plc.flight_date || "").trim().split(/[T ]/)[0];
    if (!fDate) continue;
    const isTodayFlight = todayServerIso
      ? fDate === todayServerIso
      : getCalendarDaysRemaining(fDate, referenceDate) === 0;
    if (!isTodayFlight) continue;
    const key = String(plc.name || plc.applicant || "").toLowerCase();
    if (seenTodayKeys.has(key)) continue;
    seenTodayKeys.add(key);
    todayFlights.push({
      applicantId: String(plc.applicant || ""),
      applicantName: resolveApplicantDisplayName(null, plc),
      placementName: plc.name,
      flightDate: fDate,
      isRescheduled: Boolean(plc.is_rescheduled),
      departureStatus: "Departed",
    });
  }

  todayFlights.sort(
    (a, b) =>
      a.departureStatus.localeCompare(b.departureStatus) ||
      a.applicantName.localeCompare(b.applicantName)
  );

  const truncatedNote =
    summarySoon > soonToFly.length || summaryMissed > missed.length
      ? `Showing up to ${soonToFly.length} soon and ${missed.length} missed records.`
      : undefined;

  return {
    availability: "ready",
    truncatedNote,
    soonCount: summarySoon,
    missedCount: summaryMissed,
    soonToFly,
    todayFlights,
    missed,
  };
}

function mapWatchRowToExpiryDashboardRow(row: V2ExpiryWatchRow): ExpiryDashboardRow {
  const daysLeft = Number(row.days_left ?? 0);
  const urgency: ExpiryUrgency =
    String(row.urgency || "").toLowerCase().trim() === "expired" || daysLeft < 0
      ? "expired"
      : "expiring_soon";
  return {
    applicantId: String(row.applicant || ""),
    applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
    passportNumber: String(row.passport_number || "").trim() || "—",
    expiryDate: row.expiry_date || null,
    daysRemaining: daysLeft,
    urgency,
    statusLabel: formatDaysLeftLabel(daysLeft),
    shortForFlight: Boolean(row.short_for_flight),
    flightDate: row.flight_date || null,
    placementName: row.placement || null,
  };
}

export function buildExpiryFromWatchV2(params: {
  passportRes?: V2ExpiryWatchResponse | null;
  medicalRes?: V2ExpiryWatchResponse | null;
  availability?: DashboardAvailability;
  errorMessage?: string;
}): ExpiryDashboardData {
  const { passportRes, medicalRes, availability = "ready", errorMessage } = params;

  if (availability !== "ready" || (!passportRes && !medicalRes)) {
    return {
      availability,
      errorMessage,
      passport: [],
      medical: [],
    };
  }

  const passportSummaryRaw = passportRes?.summary?.passport || medicalRes?.summary?.passport;
  const medicalSummaryRaw = medicalRes?.summary?.medical || passportRes?.summary?.medical;

  const passport = (passportRes?.rows || []).map(mapWatchRowToExpiryDashboardRow);
  const medical = (medicalRes?.rows || []).map(mapWatchRowToExpiryDashboardRow);

  const pTotal = passportSummaryRaw ? passportSummaryRaw.expired + passportSummaryRaw.soon : passport.length;
  const mTotal = medicalSummaryRaw ? medicalSummaryRaw.expired + medicalSummaryRaw.soon : medical.length;
  const truncatedNote =
    pTotal > passport.length || mTotal > medical.length
      ? `Showing up to ${passport.length} Passport and ${medical.length} Medical records.`
      : undefined;

  return {
    availability: "ready",
    truncatedNote,
    passportSummary: passportSummaryRaw
      ? {
        expired: passportSummaryRaw.expired,
        soon: passportSummaryRaw.soon,
        windowDays: passportSummaryRaw.window_days,
      }
      : undefined,
    medicalSummary: medicalSummaryRaw
      ? {
        expired: medicalSummaryRaw.expired,
        soon: medicalSummaryRaw.soon,
        windowDays: medicalSummaryRaw.window_days,
      }
      : undefined,
    passport,
    medical,
  };
}

export function mapLmisCardRowToIssued(row: V2LmisCardRow): LmisIssuedRow {
  return {
    applicantId: String(row.applicant || ""),
    applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
    passportNumber: row.passport_number || undefined,
    laborId: row.labor_id || null,
    issueDate: row.lmis_issue_date ? String(row.lmis_issue_date).split(" ")[0] : null,
    stepType: row.step_type || null,
    clearanceStep: row.clearance_step,
  };
}

export function buildLmisFromCardV2(params: {
  issuedRes?: V2LmisCardResponse | null;
  pendingRes?: V2LmisCardResponse | null;
  uncheckedRes?: V2LmisCardResponse | null;
  availability?: DashboardAvailability;
  errorMessage?: string;
}): LmisDashboardData {
  const { issuedRes, pendingRes, uncheckedRes, availability = "ready", errorMessage } = params;

  if (availability !== "ready" || (!issuedRes && !pendingRes && !uncheckedRes)) {
    return {
      availability,
      errorMessage,
      checkedTotal: 0,
      uncheckedTotal: 0,
      issuedCount: 0,
      issuedAllCount: 0,
      pendingCount: 0,
      issued: [],
      pending: [],
      otherChecked: [],
      unchecked: [],
    };
  }

  const summary = issuedRes?.summary || pendingRes?.summary || uncheckedRes?.summary;
  const issuedRows = (issuedRes?.rows || []).map(mapLmisCardRowToIssued);
  const pendingRows: LmisPendingRow[] = (pendingRes?.rows || []).map((row) => ({
    applicantId: String(row.applicant || ""),
    applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
    passportNumber: row.passport_number || undefined,
    lastChecked: row.last_checked_on || null,
    daysWaiting:
      typeof row.days_waiting === "number" && Number.isFinite(row.days_waiting)
        ? Math.max(0, Math.trunc(row.days_waiting))
        : null,
    stepType: row.step_type || null,
    clearanceStep: row.clearance_step,
  }));
  const uncheckedRows: LmisUncheckedRow[] = (uncheckedRes?.rows || []).map((row) => {
    const uncheckedMinutes =
      typeof row.unchecked_minutes === "number" && Number.isFinite(row.unchecked_minutes)
        ? Math.max(0, Math.trunc(row.unchecked_minutes))
        : null;
    const derivedDays =
      typeof row.days_waiting === "number" && Number.isFinite(row.days_waiting)
        ? Math.max(0, Math.trunc(row.days_waiting))
        : uncheckedMinutes !== null
          ? Math.floor(uncheckedMinutes / 1440)
          : null;
    const uncheckedDuration =
      typeof row.unchecked_duration === "string" && row.unchecked_duration.trim()
        ? row.unchecked_duration.trim()
        : null;
    return {
      applicantId: String(row.applicant || ""),
      applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
      passportNumber: row.passport_number || undefined,
      daysUnchecked: derivedDays,
      uncheckedDuration,
      uncheckedMinutes,
      uncheckedSince: row.unchecked_since || null,
      dateStarted: row.date_started ? String(row.date_started).split(" ")[0] : null,
      musanedImportedOn: row.musaned_imported_on || null,
      stepType: row.step_type || null,
      clearanceStep: row.clearance_step,
    };
  });

  const issuedCount = summary?.issued ?? issuedRows.length;
  const issuedAllCount = summary?.issued_all ?? issuedCount;
  const pendingCount = summary?.pending ?? pendingRows.length;
  const uncheckedTotal = summary?.unchecked ?? uncheckedRows.length;
  const checkedTotal = summary?.checked ?? issuedCount + pendingCount;

  const truncatedNote =
    issuedCount > issuedRows.length ||
      pendingCount > pendingRows.length ||
      uncheckedTotal > uncheckedRows.length
      ? `Showing up to ${issuedRows.length} issued, ${pendingRows.length} pending, and ${uncheckedRows.length} unchecked records.`
      : undefined;

  return {
    availability: "ready",
    truncatedNote,
    checkedTotal,
    uncheckedTotal,
    issuedCount,
    issuedAllCount,
    pendingCount,
    issuedSince: summary?.issued_since ?? null,
    issued: issuedRows,
    pending: pendingRows,
    otherChecked: [],
    unchecked: uncheckedRows,
  };
}

function formatReportTime12h(rawTime?: string | null): string | null {
  if (!rawTime || typeof rawTime !== "string") return null;
  const m = rawTime.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hour24 = Number(m[1]);
  const minute = Number(m[2]);
  if (hour24 > 23 || minute > 59) return null;
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

export function buildMusanedFromCardV2(params: {
  recentRes?: V2MusanedCardResponse | null;
  problemRes?: V2MusanedCardResponse | null;
  placements?: V2PlacementRecord[];
  availability?: DashboardAvailability;
  errorMessage?: string;
  referenceDate?: Date;
}): MusanedDashboardData {
  const {
    recentRes,
    problemRes,
    placements = [],
    availability = "ready",
    errorMessage,
    referenceDate = new Date(),
  } = params;

  if (availability !== "ready" || (!recentRes && !problemRes)) {
    return {
      availability,
      errorMessage,
      recentCount: 0,
      newCount: 0,
      updatedCount: 0,
      problemCount: 0,
      lastImported: {
        availability,
        label: "Unavailable",
        dateStr: null,
        exactTooltip: errorMessage || "Could not load Musaned card.",
        hasTime: false,
        sourceNote: errorMessage || "Could not load Musaned card.",
      },
      recentlyImported: {
        availability,
        rows: [],
        sourceNote: "",
      },
      notImported: {
        availability,
        rows: [],
        unavailableReason: errorMessage,
      },
    };
  }

  const summary = recentRes?.summary || problemRes?.summary;
  const lastImport = summary?.last_import;

  let lastImportedBlock: MusanedDashboardData["lastImported"];
  if (!lastImport || (!lastImport.last_imported_on && !lastImport.imported_on)) {
    lastImportedBlock = {
      availability: "ready",
      label: "Never imported",
      dateStr: null,
      exactTooltip: "No Musaned import recorded yet",
      hasTime: false,
      sourceNote: "Based on list_musaned_card summary.",
    };
  } else if (lastImport.date_source === "imported_on" && lastImport.imported_on) {
    const formatted = formatMusanedLastImported(lastImport.imported_on, referenceDate);
    lastImportedBlock = {
      availability: "ready",
      label: formatted.label,
      dateStr: formatted.dateStr,
      exactTooltip: lastImport.file_name
        ? `${formatted.exactTooltip} • ${lastImport.file_name}`
        : formatted.exactTooltip,
      hasTime: formatted.hasTime,
      sourceNote: "Based on list_musaned_card summary.",
    };
  } else {
    const rawDate = String(lastImport.last_imported_on || lastImport.imported_on || "").trim();
    const parsedDate = parseMusanedImportTimestamp(rawDate);
    if (parsedDate && parsedDate.hasTime) {
      const formatted = formatMusanedLastImported(rawDate, referenceDate);
      lastImportedBlock = {
        availability: "ready",
        label: formatted.label,
        dateStr: formatted.dateStr,
        exactTooltip: lastImport.file_name
          ? `${formatted.exactTooltip} • ${lastImport.file_name}`
          : formatted.exactTooltip,
        hasTime: formatted.hasTime,
        sourceNote: "Based on list_musaned_card summary.",
      };
    } else {
      const dateDisplay = formatDdMmYyyy(rawDate);
      const timeDisplay = formatReportTime12h(lastImport.report_time);
      const combined = timeDisplay ? `${dateDisplay}, ${timeDisplay}` : dateDisplay;
      lastImportedBlock = {
        availability: "ready",
        label: combined,
        dateStr: rawDate || null,
        exactTooltip: lastImport.file_name ? `${combined} (${lastImport.file_name})` : combined,
        hasTime: Boolean(timeDisplay),
        sourceNote: "Based on list_musaned_card summary.",
      };
    }
  }

  const placementsByName = new Map<string, V2PlacementRecord>();
  const placementsByApplicant = new Map<string, V2PlacementRecord>();
  for (const plc of placements) {
    if (plc.name) placementsByName.set(plc.name.trim().toLowerCase(), plc);
    if (plc.applicant) placementsByApplicant.set(plc.applicant.trim().toLowerCase(), plc);
  }

  const recentRowsRaw = (recentRes?.rows || []) as V2MusanedCardRecentRow[];
  const recentRows: MusanedRecentlyImportedRow[] = recentRowsRaw.map((row) => {
    const plcKey = String(row.placement || "").trim().toLowerCase();
    const appKey = String(row.applicant || "").trim().toLowerCase();
    const plc = (plcKey ? placementsByName.get(plcKey) : undefined) || (appKey ? placementsByApplicant.get(appKey) : undefined);
    const agencyName =
      String(
        row.contractor_name ||
        row.agency_name ||
        plc?.contractor_name ||
        plc?.contractor ||
        row.contractor ||
        ""
      ).trim() || "—";
    const employerSponsor =
      String(
        row.employer_name ||
        row.sponsor_name ||
        row.employee_name ||
        plc?.employer_name ||
        ""
      ).trim() || null;

    return {
      applicantId: String(row.applicant || ""),
      applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
      passportNumber: row.passport_number || undefined,
      placementName: String(row.placement || ""),
      placementStatus: row.placement_status || null,
      musanedContractNumber: row.musaned_contract_number || null,
      kind: row.kind || null,
      agencyName,
      employerSponsor,
      importedOn: String(row.musaned_imported_on || ""),
    };
  });

  const problemRowsRaw = (problemRes?.rows || []) as V2MusanedCardProblemRow[];
  const problemRows: MusanedNotImportedRow[] = problemRowsRaw.map((row) => ({
    applicantId: String(row.applicant || ""),
    applicantName: String(row.full_name || row.applicant || "Unnamed Applicant").trim(),
    passportNumber: row.passport_number || undefined,
    cvGeneratedOn: String(row.cv_generated_on || ""),
    daysSinceCvGenerated: Math.max(0, Math.trunc(Number(row.days_since_cv ?? 0))),
    stageLabel: String(row.placement_status || "Selected"),
  }));

  const recentCount = summary?.recent ?? recentRows.length;
  const problemCount = summary?.problem ?? problemRows.length;
  const truncatedNote =
    recentCount > recentRows.length || problemCount > problemRows.length
      ? `Showing up to ${recentRows.length} recent and ${problemRows.length} overdue records.`
      : undefined;

  return {
    availability: "ready",
    truncatedNote,
    recentCount,
    newCount: summary?.new ?? 0,
    updatedCount: summary?.updated ?? 0,
    problemCount,
    problemAfterDays: summary?.problem_after_days ?? 30,
    lastImported: lastImportedBlock,
    recentlyImported: {
      availability: recentRes ? "ready" : "unavailable",
      rows: recentRows,
      sourceNote: "Based on list_musaned_card (last 7 days).",
    },
    notImported: {
      availability: problemRes ? "ready" : "unavailable",
      rows: problemRows,
    },
  };
}

export async function fetchOperationsDashboardSnapshotV2(): Promise<OperationsDashboardSnapshot> {
  const [
    placementsRes,
    musanedRecentRes,
    musanedProblemRes,
    lmisIssuedRes,
    lmisPendingRes,
    lmisUncheckedRes,
    depSoonRes,
    depMissedRes,
    expPassportRes,
    expMedicalRes,
  ] = await Promise.allSettled([
    fetchPaginatedPlacements(),
    listMusanedCardV2({ view: "recent", start: 0, length: 500 }),
    listMusanedCardV2({ view: "problem", start: 0, length: 500 }),
    listLmisCardV2({
      view: "issued",
      issued_scope: "recent",
      start: 0,
      length: 500,
    }),
    listLmisCardV2({
      view: "pending",
      start: 0,
      length: 500,
    }),
    listLmisCardV2({
      view: "unchecked",
      start: 0,
      length: 500,
    }),
    listDeparturesV2({ view: "soon", start: 0, length: 500 }),
    listDeparturesV2({ view: "missed", start: 0, length: 500 }),
    listExpiryWatchV2({ kind: "passport", filter: "all", start: 0, length: 500 }),
    listExpiryWatchV2({ kind: "medical", filter: "all", start: 0, length: 500 }),
  ]);

  const placementsOk = placementsRes.status === "fulfilled";
  const musanedRecentOk = musanedRecentRes.status === "fulfilled";
  const musanedProblemOk = musanedProblemRes.status === "fulfilled";
  const lmisIssuedOk = lmisIssuedRes.status === "fulfilled";
  const lmisPendingOk = lmisPendingRes.status === "fulfilled";
  const lmisUncheckedOk = lmisUncheckedRes.status === "fulfilled";
  const depSoonOk = depSoonRes.status === "fulfilled";
  const depMissedOk = depMissedRes.status === "fulfilled";
  const expPassportOk = expPassportRes.status === "fulfilled";
  const expMedicalOk = expMedicalRes.status === "fulfilled";

  const placements = placementsOk ? placementsRes.value.items : [];

  const musanedErr =
    !musanedRecentOk && !musanedProblemOk
      ? classifyApiError(
        musanedRecentRes.status === "rejected"
          ? musanedRecentRes.reason
          : musanedProblemRes.status === "rejected"
            ? musanedProblemRes.reason
            : undefined
      )
      : null;
  const lmisErr =
    !lmisIssuedOk && !lmisPendingOk && !lmisUncheckedOk
      ? classifyApiError(
        lmisUncheckedRes.status === "rejected"
          ? lmisUncheckedRes.reason
          : lmisPendingRes.status === "rejected"
            ? lmisPendingRes.reason
            : lmisIssuedRes.status === "rejected"
              ? lmisIssuedRes.reason
              : undefined
      )
      : null;
  const depErr =
    !depSoonOk && !depMissedOk
      ? classifyApiError(depSoonRes.status === "rejected" ? depSoonRes.reason : depMissedRes.status === "rejected" ? depMissedRes.reason : undefined)
      : null;
  const expErr =
    !expPassportOk && !expMedicalOk
      ? classifyApiError(expPassportRes.status === "rejected" ? expPassportRes.reason : expMedicalRes.status === "rejected" ? expMedicalRes.reason : undefined)
      : null;

  const departure = buildDepartureFromWatchV2({
    soonRes: depSoonOk ? depSoonRes.value : null,
    missedRes: depMissedOk ? depMissedRes.value : null,
    placements,
    availability: depErr ? depErr.availability : "ready",
    errorMessage: depErr?.message,
  });

  const expiry = buildExpiryFromWatchV2({
    passportRes: expPassportOk ? expPassportRes.value : null,
    medicalRes: expMedicalOk ? expMedicalRes.value : null,
    availability: expErr ? expErr.availability : "ready",
    errorMessage: expErr?.message,
  });

  const musaned = buildMusanedFromCardV2({
    recentRes: musanedRecentOk ? musanedRecentRes.value : null,
    problemRes: musanedProblemOk ? musanedProblemRes.value : null,
    placements,
    availability: musanedErr ? musanedErr.availability : "ready",
    errorMessage: musanedErr?.message,
  });

  const lmis = buildLmisFromCardV2({
    issuedRes: lmisIssuedOk ? lmisIssuedRes.value : null,
    pendingRes: lmisPendingOk ? lmisPendingRes.value : null,
    uncheckedRes: lmisUncheckedOk ? lmisUncheckedRes.value : null,
    availability: lmisErr ? lmisErr.availability : "ready",
    errorMessage: lmisErr?.message,
  });

  return {
    departure,
    expiry,
    musaned,
    lmis,
    generatedAt: formatLocalIsoDate(),
  };
}
