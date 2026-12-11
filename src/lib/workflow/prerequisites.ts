import { AuthUser } from "@/lib/api/auth";
import { can, extractRoleName, hasRole, isAdminUser } from "@/lib/auth/permissions";
import {
  formatLocalIsoDate,
  getCalendarDaysRemaining,
  parseLocalCalendarDay,
  resolveSelectedMedicalEligibility,
} from "@/lib/api/v2/medical";

export interface PrerequisiteCheckResult {
  allowed: boolean;
  reason?: string;
  canOverrideWithReason?: boolean;
}

export type WorkflowActor =
  | (Partial<AuthUser> & {
      user?: string | null;
      roles?: any[];
      read_only_roles?: string[];
    })
  | null
  | undefined;

function toAuthUserCompat(actor: NonNullable<WorkflowActor>): AuthUser {
  return {
    ...(actor as any),
    email: String(actor.email || actor.user || ""),
    full_name: String(actor.full_name || actor.email || actor.user || ""),
    roles: Array.isArray(actor.roles) ? actor.roles : [],
  };
}

export type CanonicalStepType =
  | "LMIS Clearance"
  | "Taeshir"
  | "Embassy"
  | "Kuwait LMIS"
  | "Telesign"
  | "Kuwait Embassy";

export function isKuwaitCountry(country?: string | null): boolean {
  return String(country || "").toLowerCase().includes("kuwait");
}

export function isSaudiCountry(country?: string | null): boolean {
  const norm = String(country || "").toLowerCase();
  return norm.includes("saudi") || norm === "sa" || norm === "ksa";
}

/**
 * Normalizes UI stream aliases or raw step_type strings into canonical backend step types.
 */
export function normalizeCorridorStepType(
  stepType?: string | null,
  destinationCountry?: string | null
): CanonicalStepType | string {
  const raw = String(stepType || "").trim();
  const lower = raw.toLowerCase();
  const isKuwait = isKuwaitCountry(destinationCountry);

  if (lower === "kuwait lmis" || (isKuwait && (lower === "lms" || lower === "lmis" || lower === "lmis clearance"))) {
    return "Kuwait LMIS";
  }
  if (lower === "lms" || lower === "lmis" || lower === "lmis clearance") {
    return "LMIS Clearance";
  }
  if (lower === "telesign" || (isKuwait && (lower === "injaz" || lower === "taeshir" || lower === "te'shir" || lower === "teshir"))) {
    return "Telesign";
  }
  if (lower === "injaz" || lower === "taeshir" || lower === "te'shir" || lower === "teshir") {
    return "Taeshir";
  }
  if (lower === "kuwait embassy" || (isKuwait && lower === "embassy")) {
    return "Kuwait Embassy";
  }
  if (lower === "embassy") {
    return "Embassy";
  }
  return raw;
}

/**
 * Checks whether a single Clearance Step has reached its step-specific completion status.
 * LMIS Clearance / Kuwait LMIS -> Issued
 * Taeshir / Telesign -> Complete (or Completed alias)
 * Embassy / Kuwait Embassy -> Stamped
 * Submitted, Rejected, Pending, In Progress, Cancelled are NOT completed.
 */
export function isClearanceStepComplete(
  step: { status?: string | null; step_type?: string | null; lmis_status?: string | null } | null | undefined,
  fallbackStepType?: string | null,
  destinationCountry?: string | null
): boolean {
  if (!step) return false;
  const canonicalType = normalizeCorridorStepType(step.step_type || fallbackStepType, destinationCountry);
  const status = String(step.status || "").trim();
  const lowerStatus = status.toLowerCase();

  if (canonicalType === "LMIS Clearance" || canonicalType === "Kuwait LMIS") {
    return lowerStatus === "issued";
  }
  if (canonicalType === "Taeshir" || canonicalType === "Telesign") {
    return lowerStatus === "complete" || lowerStatus === "completed";
  }
  if (canonicalType === "Embassy" || canonicalType === "Kuwait Embassy") {
    return lowerStatus === "stamped";
  }
  return lowerStatus === "complete" || lowerStatus === "issued" || lowerStatus === "stamped";
}

export function isClearanceStepTerminal(
  step: { status?: string | null; step_type?: string | null } | null | undefined,
  fallbackStepType?: string | null,
  destinationCountry?: string | null
): boolean {
  if (!step) return false;
  if (isClearanceStepComplete(step, fallbackStepType, destinationCountry)) return true;
  const lowerStatus = String(step.status || "").trim().toLowerCase();
  return lowerStatus === "rejected" || lowerStatus === "cancelled";
}

export function isPlaceholderTicketNumber(ticketNumber?: string | null): boolean {
  const cleaned = String(ticketNumber || "").trim().toUpperCase();
  if (!cleaned) return true;
  return cleaned === "—" || cleaned === "-" || cleaned === "TKT-PENDING" || cleaned === "PENDING";
}

/**
 * Checks if a Placement/Applicant state is terminal or read-only for normal forward progression.
 */
export function isPlacementCancelled(placementOrStatus?: { status?: string | null } | string | null): boolean {
  const raw = typeof placementOrStatus === "string" ? placementOrStatus : placementOrStatus?.status;
  return String(raw || "").trim().toLowerCase() === "cancelled";
}

export function isPlacementDeparted(placementOrStatus?: { status?: string | null } | string | null): boolean {
  const raw = typeof placementOrStatus === "string" ? placementOrStatus : placementOrStatus?.status;
  return String(raw || "").trim().toLowerCase() === "departed";
}

/**
 * Checks whether an authenticated user has write permission for a specific corridor clearance step.
 * Rejects `(View)` / read-only roles, Medical Officer, and cross-corridor step roles.
 */
export function canUserOperateClearanceStep(
  user: WorkflowActor,
  stepType?: string | null,
  destinationCountry?: string | null
): PrerequisiteCheckResult {
  if (!user) {
    return { allowed: false, reason: "Authentication required to perform this action." };
  }
  const compatUser = toAuthUserCompat(user);
  if (isAdminUser(compatUser)) {
    return { allowed: true };
  }
  if (compatUser.roles?.some((r) => extractRoleName(r) === "manager") && !isRoleExplicitlyReadOnly(user, "Manager")) {
    return { allowed: true };
  }
  if (compatUser.roles?.some((r) => extractRoleName(r) === "clearance officer") && !isRoleExplicitlyReadOnly(user, "Clearance Officer")) {
    return { allowed: true };
  }

  const canonical = normalizeCorridorStepType(stepType, destinationCountry);
  if (canonical === "LMIS Clearance") {
    const ok = hasWriteRoleExact(user, "Saudi LMIS");
    return ok ? { allowed: true } : { allowed: false, reason: "Requires Saudi LMIS write permission." };
  }
  if (canonical === "Kuwait LMIS") {
    const ok = hasWriteRoleExact(user, "Kuwait LMIS");
    return ok ? { allowed: true } : { allowed: false, reason: "Requires Kuwait LMIS write permission." };
  }
  if (canonical === "Taeshir") {
    const ok = hasWriteRoleExact(user, "Saudi Taeshir");
    return ok ? { allowed: true } : { allowed: false, reason: "Requires Saudi Taeshir write permission." };
  }
  if (canonical === "Telesign") {
    const ok = hasWriteRoleExact(user, "Kuwait Telesign");
    return ok ? { allowed: true } : { allowed: false, reason: "Requires Kuwait Telesign write permission." };
  }
  if (canonical === "Embassy") {
    const ok = hasWriteRoleExact(user, "Saudi Embassy");
    return ok ? { allowed: true } : { allowed: false, reason: "Requires Saudi Embassy write permission." };
  }
  if (canonical === "Kuwait Embassy") {
    const ok = hasWriteRoleExact(user, "Kuwait Embassy");
    return ok ? { allowed: true } : { allowed: false, reason: "Requires Kuwait Embassy write permission." };
  }

  return can(compatUser, "manageClearances")
    ? { allowed: true }
    : { allowed: false, reason: "You do not have write permission for this clearance step." };
}

function isRoleExplicitlyReadOnly(user: NonNullable<WorkflowActor>, roleName: string): boolean {
  const target = roleName.trim().toLowerCase();
  const roSet = new Set((user.read_only_roles || []).map((r) => String(r).trim().toLowerCase()));
  if (roSet.has(target)) return true;
  return (user.roles || []).some((r) => String(r).trim().toLowerCase() === `${target} (view)`);
}

function hasWriteRoleExact(user: NonNullable<WorkflowActor>, roleName: string): boolean {
  const target = roleName.trim().toLowerCase();
  const hasBase = (user.roles || []).some((r) => extractRoleName(r) === target);
  if (!hasBase) return false;
  return !isRoleExplicitlyReadOnly(user, roleName);
}

/**
 * Evaluates Applicant Registration (`Draft -> Registered`) gate.
 */
export function checkApplicantRegistrationGate(params: {
  applicant?: {
    status?: string | null;
    entry_track?: string | null;
    applicant_type?: string | null;
    destination_country?: string | null;
    muayena_agency?: string | null;
    medical_status?: string | null;
  } | null;
  corridorValid?: boolean;
  authUser?: WorkflowActor;
}): PrerequisiteCheckResult {
  const { applicant, corridorValid = true, authUser } = params;
  if (authUser !== undefined && (!authUser || !can(toAuthUserCompat(authUser), "registerApplicant"))) {
    return { allowed: false, reason: "Only Registrar, Manager, or Admin can register an applicant." };
  }

  const status = String(applicant?.status || "Draft").trim();
  if (status === "Cancelled") {
    return { allowed: false, reason: "Cancelled applicants must use Restart before registering again." };
  }

  const track = String(applicant?.entry_track || applicant?.applicant_type || "Standard").trim();
  const dest = String(applicant?.destination_country || "").trim();
  if (!dest || dest.toLowerCase() === "other" || !corridorValid) {
    return {
      allowed: false,
      reason: "Destination country must match an active destination in the system before registration.",
    };
  }

  if (track.toLowerCase() === "muayena" && !String(applicant?.muayena_agency || "").trim()) {
    return { allowed: false, reason: "A Muayena applicant must have an authorized agency selected." };
  }

  if (String(applicant?.medical_status || "").toUpperCase().trim() === "UNFIT") {
    return { allowed: false, reason: "Cannot register applicant: medical result is UNFIT." };
  }

  return { allowed: true };
}

/**
 * Evaluates Standard CV Generation (`Registered -> CV Generated`) gate.
 */
export function checkCvGenerationGate(params: {
  applicant?: {
    status?: string | null;
    applicant_state?: string | null;
    entry_track?: string | null;
    applicant_type?: string | null;
    medical_status?: string | null;
  } | null;
  authUser?: WorkflowActor;
}): PrerequisiteCheckResult {
  const { applicant, authUser } = params;
  if (authUser !== undefined && (!authUser || !can(toAuthUserCompat(authUser), "generateCv"))) {
    return { allowed: false, reason: "Requires CV, Registrar, Manager, or Admin write permission." };
  }

  const track = String(applicant?.entry_track || applicant?.applicant_type || "Standard").trim();
  if (track.toLowerCase() === "muayena") {
    return {
      allowed: false,
      reason: "Muayena candidates do not go through the Standard CV-generation path.",
    };
  }

  const status = String(applicant?.status || applicant?.applicant_state || "").trim();
  if (status === "Draft" || !status) {
    return { allowed: false, reason: "Applicant must be Registered before generating a CV." };
  }
  if (status === "Cancelled") {
    return { allowed: false, reason: "Cancelled applicants cannot generate a CV until restarted." };
  }

  if (String(applicant?.medical_status || "").toUpperCase().trim() === "UNFIT") {
    return { allowed: false, reason: "Cannot generate CV: candidate medical status is UNFIT." };
  }

  return { allowed: true };
}

/**
 * Evaluates Standard Agency Selection (`CV Generated -> Selected`) gate.
 */
export function checkStandardSelectionGate(params: {
  applicant?: {
    status?: string | null;
    applicant_state?: string | null;
    entry_track?: string | null;
    applicant_type?: string | null;
    medical_status?: string | null;
    active_placement?: string | null;
  } | null;
  authUser?: WorkflowActor;
}): PrerequisiteCheckResult {
  const { applicant, authUser } = params;
  if (authUser !== undefined) {
    const compatUser = authUser ? toAuthUserCompat(authUser) : null;
    const allowedRole =
      Boolean(compatUser) &&
      (hasRole(compatUser, "Manager") ||
        hasRole(compatUser, "Registrar") ||
        isAdminUser(compatUser));
    if (!allowedRole) {
      return { allowed: false, reason: "You do not have permission to select this candidate." };
    }
  }

  const track = String(applicant?.entry_track || applicant?.applicant_type || "Standard").trim();
  if (track.toLowerCase() === "muayena") {
    return {
      allowed: false,
      reason: "Muayena candidates must be assigned via the Muayena placement flow, not Standard agency selection.",
    };
  }

  if (applicant?.active_placement) {
    return { allowed: false, reason: "Candidate already has an active placement." };
  }

  const status = String(applicant?.status || applicant?.applicant_state || "").trim();
  if (status === "Cancelled") {
    return { allowed: false, reason: "Cancelled candidates cannot be selected." };
  }
  if (status !== "CV Generated" && status !== "Waiting to be Selected") {
    return {
      allowed: false,
      reason: "Standard candidate selection requires the applicant to reach CV Generated first.",
    };
  }

  if (String(applicant?.medical_status || "").toUpperCase().trim() === "UNFIT") {
    return { allowed: false, reason: "Cannot select candidate: medical result is UNFIT." };
  }

  return { allowed: true };
}

/**
 * Evaluates Muayena Placement Creation (`Registered -> Selected`).
 */
export function checkMuayenaPlacementGate(params: {
  applicant?: {
    status?: string | null;
    applicant_state?: string | null;
    entry_track?: string | null;
    applicant_type?: string | null;
    muayena_agency?: string | null;
    destination_country?: string | null;
    medical_status?: string | null;
    active_placement?: string | null;
  } | null;
  agencyCountry?: string | null;
  authUser?: WorkflowActor;
  isSpreadsheetUpload?: boolean;
}): PrerequisiteCheckResult {
  const { applicant, agencyCountry, authUser, isSpreadsheetUpload } = params;
  if (authUser !== undefined) {
    const compatUser = authUser ? toAuthUserCompat(authUser) : null;
    const canCreateMuayena =
      Boolean(authUser) &&
      (isAdminUser(compatUser) ||
        hasWriteRoleExact(authUser!, "Manager") ||
        hasWriteRoleExact(authUser!, "Registrar") ||
        hasWriteRoleExact(authUser!, "Contract Parser"));
    if (!canCreateMuayena) {
      return { allowed: false, reason: "Requires Registrar, Contract Parser, Manager, or Admin permission." };
    }
  }

  const track = String(applicant?.entry_track || applicant?.applicant_type || "").trim();
  if (track.toLowerCase() !== "muayena") {
    return { allowed: false, reason: "Only Muayena-track applicants can use Muayena placement creation." };
  }

  const status = String(applicant?.status || applicant?.applicant_state || "").trim();
  if (status === "Cancelled") {
    return { allowed: false, reason: "Cancelled applicants cannot enter Muayena placement until restarted." };
  }
  if (status === "Draft" || !status) {
    return { allowed: false, reason: "Applicant must be Registered before creating a Muayena placement." };
  }

  if (applicant?.active_placement) {
    return { allowed: false, reason: "Applicant already has an active placement." };
  }

  if (!isSpreadsheetUpload && !String(applicant?.muayena_agency || "").trim()) {
    return { allowed: false, reason: "Muayena placement requires an assigned foreign agency." };
  }

  if (
    agencyCountry &&
    applicant?.destination_country &&
    agencyCountry.trim().toLowerCase() !== applicant.destination_country.trim().toLowerCase()
  ) {
    return {
      allowed: false,
      reason: `Assigned Muayena agency country (${agencyCountry}) does not match candidate destination (${applicant.destination_country}).`,
    };
  }

  if (String(applicant?.medical_status || "").toUpperCase().trim() === "UNFIT") {
    return { allowed: false, reason: "Cannot create Muayena placement: medical result is UNFIT." };
  }

  return { allowed: true };
}

/**
 * Evaluates `Selected -> Processing` gate (Medical FIT or valid Registration FIT).
 */
export function checkAdvanceToProcessingGate(params: {
  applicant?: any;
  placement?: any;
  referenceDate?: Date;
}): PrerequisiteCheckResult {
  const { applicant, placement, referenceDate } = params;
  const status = String(placement?.status || "").trim();

  if (status === "Cancelled") {
    return { allowed: false, reason: "Cannot proceed: placement is Cancelled." };
  }
  if (status === "Departed") {
    return { allowed: false, reason: "Placement is already Departed." };
  }
  if (status !== "Selected") {
    return { allowed: false, reason: "Placement must be at Selected stage to advance to Processing." };
  }

  const eligibility = resolveSelectedMedicalEligibility(applicant, placement, referenceDate);
  if (!eligibility.isEligible) {
    return {
      allowed: false,
      canOverrideWithReason: true,
      reason: "Cannot proceed: the medical result must be FIT and valid.",
    };
  }

  return { allowed: true };
}

/**
 * Checks whether all mandatory corridor steps have reached their step-specific completion status.
 * Uses dynamic `get_corridor_steps` metadata when provided, skipping `is_mandatory === 0` steps.
 */
export function checkMandatoryCorridorStepsComplete(params: {
  destinationCountry?: string | null;
  steps?: Array<{ step_type?: string | null; status?: string | null; is_mandatory?: number | boolean | null }>;
  corridorSteps?: Array<{ step_type: string; is_mandatory?: number | boolean | null }>;
}): PrerequisiteCheckResult {
  const { destinationCountry, steps = [], corridorSteps } = params;

  const findMatchingStep = (targetType: string) => {
    const normTarget = normalizeCorridorStepType(targetType, destinationCountry).toLowerCase();
    return steps.find(
      (s) => normalizeCorridorStepType(s.step_type, destinationCountry).toLowerCase() === normTarget
    );
  };

  if (Array.isArray(corridorSteps) && corridorSteps.length > 0) {
    const mandatoryDefs = corridorSteps.filter(
      (c) => c.is_mandatory === undefined || c.is_mandatory === null || Boolean(Number(c.is_mandatory))
    );
    const incompleteNames: string[] = [];
    for (const def of mandatoryDefs) {
      const matched = findMatchingStep(def.step_type);
      if (!matched || !isClearanceStepComplete(matched, def.step_type, destinationCountry)) {
        incompleteNames.push(def.step_type);
      }
    }
    if (incompleteNames.length > 0) {
      return {
        allowed: false,
        canOverrideWithReason: true,
        reason: `Cannot advance to Stamped: one or more mandatory clearance steps remain incomplete (${incompleteNames.join(", ")}).`,
      };
    }
    return { allowed: true };
  }

  const mandatoryExisting = steps.filter(
    (s) => s.is_mandatory === undefined || s.is_mandatory === null || Boolean(Number(s.is_mandatory))
  );
  if (mandatoryExisting.length === 0) {
    return {
      allowed: false,
      canOverrideWithReason: true,
      reason: "Cannot advance to Stamped: no completed mandatory clearance steps found.",
    };
  }
  const incomplete = mandatoryExisting.filter((s) => !isClearanceStepComplete(s, s.step_type, destinationCountry));
  if (incomplete.length > 0) {
    return {
      allowed: false,
      canOverrideWithReason: true,
      reason: `Cannot advance to Stamped: one or more mandatory clearance steps remain incomplete (${incomplete.map((s) => s.step_type).join(", ")}).`,
    };
  }

  return { allowed: true };
}

/**
 * Evaluates `Processing -> Stamped` transition gate.
 */
export function checkAdvanceToStampedGate(params: {
  destinationCountry?: string | null;
  placement?: any;
  applicant?: any;
  steps?: Array<{ step_type?: string | null; status?: string | null; is_mandatory?: number | boolean | null }>;
  corridorSteps?: Array<{ step_type: string; is_mandatory?: number | boolean | null }>;
  referenceDate?: Date;
}): PrerequisiteCheckResult {
  const { destinationCountry, placement, applicant, steps = [], corridorSteps, referenceDate } = params;
  const status = String(placement?.status || "").trim();
  if (status === "Cancelled" || status === "Departed") {
    return { allowed: false, reason: `Cannot advance to Stamped: placement is ${status}.` };
  }
  if (status !== "Processing") {
    return { allowed: false, reason: "Placement must be in Processing before advancing to Stamped." };
  }

  const med = resolveSelectedMedicalEligibility(applicant, placement, referenceDate);
  if (!med.isEligible) {
    return {
      allowed: false,
      canOverrideWithReason: true,
      reason: "Cannot proceed: the medical result must be FIT and valid.",
    };
  }

  return checkMandatoryCorridorStepsComplete({
    destinationCountry,
    steps,
    corridorSteps,
  });
}

export interface ClearanceOperationCheckParams {
  action: "start" | "update" | "complete" | "submit" | "stamp" | "reject" | "reopen" | "edit_embassy_dates";
  stepType: string;
  destinationCountry?: string | null;
  placement?: any;
  applicant?: any;
  step?: {
    name?: string;
    step_type?: string | null;
    status?: string | null;
    lmis_status?: string | null;
    injaz_payment_status?: string | null;
    wakala_status?: string | null;
    is_mandatory?: number | boolean | null;
  } | null;
  allSteps?: Array<{
    step_type?: string | null;
    status?: string | null;
    is_mandatory?: number | boolean | null;
  }>;
  corridorSteps?: Array<{
    step_type: string;
    is_mandatory?: number | boolean | null;
  }>;
  injazPaymentStatus?: string | null;
  wakalaStatus?: string | null;
  overrideReason?: string | null;
  authUser?: WorkflowActor;
  referenceDate?: Date;
}

function isCorridorStepOptional(
  targetType: CanonicalStepType | string,
  destinationCountry: string | null | undefined,
  corridorSteps?: Array<{ step_type: string; is_mandatory?: number | boolean | null }>,
  allSteps?: Array<{ step_type?: string | null; is_mandatory?: number | boolean | null }>
): boolean {
  const norm = normalizeCorridorStepType(targetType, destinationCountry).toLowerCase();
  const def = corridorSteps?.find(
    (c) => normalizeCorridorStepType(c.step_type, destinationCountry).toLowerCase() === norm
  );
  if (def && def.is_mandatory !== undefined && def.is_mandatory !== null) {
    return !Boolean(Number(def.is_mandatory));
  }
  const actual = allSteps?.find(
    (s) => normalizeCorridorStepType(s.step_type, destinationCountry).toLowerCase() === norm
  );
  if (actual && actual.is_mandatory !== undefined && actual.is_mandatory !== null) {
    return !Boolean(Number(actual.is_mandatory));
  }
  return false;
}

/**
 * Central guard for all Clearance Step operations across workspaces, inline cells, drawers, modals & bulk actions.
 * Enforces:
 * - Role + corridor write permissions (rejects `(View)` and Medical Officer)
 * - Placement lifecycle (`Processing+` required; terminal `Cancelled`/`Departed` blocked except post-departure embassy dates)
 * - Applicable medical fitness (`FIT` & valid; `UNFIT`/expired/pending blocks downstream processing)
 * - Saudi LMIS || Taeshir parallel independence (neither blocks the other!)
 * - Kuwait sequential dependencies (`Kuwait LMIS` -> `Telesign` -> `Kuwait Embassy`; no Saudi Injaz/Wakala checks)
 * - Saudi Injaz `Paid` gate for Taeshir completion (`Printed` does NOT count as Paid)
 * - Saudi Wakala `Paid` gate before Embassy submit/stamp (unless Manager/Admin supplies explicit override_reason)
 * - Embassy step sequence (`Submitted` before `Stamped` / `Rejected` unless explicitly already Submitted)
 */
export function checkClearanceOperationGate(params: ClearanceOperationCheckParams): PrerequisiteCheckResult {
  const {
    action,
    stepType,
    destinationCountry,
    placement,
    applicant,
    step,
    allSteps = [],
    corridorSteps,
    injazPaymentStatus,
    wakalaStatus,
    overrideReason,
    authUser,
    referenceDate,
  } = params;

  const canonical = normalizeCorridorStepType(stepType || step?.step_type, destinationCountry);
  const isKuwait =
    isKuwaitCountry(destinationCountry) ||
    canonical === "Kuwait LMIS" ||
    canonical === "Telesign" ||
    canonical === "Kuwait Embassy";

  // 1. Permission check
  if (authUser !== undefined) {
    if (action === "reopen") {
      if (!authUser) {
        return { allowed: false, reason: "Only Manager or Admin can reopen a completed clearance step." };
      }
      const compatUser = toAuthUserCompat(authUser);
      if (!isAdminUser(compatUser) && !hasWriteRoleExact(authUser, "Manager")) {
        return { allowed: false, reason: "Only Manager or Admin can reopen a completed clearance step." };
      }
    }
    const perm = canUserOperateClearanceStep(authUser, canonical, destinationCountry);
    if (!perm.allowed) return perm;
  }

  // 2. Post-departure embassy submission/visa dates remain explicitly editable per backend contract
  if (action === "edit_embassy_dates") {
    if (canonical !== "Embassy" && canonical !== "Kuwait Embassy") {
      return { allowed: false, reason: "Visa and Embassy submission dates apply to Embassy steps only." };
    }
    return { allowed: true };
  }

  // 3. Reject is Embassy-only (both Saudi Embassy and Kuwait Embassy)
  if (action === "reject" && canonical !== "Embassy" && canonical !== "Kuwait Embassy") {
    return { allowed: false, reason: "Only Embassy clearance steps can be rejected." };
  }

  // 4. Placement lifecycle restrictions
  const plcStatus = String(placement?.status || "").trim();
  const plcLower = plcStatus.toLowerCase();
  if (plcLower === "cancelled" || plcLower === "departed") {
    return {
      allowed: false,
      reason: `Cannot modify clearance step: placement is ${plcStatus}.`,
    };
  }
  if (plcStatus === "Selected") {
    return {
      allowed: false,
      reason: "Cannot start or modify clearance steps before the placement enters Processing.",
    };
  }

  if (action === "reopen") {
    if (plcLower === "stamped" || plcLower === "ticketed") {
      return {
        allowed: false,
        reason: `Cannot reopen step: placement has already reached ${plcStatus}.`,
      };
    }
    if (!isClearanceStepTerminal(step, canonical, destinationCountry)) {
      return { allowed: false, reason: "Only terminal clearance steps need to be reopened." };
    }
    return { allowed: true };
  }

  // 5. Medical eligibility gate for active clearance operations (holds when not valid FIT)
  if (applicant || placement) {
    const med = resolveSelectedMedicalEligibility(applicant, placement, referenceDate);
    if (!med.isEligible) {
      return {
        allowed: false,
        reason: "Cannot proceed: the medical result must be FIT and valid.",
      };
    }
  }

  // 6. Terminal step guard
  if (step && isClearanceStepTerminal(step, canonical, destinationCountry)) {
    return {
      allowed: false,
      reason: `${canonical} step is already ${step.status} and cannot be modified without reopening.`,
    };
  }

  const findStep = (target: CanonicalStepType) =>
    allSteps.find((s) => normalizeCorridorStepType(s.step_type, destinationCountry) === target);

  // 7. Kuwait sequential rules (NO Saudi Injaz or Wakala dependencies)
  if (isKuwait) {
    const kuwaitLmis = findStep("Kuwait LMIS");
    const telesign = findStep("Telesign");

    if (canonical === "Telesign") {
      const lmisOptional = isCorridorStepOptional("Kuwait LMIS", destinationCountry, corridorSteps, allSteps);
      if (!lmisOptional && kuwaitLmis && !isClearanceStepComplete(kuwaitLmis, "Kuwait LMIS", destinationCountry)) {
        return {
          allowed: false,
          reason: "Cannot proceed with Telesign: Kuwait LMIS must reach Issued first.",
        };
      }
      return { allowed: true };
    }

    if (canonical === "Kuwait Embassy") {
      const lmisOptional = isCorridorStepOptional("Kuwait LMIS", destinationCountry, corridorSteps, allSteps);
      const telesignOptional = isCorridorStepOptional("Telesign", destinationCountry, corridorSteps, allSteps);

      if ((action === "submit" || action === "stamp") && !lmisOptional && kuwaitLmis && !isClearanceStepComplete(kuwaitLmis, "Kuwait LMIS", destinationCountry)) {
        return {
          allowed: false,
          reason: "Cannot submit or stamp Kuwait Embassy: Kuwait LMIS must reach Issued first.",
        };
      }
      if ((action === "submit" || action === "stamp") && !telesignOptional && telesign && !isClearanceStepComplete(telesign, "Telesign", destinationCountry)) {
        return {
          allowed: false,
          reason: "Cannot submit or stamp Kuwait Embassy: Telesign must reach Complete first.",
        };
      }
    }
  } else {
    // 8. Saudi Corridor rules:
    // CRITICAL EXCEPTION: LMIS Clearance and Taeshir run IN PARALLEL (neither waits for the other!)
    if (canonical === "Taeshir") {
      if (action === "complete") {
        const effPayment = String(injazPaymentStatus ?? step?.injaz_payment_status ?? "").trim().toLowerCase();
        if (effPayment !== "paid") {
          return {
            allowed: false,
            reason:
              effPayment === "printed"
                ? "Cannot complete Taeshir: the Injaz payment must be marked Paid (Printed does not count as Paid)."
                : "Cannot complete Taeshir: the Injaz payment must be marked Paid.",
          };
        }
      }
      return { allowed: true };
    }

    if (canonical === "Embassy" && (action === "submit" || action === "stamp")) {
      const lmis = findStep("LMIS Clearance");
      const taeshir = findStep("Taeshir");
      const lmisOptional = isCorridorStepOptional("LMIS Clearance", destinationCountry, corridorSteps, allSteps);
      const taeshirOptional = isCorridorStepOptional("Taeshir", destinationCountry, corridorSteps, allSteps);

      const unmetPreceding: string[] = [];
      if (!lmisOptional && lmis && !isClearanceStepComplete(lmis, "LMIS Clearance", destinationCountry)) {
        unmetPreceding.push("LMIS Clearance (Issued)");
      }
      if (!taeshirOptional && taeshir && !isClearanceStepComplete(taeshir, "Taeshir", destinationCountry)) {
        unmetPreceding.push("Taeshir (Complete)");
      }
      if (unmetPreceding.length > 0) {
        return {
          allowed: false,
          reason: `Cannot ${action === "stamp" ? "stamp" : "submit"} Embassy documents: preceding mandatory steps must complete first (${unmetPreceding.join(", ")}).`,
        };
      }

      const effWakala = String(wakalaStatus ?? step?.wakala_status ?? "").trim().toLowerCase();
      if (effWakala !== "paid") {
        const isMgmt =
          Boolean(authUser) &&
          (isAdminUser(toAuthUserCompat(authUser!)) ||
            (authUser!.roles?.some((r) => extractRoleName(r) === "manager") && !isRoleExplicitlyReadOnly(authUser!, "Manager")));
        const hasValidOverride = isMgmt && Boolean(overrideReason?.trim());
        if (!hasValidOverride) {
          return {
            allowed: false,
            canOverrideWithReason: isMgmt,
            reason:
              action === "stamp"
                ? "Cannot stamp Embassy documents: Wakala must be marked Paid."
                : "Cannot submit Embassy documents: Wakala must be marked Paid.",
          };
        }
      }
    }
  }

  // 9. Embassy Submit -> Stamp/Reject sequence
  if ((canonical === "Embassy" || canonical === "Kuwait Embassy") && (action === "stamp" || action === "reject")) {
    const stepStatus = String(step?.status || "Pending").trim().toLowerCase();
    if (stepStatus !== "submitted") {
      return {
        allowed: false,
        reason: `Embassy step must be Submitted before it can be ${action === "stamp" ? "Stamped" : "Rejected"}.`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Evaluates `Stamped -> Ticketed` transition gate.
 * Recording tickets before Stamped is blocked unless a Manager or Admin provides `overrideReason`.
 */
export function checkAdvanceToTicketedGate(params: {
  placement?: any;
  ticketNumber?: string | null;
  overrideReason?: string | null;
  authUser?: WorkflowActor;
}): PrerequisiteCheckResult {
  const { placement, ticketNumber, overrideReason, authUser } = params;
  const compatUser = authUser ? toAuthUserCompat(authUser) : null;
  if (authUser !== undefined) {
    if (!compatUser || (!can(compatUser, "manageTicketing") && !can(compatUser, "createTicket"))) {
      return { allowed: false, reason: "Only Ticketer, Manager, or Admin can record tickets." };
    }
  }

  const plcStatus = String(placement?.status || "").trim();
  const plcLower = plcStatus.toLowerCase();
  if (plcLower === "cancelled" || plcLower === "departed") {
    return { allowed: false, reason: `Cannot record ticket: placement is ${plcStatus}.` };
  }
  if (plcLower !== "stamped" && plcLower !== "ticketed") {
    const isMgmt =
      authUser !== undefined
        ? Boolean(
            compatUser &&
              (isAdminUser(compatUser) ||
                (authUser?.roles?.some((r) => extractRoleName(r) === "manager") &&
                  !isRoleExplicitlyReadOnly(authUser!, "Manager")))
          )
        : false;
    const hasOverride = Boolean(String(overrideReason || "").trim());
    if (!((isMgmt || (authUser === undefined && hasOverride)) && hasOverride)) {
      return {
        allowed: false,
        canOverrideWithReason: isMgmt,
        reason: isMgmt
          ? "Placement has not reached Stamped yet. Enter an override reason (Manager/Admin) to record ticketing early."
          : "Placement must reach Stamped before ticketing.",
      };
    }
  }

  const effTicket = ticketNumber !== undefined ? ticketNumber : placement?.ticket_number;
  if (isPlaceholderTicketNumber(effTicket)) {
    return { allowed: false, reason: "Cannot advance to Ticketed: a valid ticket number is required." };
  }

  return { allowed: true };
}

/**
 * Evaluates flight rescheduling gate (`record_reschedule`).
 * Requires placement at Ticketed with both a valid ticket number and flight date recorded first.
 */
export function checkRescheduleGate(params: {
  placement?: any;
  ticketNumber?: string | null;
  flightDate?: string | null;
  authUser?: WorkflowActor;
}): PrerequisiteCheckResult {
  const { placement, ticketNumber, flightDate, authUser } = params;
  if (authUser !== undefined) {
    const compatUser = authUser ? toAuthUserCompat(authUser) : null;
    if (!compatUser || (!can(compatUser, "manageTicketing") && !can(compatUser, "createTicket"))) {
      return { allowed: false, reason: "Only Ticketer, Manager, or Admin can reschedule flights." };
    }
  }

  const plcStatus = String(placement?.status || "").trim();
  const plcLower = plcStatus.toLowerCase();
  if (plcLower === "cancelled" || plcLower === "departed") {
    return { allowed: false, reason: `Cannot reschedule flight: placement is ${plcStatus}.` };
  }
  if (plcLower !== "ticketed") {
    return { allowed: false, reason: "Only Ticketed placements with an active ticket can be rescheduled." };
  }

  const effTicket = ticketNumber !== undefined ? ticketNumber : placement?.ticket_number;
  if (isPlaceholderTicketNumber(effTicket)) {
    return { allowed: false, reason: "Cannot reschedule: record a valid ticket number first." };
  }

  const effFlightDate = String(flightDate !== undefined ? flightDate : placement?.flight_date || "").trim();
  if (!parseLocalCalendarDay(effFlightDate)) {
    return { allowed: false, reason: "Cannot reschedule: record a flight date first." };
  }

  return { allowed: true };
}

/**
 * Male applicants are exempt from the pre-departure Medical 2 requirement.
 * Female, Other, and unknown genders strictly retain Medical 2 FIT validation.
 */
export function isMedical2ExemptForGender(gender?: string | null): boolean {
  return String(gender || "").trim().toLowerCase() === "male";
}

/**
 * Evaluates `Ticketed -> Departed` transition gate.
 * - Placement must be Ticketed with a valid ticket number and flight date on/before today.
 * - Any recorded Medical 2 UNFIT result blocks departure regardless of gender.
 * - Female/Other/unknown applicants require explicit Medical 2 FIT; Male applicants do not.
 */
export function checkConfirmDepartureGate(params: {
  placement?: any;
  applicant?: { gender?: string | null } | null;
  gender?: string | null;
  ticketNumber?: string | null;
  flightDate?: string | null;
  medical2Status?: string | null;
  authUser?: WorkflowActor;
  referenceDate?: Date;
}): PrerequisiteCheckResult {
  const { placement, applicant, gender, ticketNumber, flightDate, medical2Status, authUser, referenceDate } = params;
  if (authUser !== undefined) {
    const compatUser = authUser ? toAuthUserCompat(authUser) : null;
    if (!compatUser || (!can(compatUser, "manageTicketing") && !can(compatUser, "createDeparture"))) {
      return { allowed: false, reason: "Only Ticketer, Manager, or Admin can confirm departure." };
    }
  }

  const plcStatus = String(placement?.status || "").trim();
  const plcLower = plcStatus.toLowerCase();
  if (plcLower === "cancelled") {
    return { allowed: false, reason: "Cancelled placements cannot depart." };
  }
  if (plcLower === "departed") {
    return { allowed: false, reason: "Placement is already Departed." };
  }
  if (plcLower !== "ticketed") {
    return { allowed: false, reason: "Placement must be Ticketed before confirming departure." };
  }

  const effTicket = ticketNumber !== undefined ? ticketNumber : placement?.ticket_number;
  if (isPlaceholderTicketNumber(effTicket)) {
    return { allowed: false, reason: "Cannot confirm departure: a valid ticket number is required." };
  }

  const effFlightDate = String(flightDate !== undefined ? flightDate : placement?.flight_date || "").trim();
  const parsedFlightDay = parseLocalCalendarDay(effFlightDate);
  if (!parsedFlightDay) {
    return { allowed: false, reason: "Cannot confirm departure: flight date must be recorded first." };
  }
  const daysUntilFlight = getCalendarDaysRemaining(effFlightDate, referenceDate ?? new Date());
  if (daysUntilFlight !== null && daysUntilFlight > 0) {
    return {
      allowed: false,
      reason: `Cannot confirm departure before flight date (${formatLocalIsoDate(parsedFlightDay)}).`,
    };
  }

  const effMed2 = String(medical2Status ?? placement?.medical_2_status ?? "").toUpperCase().trim();
  if (effMed2 === "UNFIT") {
    return {
      allowed: false,
      reason: "Cannot confirm departure: recorded Medical 2 result is UNFIT.",
    };
  }

  const effGender = gender ?? applicant?.gender ?? placement?.applicant_gender ?? placement?.gender;
  if (!isMedical2ExemptForGender(effGender)) {
    if (effMed2 !== "FIT") {
      return {
        allowed: false,
        canOverrideWithReason: true,
        reason: "Cannot confirm departure: pre-departure Medical 2 must be FIT.",
      };
    }
  }

  return { allowed: true };
}

/**
 * Evaluates Applicant/Placement Cancellation availability.
 */
export function checkCancelCaseGate(params: {
  applicantStatus?: string | null;
  placementStatus?: string | null;
  reason?: string | null;
  authUser?: WorkflowActor;
}): PrerequisiteCheckResult {
  const { applicantStatus, placementStatus, reason, authUser } = params;
  if (authUser !== undefined) {
    const compatUser = authUser ? toAuthUserCompat(authUser) : null;
    const canCancel = Boolean(
      compatUser &&
        (can(compatUser, "registerApplicant") || can(compatUser, "manageClearances") || isAdminUser(compatUser))
    );
    if (!canCancel) {
      return { allowed: false, reason: "You do not have permission to cancel this case." };
    }
  }

  const appLower = String(applicantStatus || "").trim().toLowerCase();
  const plcLower = String(placementStatus || "").trim().toLowerCase();
  if (plcLower === "departed") {
    return { allowed: false, reason: "Departed placements are terminal and cannot be cancelled." };
  }
  if (appLower === "cancelled" || plcLower === "cancelled") {
    return { allowed: false, reason: "Case is already Cancelled." };
  }
  if (appLower === "draft" && !plcLower) {
    return { allowed: false, reason: "Draft applicants cannot be cancelled." };
  }
  if (reason !== undefined && !String(reason || "").trim()) {
    return { allowed: false, reason: "A written cancellation reason is required." };
  }

  return { allowed: true };
}
