import type {
  V2LmisCheckRow,
  V2LmisImport,
  V2LmisImportListItem,
  V2LmisImportRow,
  V2LmisReportImport,
  V2LmisReportRow,
} from "@/lib/api/v2/lmisImport";
import { sanitizeNotificationText } from "@/lib/notifications/presentation";

export type LmisImportSourceLabel = "LMIS Contracts" | "LMIS Status Report";

export interface LmisStatusTransitionItem {
  key: string;
  applicantId: string | null;
  applicantName: string;
  passportNumber: string | null;
  previousStatus: string | null;
  newStatus: string;
  sourceLabel: LmisImportSourceLabel;
  importName: string | null;
  batchId: string | null;
}

export interface LmisStatusToastPayload {
  id: string;
  variant: "success" | "warning";
  title: string;
  description: string;
  actionLabel: string;
  actionHref: string;
  transitions: LmisStatusTransitionItem[];
}

function normalizeStatusToken(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function cleanDisplayStatus(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function resolveImportSourceLabel(params: {
  explicitSource?: string | null;
  explicitType?: string | null;
  row?: Partial<V2LmisImportRow>;
}): LmisImportSourceLabel {
  const hint = `${params.explicitSource || ""} ${params.explicitType || ""}`.toLowerCase();
  if (hint.includes("report")) return "LMIS Status Report";
  if (hint.includes("contract")) return "LMIS Contracts";

  if (
    params.row &&
    (params.row.previous_lmis_status ||
      params.row.report_status ||
      (params.row.lmis_status && normalizeStatusToken(params.row.lmis_status) !== "issued"))
  ) {
    return "LMIS Status Report";
  }
  return "LMIS Contracts";
}

function isStatusOnlyLaborIdUpdate(
  row: Partial<V2LmisImportRow>,
  previousStatus: string | null,
  newStatus: string | null
): boolean {
  if (row.issued_now === false) return true;
  if (row.already_issued === true && row.issued_now !== true) return true;

  if (Array.isArray(row.updated_fields) && row.updated_fields.length > 0) {
    const normalizedFields = row.updated_fields.map((f) => String(f || "").trim().toLowerCase());
    const touchedStatus = normalizedFields.some(
      (f) => f === "status" || f === "lmis_status" || f === "step_status" || f === "issued"
    );
    if (normalizedFields.includes("labor_id") && !touchedStatus && row.issued_now !== true) {
      return true;
    }
  }

  if (row.labor_id_replaced === true && row.issued_now !== true) {
    if (!previousStatus || !newStatus) return true;
    if (normalizeStatusToken(previousStatus) === normalizeStatusToken(newStatus)) return true;
  }

  return false;
}

function formatApplicantDisplayName(
  fullName?: string | null,
  fallbackName?: string | null
): string {
  const raw = fullName || fallbackName || "Applicant";
  return sanitizeNotificationText(raw, "Applicant");
}

/**
 * Extracts real applicant LMIS status transitions from a committed `get_lmis_import` /
 * `import_lmis_contracts` payload. Excludes dry-runs, replayed imports, unchanged rows,
 * errors/unmatched rows, and Labor-ID-only corrections.
 */
export function extractLmisStatusChangesFromImport(
  batch: Partial<V2LmisImport> | null | undefined
): LmisStatusTransitionItem[] {
  if (!batch || batch.dry_run || batch.replayed || !Array.isArray(batch.rows)) {
    return [];
  }

  const importName = batch.import ? String(batch.import).trim() : null;
  const batchId = batch.batch_id ? String(batch.batch_id).trim() : null;
  const transitions: LmisStatusTransitionItem[] = [];

  for (const row of batch.rows) {
    const resultToken = normalizeStatusToken(row?.result);
    if (
      resultToken !== "changed" &&
      resultToken !== "updated" &&
      resultToken !== "issued"
    ) {
      continue;
    }
    if ((row as { issued_now?: boolean })?.issued_now === false && resultToken === "issued") {
      continue;
    }

    const sourceLabel = resolveImportSourceLabel({
      explicitSource: batch.source,
      explicitType: batch.import_type,
      row,
    });

    const previousStatus = cleanDisplayStatus(row.previous_lmis_status ?? row.previous_status);
    const explicitNewStatus = cleanDisplayStatus(row.lmis_status ?? row.report_status);
    const newStatus =
      explicitNewStatus ||
      (sourceLabel === "LMIS Contracts" || resultToken === "issued" ? "Issued" : null);

    if (!newStatus) continue;
    if (previousStatus && normalizeStatusToken(previousStatus) === normalizeStatusToken(newStatus)) {
      continue;
    }
    if (isStatusOnlyLaborIdUpdate(row, previousStatus, newStatus)) {
      continue;
    }

    const applicantId = cleanDisplayStatus(row.applicant);
    const passportNumber = cleanDisplayStatus(row.passport_number);
    const applicantName = formatApplicantDisplayName(row.full_name, row.labor_name);
    const dedupSeed = `${importName || batchId || "import"}:${row.line ?? ""}:${applicantId || passportNumber || applicantName}:${normalizeStatusToken(previousStatus)}->${normalizeStatusToken(newStatus)}`;

    transitions.push({
      key: dedupSeed,
      applicantId,
      applicantName,
      passportNumber,
      previousStatus,
      newStatus,
      sourceLabel,
      importName,
      batchId,
    });
  }

  return transitions;
}

/**
 * Extracts real applicant LMIS status transitions from a committed `import_lmis_report` payload.
 */
export function extractLmisStatusChangesFromReport(
  report: Partial<V2LmisReportImport> | null | undefined,
  batchKey?: string
): LmisStatusTransitionItem[] {
  if (!report || report.dry_run || !Array.isArray(report.rows)) {
    return [];
  }

  const transitions: LmisStatusTransitionItem[] = [];
  for (const row of report.rows as V2LmisReportRow[]) {
    const resultToken = normalizeStatusToken(row?.result);
    if (resultToken !== "issued" && resultToken !== "changed") {
      continue;
    }
    if (row?.issued_now === false || row?.already_issued === true) {
      continue;
    }
    const previousStatus = cleanDisplayStatus(row.previous_lmis_status);
    const explicitNewStatus = cleanDisplayStatus(row.lmis_status ?? row.report_status);
    const newStatus =
      explicitNewStatus || (resultToken === "issued" ? "Issued" : null);
    if (!newStatus) continue;
    if (previousStatus && normalizeStatusToken(previousStatus) === normalizeStatusToken(newStatus)) {
      continue;
    }
    if (isStatusOnlyLaborIdUpdate(row as any, previousStatus, newStatus)) {
      continue;
    }

    const applicantId = cleanDisplayStatus(row.applicant);
    const passportNumber = cleanDisplayStatus(row.passport_number);
    const applicantName = formatApplicantDisplayName(row.full_name, row.name);
    const transitionToken = `${normalizeStatusToken(previousStatus)}->${normalizeStatusToken(newStatus)}`;

    transitions.push({
      key: `${batchKey || "report"}:${row.line ?? ""}:${applicantId || passportNumber || applicantName}:${transitionToken}`,
      applicantId,
      applicantName,
      passportNumber,
      previousStatus,
      newStatus,
      sourceLabel: "LMIS Status Report",
      importName: null,
      batchId: null,
    });
  }

  return transitions;
}

export function resolveTransitionActionHref(item: LmisStatusTransitionItem): {
  href: string;
  label: string;
} {
  if (item.applicantId) {
    return {
      href: `/applicants/${encodeURIComponent(item.applicantId)}/follow-up`,
      label: "Open Applicant",
    };
  }
  return {
    href: "/applicants?tab=follow_up",
    label: "Open Follow-up",
  };
}

export function formatTransitionText(item: LmisStatusTransitionItem): string {
  return item.previousStatus
    ? `${item.previousStatus} → ${item.newStatus}`
    : `Updated to ${item.newStatus}`;
}

/**
 * Converts a batch's status transitions into non-overwhelming Sonner toast payloads:
 * - 1–2 transitions: 1 individual toast per applicant with applicant link
 * - 3+ transitions: 1 grouped summary toast listing the top transitions with link to import details
 */
export function buildLmisStatusToastPayloads(
  transitions: LmisStatusTransitionItem[],
  options: { maxIndividual?: number } = {}
): LmisStatusToastPayload[] {
  if (!Array.isArray(transitions) || transitions.length === 0) {
    return [];
  }

  const maxIndividual = Math.max(1, options.maxIndividual ?? 2);

  if (transitions.length <= maxIndividual) {
    return transitions.map((item) => {
      const transitionText = formatTransitionText(item);
      const identity = item.passportNumber
        ? `${item.applicantName} (${item.passportNumber})`
        : item.applicantName;
      const action = resolveTransitionActionHref(item);
      const isRejected = normalizeStatusToken(item.newStatus).includes("reject");

      return {
        id: `lmis-status-${item.key}`,
        variant: isRejected ? "warning" : "success",
        title: `${item.sourceLabel}: ${transitionText}`,
        description: `${identity} — ${transitionText}`,
        actionLabel: action.label,
        actionHref: action.href,
        transitions: [item],
      };
    });
  }

  const first = transitions[0];
  const count = transitions.length;
  const anyRejected = transitions.some((t) =>
    normalizeStatusToken(t.newStatus).includes("reject")
  );
  const previewLines = transitions.slice(0, 3).map((item) => {
    const id = item.passportNumber
      ? `${item.applicantName} (${item.passportNumber})`
      : item.applicantName;
    return `${id}: ${formatTransitionText(item)}`;
  });
  const remaining = count - previewLines.length;
  const summaryBody =
    remaining > 0
      ? `${previewLines.join("; ")}; +${remaining} more`
      : previewLines.join("; ");

  const importName = first.importName;
  const actionHref = importName
    ? `/applicants?tab=follow_up&lmis_import=${encodeURIComponent(importName)}`
    : "/applicants?tab=lmis_checks";
  const batchKey = importName || first.batchId || first.key;

  return [
    {
      id: `lmis-status-batch-${batchKey}`,
      variant: anyRejected ? "warning" : "success",
      title: `${count} applicants updated • ${first.sourceLabel}`,
      description: summaryBody,
      actionLabel: importName ? "View Import" : "View Checks",
      actionHref,
      transitions,
    },
  ];
}

// ---------------------------------------------------------------------------
// Session baseline & cross-tab deduplication for `list_lmis_imports` polling
// ---------------------------------------------------------------------------

interface UserImportWatcherState {
  initialized: boolean;
  seenImportNames: Set<string>;
}

const userWatcherStates = new Map<string, UserImportWatcherState>();
let lmisWatcherChannel: BroadcastChannel | null = null;

function normalizeUserKey(userKey: string): string {
  return (userKey || "anon").trim().toLowerCase();
}

function getStorageKey(userKey: string): string {
  return `lmis_seen_imports_v1:${normalizeUserKey(userKey)}`;
}

function loadPersistedSeenNames(userKey: string): Set<string> {
  const seen = new Set<string>();
  if (typeof window === "undefined") return seen;
  try {
    const raw = window.sessionStorage.getItem(getStorageKey(userKey));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((n) => {
          if (typeof n === "string" && n.trim()) seen.add(n.trim());
        });
      }
    }
  } catch {
    // Ignore storage read restrictions
  }
  return seen;
}

function persistSeenNames(userKey: string, names: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    const capped = Array.from(names).slice(-200);
    window.sessionStorage.setItem(getStorageKey(userKey), JSON.stringify(capped));
  } catch {
    // Ignore storage write restrictions
  }
}

function getOrCreateWatcherState(userKey: string): UserImportWatcherState {
  const norm = normalizeUserKey(userKey);
  let state = userWatcherStates.get(norm);
  if (!state) {
    state = {
      initialized: false,
      seenImportNames: loadPersistedSeenNames(norm),
    };
    userWatcherStates.set(norm, state);
  }
  return state;
}

function broadcastSeenNames(userKey: string, names: string[]): void {
  if (typeof window === "undefined" || names.length === 0) return;
  const norm = normalizeUserKey(userKey);
  try {
    if (!lmisWatcherChannel && "BroadcastChannel" in window) {
      lmisWatcherChannel = new BroadcastChannel("lmis_status_toast_dedup");
      lmisWatcherChannel.onmessage = (event) => {
        const msg = event.data;
        if (msg && typeof msg.userKey === "string" && Array.isArray(msg.names)) {
          const target = getOrCreateWatcherState(msg.userKey);
          msg.names.forEach((name: string) => {
            if (typeof name === "string" && name.trim()) {
              target.seenImportNames.add(name.trim());
            }
          });
          persistSeenNames(msg.userKey, target.seenImportNames);
        }
      };
    }
    lmisWatcherChannel?.postMessage({ userKey: norm, names });
  } catch {
    // Ignore BroadcastChannel unavailability
  }
}

export function importSummaryMayHaveStatusChanges(item: V2LmisImportListItem): boolean {
  const s = item?.summary;
  if (!s || typeof s !== "object") return true;
  const hasCounts =
    typeof s.changed === "number" ||
    typeof s.updated === "number" ||
    typeof s.issued === "number" ||
    typeof s.checked === "number" ||
    typeof s.already_issued === "number" ||
    typeof s.already_changed === "number" ||
    typeof s.labor_id_replaced === "number" ||
    typeof s.unchanged === "number";
  if (!hasCounts) return true;
  return (s.changed ?? 0) > 0 || (s.updated ?? 0) > 0 || (s.issued ?? 0) > 0;
}

/**
 * Given the latest `list_lmis_imports` response for a user:
 * - On the first baseline load for the current app lifecycle, marks all existing imports
 *   as seen and returns `[]` so opening the portal never replays historical notifications
 *   and never downloads old import row details.
 * - On subsequent polls, claims any newly created import names that may contain status changes,
 *   persists them to sessionStorage + BroadcastChannel before returning, and skips imports whose
 *   summary confirms 0 changed records.
 */
export function selectNewImportsToInspect(
  items: V2LmisImportListItem[],
  userKey: string
): V2LmisImportListItem[] {
  if (!Array.isArray(items) || items.length === 0) {
    getOrCreateWatcherState(userKey).initialized = true;
    return [];
  }

  const state = getOrCreateWatcherState(userKey);
  const validItems = items.filter((i) => typeof i?.name === "string" && i.name.trim().length > 0);

  if (!state.initialized) {
    state.initialized = true;
    const newlyAdded: string[] = [];
    for (const item of validItems) {
      const n = item.name.trim();
      if (!state.seenImportNames.has(n)) {
        state.seenImportNames.add(n);
        newlyAdded.push(n);
      }
    }
    if (newlyAdded.length > 0) {
      persistSeenNames(userKey, state.seenImportNames);
      broadcastSeenNames(userKey, newlyAdded);
    }
    return [];
  }

  const toInspect: V2LmisImportListItem[] = [];
  const newlySeen: string[] = [];

  for (const item of validItems) {
    const n = item.name.trim();
    if (state.seenImportNames.has(n)) continue;
    state.seenImportNames.add(n);
    newlySeen.push(n);
    if (importSummaryMayHaveStatusChanges(item)) {
      toInspect.push(item);
    }
  }

  if (newlySeen.length > 0) {
    persistSeenNames(userKey, state.seenImportNames);
    broadcastSeenNames(userKey, newlySeen);
  }

  return toInspect;
}

export function resetLmisWatcherSession(userKey?: string): void {
  if (userKey) {
    const norm = normalizeUserKey(userKey);
    userWatcherStates.delete(norm);
    checkWatcherStates.delete(norm);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(getStorageKey(norm));
        window.sessionStorage.removeItem(getCheckStorageKey(norm));
      } catch {
        // Ignore
      }
    }
    return;
  }
  userWatcherStates.clear();
  checkWatcherStates.clear();
}

// ---------------------------------------------------------------------------
// Session baseline & dedup for `list_lmis_checks` (catches `import_lmis_report` / Mode B Issued transitions)
// ---------------------------------------------------------------------------

interface CheckStepSnapshot {
  stepStatus: string;
  checkedOn: string;
}

interface UserCheckWatcherState {
  initialized: boolean;
  stepsByName: Map<string, CheckStepSnapshot>;
  toastedKeys: Set<string>;
}

const checkWatcherStates = new Map<string, UserCheckWatcherState>();
let lmisCheckChannel: BroadcastChannel | null = null;

function getCheckStorageKey(userKey: string): string {
  return `lmis_seen_check_issued_v1:${normalizeUserKey(userKey)}`;
}

function loadPersistedCheckKeys(userKey: string): Set<string> {
  const seen = new Set<string>();
  if (typeof window === "undefined") return seen;
  try {
    const raw = window.sessionStorage.getItem(getCheckStorageKey(userKey));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((k) => {
          if (typeof k === "string" && k.trim()) seen.add(k.trim());
        });
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return seen;
}

function persistCheckKeys(userKey: string, keys: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(getCheckStorageKey(userKey), JSON.stringify(Array.from(keys).slice(-250)));
  } catch {
    // Ignore storage write errors
  }
}

function getOrCreateCheckWatcherState(userKey: string): UserCheckWatcherState {
  const norm = normalizeUserKey(userKey);
  let state = checkWatcherStates.get(norm);
  if (!state) {
    state = {
      initialized: false,
      stepsByName: new Map(),
      toastedKeys: loadPersistedCheckKeys(norm),
    };
    checkWatcherStates.set(norm, state);
  }
  return state;
}

function broadcastCheckKeys(userKey: string, keys: string[]): void {
  if (typeof window === "undefined" || keys.length === 0) return;
  const norm = normalizeUserKey(userKey);
  try {
    if (!lmisCheckChannel && "BroadcastChannel" in window) {
      lmisCheckChannel = new BroadcastChannel("lmis_report_check_toast_dedup");
      lmisCheckChannel.onmessage = (event) => {
        const msg = event.data;
        if (msg && typeof msg.userKey === "string" && Array.isArray(msg.keys)) {
          const target = getOrCreateCheckWatcherState(msg.userKey);
          msg.keys.forEach((k: string) => {
            if (typeof k === "string" && k.trim()) target.toastedKeys.add(k.trim());
          });
          persistCheckKeys(msg.userKey, target.toastedKeys);
        }
      };
    }
    lmisCheckChannel?.postMessage({ userKey: norm, keys });
  } catch {
    // Ignore BroadcastChannel unavailability
  }
}

/**
 * Detects newly Issued transitions produced by `import_lmis_report` (Mode B / Status Report)
 * from `list_lmis_checks` polling without replaying historical rows or duplicating Mode A (`lmis_contracts`) toasts.
 */
export function selectNewLmisReportTransitionsFromChecks(
  rows: V2LmisCheckRow[],
  userKey: string
): LmisStatusTransitionItem[] {
  const state = getOrCreateCheckWatcherState(userKey);
  if (!Array.isArray(rows) || rows.length === 0) {
    state.initialized = true;
    return [];
  }

  if (!state.initialized) {
    state.initialized = true;
    const baselineKeys: string[] = [];
    for (const row of rows) {
      const stepName = String(row?.clearance_step || "").trim();
      if (!stepName) continue;
      const stepStatus = String(row?.step_status || "").trim();
      const checkedOn = String(row?.lmis_checked_on || "").trim();
      state.stepsByName.set(stepName, { stepStatus, checkedOn });
      if (normalizeStatusToken(stepStatus) === "issued") {
        const dedupKey = `check:${stepName}:${checkedOn || "issued"}`;
        if (!state.toastedKeys.has(dedupKey)) {
          state.toastedKeys.add(dedupKey);
          baselineKeys.push(dedupKey);
        }
      }
    }
    if (baselineKeys.length > 0) {
      persistCheckKeys(userKey, state.toastedKeys);
      broadcastCheckKeys(userKey, baselineKeys);
    }
    return [];
  }

  const transitions: LmisStatusTransitionItem[] = [];
  const newKeys: string[] = [];

  for (const row of rows) {
    const stepName = String(row?.clearance_step || "").trim();
    if (!stepName) continue;

    const prev = state.stepsByName.get(stepName);
    const stepStatus = String(row?.step_status || "").trim();
    const checkedOn = String(row?.lmis_checked_on || "").trim();
    const checkedVia = normalizeStatusToken(row?.lmis_checked_via);

    state.stepsByName.set(stepName, { stepStatus, checkedOn });

    if (normalizeStatusToken(stepStatus) !== "issued") continue;
    // `import_lmis_contracts` already has dedicated batch history via `list_lmis_imports`
    if (checkedVia === "lmis_contracts") continue;
    if (prev && normalizeStatusToken(prev.stepStatus) === "issued") continue;

    const dedupKey = `check:${stepName}:${checkedOn || "issued"}`;
    if (state.toastedKeys.has(dedupKey)) continue;

    state.toastedKeys.add(dedupKey);
    newKeys.push(dedupKey);

    const prevDisplay = prev?.stepStatus ? cleanDisplayStatus(prev.stepStatus) : null;
    transitions.push({
      key: dedupKey,
      applicantId: cleanDisplayStatus(row.applicant),
      applicantName: formatApplicantDisplayName(row.full_name, null),
      passportNumber: cleanDisplayStatus(row.passport_number),
      previousStatus: prevDisplay && normalizeStatusToken(prevDisplay) !== "issued" ? prevDisplay : null,
      newStatus: "Issued",
      sourceLabel: "LMIS Status Report",
      importName: null,
      batchId: null,
    });
  }

  if (newKeys.length > 0) {
    persistCheckKeys(userKey, state.toastedKeys);
    broadcastCheckKeys(userKey, newKeys);
  }

  return transitions;
}
