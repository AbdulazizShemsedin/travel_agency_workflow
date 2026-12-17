import { V2LiveAlertItem, unsubscribeFromPushV2 } from "@/lib/api/v2/notifications";
import { stripRecordIds } from "@/lib/utils/display-id";

export type NotificationPriorityKey =
  | "critical"
  | "high_flight"
  | "high_expiry"
  | "high_deadline"
  | "normal"
  | "info";

export interface NotificationPriorityMeta {
  rank: number;
  key: NotificationPriorityKey;
  label: string;
  toastVariant: "error" | "warning" | "info";
  shouldToast: boolean;
}

export interface NotificationTargetMeta {
  href: string;
  label: string;
  category:
    | "flight"
    | "visa"
    | "medical"
    | "injaz"
    | "wakala"
    | "replacement"
    | "ban"
    | "complaint"
    | "contract"
    | "passport"
    | "appointment"
    | "general";
}

export function getAlertStableKey(alert: Partial<V2LiveAlertItem> | null | undefined): string {
  if (!alert) return "";
  const explicit = String(alert.alert_key || alert.name || "").trim();
  if (explicit) return explicit;
  return [
    String(alert.type || "alert").trim(),
    String(alert.title || "").trim(),
    String(alert.created_at || alert.creation || "").trim(),
  ].join("::");
}

export function isAlertUnread(alert: Partial<V2LiveAlertItem> | null | undefined): boolean {
  if (!alert) return false;
  return !Boolean(alert.read) && !Boolean(alert.dismissed);
}

/**
 * Normalizes a potentially relative deep link and blocks unsafe non-relative schemes.
 */
export function sanitizeInternalRoute(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

/** An upcoming flight or departure, however the backend words it. A completed departure is not one. */
function isUpcomingFlightAlert(type: string, combined: string): boolean {
  return (
    type.startsWith("flight") ||
    /\bdeparture_(reminder|due|soon|date)\b/.test(type) ||
    /\b(flight|departure|departs?)\b[^.]{0,20}?\b(today|tomorrow|in\s+\d+\s+days?)\b/.test(combined)
  );
}

/**
 * Classifies server-backed notifications according to operational priority order:
 * 1. Critical — Flight today or tomorrow
 * 2. High — Flight in 2-3 days
 * 3. High — Visa or medical expiry imminent
 * 4. High — Urgent appointments / critical clearance deadlines
 * 5. Normal — Other warnings & outstanding operational actions
 * 6. Info — Routine updates
 */
export function classifyNotificationPriority(
  alert: Partial<V2LiveAlertItem> | null | undefined
): NotificationPriorityMeta {
  const type = String(alert?.type || "").toLowerCase();
  const title = String(alert?.title || "").toLowerCase();
  const body = String(alert?.body || alert?.description || "").toLowerCase();
  const severity = String(alert?.severity || "").toLowerCase();
  const backendPriority = String((alert as any)?.priority || (alert as any)?.urgency || "").toLowerCase();
  const combined = `${type} ${title} ${body}`;

  const daysUntilFlight =
    typeof (alert as any)?.days_until_flight === "number"
      ? (alert as any).days_until_flight
      : undefined;

  const isFlightAlert = isUpcomingFlightAlert(type, combined);

  const isFlightTodayOrTomorrow =
    (isFlightAlert && /\b(today|tomorrow|in\s+1\s+day)\b/.test(combined)) ||
    type === "flight_today" ||
    type === "flight_tomorrow" ||
    type === "flight_0d" ||
    type === "flight_1d" ||
    (daysUntilFlight !== undefined && daysUntilFlight <= 1 && daysUntilFlight >= 0) ||
    /\bflight\b.*\b(today|tomorrow|0\s*days?|1\s*day)\b/.test(combined) ||
    /\b(flight\s+today|flight\s+tomorrow|flight\s+is\s+today)\b/.test(combined);

  if (isFlightTodayOrTomorrow) {
    return {
      rank: 1,
      key: "critical",
      label: "Critical Flight",
      toastVariant: "error",
      shouldToast: true,
    };
  }

  const isFlightSoon =
    isFlightAlert ||
    (daysUntilFlight !== undefined && daysUntilFlight >= 2 && daysUntilFlight <= 3) ||
    /\bflight\s+in\s+[23]\s+days?\b/.test(combined) ||
    /\b[23]\s*days?\b.*\bflight\b/.test(combined) ||
    (/\bflight\b/.test(type) && /\bdeparture\b|\bticket\b|\bflight\b/.test(combined));

  if (isFlightSoon) {
    return {
      rank: 2,
      key: "high_flight",
      label: "Flight Soon",
      toastVariant: "error",
      shouldToast: true,
    };
  }

  const isVisaOrMedical =
    type.includes("visa_deadline") ||
    type.includes("visa") ||
    type.includes("medical") ||
    type.includes("unfit") ||
    type.includes("passport_expiry") ||
    (type.includes("passport") && combined.includes("expir")) ||
    /\bvisa\s*(deadline|expir|valid)|\bmedical\s*(expir|unfit|fit|due)|\bpassport\s*(expir|valid)\b/.test(combined);

  if (isVisaOrMedical) {
    // The alert's own type decides; visa and medical texts usually quote the passport number too.
    const subject = /visa|medical|unfit|passport/.exec(type)?.[0] ?? /visa|medical|passport/.exec(combined)?.[0];
    const label =
      subject === "passport" ? "Passport Expiry" : subject === "visa" ? "Visa Expiry" : "Medical Alert";
    return {
      rank: 3,
      key: "high_expiry",
      label,
      toastVariant: severity === "urgent" || backendPriority === "critical" ? "error" : "warning",
      shouldToast: true,
    };
  }

  const isCvContractFollowup =
    type.includes("cv_contract") ||
    type.includes("cv_to_contract") ||
    type.includes("cv_30") ||
    type.includes("contract_followup") ||
    (/\b30\s*days?\b/.test(combined) && combined.includes("cv") && combined.includes("contract"));

  if (isCvContractFollowup) {
    return {
      rank: 4,
      key: "high_deadline",
      label: "Contract Follow-up",
      toastVariant: severity === "urgent" ? "error" : "warning",
      shouldToast: true,
    };
  }

  const isUrgentDeadline =
    type.includes("taeshir") ||
    type.includes("injaz") ||
    type.includes("wakala") ||
    type.includes("police_ashara") ||
    type.includes("appointment") ||
    type.includes("contract_age") ||
    type.includes("replacement_owed") ||
    type.includes("country_ban") ||
    severity === "urgent" ||
    backendPriority === "high" ||
    backendPriority === "critical" ||
    /\b(appointment|missed|overdue|deadline|wakala|injaz|ashara|replacement owed)\b/.test(combined);

  if (isUrgentDeadline) {
    return {
      rank: 4,
      key: "high_deadline",
      label: "Urgent Action",
      toastVariant: severity === "urgent" ? "error" : "warning",
      shouldToast: true,
    };
  }

  if (
    type.includes("lmis_status") ||
    type.includes("lmis_import") ||
    type.includes("lmis_issued") ||
    type.includes("lmis_rejected")
  ) {
    return {
      rank: 4,
      key: "high_deadline",
      label: "LMIS Update",
      toastVariant: type.includes("reject") || severity === "urgent" ? "warning" : "info",
      shouldToast: true,
    };
  }

  if (type.includes("contract_end") || severity === "warning" || backendPriority === "normal") {
    return {
      rank: 5,
      key: "normal",
      label: type.includes("contract_end") ? "Contract End Date" : "Warning",
      toastVariant: "warning",
      shouldToast: false,
    };
  }

  return {
    rank: 6,
    key: "info",
    label: "Update",
    toastVariant: "info",
    shouldToast: false,
  };
}

/**
 * Formats flight reminder titles and bodies cleanly without internal record IDs.
 */
export function formatFlightReminderDisplay(params: {
  applicantName?: string | null;
  passportNumber?: string | null;
  flightDate?: string | null;
  flightTime?: string | null;
  daysUntilFlight: number;
}): { title: string; body: string } {
  const cleanName = sanitizeNotificationText(params.applicantName, "Candidate");
  const cleanPassport = sanitizeNotificationText(params.passportNumber);
  const identity = cleanPassport ? `${cleanName} (${cleanPassport})` : cleanName;

  let prefix = `FLIGHT IN ${params.daysUntilFlight} DAYS`;
  if (params.daysUntilFlight <= 0) {
    prefix = "FLIGHT TODAY";
  } else if (params.daysUntilFlight === 1) {
    prefix = "FLIGHT TOMORROW";
  } else if (params.daysUntilFlight === 2) {
    prefix = "FLIGHT IN 2 DAYS";
  } else if (params.daysUntilFlight === 3) {
    prefix = "FLIGHT IN 3 DAYS";
  }

  const whenParts = [params.flightDate?.trim(), params.flightTime?.trim()].filter(Boolean);
  const whenText = whenParts.length > 0 ? whenParts.join(" at ") : "Scheduled flight date";

  return {
    title: `${prefix} — ${cleanName}`,
    body: `${identity} departs on ${whenText}. Confirm ticket and pre-departure readiness.`,
  };
}

/**
 * Resolves the authorized destination route and semantic category for any notification alert.
 */
export function resolveNotificationTarget(
  alert: Partial<V2LiveAlertItem> | null | undefined,
  _options?: { isAgency?: boolean }
): NotificationTargetMeta {
  const type = String(alert?.type || "").toLowerCase();
  const title = String(alert?.title || "").toLowerCase();
  const body = String(alert?.body || alert?.description || "").toLowerCase();
  const combined = `${type} ${title} ${body}`;
  const rawUrl = sanitizeInternalRoute(alert?.url);
  const hasSpecificRecordUrl =
    Boolean(rawUrl) &&
    rawUrl !== "/notifications" &&
    rawUrl !== "/workspaces" &&
    rawUrl !== "/applicants";

  if (isUpcomingFlightAlert(type, combined) || /\bflight\b.*\b(today|tomorrow|days?|depart|schedule)\b/.test(combined)) {
    const flightUrl =
      rawUrl && (rawUrl.includes("/follow-up") || rawUrl.includes("tab=departure"))
        ? rawUrl
        : "/workspaces?tab=departure";
    return {
      href: flightUrl,
      label: "Open Follow-up",
      category: "flight",
    };
  }

  if (type.includes("visa_deadline") || type.includes("visa") || /\bvisa\s*(deadline|expir|valid)\b/.test(combined)) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=embassy",
      label: "Open Follow-up",
      category: "visa",
    };
  }

  if (type.includes("replacement_owed") || type.includes("replacement")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=follow_up",
      label: "View Replacements",
      category: "replacement",
    };
  }

  if (type.includes("medical") || type.includes("unfit")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=medical",
      label: "Open Medical Gate",
      category: "medical",
    };
  }

  if (type.includes("injaz") || type.includes("taeshir")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=injaz",
      label: "Open Follow-up",
      category: "injaz",
    };
  }

  if (type.includes("wakala")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=embassy",
      label: "Open Follow-up",
      category: "wakala",
    };
  }

  if (type.includes("ban") || combined.includes("country ban")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=ban_requests",
      label: "Review Ban Request",
      category: "ban",
    };
  }

  if (type.includes("complaint")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/complaints",
      label: "View Complaint",
      category: "complaint",
    };
  }

  if (
    type.includes("cv_contract") ||
    type.includes("cv_to_contract") ||
    type.includes("cv_30") ||
    type.includes("contract_followup")
  ) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=follow_up",
      label: "Check Contract Status",
      category: "contract",
    };
  }

  if (type.includes("passport_expiry") || (type.includes("passport") && combined.includes("expir"))) {
    return {
      href: rawUrl || "/notifications",
      label: "View Passport Expiry Alert",
      category: "passport",
    };
  }

  if (type.includes("contract_end")) {
    return {
      href: rawUrl || "/notifications",
      label: "Review Contract End Date",
      category: "contract",
    };
  }

  if (type.includes("contract")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=lms",
      label: "Review Contract Status",
      category: "contract",
    };
  }

  if (type.includes("appointment") || type.includes("ashara")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/workspaces?tab=lms",
      label: "Open Clearance Step",
      category: "appointment",
    };
  }

  if (type.includes("lmis")) {
    return {
      href: hasSpecificRecordUrl ? rawUrl! : "/applicants?tab=follow_up",
      label: "Open Follow-up",
      category: "general",
    };
  }

  return {
    href: rawUrl || "/workspaces",
    label: "View Details",
    category: "general",
  };
}

/**
 * Strips internal record IDs from notification display strings and ensures candidate identity stays clean.
 */
export function sanitizeNotificationText(text?: string | null, fallback: string = ""): string {
  const cleaned = stripRecordIds(text || "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || fallback;
}

/**
 * Sorts live alerts by priority rank (Critical Flight -> High Flight -> Visa/Medical Expiry ->
 * Urgent Deadlines -> Normal -> Info), unread first, then newest backend timestamp string.
 */
export function sortLiveAlertsByPriority<T extends Partial<V2LiveAlertItem>>(alerts: T[]): T[] {
  return [...alerts].sort((a, b) => {
    const prioA = classifyNotificationPriority(a).rank;
    const prioB = classifyNotificationPriority(b).rank;
    if (prioA !== prioB) return prioA - prioB;

    const unreadA = isAlertUnread(a) ? 0 : 1;
    const unreadB = isAlertUnread(b) ? 0 : 1;
    if (unreadA !== unreadB) return unreadA - unreadB;

    const tsA = String(a.created_at || a.creation || "");
    const tsB = String(b.created_at || b.creation || "");
    return tsB.localeCompare(tsA);
  });
}

// ---------------------------------------------------------------------------
// Cross-tab, reload-safe live-alert toast deduplication (server-backed alerts only)
// ---------------------------------------------------------------------------

const sessionToastedAlertKeys = new Map<string, Set<string>>();
let toastBroadcastChannel: BroadcastChannel | null = null;

function getSessionSeenSet(userKey: string): Set<string> {
  const normalizedUser = (userKey || "anon").toLowerCase().trim();
  let set = sessionToastedAlertKeys.get(normalizedUser);
  if (!set) {
    set = new Set<string>();
    if (typeof window !== "undefined") {
      try {
        const raw = window.sessionStorage.getItem(`go_live_toasts:${normalizedUser}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.forEach((k) => {
              if (typeof k === "string" && k) set!.add(k);
            });
          }
        }
      } catch {
        // Ignore sessionStorage read errors
      }
    }
    sessionToastedAlertKeys.set(normalizedUser, set);
  }
  return set;
}

function markKeyAsToasted(userKey: string, key: string): void {
  const normalizedUser = (userKey || "anon").toLowerCase().trim();
  const set = getSessionSeenSet(normalizedUser);
  set.add(key);

  if (typeof window !== "undefined") {
    try {
      const capped = Array.from(set).slice(-200);
      window.sessionStorage.setItem(`go_live_toasts:${normalizedUser}`, JSON.stringify(capped));
    } catch {
      // Ignore sessionStorage write errors
    }

    try {
      if (!toastBroadcastChannel && "BroadcastChannel" in window) {
        toastBroadcastChannel = new BroadcastChannel("go_live_alert_toast_dedup");
        toastBroadcastChannel.onmessage = (event) => {
          const payload = event.data;
          if (payload && typeof payload.userKey === "string" && Array.isArray(payload.keys)) {
            const targetSet = getSessionSeenSet(payload.userKey);
            payload.keys.forEach((k: string) => targetSet.add(k));
          }
        };
      }
      toastBroadcastChannel?.postMessage({ userKey: normalizedUser, keys: [key] });
    } catch {
      // Ignore BroadcastChannel unavailability
    }
  }
}

export function hasAlertKeyBeenSeen(userKey: string, key: string): boolean {
  if (!key) return false;
  return getSessionSeenSet(userKey).has(key);
}

export function markAlertKeysDelivered(userKey: string, keys: string[]): void {
  const validKeys = keys.map((k) => String(k || "").trim()).filter(Boolean);
  for (const key of validKeys) {
    markKeyAsToasted(userKey, key);
  }
}

export function resetSessionToastDeduplication(userKey?: string): void {
  if (userKey) {
    const normalized = userKey.toLowerCase().trim();
    sessionToastedAlertKeys.delete(normalized);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(`go_live_toasts:${normalized}`);
      } catch {
        // Ignore
      }
    }
    return;
  }
  sessionToastedAlertKeys.clear();
}

/**
 * Returns unread, server-backed alerts that deserve an in-app toast and have not
 * already been toasted for this user in this browser session / tab group.
 */
export function selectLiveAlertsToToast(
  alerts: V2LiveAlertItem[],
  userKey: string,
  maxIndividual: number = 2
): { toShow: V2LiveAlertItem[]; overflowCount: number } {
  if (!Array.isArray(alerts) || alerts.length === 0) {
    return { toShow: [], overflowCount: 0 };
  }

  const seenSet = getSessionSeenSet(userKey);
  const candidates = sortLiveAlertsByPriority(alerts).filter((alert) => {
    if (!isAlertUnread(alert)) return false;
    const key = getAlertStableKey(alert);
    if (!key || seenSet.has(key)) return false;
    const priority = classifyNotificationPriority(alert);
    return priority.shouldToast;
  });

  if (candidates.length === 0) {
    return { toShow: [], overflowCount: 0 };
  }

  candidates.forEach((alert) => {
    markKeyAsToasted(userKey, getAlertStableKey(alert));
  });

  return {
    toShow: candidates.slice(0, maxIndividual),
    overflowCount: Math.max(0, candidates.length - maxIndividual),
  };
}

/**
 * Unsubscribes the current browser Web Push subscription on both backend and browser.
 * Safe to invoke during sign-out or manual push disable so a shared browser never leaks pushes.
 */
export async function unsubscribeBrowserPushSafely(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem("push_notifications_enabled", "false");
  } catch {
    // Ignore storage errors
  }
  if (!("serviceWorker" in navigator)) return;

  try {
    const reg =
      (await navigator.serviceWorker.getRegistration("/sw.js")) ||
      (await navigator.serviceWorker.getRegistration());
    if (!reg?.pushManager) return;

    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;

    try {
      await unsubscribeFromPushV2(sub.endpoint);
    } catch {
      // Proceed to remove browser subscription even if server token already expired
    }

    try {
      await sub.unsubscribe();
    } catch {
      // Ignore browser unsubscribe errors
    }
  } catch {
    // Never block sign-out on service worker lookup errors
  }
}

export interface CvContractFollowupEvaluation {
  evaluable: boolean;
  shouldNotify: boolean;
  resolved: boolean;
  elapsedDays: number | null;
  dedupKey: string | null;
  reason?: string;
}

/**
 * Evaluates whether the 30-day CV-generation-to-contract-sent follow-up rule triggers.
 * Strictly requires an authoritative CV generation date (never `Applicant.modified`)
 * and an explicit contract-sent state. Returns `evaluable: false` when required backend
 * fields are absent rather than guessing from non-authoritative fields.
 */
export function evaluateCvToContractFollowupEligibility(params: {
  applicantName?: string | null;
  entryTrack?: string | null;
  applicantStatus?: string | null;
  placementStatus?: string | null;
  cycleNumber?: number | null;
  cvRecord?: string | null;
  cvGeneratedOn?: string | null;
  contractSent?: boolean | null;
  contractSentAt?: string | null;
  thresholdDays?: number;
  referenceDate?: Date;
}): CvContractFollowupEvaluation {
  const {
    applicantName,
    entryTrack,
    applicantStatus,
    placementStatus,
    cycleNumber = 1,
    cvRecord,
    cvGeneratedOn,
    contractSent,
    contractSentAt,
    thresholdDays = 30,
    referenceDate = new Date(),
  } = params;

  const trackLower = String(entryTrack || "").trim().toLowerCase();
  if (trackLower === "muayena") {
    return { evaluable: true, shouldNotify: false, resolved: false, elapsedDays: null, dedupKey: null, reason: "Muayena track does not generate a CV." };
  }

  const appLower = String(applicantStatus || "").trim().toLowerCase();
  const plcLower = String(placementStatus || "").trim().toLowerCase();
  if (appLower === "cancelled" || plcLower === "cancelled" || plcLower === "departed") {
    return { evaluable: true, shouldNotify: false, resolved: true, elapsedDays: null, dedupKey: null, reason: `Excluded status (${placementStatus || applicantStatus}).` };
  }

  const dateMatch = String(cvGeneratedOn || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) {
    return {
      evaluable: false,
      shouldNotify: false,
      resolved: false,
      elapsedDays: null,
      dedupKey: null,
      reason: "Authoritative CV generation timestamp is not available.",
    };
  }

  if (contractSent === undefined && contractSentAt === undefined) {
    return {
      evaluable: false,
      shouldNotify: false,
      resolved: false,
      elapsedDays: null,
      dedupKey: null,
      reason: "Authoritative contract-sent state is not available.",
    };
  }

  const cycle = Number.isFinite(Number(cycleNumber)) && Number(cycleNumber) > 0 ? Math.trunc(Number(cycleNumber)) : 1;
  const dedupKey = applicantName
    ? `cv_contract_followup:${applicantName.trim()}:cycle_${cycle}:${cvRecord ? cvRecord.trim() : dateMatch[0]}`
    : null;

  const isContractCompleted = Boolean(contractSent) || Boolean(String(contractSentAt || "").trim());
  if (isContractCompleted) {
    return { evaluable: true, shouldNotify: false, resolved: true, elapsedDays: null, dedupKey, reason: "Contract already sent/completed." };
  }

  const cvUtcMs = Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]));
  const refUtcMs = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const elapsedDays = Math.floor((refUtcMs - cvUtcMs) / (1000 * 60 * 60 * 24));

  if (elapsedDays < thresholdDays) {
    return { evaluable: true, shouldNotify: false, resolved: false, elapsedDays, dedupKey };
  }

  return { evaluable: true, shouldNotify: true, resolved: false, elapsedDays, dedupKey };
}
