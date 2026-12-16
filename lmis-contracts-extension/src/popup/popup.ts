import {
  authorizeCustomPortalDomain,
  buildOriginPermissionPattern,
  extractPortalHostname,
  getAuthorizedCustomDomains,
  getRememberedLayoutsForDomain,
  isAuthorizedPortalDomain,
  savePortalLayoutMap,
  type ContractColumnKey,
  type ContractColumnMap,
} from "../lib/collectorConfig";
import {
  extractContractRows,
  mergeContractRowBatches,
  scanPageForContractsTables,
  stepContractsGridPage,
  type CollectedContractRow,
  type ContractGridCandidate,
  type ContractsPageScanOutput,
} from "../lib/contractsDomScanner";
import {
  scanPageForApplicantDetail,
  type ApplicantDetailScanResult,
} from "../lib/applicantDetailScanner";
import {
  scanPageForLmisReport,
  type LmisReportScanResult,
} from "../lib/statusReportScanner";
import {
  clearAuthDiagnostics,
  DEFAULT_AGENCY_ORIGIN,
  detectExistingSession,
  getAuthDiagnostics,
  getConfiguredAgencyOrigin,
  setConfiguredAgencyOrigin,
  signInExtensionWithCredentials,
  signOutExtensionSession,
  type ExtensionAuthResult,
  type ExtensionAuthSession,
} from "../lib/extensionAuth";
import {
  buildStructuredDetailReportPayload,
  buildUnifiedContractsPackage,
  submitLmisContractsImport,
  submitLmisReportImport,
  type ContractsImportResponse,
  type ReportImportResponse,
  type UnifiedLmisPackage,
} from "../lib/agencyClient";

const chromeExt = (globalThis as any).chrome;

// Header & Auth DOM elements
const agencyOriginSelect = document.getElementById("agency-origin-select") as HTMLSelectElement;
const headerUserSub = document.getElementById("header-user-sub") as HTMLSpanElement;
const btnLogout = document.getElementById("btn-logout") as HTMLButtonElement;
const authPanel = document.getElementById("auth-panel") as HTMLElement;
const authBadge = document.getElementById("auth-badge") as HTMLDivElement;
const authUserLine = document.getElementById("auth-user-line") as HTMLDivElement;
const authHandoffRow = document.getElementById("auth-handoff-row") as HTMLElement;
const btnConnectSession = document.getElementById("btn-connect-session") as HTMLButtonElement;
const authLoginForm = document.getElementById("auth-login-form") as HTMLFormElement;
const loginEmailInput = document.getElementById("login-email") as HTMLInputElement;
const loginPasswordInput = document.getElementById("login-password") as HTMLInputElement;
const btnLoginSubmit = document.getElementById("btn-login-submit") as HTMLButtonElement;
const authDiagnosticsBox = document.getElementById("auth-diagnostics-box") as HTMLDetailsElement;
const authDiagnosticsPre = document.getElementById("auth-diagnostics-pre") as HTMLPreElement;
const btnCopyDiagnostics = document.getElementById("btn-copy-diagnostics") as HTMLButtonElement;

// Utility & Status DOM elements
const btnRetry = document.getElementById("btn-retry") as HTMLButtonElement;
const btnNextPage = document.getElementById("btn-next-page") as HTMLButtonElement;
const btnCopyFallback = document.getElementById("btn-copy-fallback") as HTMLButtonElement;
const statusCard = document.getElementById("status-card") as HTMLElement;
const statusTitle = document.getElementById("status-title") as HTMLDivElement;
const statusDetail = document.getElementById("status-detail") as HTMLDivElement;

const portalDomainLabel = document.getElementById("portal-domain-label") as HTMLElement;
const domainUnapprovedBox = document.getElementById("domain-unapproved-box") as HTMLElement;
const btnAuthorizeDomain = document.getElementById("btn-authorize-domain") as HTMLButtonElement;

const modeSwitchBar = document.getElementById("mode-switch-bar") as HTMLElement;
const btnModeTable = document.getElementById("btn-mode-table") as HTMLButtonElement;
const btnModeReport = document.getElementById("btn-mode-report") as HTMLButtonElement;
const btnModeDetail = document.getElementById("btn-mode-detail") as HTMLButtonElement;

const gridPickerSection = document.getElementById("grid-picker-section") as HTMLElement;
const gridCandidateSelect = document.getElementById("grid-candidate-select") as HTMLSelectElement;

const columnMapperSection = document.getElementById("column-mapper-section") as HTMLElement;
const colSelects: Record<ContractColumnKey, HTMLSelectElement> = {
  laborName: document.getElementById("col-laborName") as HTMLSelectElement,
  laborId: document.getElementById("col-laborId") as HTMLSelectElement,
  passportNo: document.getElementById("col-passportNo") as HTMLSelectElement,
  jobPosition: document.getElementById("col-jobPosition") as HTMLSelectElement,
  returnStatus: document.getElementById("col-returnStatus") as HTMLSelectElement,
};
const chkVerifyContracts = document.getElementById("chk-verify-contracts") as HTMLInputElement;
const chkSaveLayout = document.getElementById("chk-save-layout") as HTMLInputElement;
const btnConfirmMapping = document.getElementById("btn-confirm-mapping") as HTMLButtonElement;

// Workspace Views (Screen 1 Summary vs Screen 2 Preview)
const previewSection = document.getElementById("preview-section") as HTMLElement;
const previewWarnings = document.getElementById("preview-warnings") as HTMLDivElement;
const summaryView = document.getElementById("summary-view") as HTMLDivElement;
const summaryModePill = document.getElementById("summary-mode-pill") as HTMLDivElement;
const summaryCountNum = document.getElementById("summary-count-num") as HTMLDivElement;
const summaryHeadline = document.getElementById("summary-headline") as HTMLDivElement;
const summarySubtext = document.getElementById("summary-subtext") as HTMLDivElement;

const previewView = document.getElementById("preview-view") as HTMLDivElement;
const previewModeBadge = document.getElementById("preview-mode-badge") as HTMLSpanElement;
const previewCounts = document.getElementById("preview-counts") as HTMLSpanElement;
const btnPreviewBack = document.getElementById("btn-preview-back") as HTMLButtonElement;
const previewTableWrap = document.getElementById("preview-table-wrap") as HTMLDivElement;
const previewTableBody = document.getElementById("preview-table-body") as HTMLTableSectionElement;
const previewDetailWrap = document.getElementById("preview-detail-wrap") as HTMLDivElement;

const backendResultBox = document.getElementById("backend-result-box") as HTMLDivElement;
const backendResultHeader = document.getElementById("backend-result-header") as HTMLDivElement;
const backendResultCounts = document.getElementById("backend-result-counts") as HTMLDivElement;
const backendResultNote = document.getElementById("backend-result-note") as HTMLDivElement;
const backendResultRows = document.getElementById("backend-result-rows") as HTMLDivElement;

const btnSaveImport = document.getElementById("btn-save-import") as HTMLButtonElement;
const btnPreviewToggle = document.getElementById("btn-preview-toggle") as HTMLButtonElement;

type FrameCandidate = ContractGridCandidate & { frameId: number };

let activeTabId: number | null = null;
let activeTabUrl = "";
let activeDomain = "";
let domainAuthorized = false;

let agencyOrigin = DEFAULT_AGENCY_ORIGIN;
let authSession: ExtensionAuthSession | null = null;
type UiAuthState = ExtensionAuthResult["state"] | "connecting";

let lastScan: FrameCandidate[] = [];
let currentCandidate: FrameCandidate | null = null;
let lastDetailScan: ApplicantDetailScanResult | null = null;
let lastReportScan: LmisReportScanResult | null = null;
let activeMode: "contracts_table" | "status_report" | "applicant_detail" | null = null;
let isPreviewViewOpen = false;
let blockedFrameUrl = "";
let activeMappingMode: "auto" | "remembered" | "manual_confirmed" = "auto";
let collectedRows: CollectedContractRow[] = [];

// Preserved in memory between Dry-Run check and Commit so Save/Preview send the identical batch_id
let pendingContractsPkg: UnifiedLmisPackage | null = null;
let pendingReportText = "";
let hasDryRunPreview = false;
let isSubmittingBackend = false;

function showStatus(kind: "working" | "success" | "error" | "hidden", title = "", detail = "") {
  if (kind === "hidden") {
    statusCard.style.display = "none";
    statusTitle.textContent = "";
    statusDetail.textContent = "";
    return;
  }
  statusCard.style.display = "block";
  statusCard.className = `status-card status-${kind}`;
  statusTitle.textContent = title;
  statusDetail.textContent = detail;
}

function setPreviewView(open: boolean) {
  isPreviewViewOpen = open;
  summaryView.style.display = open ? "none" : "flex";
  previewView.style.display = open ? "flex" : "none";
  btnPreviewToggle.style.display = open ? "none" : "inline-flex";
}

function updateModeTabsUI() {
  btnModeTable?.classList.toggle("active", activeMode === "contracts_table");
  btnModeReport?.classList.toggle("active", activeMode === "status_report");
  btnModeDetail?.classList.toggle("active", activeMode === "applicant_detail");
}

function renderAuthState(res: {
  state: UiAuthState;
  session: ExtensionAuthSession | null;
  message: string;
}) {
  authSession = res.session;

  const badgeLabels: Record<UiAuthState, string> = {
    connecting: "Checking agency session…",
    authenticated: "Signed in",
    sign_in_required: "Sign-in required",
    unauthorized: "Unauthorized",
    invalid_request: "Request error",
    service_unavailable: "Service unavailable",
  };

  if (res.state === "authenticated" && res.session) {
    headerUserSub.textContent = `Connected • ${res.session.user.email}`;
    btnLogout.style.display = "inline-flex";
    authPanel.style.display = "none";
  } else {
    headerUserSub.textContent =
      res.state === "connecting" ? "Checking session…" : "Sign in to save to Travel Agency";
    btnLogout.style.display = "none";
    authPanel.style.display = "flex";

    const cssSuffix = res.state;
    authBadge.textContent = badgeLabels[res.state];
    authBadge.className = `auth-badge auth-${cssSuffix}`;
    authUserLine.textContent = res.message;

    const showForms = res.state !== "connecting";
    authHandoffRow.style.display = showForms ? "flex" : "none";
    authLoginForm.style.display = showForms ? "flex" : "none";
  }

  const diags = getAuthDiagnostics();
  const hasErrors = diags.some((d) => Boolean(d.errorType) || d.status >= 400 || d.status === 0);
  if (authDiagnosticsBox && authDiagnosticsPre) {
    if (hasErrors && res.state !== "connecting") {
      authDiagnosticsBox.style.display = "block";
      authDiagnosticsPre.textContent = JSON.stringify(diags.slice(-6), null, 2);
    } else {
      authDiagnosticsBox.style.display = "none";
      authDiagnosticsPre.textContent = "";
    }
  }

  updateActionButtonsState();
}

function resetBackendPreviewState() {
  pendingContractsPkg = null;
  pendingReportText = "";
  hasDryRunPreview = false;
  if (backendResultBox) backendResultBox.style.display = "none";
}

function getActiveReportPayload(): string {
  if (activeMode === "applicant_detail") {
    return buildStructuredDetailReportPayload({
      detailScan: lastDetailScan,
      fallbackText: lastReportScan?.reportPayload,
    });
  }
  return lastReportScan?.reportPayload || "";
}

function isCurrentExtractionReady(): { contracts: boolean; report: boolean; any: boolean } {
  const contracts =
    activeMode === "contracts_table" &&
    collectedRows.some((r) => Boolean(r.passport_no && r.labor_id));
  const report =
    (activeMode === "status_report" || activeMode === "applicant_detail") &&
    Boolean(getActiveReportPayload().trim());
  return { contracts, report, any: contracts || report };
}

function updateActionButtonsState() {
  const ready = isCurrentExtractionReady();
  const canSubmit = Boolean(authSession) && !isSubmittingBackend && ready.any;

  btnSaveImport.disabled = !canSubmit;
  btnPreviewToggle.disabled = isSubmittingBackend || !ready.any;
  btnCopyFallback.disabled = !ready.any;
  btnRetry.disabled = isSubmittingBackend;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(ta);
    return copied;
  }
}

function buildCurrentContractsPackage(): UnifiedLmisPackage | null {
  if (activeMode === "contracts_table" && collectedRows.length > 0) {
    return buildUnifiedContractsPackage({
      sourceHost: activeDomain,
      sourceUrl: activeTabUrl,
      mappingMode: activeMappingMode,
      records: collectedRows,
    });
  }
  return null;
}

function formatContractResultLabel(result: string, isPreview: boolean): string {
  switch (result) {
    case "changed":
    case "updated":
      return isPreview ? "Ready to update" : "Updated";
    case "labor_id_replaced":
      return isPreview ? "Will replace Labor ID" : "Updated — Labor ID replaced";
    case "already_changed":
    case "already_issued":
      return "Already Issued";
    case "not_found":
      return "Not found";
    case "ambiguous":
      return "Ambiguous";
    case "labor_id_conflict":
      return "Labor ID conflict";
    case "needs_attention":
    case "needs_review":
      return "Needs attention";
    case "invalid":
      return "Invalid";
    case "failed":
      return "Failed";
    default:
      return result.replace(/_/g, " ");
  }
}

function formatReportResultLabel(result: string): string {
  switch (result) {
    case "changed":
      return "Updated";
    case "unchanged":
      return "No change";
    case "not_found":
      return "Not found";
    case "issued_in_lmis":
      return "Already Issued (open Contracts table to import)";
    case "needs_attention":
      return "Needs attention";
    default:
      return result.replace(/_/g, " ");
  }
}

function clearElement(el: HTMLElement) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function renderContractsBackendResult(res: ContractsImportResponse) {
  backendResultBox.style.display = "flex";
  backendResultHeader.textContent = res.dry_run
    ? `Preview check (${res.summary.total} record${res.summary.total === 1 ? "" : "s"}) — Not saved yet`
    : res.replayed
    ? "Already saved — No duplicate changes made"
    : `Saved (${res.import || res.batch_id})`;

  clearElement(backendResultCounts);
  const updatedCount = (res.summary.changed ?? 0) + (res.summary.updated ?? 0);
  const rowReplacedCount = res.rows.filter(
    (r) =>
      r.labor_id_replaced ||
      Boolean(
        (r.previous_labor_id || r.old_labor_id) &&
          r.labor_id &&
          String(r.previous_labor_id || r.old_labor_id).trim() !== r.labor_id
      )
  ).length;
  const replacedCount = res.summary.labor_id_replaced ?? rowReplacedCount;
  const conflictCount =
    res.summary.labor_id_conflict ??
    res.rows.filter((r) => r.labor_id_conflict || r.result === "labor_id_conflict").length;
  const alreadyCount = (res.summary.already_changed ?? 0) + (res.summary.already_issued ?? 0);
  const reviewCount = (res.summary.needs_attention ?? 0) + (res.summary.needs_review ?? 0);

  const chipTexts: string[] = [
    `${res.dry_run ? "Ready to update" : "Changed"}: ${updatedCount}`,
    ...(replacedCount > 0
      ? [`${res.dry_run ? "Labor ID to replace" : "Labor ID corrected"}: ${replacedCount}`]
      : []),
    `Already Issued: ${alreadyCount}`,
    `Not found: ${res.summary.not_found ?? 0}`,
    ...((res.summary.ambiguous ?? 0) > 0 ? [`Ambiguous: ${res.summary.ambiguous}`] : []),
    ...(conflictCount > 0 ? [`Labor ID conflict: ${conflictCount}`] : []),
    ...((res.summary.invalid ?? 0) > 0 ? [`Invalid: ${res.summary.invalid}`] : []),
    ...((res.summary.failed ?? 0) > 0 ? [`Failed: ${res.summary.failed}`] : []),
    `Needs attention: ${reviewCount}`,
  ];
  chipTexts.forEach((txt) => {
    const span = document.createElement("span");
    span.className = "result-chip";
    span.textContent = txt;
    backendResultCounts.appendChild(span);
  });

  if (res.message) {
    backendResultNote.style.display = "block";
    backendResultNote.textContent = res.message;
  } else {
    backendResultNote.style.display = "none";
  }

  clearElement(backendResultRows);
  res.rows.slice(0, 30).forEach((r) => {
    const item = document.createElement("div");
    item.className = "backend-row-item";
    const summaryLine = document.createElement("div");
    const rowLabel =
      r.labor_id_conflict
        ? "Labor ID conflict"
        : r.result === "changed" && r.already_issued && !r.issued_now
        ? res.dry_run
          ? "Already Issued (will correct Labor ID)"
          : "Already Issued — Labor ID corrected"
        : formatContractResultLabel(r.result, res.dry_run);
    summaryLine.textContent = `#${r.line} ${r.passport_number || "—"} • ${r.full_name || r.labor_name || "—"} — ${rowLabel}`;
    item.appendChild(summaryLine);
    const prevLaborId = String(r.previous_labor_id || r.old_labor_id || "").trim();
    if (
      (r.labor_id_replaced || (prevLaborId && r.labor_id && prevLaborId !== r.labor_id)) &&
      prevLaborId &&
      r.labor_id
    ) {
      const replaceEl = document.createElement("div");
      replaceEl.textContent = res.dry_run
        ? `Will update Labor ID: ${prevLaborId} → ${r.labor_id}`
        : `Labor ID corrected: ${prevLaborId} → ${r.labor_id}`;
      item.appendChild(replaceEl);
    }
    if (r.reason) {
      const reasonEl = document.createElement("div");
      reasonEl.textContent = r.reason;
      item.appendChild(reasonEl);
    }
    if (Array.isArray(r.warnings) && r.warnings.length > 0) {
      r.warnings.forEach((w) => {
        const warnEl = document.createElement("div");
        warnEl.textContent = w;
        item.appendChild(warnEl);
      });
    }
    backendResultRows.appendChild(item);
  });
}

function renderStatusReportBackendResult(res: ReportImportResponse) {
  backendResultBox.style.display = "flex";
  backendResultHeader.textContent = res.dry_run
    ? `Status report check (${res.summary.rows} row${res.summary.rows === 1 ? "" : "s"}) — Not saved yet`
    : `Status report saved (${res.summary.rows} row${res.summary.rows === 1 ? "" : "s"})`;

  clearElement(backendResultCounts);
  [
    `${res.dry_run ? "Ready to update" : "Updated"}: ${res.summary.changed ?? 0}`,
    `No change: ${res.summary.unchanged ?? 0}`,
    `Not found: ${res.summary.not_found ?? 0}`,
    `Issued in LMIS: ${res.summary.issued_in_lmis ?? 0}`,
    `Needs attention: ${res.summary.needs_attention ?? 0}`,
  ].forEach((txt) => {
    const span = document.createElement("span");
    span.className = "result-chip";
    span.textContent = txt;
    backendResultCounts.appendChild(span);
  });

  const notes: string[] = [];
  if ((res.summary.issued_in_lmis ?? 0) > 0) {
    notes.push("Rows showing Issued in LMIS were not marked Issued. Open the LMIS Contracts table to save Issued records.");
  }
  if (res.unmapped_columns?.length > 0) {
    notes.push(`Skipped columns: ${res.unmapped_columns.join(", ")}`);
  }
  if (notes.length > 0) {
    backendResultNote.style.display = "block";
    backendResultNote.textContent = notes.join(" ");
  } else {
    backendResultNote.style.display = "none";
  }

  clearElement(backendResultRows);
  res.rows.slice(0, 30).forEach((r) => {
    const item = document.createElement("div");
    item.className = "backend-row-item";
    const line1 = document.createElement("div");
    const checkText = r.lmis_check_status === "not_checked" ? "Not checked" : "Checked";
    line1.textContent = `#${r.line} ${r.passport_number || "—"} • ${r.full_name || r.name || "—"} — ${formatReportResultLabel(r.result)} (${checkText})`;
    item.appendChild(line1);
    const line2 = document.createElement("div");
    const nextLmisStatus = r.lmis_status || r.report_status || "—";
    const statusText =
      r.previous_lmis_status &&
      r.lmis_status &&
      r.previous_lmis_status.trim().toLowerCase() !== r.lmis_status.trim().toLowerCase()
        ? `${r.previous_lmis_status} → ${nextLmisStatus}`
        : nextLmisStatus;
    line2.textContent = `LMIS: ${statusText}${r.reason ? ` — ${r.reason}` : ""}`;
    item.appendChild(line2);
    if (r.source_text) {
      const src = document.createElement("div");
      src.textContent = `Page text: ${r.source_text.slice(0, 120)}`;
      item.appendChild(src);
    }
    backendResultRows.appendChild(item);
  });
}

function appendWarnings(messages: string[]) {
  clearElement(previewWarnings);
  if (messages.length === 0) {
    previewWarnings.style.display = "none";
    return;
  }
  messages.forEach((msg) => {
    const item = document.createElement("div");
    item.textContent = `• ${msg}`;
    previewWarnings.appendChild(item);
  });
  previewWarnings.style.display = "flex";
}

function renderModeAPreview() {
  activeMode = "contracts_table";
  updateModeTabsUI();
  resetBackendPreviewState();
  previewSection.style.display = "flex";
  previewDetailWrap.style.display = "none";
  previewTableWrap.style.display = "block";
  setPreviewView(false);

  let valid = 0;
  let incomplete = 0;
  const dupKeys = new Set<string>();
  const seenKeys = new Set<string>();

  collectedRows.forEach((r) => {
    const complete = Boolean(r.labor_name && r.labor_id && r.passport_no);
    if (complete) valid++;
    else incomplete++;
    const key = `${r.passport_no.toUpperCase()}|${r.labor_id}`;
    if (r.passport_no && seenKeys.has(key)) dupKeys.add(key);
    if (r.passport_no) seenKeys.add(key);
  });

  // Screen 1 Summary Hero Card
  const count = collectedRows.length;
  summaryModePill.textContent = "CONTRACTS TABLE";
  summaryCountNum.textContent = String(count);
  summaryHeadline.textContent =
    count === 1 ? "RECORD HAS BEEN CAPTURED" : "RECORDS HAVE BEEN CAPTURED";
  summarySubtext.textContent =
    incomplete > 0
      ? `${valid} valid • ${incomplete} incomplete • Ready to preview or save`
      : `All ${count} valid from LMIS Contracts • Ready to save`;

  // Screen 2 Two-Column Applicant Name | Labour ID Table
  previewModeBadge.textContent = "CONTRACTS TABLE";
  previewCounts.textContent = `${count} record${count === 1 ? "" : "s"}`;

  const warnings: string[] = [];
  if (incomplete > 0) {
    warnings.push(`${incomplete} row(s) are missing required fields.`);
  }
  if (dupKeys.size > 0) {
    warnings.push(`${dupKeys.size} duplicate passport/Labor ID key(s) detected.`);
  }
  appendWarnings(warnings);

  clearElement(previewTableBody);
  collectedRows.slice(0, 100).forEach((r) => {
    const tr = document.createElement("tr");

    const nameTd = document.createElement("td");
    const nameDiv = document.createElement("div");
    nameDiv.className = "applicant-name-cell";
    nameDiv.textContent = r.labor_name || "—";
    nameTd.appendChild(nameDiv);
    if (r.passport_no) {
      const passDiv = document.createElement("div");
      passDiv.className = "applicant-passport-sub";
      passDiv.textContent = r.passport_no;
      nameTd.appendChild(passDiv);
    }

    const idTd = document.createElement("td");
    idTd.className = "col-right labor-id-cell";
    idTd.textContent = r.labor_id || "—";

    tr.appendChild(nameTd);
    tr.appendChild(idTd);
    previewTableBody.appendChild(tr);
  });

  showStatus("hidden");
  updateActionButtonsState();
}

function renderModeBPreview(scan: ApplicantDetailScanResult) {
  activeMode = "applicant_detail";
  updateModeTabsUI();
  lastDetailScan = scan;
  resetBackendPreviewState();
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";

  previewSection.style.display = "flex";
  previewTableWrap.style.display = "none";
  previewDetailWrap.style.display = "grid";
  setPreviewView(false);

  summaryModePill.textContent = "APPLICANT DETAIL";
  summaryCountNum.textContent = "1";
  summaryHeadline.textContent = "APPLICANT PAGE CAPTURED";
  summarySubtext.textContent = scan.applicant.fullName
    ? `${scan.applicant.fullName} • Status report check`
    : "Ready to preview or save status check";

  previewModeBadge.textContent = "APPLICANT DETAIL";
  const stateLabel =
    scan.issuedMilestoneState === "completed"
      ? "Issued milestone shown (use Contracts table to mark Issued)"
      : scan.issuedMilestoneState === "pending"
      ? "Issued status pending"
      : "Status check";
  previewCounts.textContent = stateLabel;

  appendWarnings(scan.warnings);

  clearElement(previewDetailWrap);
  const issuedStateText =
    scan.issuedMilestoneState === "completed"
      ? "Completed"
      : scan.issuedMilestoneState === "pending"
      ? "Pending"
      : "Unknown";
  const rows: Array<[string, string]> = [
    ["Applicant Name", scan.applicant.fullName || "—"],
    ["Labour ID", scan.applicant.laborId || "Not labeled"],
    ["Passport No", scan.applicant.passportNumber || "Not visible"],
    ["Job Position", scan.applicant.jobPosition || "—"],
    ["Issued Milestone", issuedStateText],
    ["Issued Date", scan.issuedDate || "—"],
  ];
  if (scan.applicant.unclassifiedReference && !scan.applicant.laborId) {
    rows.push(["Profile Ref", `${scan.applicant.unclassifiedReference} (unlabeled)`]);
  }

  rows.forEach(([label, value]) => {
    const kEl = document.createElement("div");
    kEl.className = "detail-label";
    kEl.textContent = label;
    const vEl = document.createElement("div");
    vEl.className = "detail-value";
    vEl.textContent = value;
    previewDetailWrap.appendChild(kEl);
    previewDetailWrap.appendChild(vEl);
  });

  showStatus("hidden");
  updateActionButtonsState();
}

function renderStatusReportPreview(reportScan: LmisReportScanResult) {
  activeMode = "status_report";
  updateModeTabsUI();
  lastReportScan = reportScan;
  resetBackendPreviewState();
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";

  previewSection.style.display = "flex";
  previewTableWrap.style.display = reportScan.hasReportTable ? "block" : "none";
  previewDetailWrap.style.display = reportScan.hasReportTable ? "none" : "grid";
  setPreviewView(false);

  const rowCount = reportScan.hasReportTable ? reportScan.structuredRows.length : 1;
  summaryModePill.textContent = "STATUS REPORT";
  summaryCountNum.textContent = String(rowCount);
  summaryHeadline.textContent =
    rowCount === 1 ? "REPORT RECORD CAPTURED" : "REPORT RECORDS CAPTURED";
  summarySubtext.textContent = "LMIS Status Report • Ready to preview or save";

  previewModeBadge.textContent = "STATUS REPORT";
  previewCounts.textContent = reportScan.hasReportTable
    ? `${reportScan.structuredRows.length} row(s)`
    : "Page text";

  appendWarnings(
    reportScan.hasReportTable
      ? []
      : ["No report table was found, so visible page text will be checked."]
  );

  if (reportScan.hasReportTable) {
    clearElement(previewTableBody);
    reportScan.structuredRows.slice(0, 100).forEach((row) => {
      const tr = document.createElement("tr");
      const nameVal =
        row["Labor Name"] ||
        row["Worker Name"] ||
        row["Applicant Name"] ||
        row["Full Name"] ||
        row["Name"] ||
        Object.values(row)[0] ||
        "—";
      const idOrStatusVal =
        row["Labor ID"] ||
        row["Labour ID"] ||
        row["Status"] ||
        row["Passport No"] ||
        "—";

      const nameTd = document.createElement("td");
      const nameDiv = document.createElement("div");
      nameDiv.className = "applicant-name-cell";
      nameDiv.textContent = String(nameVal);
      nameTd.appendChild(nameDiv);
      const passVal = row["Passport No"] || row["Passport Number"] || row["Passport"];
      if (passVal) {
        const passDiv = document.createElement("div");
        passDiv.className = "applicant-passport-sub";
        passDiv.textContent = String(passVal);
        nameTd.appendChild(passDiv);
      }

      const rightTd = document.createElement("td");
      rightTd.className = "col-right labor-id-cell";
      rightTd.textContent = String(idOrStatusVal);

      tr.appendChild(nameTd);
      tr.appendChild(rightTd);
      previewTableBody.appendChild(tr);
    });
  } else {
    clearElement(previewDetailWrap);
    const items: Array<[string, string]> = [
      ["Report Type", "Status Report (updates working LMIS statuses)"],
      ["Source", "Page Text"],
      ["Sample", (reportScan.reportPayload || "").slice(0, 140) || "—"],
    ];
    items.forEach(([label, value]) => {
      const kEl = document.createElement("div");
      kEl.className = "detail-label";
      kEl.textContent = label;
      const vEl = document.createElement("div");
      vEl.className = "detail-value";
      vEl.textContent = value;
      previewDetailWrap.appendChild(kEl);
      previewDetailWrap.appendChild(vEl);
    });
  }

  showStatus("hidden");
  updateActionButtonsState();
}

async function checkBrowserAgencySession(openLoginIfMissing = false) {
  renderAuthState({
    state: "connecting",
    session: null,
    message: "Checking existing Travel Agency System session…",
  });

  const detected = await detectExistingSession(agencyOrigin);
  if (detected.session?.agencyOrigin) {
    agencyOrigin = detected.session.agencyOrigin;
    if (agencyOriginSelect) agencyOriginSelect.value = agencyOrigin;
  }
  renderAuthState(detected);

  if (detected.state !== "authenticated" && openLoginIfMissing) {
    const matchingTabs = await chromeExt?.tabs?.query?.({
      url: [`${agencyOrigin}/*`],
    });
    if (!Array.isArray(matchingTabs) || matchingTabs.length === 0) {
      await chromeExt?.tabs?.create?.({
        url: `${agencyOrigin}/login`,
        active: true,
      });
    }
  }
}

async function refreshPortalAccessState() {
  const [tab] = await chromeExt.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || "";
  activeDomain = extractPortalHostname(activeTabUrl);

  if (!activeDomain) {
    domainUnapprovedBox.style.display = "none";
    previewSection.style.display = "none";
    domainAuthorized = false;
    showStatus("error", "Open an LMIS website tab first", "Then click this extension to scan contracts or status pages.");
    return;
  }

  portalDomainLabel.textContent = activeDomain;
  const customDomains = await getAuthorizedCustomDomains();
  domainAuthorized = isAuthorizedPortalDomain(activeDomain, customDomains);

  const originPattern = buildOriginPermissionPattern(activeTabUrl);
  let hasBrowserPermission = domainAuthorized;
  if (domainAuthorized && originPattern && chromeExt.permissions?.contains) {
    try {
      hasBrowserPermission = await chromeExt.permissions.contains({ origins: [originPattern] });
    } catch {
      hasBrowserPermission = domainAuthorized;
    }
  }

  domainAuthorized = domainAuthorized && hasBrowserPermission;
  domainUnapprovedBox.style.display = domainAuthorized ? "none" : "flex";
  if (!domainAuthorized) {
    previewSection.style.display = "none";
    showStatus("error", "Website permission needed", "Allow this website below to scan LMIS records.");
  }
}

function populateMapperSelects(candidate: ContractGridCandidate) {
  const fields: ContractColumnKey[] = [
    "laborName",
    "laborId",
    "passportNo",
    "jobPosition",
    "returnStatus",
  ];
  fields.forEach((field) => {
    const sel = colSelects[field];
    sel.innerHTML = "";
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "— Ignore / Unmapped —";
    sel.appendChild(blank);

    candidate.headers.forEach((header, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${header || "(Blank)"} [Col ${idx + 1}]`;
      sel.appendChild(opt);
    });

    const mapped = candidate.autoMapping[field];
    sel.value = mapped !== undefined ? String(mapped) : "";
  });
}

async function applySelectedCandidate(candidate: FrameCandidate, appendMode = false) {
  currentCandidate = candidate;
  btnNextPage.style.display = "none";
  populateMapperSelects(candidate);

  if (candidate.confidence === "high" && candidate.unresolvedRequiredFields.length === 0) {
    columnMapperSection.style.display = "none";
    activeMappingMode = candidate.mappingSource;

    const { records } = extractContractRows(candidate, candidate.autoMapping);
    collectedRows = appendMode ? mergeContractRowBatches(collectedRows, records).merged : records;
    btnNextPage.style.display =
      candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";
    renderModeAPreview();
    return;
  }

  if (!appendMode) collectedRows = [];
  previewSection.style.display = "none";
  columnMapperSection.style.display = "flex";
  chkVerifyContracts.checked =
    candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;
  showStatus(
    "error",
    "Match table columns",
    "Select the required columns below and tick Contracts table to continue."
  );
  updateActionButtonsState();
}

async function scanAllFrames(): Promise<FrameCandidate[]> {
  const savedLayouts = await getRememberedLayoutsForDomain(activeDomain);
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: scanPageForContractsTables,
    args: [savedLayouts],
  });
  const customDomains = await getAuthorizedCustomDomains();

  return (exec || [])
    .flatMap((frame: { frameId: number; result?: ContractsPageScanOutput }) => {
      const scan = frame.result;
      if (!scan) return [];
      const host = extractPortalHostname(scan.pageUrl);
      if (frame.frameId !== 0 && host && host !== activeDomain && !isAuthorizedPortalDomain(host, customDomains)) {
        return [];
      }
      return scan.candidates.map((c) => ({
        ...c,
        candidateId: `${frame.frameId}:${c.candidateId}`,
        frameId: frame.frameId,
      }));
    })
    .sort((a: FrameCandidate, b: FrameCandidate) => b.score - a.score);
}

async function scanDetailAllFrames(): Promise<ApplicantDetailScanResult | null> {
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: scanPageForApplicantDetail,
  });
  const customDomains = await getAuthorizedCustomDomains();
  for (const frame of exec || []) {
    const res = frame?.result as ApplicantDetailScanResult | undefined;
    if (!res?.isApplicantDetailPage) continue;
    const host = extractPortalHostname(res.pageUrl);
    if (frame.frameId !== 0 && host && host !== activeDomain && !isAuthorizedPortalDomain(host, customDomains)) {
      continue;
    }
    return res;
  }
  return null;
}

async function findBlockedFrame(): Promise<string> {
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId },
    func: () =>
      Array.from(document.querySelectorAll("iframe"))
        .map((f) => ({ url: f.src, area: f.offsetWidth * f.offsetHeight }))
        .filter((f) => f.url.startsWith("https://") && f.area > 40000)
        .sort((a, b) => b.area - a.area)
        .map((f) => f.url),
  });
  for (const url of (exec?.[0]?.result || []) as string[]) {
    const origin = buildOriginPermissionPattern(url);
    if (origin && !(await chromeExt.permissions.contains({ origins: [origin] }))) return url;
  }
  return "";
}

async function scanReportAllFrames(): Promise<LmisReportScanResult | null> {
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: scanPageForLmisReport,
  });
  const results = (exec || [])
    .map((f: any) => f?.result as LmisReportScanResult | undefined)
    .filter((r: LmisReportScanResult | undefined): r is LmisReportScanResult => Boolean(r));
  return results.find((r: LmisReportScanResult) => r.hasReportTable) || results[0] || null;
}

async function runPageDetection(appendMode = false) {
  if (!activeTabId || !domainAuthorized) return;

  showStatus("working", "Scanning LMIS page…");
  try {
    const [candidates, detailScan, reportScan] = await Promise.all([
      scanAllFrames(),
      appendMode ? Promise.resolve(lastDetailScan) : scanDetailAllFrames(),
      appendMode ? Promise.resolve(lastReportScan) : scanReportAllFrames(),
    ]);
    lastDetailScan = detailScan;
    lastReportScan = reportScan;
    blockedFrameUrl = "";
    domainUnapprovedBox.style.display = "none";

    const strongContractsTable = candidates.find(
      (c) => c.hasContractsContext && c.confidence !== "low"
    );
    const hasStatusReportTable = Boolean(reportScan?.hasReportTable);

    modeSwitchBar.style.display =
      (strongContractsTable || hasStatusReportTable || detailScan?.isApplicantDetailPage) &&
      candidates.length > 0
        ? "flex"
        : "none";

    if (hasStatusReportTable && !strongContractsTable && reportScan) {
      if (!appendMode) collectedRows = [];
      lastScan = candidates;
      renderStatusReportPreview(reportScan);
      return;
    }

    if (candidates.length > 0 && (strongContractsTable || (!detailScan?.isApplicantDetailPage && !hasStatusReportTable))) {
      lastScan = candidates;
      gridPickerSection.style.display = candidates.length > 1 ? "flex" : "none";
      gridCandidateSelect.innerHTML = "";
      candidates.forEach((cand) => {
        const opt = document.createElement("option");
        opt.value = cand.candidateId;
        opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows)`;
        gridCandidateSelect.appendChild(opt);
      });

      const previousId = appendMode ? currentCandidate?.candidateId : undefined;
      const chosen = candidates.find((c) => c.candidateId === previousId) || candidates[0];
      gridCandidateSelect.value = chosen.candidateId;
      await applySelectedCandidate(chosen, appendMode);
      return;
    }

    if (!appendMode) collectedRows = [];
    if (detailScan?.isApplicantDetailPage && reportScan) {
      renderModeBPreview(detailScan);
      return;
    }

    if (reportScan && reportScan.pageText.length > 0) {
      renderStatusReportPreview(reportScan);
      return;
    }

    gridPickerSection.style.display = "none";
    columnMapperSection.style.display = "none";
    previewSection.style.display = "none";
    btnNextPage.style.display = "none";
    updateActionButtonsState();

    blockedFrameUrl = await findBlockedFrame();
    if (blockedFrameUrl) {
      portalDomainLabel.textContent = extractPortalHostname(blockedFrameUrl);
      domainUnapprovedBox.style.display = "flex";
      showStatus("error", "Part of this page is from another website", "Allow access below to scan it.");
      return;
    }

    showStatus(
      "error",
      "Unsupported LMIS page",
      "Open an LMIS Contracts table, status report, or Applicant Detail page, then click Rescan."
    );
  } catch {
    showStatus("error", "Could not read this page", "Reload the LMIS page and click Rescan.");
  }
}

async function notifyOpenAgencyTabsOfImport(origin: string) {
  try {
    const tabs: any[] = await chromeExt?.tabs?.query?.({ url: [`${origin}/*`] });
    if (!Array.isArray(tabs)) return;
    for (const tab of tabs) {
      if (!tab?.id) continue;
      await chromeExt?.scripting?.executeScript?.({
        target: { tabId: tab.id },
        func: () => {
          window.dispatchEvent(new CustomEvent("LMIS_IMPORT_COMPLETED"));
        },
      }).catch(() => {});
    }
  } catch {
    // Non-blocking cache refresh hint for open web app tabs
  }
}

async function runBackendPreviewCheck(): Promise<boolean> {
  if (!authSession) return false;

  if (activeMode === "contracts_table") {
    const pkg = pendingContractsPkg || buildCurrentContractsPackage();
    if (!pkg) return false;
    pendingContractsPkg = pkg;

    showStatus("working", "Checking contracts against system…");
    const res = await submitLmisContractsImport({ session: authSession, pkg, dryRun: true });
    if (!res.ok || !res.data) {
      if (res.statusCode === 401) {
        renderAuthState({ state: "sign_in_required", session: null, message: res.message });
      }
      showStatus("error", "Preview check failed", res.message);
      return false;
    }

    renderContractsBackendResult(res.data);
    if (res.data.replayed) {
      hasDryRunPreview = false;
      showStatus(
        "success",
        "Already saved previously",
        res.data.message || "This batch was already imported. The existing result is shown below."
      );
      return false;
    }

    hasDryRunPreview = true;
    showStatus(
      "success",
      "Preview ready — nothing saved yet",
      "Review matched records below, then click Save."
    );
    return true;
  }

  const reportPayload = pendingReportText || getActiveReportPayload();
  if (!reportPayload.trim()) return false;
  pendingReportText = reportPayload;

  showStatus("working", "Checking status report…");
  const res = await submitLmisReportImport({ session: authSession, report: reportPayload, dryRun: true });
  if (!res.ok || !res.data) {
    if (res.statusCode === 401) {
      renderAuthState({ state: "sign_in_required", session: null, message: res.message });
    }
    showStatus("error", "Report preview failed", res.message);
    return false;
  }

  renderStatusReportBackendResult(res.data);
  hasDryRunPreview = true;
  showStatus(
    "success",
    "Report preview ready",
    res.data.summary.rows === 0
      ? "No matching records found on this page."
      : "Review matched records below, then click Save."
  );
  return true;
}

async function handleSaveToSystem() {
  if (!authSession) {
    authPanel.style.display = "flex";
    loginEmailInput?.focus();
    showStatus("error", "Sign in required", "Sign in with your agency account first, then click Save.");
    return;
  }
  if (isSubmittingBackend) return;

  isSubmittingBackend = true;
  updateActionButtonsState();

  try {
    // Ensure a dry-run validation precedes commit using the identical batch_id
    if (!hasDryRunPreview) {
      const okToProceed = await runBackendPreviewCheck();
      if (!okToProceed) return;
    }

    if (activeMode === "contracts_table") {
      const pkg = pendingContractsPkg;
      if (!pkg) return;

      showStatus("working", "Saving contracts to Travel Agency System…");
      const res = await submitLmisContractsImport({ session: authSession, pkg, dryRun: false });
      if (!res.ok || !res.data) {
        if (res.statusCode === 401) {
          renderAuthState({ state: "sign_in_required", session: null, message: res.message });
        }
        showStatus("error", "Save failed", res.message);
        return;
      }

      renderContractsBackendResult(res.data);
      hasDryRunPreview = false;

      if (res.data.replayed) {
        showStatus(
          "success",
          "Batch already saved",
          res.data.message || "This batch was already imported. The existing result is shown below."
        );
        return;
      }

      const statusChangeCount = res.data.rows.filter(
        (r) =>
          r.issued_now === true ||
          ((r.result === "changed" || r.result === "updated") &&
            r.issued_now !== false &&
            !(r.already_issued && !r.issued_now) &&
            !(
              r.labor_id_replaced &&
              (!r.previous_status ||
                String(r.previous_status).trim().toLowerCase() ===
                  String(r.lmis_status || "Issued").trim().toLowerCase())
            ))
      ).length;
      const alreadyCount =
        (res.data.summary.already_changed ?? 0) + (res.data.summary.already_issued ?? 0);
      const notFoundCount = res.data.summary.not_found ?? 0;
      const issueCount =
        (res.data.summary.needs_attention ?? 0) +
        (res.data.summary.needs_review ?? 0) +
        (res.data.summary.labor_id_conflict ?? 0) +
        (res.data.summary.failed ?? 0) +
        (res.data.summary.invalid ?? 0);
      const summaryParts = [
        `${statusChangeCount} status change(s)`,
        `${alreadyCount} already Issued`,
        ...(notFoundCount > 0 ? [`${notFoundCount} not found`] : []),
        ...(issueCount > 0 ? [`${issueCount} need attention`] : []),
      ];

      showStatus(
        "success",
        issueCount > 0 && statusChangeCount === 0
          ? "Saved with attention needed"
          : "Saved to Travel Agency System",
        res.data.message || summaryParts.join(" • ")
      );
      void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);
      return;
    }

    const reportPayload = pendingReportText || getActiveReportPayload();
    if (!reportPayload.trim()) return;

    showStatus("working", "Saving status report…");
    const res = await submitLmisReportImport({
      session: authSession,
      report: reportPayload,
      dryRun: false,
    });
    if (!res.ok || !res.data) {
      if (res.statusCode === 401) {
        renderAuthState({ state: "sign_in_required", session: null, message: res.message });
      }
      showStatus("error", "Report save failed", res.message);
      return;
    }

    renderStatusReportBackendResult(res.data);
    hasDryRunPreview = false;

    const changed = res.data.summary.changed ?? 0;
    const unchanged = res.data.summary.unchanged ?? 0;
    const notFound = res.data.summary.not_found ?? 0;
    const issuedInLmis = res.data.summary.issued_in_lmis ?? 0;
    showStatus(
      "success",
      "Status report saved",
      `${changed} status change(s) • ${unchanged} unchanged • ${notFound} not found${issuedInLmis > 0 ? ` • ${issuedInLmis} issued in LMIS` : ""}`
    );
    void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);
  } finally {
    isSubmittingBackend = false;
    updateActionButtonsState();
  }
}

async function handleOpenPreview() {
  setPreviewView(true);
  if (!authSession || isSubmittingBackend || hasDryRunPreview) return;

  isSubmittingBackend = true;
  updateActionButtonsState();
  try {
    await runBackendPreviewCheck();
  } finally {
    isSubmittingBackend = false;
    updateActionButtonsState();
  }
}

// Event Listeners
agencyOriginSelect?.addEventListener("change", async () => {
  try {
    authSession = null;
    loginPasswordInput.value = "";
    resetBackendPreviewState();
    clearAuthDiagnostics();
    agencyOrigin = await setConfiguredAgencyOrigin(agencyOriginSelect.value);
    renderAuthState({
      state: "connecting",
      session: null,
      message: "Checking agency session…",
    });
    const current = await detectExistingSession(agencyOrigin);
    renderAuthState(current);
  } catch {
    showStatus("error", "Invalid server selection");
  }
});

btnCopyDiagnostics?.addEventListener("click", async () => {
  const payload = JSON.stringify(getAuthDiagnostics(), null, 2);
  const copied = await copyText(payload);
  btnCopyDiagnostics.textContent = copied ? "Copied" : "Copy failed";
  setTimeout(() => {
    btnCopyDiagnostics.textContent = "Copy details";
  }, 1500);
});

btnConnectSession?.addEventListener("click", () => {
  void checkBrowserAgencySession(true);
});

authLoginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = loginEmailInput.value;
  const pwd = loginPasswordInput.value;
  loginPasswordInput.value = "";
  btnLoginSubmit.disabled = true;
  renderAuthState({
    state: "connecting",
    session: null,
    message: "Signing in…",
  });

  const res = await signInExtensionWithCredentials({
    agencyOrigin,
    email,
    password: pwd,
  });
  btnLoginSubmit.disabled = false;
  renderAuthState(res);
});

btnLogout?.addEventListener("click", async () => {
  btnLogout.disabled = true;
  const logoutRes = await signOutExtensionSession(authSession);
  btnLogout.disabled = false;
  resetBackendPreviewState();
  renderAuthState({
    state: "sign_in_required",
    session: null,
    message: logoutRes.message,
  });
});

btnModeTable?.addEventListener("click", () => {
  if (lastScan.length > 0) {
    const chosen = currentCandidate || lastScan[0];
    gridPickerSection.style.display = lastScan.length > 1 ? "flex" : "none";
    void applySelectedCandidate(chosen, false);
  }
});

btnModeReport?.addEventListener("click", () => {
  if (lastReportScan) {
    renderStatusReportPreview(lastReportScan);
  }
});

btnModeDetail?.addEventListener("click", () => {
  if (lastDetailScan?.isApplicantDetailPage) {
    renderModeBPreview(lastDetailScan);
  }
});

btnAuthorizeDomain?.addEventListener("click", async () => {
  const targetUrl = blockedFrameUrl || activeTabUrl;
  if (!activeDomain || !targetUrl) return;
  const originPattern = buildOriginPermissionPattern(targetUrl);
  try {
    if (originPattern && chromeExt.permissions?.request) {
      const granted = await chromeExt.permissions.request({ origins: [originPattern] });
      if (!granted) {
        showStatus("error", "Permission declined", "Click Allow Website & Scan and approve access.");
        return;
      }
    }
    await authorizeCustomPortalDomain(extractPortalHostname(targetUrl));
    await refreshPortalAccessState();
    await runPageDetection(false);
  } catch {
    showStatus("error", "Could not allow this website", "Please try again.");
  }
});

btnRetry?.addEventListener("click", () => {
  setPreviewView(false);
  void runPageDetection(false);
});

btnNextPage?.addEventListener("click", async () => {
  if (!activeTabId || !domainAuthorized) return;
  btnNextPage.disabled = true;
  try {
    const res = await chromeExt.scripting.executeScript({
      target: { tabId: activeTabId, frameIds: [currentCandidate?.frameId ?? 0] },
      func: stepContractsGridPage,
    });
    const outcome = res?.[0]?.result;
    if (!outcome?.advanced) {
      btnNextPage.style.display = "none";
      showStatus("success", "All rows scanned", "No additional page was found.");
      return;
    }
    await new Promise((r) => setTimeout(r, 750));
    await runPageDetection(true);
  } catch {
    showStatus("error", "Could not load next page", "Already captured rows remain ready.");
  } finally {
    btnNextPage.disabled = false;
  }
});

gridCandidateSelect?.addEventListener("change", () => {
  const found = lastScan.find((c) => c.candidateId === gridCandidateSelect.value);
  if (found) void applySelectedCandidate(found, false);
});

btnConfirmMapping?.addEventListener("click", async () => {
  if (!currentCandidate) return;
  if (!chkVerifyContracts.checked) {
    showStatus("error", "Confirmation required", "Tick that this is the LMIS Contracts table.");
    return;
  }

  const manualMap: ContractColumnMap = {};
  (Object.keys(colSelects) as ContractColumnKey[]).forEach((field) => {
    const val = colSelects[field].value;
    if (val !== "") manualMap[field] = Number(val);
  });

  const built = extractContractRows(currentCandidate, manualMap);
  if (built.unresolvedRequired.length > 0) {
    showStatus("error", "Missing required columns", "Choose a column for every field marked *.");
    return;
  }

  activeMappingMode = "manual_confirmed";
  collectedRows = built.records;

  if (chkSaveLayout.checked && activeDomain && currentCandidate.headerSignature) {
    await savePortalLayoutMap({
      domain: activeDomain,
      headerSignature: currentCandidate.headerSignature,
      headers: currentCandidate.headers,
      mapping: manualMap,
    });
  }

  columnMapperSection.style.display = "none";
  renderModeAPreview();
});

btnPreviewToggle?.addEventListener("click", () => void handleOpenPreview());
btnPreviewBack?.addEventListener("click", () => setPreviewView(false));
btnSaveImport?.addEventListener("click", () => void handleSaveToSystem());

btnCopyFallback?.addEventListener("click", async () => {
  if (activeMode === "contracts_table") {
    const pkg = pendingContractsPkg || buildCurrentContractsPackage();
    if (!pkg) return;
    const copied = await copyText(JSON.stringify(pkg, null, 2));
    showStatus(
      copied ? "success" : "error",
      copied ? `${pkg.records.length} record(s) copied` : "Could not copy",
      copied ? "Copied to clipboard for manual paste." : "Clipboard access failed."
    );
    return;
  }

  const txt = getActiveReportPayload();
  if (!txt) return;
  const copied = await copyText(txt);
  showStatus(
    copied ? "success" : "error",
    copied ? "Report data copied" : "Could not copy",
    copied ? "Copied to clipboard for manual paste." : "Clipboard access failed."
  );
});

document.addEventListener("DOMContentLoaded", async () => {
  agencyOrigin = await getConfiguredAgencyOrigin();
  if (agencyOriginSelect) agencyOriginSelect.value = agencyOrigin;

  const detected = await detectExistingSession();
  if (detected.session?.agencyOrigin) {
    agencyOrigin = detected.session.agencyOrigin;
    if (agencyOriginSelect) agencyOriginSelect.value = agencyOrigin;
  }
  renderAuthState(detected);

  await refreshPortalAccessState();
  await runPageDetection(false);
});
