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
  buildSeparatedDepartureTicketRecords,
  scanPageForApplicantDeparture,
  type DepartureDetailScanResult,
  type SeparatedDepartureTicketBundle,
} from "../lib/departureDetailScanner";
import {
  scanPageForLmisReport,
  type LmisReportScanResult,
} from "../lib/statusReportScanner";
import {
  DEFAULT_AGENCY_ORIGIN,
  detectExistingSession,
  getAuthDiagnostics,
  getConfiguredAgencyOrigin,
  signInExtensionWithCredentials,
  signOutExtensionSession,
  type ExtensionAuthResult,
  type ExtensionAuthSession,
} from "../lib/extensionAuth";
import {
  buildStructuredDetailReportPayload,
  buildUnifiedContractsPackage,
  submitLmisContractsImport,
  submitLmisDepartureImport,
  submitLmisReportImport,
  type UnifiedLmisPackage,
} from "../lib/agencyClient";

const chromeExt = (globalThis as any).chrome;

// Header & Auth DOM elements
const headerUserSub = document.getElementById("header-user-sub") as HTMLSpanElement;
const btnSigninToggle = document.getElementById("btn-signin-toggle") as HTMLButtonElement;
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
const btnExtractDeparture = document.getElementById("btn-extract-departure") as HTMLButtonElement;
const departurePreviewCard = document.getElementById("departure-preview-card") as HTMLElement;
const departureStatusPill = document.getElementById("departure-status-pill") as HTMLSpanElement;
const ticketStatusPill = document.getElementById("ticket-status-pill") as HTMLSpanElement;
const btnCloseDeparture = document.getElementById("btn-close-departure") as HTMLButtonElement;
const departureNotice = document.getElementById("departure-notice") as HTMLDivElement;
const departureDetailsGrid = document.getElementById("departure-details-grid") as HTMLDivElement;
const departureWarnings = document.getElementById("departure-warnings") as HTMLDivElement;
const departureCopyRow = document.getElementById("departure-copy-row") as HTMLDivElement;
const btnCopyDepartureJson = document.getElementById("btn-copy-departure-json") as HTMLButtonElement;
const departureCopyFeedback = document.getElementById("departure-copy-feedback") as HTMLSpanElement;
const departureJsonDetails = document.getElementById("departure-json-details") as HTMLDetailsElement;
const departureJsonPre = document.getElementById("departure-json-pre") as HTMLPreElement;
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

type FrameCandidate = ContractGridCandidate & { frameId: number };

let activeTabId: number | null = null;
let activeTabUrl = "";
let activeDomain = "";
let domainAuthorized = false;

let agencyOrigin = DEFAULT_AGENCY_ORIGIN;
let authSession: ExtensionAuthSession | null = null;
let isAuthChecking = true;
let isAuthPanelOpen = false;
type UiAuthState = ExtensionAuthResult["state"] | "connecting";

let lastScan: FrameCandidate[] = [];
let currentCandidate: FrameCandidate | null = null;
let lastDetailScan: ApplicantDetailScanResult | null = null;
let lastDepartureScan: DepartureDetailScanResult | null = null;
let lastReportScan: LmisReportScanResult | null = null;
let activeMode: "contracts_table" | "status_report" | "applicant_detail" | null = null;
let blockedFrameUrl = "";
let activeMappingMode: "auto" | "remembered" | "manual_confirmed" = "auto";
let collectedRows: CollectedContractRow[] = [];

// Preserved across retries for the same extracted batch so backend replay protection applies cleanly
let pendingContractsPkg: UnifiedLmisPackage | null = null;
let pendingReportText = "";
let hasSavedCurrentExtraction = false;
let lastSubmittedDepartureKey = "";
let isSubmittingBackend = false;
let isExtractingDeparture = false;
let lastDepartureBundle: SeparatedDepartureTicketBundle | null = null;
let lastDepartureJsonText = "";

function showStatus(
  kind: "working" | "success" | "warning" | "error" | "hidden",
  title = "",
  detail = ""
) {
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

function updateModeTabsUI() {
  btnModeTable?.classList.toggle("active", activeMode === "contracts_table");
  btnModeReport?.classList.toggle("active", activeMode === "status_report");
  btnModeDetail?.classList.toggle("active", activeMode === "applicant_detail");
}

function syncAuthPanelVisibility(resState: UiAuthState) {
  if (resState === "authenticated") {
    isAuthPanelOpen = false;
    authPanel.style.display = "none";
    return;
  }
  authPanel.style.display = isAuthPanelOpen ? "flex" : "none";
  if (btnSigninToggle) {
    btnSigninToggle.textContent = isAuthPanelOpen ? "Close" : "Sign in";
  }
}

function renderAuthState(res: {
  state: UiAuthState;
  session: ExtensionAuthSession | null;
  message: string;
}) {
  isAuthChecking = res.state === "connecting";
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
    headerUserSub.textContent = `Signed in • ${res.session.user.email}`;
    btnSigninToggle.style.display = "none";
    btnLogout.style.display = "inline-flex";
    syncAuthPanelVisibility(res.state);
  } else {
    headerUserSub.textContent =
      res.state === "connecting" ? "Checking agency session…" : "Not signed in";
    btnLogout.style.display = "none";
    btnSigninToggle.style.display = "inline-flex";

    const cssSuffix = res.state;
    authBadge.textContent = badgeLabels[res.state];
    authBadge.className = `auth-badge auth-${cssSuffix}`;
    authUserLine.textContent = res.message;

    const showForms = res.state !== "connecting";
    authHandoffRow.style.display = showForms ? "flex" : "none";
    authLoginForm.style.display = showForms ? "flex" : "none";
    syncAuthPanelVisibility(res.state);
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

  if (!isAuthChecking) {
    void maybeAutoSaveToSystem();
  }
}

function resetPendingBackendBatch() {
  pendingContractsPkg = null;
  pendingReportText = "";
  hasSavedCurrentExtraction = false;
  lastSubmittedDepartureKey = "";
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

function getFetchedCountDescription(): string {
  if (activeMode === "contracts_table") {
    const count = collectedRows.length;
    return count === 1 ? "1 contract record fetched" : `${count} contract records fetched`;
  }
  if (activeMode === "applicant_detail") {
    const who =
      lastDetailScan?.applicant.fullName ||
      lastDetailScan?.applicant.laborId ||
      lastDetailScan?.applicant.passportNumber;
    return who ? `Applicant detail fetched (${who})` : "Applicant detail fetched";
  }
  const rowCount = lastReportScan?.hasReportTable ? lastReportScan.structuredRows.length : 1;
  return lastReportScan?.hasReportTable
    ? rowCount === 1
      ? "1 status report row fetched"
      : `${rowCount} status report rows fetched`
    : "Page status text fetched";
}

function updateActionButtonsState() {
  btnRetry.disabled = isSubmittingBackend;
  btnNextPage.disabled = isSubmittingBackend;
  if (btnExtractDeparture) {
    btnExtractDeparture.disabled = isExtractingDeparture;
  }
}

function appendDetailGridRow(container: HTMLElement, label: string, value: string) {
  const lbl = document.createElement("span");
  lbl.className = "detail-label";
  lbl.textContent = label;
  const val = document.createElement("span");
  val.className = "detail-value";
  val.textContent = value;
  container.appendChild(lbl);
  container.appendChild(val);
}

function appendDetailGroupTitle(container: HTMLElement, title: string) {
  const heading = document.createElement("div");
  heading.className = "detail-group-title";
  heading.textContent = title;
  container.appendChild(heading);
}

function getDepartureCssSuffix(status: DepartureDetailScanResult["departure_status"]): string {
  if (status === "Departed") return "departed";
  if (status === "Not departed") return "not_departed";
  if (status === "Unknown") return "unknown";
  if (status === "Ambiguous") return "ambiguous";
  return "pending";
}

function renderDeparturePreview(
  scan: DepartureDetailScanResult | null,
  bundle: SeparatedDepartureTicketBundle | null,
  message?: string
) {
  if (!departurePreviewCard) return;

  if (!scan || !scan.isApplicantDetailPage || !bundle) {
    lastDepartureBundle = null;
    lastDepartureJsonText = "";
    departurePreviewCard.style.display = "flex";
    departureStatusPill.textContent = "Not detected";
    departureStatusPill.className = "dep-status-pill dep-missing";
    if (ticketStatusPill) {
      ticketStatusPill.style.display = "none";
    }
    departureNotice.textContent =
      message ||
      "Open an LMIS Applicant Detail page first, then click Extract departure information.";
    departureDetailsGrid.innerHTML = "";
    departureDetailsGrid.style.display = "none";
    departureWarnings.innerHTML = "";
    departureWarnings.style.display = "none";
    departureCopyRow.style.display = "none";
    departureJsonDetails.style.display = "none";
    departureJsonPre.textContent = "";
    return;
  }

  lastDepartureBundle = bundle;
  const { applicant, departure, ticket, warnings } = scan;

  departurePreviewCard.style.display = "flex";
  departureStatusPill.textContent = `Departure: ${scan.departure_status}`;
  departureStatusPill.className = `dep-status-pill dep-${getDepartureCssSuffix(scan.departure_status)}`;

  if (ticketStatusPill) {
    ticketStatusPill.style.display = "inline-flex";
    if (bundle.ticket) {
      ticketStatusPill.textContent = `Ticket: ${ticket.ticket_status}`;
      ticketStatusPill.className =
        ticket.ticket_status === "Ticketed"
          ? "dep-status-pill dep-ticketed"
          : "dep-status-pill dep-pending";
    } else {
      ticketStatusPill.textContent = "Ticket: Not open";
      ticketStatusPill.className = "dep-status-pill dep-pending";
    }
  }

  departureNotice.textContent =
    message || "Preview only — extracted locally and not sent to Travel Agency System.";

  departureDetailsGrid.innerHTML = "";
  appendDetailGridRow(departureDetailsGrid, "Applicant", applicant.applicant_name || "Unavailable");
  appendDetailGridRow(departureDetailsGrid, "Passport No", applicant.passport_number || "Not shown");
  appendDetailGridRow(departureDetailsGrid, "Labor ID", applicant.labor_id || "Not shown");
  if (applicant.unclassified_reference) {
    appendDetailGridRow(departureDetailsGrid, "Profile Ref", applicant.unclassified_reference);
  }

  // Group 1: Independent Departure Milestone (`Departed on`)
  appendDetailGroupTitle(departureDetailsGrid, "Departure (Departed on milestone)");
  appendDetailGridRow(departureDetailsGrid, "Departure Status", scan.departure_status);
  appendDetailGridRow(
    departureDetailsGrid,
    "Departure Date",
    departure.normalized_departure_status === "departed" && departure.departure_date
      ? departure.departure_date
      : "Unavailable"
  );
  appendDetailGridRow(
    departureDetailsGrid,
    "Departure Time",
    departure.normalized_departure_status === "departed" && departure.departure_time
      ? departure.departure_time
      : "Unavailable"
  );

  // Group 2: Independent Flight Ticket details
  appendDetailGroupTitle(departureDetailsGrid, "Ticket (Flight Tickets / Get Ticket)");
  appendDetailGridRow(
    departureDetailsGrid,
    "Ticket Status",
    bundle.ticket ? ticket.ticket_status : "Not visible on current tab"
  );
  appendDetailGridRow(departureDetailsGrid, "Ticket No", ticket.ticket_number || "Unavailable");
  if (ticket.booking_reference && ticket.booking_reference !== ticket.ticket_number) {
    appendDetailGridRow(departureDetailsGrid, "Booking Ref", ticket.booking_reference);
  }
  appendDetailGridRow(departureDetailsGrid, "PNR", ticket.pnr || "Unavailable");
  appendDetailGridRow(
    departureDetailsGrid,
    "Flight No",
    ticket.flight_number ||
      (!bundle.ticketComplete ? "Missing (click Get Ticket)" : "Unavailable")
  );
  const scheduledFlightDT = [ticket.flight_departure_date, ticket.flight_departure_time]
    .filter(Boolean)
    .join(" ");
  appendDetailGridRow(
    departureDetailsGrid,
    "Scheduled Flight",
    scheduledFlightDT ||
      (!bundle.ticketComplete ? "Missing (click Get Ticket)" : "Unavailable")
  );
  departureDetailsGrid.style.display = "grid";

  departureWarnings.innerHTML = "";
  if (warnings.length > 0) {
    warnings.forEach((w) => {
      const div = document.createElement("div");
      div.textContent = w;
      departureWarnings.appendChild(div);
    });
    departureWarnings.style.display = "flex";
  } else {
    departureWarnings.style.display = "none";
  }

  const previewJsonObject = !bundle.ticketComplete
    ? {
        report: bundle.submittableRecords,
        incomplete_ticket_held: bundle.ticket,
        missing_ticket_fields: bundle.missingTicketFields,
      }
    : {
        report: bundle.allRecords,
      };
  lastDepartureJsonText = JSON.stringify(previewJsonObject, null, 2);

  departureCopyFeedback.textContent = "";
  departureCopyRow.style.display = "flex";
  departureJsonDetails.style.display = "block";
  departureJsonPre.textContent = lastDepartureJsonText;
}

async function scanDepartureAllFrames(): Promise<DepartureDetailScanResult | null> {
  if (!activeTabId) return null;
  const customDomains = await getAuthorizedCustomDomains();
  const runOnce = async (): Promise<DepartureDetailScanResult | null> => {
    const exec = await chromeExt.scripting.executeScript({
      target: { tabId: activeTabId, allFrames: true },
      func: scanPageForApplicantDeparture,
    });
    for (const frame of exec || []) {
      const res = frame?.result as DepartureDetailScanResult | undefined;
      if (!res?.isApplicantDetailPage) continue;
      const host = extractPortalHostname(res.pageUrl);
      if (
        frame.frameId !== 0 &&
        host &&
        host !== activeDomain &&
        !isAuthorizedPortalDomain(host, customDomains)
      ) {
        continue;
      }
      return res;
    }
    return null;
  };

  let scan = await runOnce();
  // Brief bounded poll for dynamically rendered timelines or Flight Ticket PDF modal spinner
  for (let attempt = 0; attempt < 6; attempt++) {
    const waitingForTimeline =
      !scan?.isApplicantDetailPage ||
      scan.departure.normalized_departure_status === "missing";
    const waitingForModalItinerary =
      Boolean(scan?.ticket.ticket_itinerary_modal_open) &&
      !scan?.ticket.flight_number &&
      !scan?.ticket.flight_departure_date;
    if (!waitingForTimeline && !waitingForModalItinerary) {
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
    const nextScan = await runOnce();
    if (nextScan) {
      scan = nextScan;
    }
  }
  return scan;
}

async function syncDeparturePayloadToBackend(
  scan: DepartureDetailScanResult,
  bundle: SeparatedDepartureTicketBundle
): Promise<{
  attempted: boolean;
  ok: boolean;
  incompleteTicketOnly: boolean;
  summaryText: string;
  requiresAuth?: boolean;
}> {
  if (!authSession) {
    return {
      attempted: false,
      ok: false,
      incompleteTicketOnly: false,
      requiresAuth: true,
      summaryText: "Sign in with your agency account above to save to Travel Agency System.",
    };
  }

  if (bundle.submittableRecords.length === 0) {
    if (!bundle.ticketComplete && bundle.missingTicketFields.length > 0) {
      return {
        attempted: false,
        ok: false,
        incompleteTicketOnly: true,
        summaryText: `Incomplete Ticketed record (missing ${bundle.missingTicketFields.join(", ")}). Click Get Ticket on LMIS, then click Rescan.`,
      };
    }
    return {
      attempted: false,
      ok: false,
      incompleteTicketOnly: false,
      summaryText: `Departure status is ${scan.departure_status} — review locally before syncing.`,
    };
  }

  const dedupKey = JSON.stringify({
    origin: authSession.agencyOrigin,
    records: bundle.submittableRecords,
  });
  if (lastSubmittedDepartureKey === dedupKey) {
    return {
      attempted: false,
      ok: true,
      incompleteTicketOnly: !bundle.ticketComplete,
      summaryText: !bundle.ticketComplete
        ? `Departure already synced (${scan.departure_status}); click Get Ticket on LMIS and Rescan to sync missing ${bundle.missingTicketFields.join(", ")}.`
        : "Already synced for current Departure & Ticket details.",
    };
  }

  const depRes = await submitLmisDepartureImport({
    session: authSession,
    records: bundle.submittableRecords,
  });

  if (!depRes.ok || !depRes.data) {
    if (depRes.statusCode === 401) {
      hasSavedCurrentExtraction = false;
      isAuthPanelOpen = true;
      renderAuthState({ state: "sign_in_required", session: null, message: depRes.message });
    }
    return {
      attempted: true,
      ok: false,
      incompleteTicketOnly: false,
      summaryText: depRes.message || "Departure & Ticket sync failed.",
    };
  }

  lastSubmittedDepartureKey = dedupKey;
  void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);

  const serverMsg = String(depRes.data.message || depRes.data.reason || "").trim();
  const heldTicketNote = !bundle.ticketComplete
    ? `Ticket held (missing ${bundle.missingTicketFields.join(", ")}; click Get Ticket on LMIS then Rescan)`
    : "";

  if (serverMsg) {
    return {
      attempted: true,
      ok: true,
      incompleteTicketOnly: !bundle.ticketComplete,
      summaryText: heldTicketNote ? `${serverMsg} • ${heldTicketNote}` : serverMsg,
    };
  }

  const depPart = bundle.departure ? `Departure: ${bundle.departure.status}` : "";
  const ticketPart =
    bundle.ticket && bundle.ticketComplete
      ? bundle.ticket.ticket_status === "Ticketed"
        ? `Ticket: Ticketed (${bundle.ticket.ticket_number}${bundle.ticket.flight_number ? ` • ${bundle.ticket.flight_number}` : ""})`
        : "Ticket: Pending"
      : "";
  const parts = [depPart, ticketPart, heldTicketNote].filter(Boolean);

  return {
    attempted: true,
    ok: true,
    incompleteTicketOnly: !bundle.ticketComplete,
    summaryText: parts.length > 0 ? `Synced (${parts.join(" • ")})` : "Saved to Travel Agency System.",
  };
}

async function handleExtractDepartureClick() {
  if (isExtractingDeparture) return;
  if (!activeTabId || !activeDomain) {
    renderDeparturePreview(null, null, "Open an LMIS Applicant Detail tab first.");
    return;
  }
  if (!domainAuthorized) {
    renderDeparturePreview(
      null,
      null,
      "Allow website access above first, then click Extract departure information."
    );
    return;
  }

  isExtractingDeparture = true;
  updateActionButtonsState();
  if (departurePreviewCard && departureNotice) {
    departurePreviewCard.style.display = "flex";
    departureStatusPill.textContent = "Scanning…";
    departureStatusPill.className = "dep-status-pill dep-pending";
    if (ticketStatusPill) {
      ticketStatusPill.style.display = "none";
    }
    departureNotice.textContent = "Inspecting LMIS Applicant Detail page…";
    departureDetailsGrid.style.display = "none";
    departureWarnings.style.display = "none";
    departureCopyRow.style.display = "none";
    departureJsonDetails.style.display = "none";
  }
  try {
    const scan = await scanDepartureAllFrames();
    lastDepartureScan = scan;
    if (!scan || !scan.isApplicantDetailPage) {
      renderDeparturePreview(
        null,
        null,
        "Current tab is not recognized as an LMIS Applicant Detail page."
      );
      return;
    }
    const bundle = buildSeparatedDepartureTicketRecords({ scan });
    if (!bundle || bundle.allRecords.length === 0) {
      renderDeparturePreview(
        scan,
        bundle,
        "Could not prepare complete Departure or Ticket records from this page."
      );
      return;
    }

    renderDeparturePreview(
      scan,
      bundle,
      authSession
        ? bundle.submittableRecords.length > 0
          ? "Sending extracted Departure & Ticket details to Travel Agency System…"
          : "Click Get Ticket on LMIS and Rescan before syncing Ticketed details."
        : "Sign in above to save automatically — Copy JSON is ready below."
    );

    if (!authSession) {
      isAuthPanelOpen = true;
      syncAuthPanelVisibility("sign_in_required");
      return;
    }

    const syncOutcome = await syncDeparturePayloadToBackend(scan, bundle);
    renderDeparturePreview(scan, bundle, syncOutcome.summaryText);
    if (syncOutcome.ok && !syncOutcome.incompleteTicketOnly) {
      showStatus("success", "Departure & Ticket synced", syncOutcome.summaryText);
    } else if (syncOutcome.incompleteTicketOnly) {
      showStatus(
        "warning",
        syncOutcome.ok
          ? "Departure synced — Ticket needs Get Ticket"
          : "Ticket needs Get Ticket",
        syncOutcome.summaryText
      );
    } else if (syncOutcome.attempted) {
      showStatus("error", "Departure & Ticket sync failed", syncOutcome.summaryText);
    }
  } catch {
    renderDeparturePreview(
      null,
      null,
      "Could not inspect this page for departure information. Reload the tab and try again."
    );
  } finally {
    isExtractingDeparture = false;
    updateActionButtonsState();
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

function handleAutoFetchedContractsReady() {
  activeMode = "contracts_table";
  updateModeTabsUI();
  resetPendingBackendBatch();

  let valid = 0;
  let incomplete = 0;
  collectedRows.forEach((r) => {
    if (r.labor_name && r.labor_id && r.passport_no) valid++;
    else incomplete++;
  });

  const count = collectedRows.length;
  const title =
    count === 1
      ? "1 contract record fetched"
      : `${count} contract records fetched`;
  const detail =
    incomplete > 0
      ? `${valid} valid • ${incomplete} incomplete • Sending to Travel Agency System…`
      : `Sending to Travel Agency System…`;

  showStatus("working", title, detail);
  updateActionButtonsState();
  void maybeAutoSaveToSystem();
}

function handleAutoFetchedDetailReady(scan: ApplicantDetailScanResult) {
  activeMode = "applicant_detail";
  updateModeTabsUI();
  lastDetailScan = scan;
  resetPendingBackendBatch();
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";

  const who = scan.applicant.fullName || scan.applicant.laborId || scan.applicant.passportNumber;
  const statusLabel = scan.issuedMilestoneState === "completed" ? "Issued" : "Pending";
  const parts = [
    who ? `${who}` : "",
    scan.applicant.laborId ? scan.applicant.laborId : "",
    `Status: ${statusLabel}`,
    "Sending to Travel Agency System…",
  ].filter(Boolean);

  showStatus("working", "Applicant detail fetched", parts.join(" • "));
  updateActionButtonsState();
  void maybeAutoSaveToSystem();
}

function handleAutoFetchedReportReady(reportScan: LmisReportScanResult) {
  activeMode = "status_report";
  updateModeTabsUI();
  lastReportScan = reportScan;
  resetPendingBackendBatch();
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";

  const rowCount = reportScan.hasReportTable ? reportScan.structuredRows.length : 1;
  const title = reportScan.hasReportTable
    ? rowCount === 1
      ? "1 status report row fetched"
      : `${rowCount} status report rows fetched`
    : "Page status text fetched";

  showStatus("working", title, "Sending to Travel Agency System…");
  updateActionButtonsState();
  void maybeAutoSaveToSystem();
}

async function maybeAutoSaveToSystem() {
  if (isSubmittingBackend || isAuthChecking || hasSavedCurrentExtraction) return;
  const ready = isCurrentExtractionReady();
  if (!ready.any) return;

  if (!authSession) {
    isAuthPanelOpen = true;
    syncAuthPanelVisibility("sign_in_required");
    showStatus(
      "error",
      "Sign in required to save",
      `${getFetchedCountDescription()} — Sign in with your agency account above to update the system automatically.`
    );
    return;
  }

  hasSavedCurrentExtraction = true;
  await handleSaveToSystem();
}

async function checkBrowserAgencySession(openLoginIfMissing = false) {
  renderAuthState({
    state: "connecting",
    session: null,
    message: "Checking existing Travel Agency System session…",
  });

  const detected = await detectExistingSession();
  if (detected.session?.agencyOrigin) {
    agencyOrigin = detected.session.agencyOrigin;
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
    domainAuthorized = false;
    updateActionButtonsState();
    showStatus("error", "Open an LMIS website tab first", "Then click this extension to fetch and save updates.");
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
    updateActionButtonsState();
    showStatus("error", "Website permission needed", "Allow this website below to scan and sync LMIS records.");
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
    handleAutoFetchedContractsReady();
    return;
  }

  if (!appendMode) collectedRows = [];
  resetPendingBackendBatch();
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

  resetPendingBackendBatch();
  showStatus("working", "Fetching LMIS records…");
  try {
    const [candidates, detailScan, reportScan, departureScan] = await Promise.all([
      scanAllFrames(),
      appendMode ? Promise.resolve(lastDetailScan) : scanDetailAllFrames(),
      appendMode ? Promise.resolve(lastReportScan) : scanReportAllFrames(),
      appendMode ? Promise.resolve(lastDepartureScan) : scanDepartureAllFrames(),
    ]);
    lastDetailScan = detailScan;
    lastReportScan = reportScan;
    lastDepartureScan = departureScan;
    blockedFrameUrl = "";
    domainUnapprovedBox.style.display = "none";

    const hasContractsTable = candidates.length > 0;
    const hasStatusReportTable = Boolean(reportScan?.hasReportTable);
    const hasDetailPage = Boolean(detailScan?.isApplicantDetailPage);
    const strongContractsTable = candidates.find(
      (c) => c.hasContractsContext && c.confidence !== "low"
    );

    const detectedModesCount =
      Number(hasContractsTable) + Number(hasStatusReportTable) + Number(hasDetailPage);
    modeSwitchBar.style.display = detectedModesCount > 1 ? "flex" : "none";
    if (btnModeTable) btnModeTable.style.display = hasContractsTable ? "inline-flex" : "none";
    if (btnModeReport) btnModeReport.style.display = hasStatusReportTable ? "inline-flex" : "none";
    if (btnModeDetail) btnModeDetail.style.display = hasDetailPage ? "inline-flex" : "none";

    if (hasStatusReportTable && !strongContractsTable && reportScan) {
      if (!appendMode) collectedRows = [];
      lastScan = candidates;
      handleAutoFetchedReportReady(reportScan);
      return;
    }

    if (candidates.length > 0 && (strongContractsTable || (!hasDetailPage && !hasStatusReportTable))) {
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
    if (detailScan?.isApplicantDetailPage) {
      handleAutoFetchedDetailReady(detailScan);
      return;
    }

    if (reportScan && reportScan.pageText.length > 0) {
      handleAutoFetchedReportReady(reportScan);
      return;
    }

    gridPickerSection.style.display = "none";
    columnMapperSection.style.display = "none";
    btnNextPage.style.display = "none";
    activeMode = null;
    resetPendingBackendBatch();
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

async function handleSaveToSystem() {
  if (!authSession) {
    hasSavedCurrentExtraction = false;
    isAuthPanelOpen = true;
    syncAuthPanelVisibility("sign_in_required");
    loginEmailInput?.focus();
    showStatus("error", "Sign in required", "Sign in with your agency account above to update the system automatically.");
    return;
  }
  if (isSubmittingBackend) return;

  isSubmittingBackend = true;
  updateActionButtonsState();

  try {
    if (activeMode === "contracts_table") {
      const pkg = pendingContractsPkg || buildCurrentContractsPackage();
      if (!pkg) return;
      pendingContractsPkg = pkg;

      showStatus("working", `Sending ${pkg.records.length} contract record(s)…`, "Updating Travel Agency System database…");
      const res = await submitLmisContractsImport({ session: authSession, pkg, dryRun: false });
      if (!res.ok || !res.data) {
        if (res.statusCode === 401) {
          hasSavedCurrentExtraction = false;
          isAuthPanelOpen = true;
          renderAuthState({ state: "sign_in_required", session: null, message: res.message });
        } else {
          hasSavedCurrentExtraction = false;
        }
        showStatus("error", "Save failed", `${res.message} Click Rescan to try again.`);
        return;
      }

      void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);

      if (res.data.replayed) {
        showStatus(
          "success",
          "Already synced to Travel Agency System",
          res.data.message || "This batch was already processed. The agency database is up to date."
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
      const replacedCount =
        res.data.summary.labor_id_replaced ??
        res.data.rows.filter((r) => r.labor_id_replaced).length;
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
        ...(replacedCount > 0 ? [`${replacedCount} Labor ID updated`] : []),
        ...(alreadyCount > 0 ? [`${alreadyCount} already Issued`] : []),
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
      return;
    }

    const reportPayload = pendingReportText || getActiveReportPayload();
    if (!reportPayload.trim()) return;
    pendingReportText = reportPayload;

    showStatus("working", "Sending status update…", "Updating Travel Agency System database…");
    const res = await submitLmisReportImport({
      session: authSession,
      report: reportPayload,
      dryRun: false,
    });
    if (!res.ok || !res.data) {
      if (res.statusCode === 401) {
        hasSavedCurrentExtraction = false;
        isAuthPanelOpen = true;
        renderAuthState({ state: "sign_in_required", session: null, message: res.message });
      } else {
        hasSavedCurrentExtraction = false;
      }
      showStatus("error", "Report save failed", `${res.message} Click Rescan to try again.`);
      return;
    }

    void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);

    const issued = res.data.summary.issued ?? 0;
    const checked = res.data.summary.checked ?? 0;
    const notFound = res.data.summary.not_found ?? 0;
    const issuedInLmis = res.data.summary.issued_in_lmis ?? 0;
    const needsAttention = res.data.summary.needs_attention ?? 0;
    const firstReason = String(res.data.rows?.[0]?.reason || "").trim();
    const parts = [
      ...(issued > 0 ? [`${issued} issued`] : []),
      ...(checked > 0 || (issued === 0 && issuedInLmis === 0 && notFound === 0 && needsAttention === 0)
        ? [`${checked} checked`]
        : []),
      ...(notFound > 0 ? [`${notFound} not found`] : []),
      ...(issuedInLmis > 0 ? [`${issuedInLmis} issued without Labor ID (marked Checked only)`] : []),
      ...(needsAttention > 0 ? [`${needsAttention} need attention`] : []),
      ...(issued === 0 && checked === 0 && firstReason ? [firstReason] : []),
      ...(issued === 0 && checked === 0 && notFound > 0 && !firstReason
        ? ["Verify applicant name or enable Show Passport No on LMIS"]
        : []),
    ];

    const noChangesApplied = issued === 0 && checked === 0;

    // Also sync Mode B Departure & Flight Ticket information if detected on Applicant Detail page
    let departureNote = "";
    let departureFailedMsg = "";
    let incompleteTicketMsg = "";
    if (activeMode === "applicant_detail" && lastDepartureScan?.isApplicantDetailPage) {
      const bundle = buildSeparatedDepartureTicketRecords({ scan: lastDepartureScan });
      if (bundle) {
        const depSync = await syncDeparturePayloadToBackend(lastDepartureScan, bundle);
        if (depSync.ok && !depSync.incompleteTicketOnly) {
          departureNote = depSync.summaryText;
          if (departurePreviewCard && departurePreviewCard.style.display !== "none") {
            renderDeparturePreview(lastDepartureScan, bundle, depSync.summaryText);
          }
        } else if (depSync.incompleteTicketOnly) {
          if (depSync.ok) {
            departureNote = depSync.summaryText;
          }
          incompleteTicketMsg = !depSync.ok
            ? depSync.summaryText
            : `Missing ${bundle.missingTicketFields.join(", ")} — click Get Ticket on LMIS and Rescan.`;
          renderDeparturePreview(lastDepartureScan, bundle, depSync.summaryText);
        } else if (depSync.attempted) {
          departureFailedMsg = depSync.summaryText;
          renderDeparturePreview(lastDepartureScan, bundle, depSync.summaryText);
        }
      }
    }

    const lmisCheckSaved = !noChangesApplied;
    const combinedDetails = [
      ...parts,
      ...(departureNote ? [departureNote] : []),
      ...(incompleteTicketMsg ? [incompleteTicketMsg] : []),
      ...(departureFailedMsg ? [`Departure/Ticket sync failed: ${departureFailedMsg}`] : []),
    ];

    if (departureFailedMsg) {
      // Preserve retry capability on Rescan while keeping LMIS check result explicit
      hasSavedCurrentExtraction = false;
      showStatus(
        "error",
        lmisCheckSaved
          ? "LMIS check saved — Departure/Ticket sync failed"
          : "LMIS & Departure sync failed",
        combinedDetails.join(" • ")
      );
      return;
    }

    if (incompleteTicketMsg) {
      hasSavedCurrentExtraction = false;
      showStatus(
        "warning",
        lmisCheckSaved
          ? "LMIS check saved — Ticket needs Get Ticket"
          : "Action needed for Ticket",
        combinedDetails.join(" • ")
      );
      return;
    }

    showStatus(
      noChangesApplied && (notFound > 0 || needsAttention > 0) && !departureNote ? "error" : "success",
      noChangesApplied && notFound > 0 && !departureNote
        ? "Applicant not found in system"
        : noChangesApplied && needsAttention > 0 && !departureNote
        ? "Needs attention"
        : issued === 0 && issuedInLmis > 0 && !departureNote
        ? "Marked Checked (Labor ID required for Issued)"
        : "Saved to Travel Agency System",
      combinedDetails.join(" • ")
    );
  } finally {
    isSubmittingBackend = false;
    updateActionButtonsState();
  }
}

// Event Listeners
btnSigninToggle?.addEventListener("click", () => {
  isAuthPanelOpen = !isAuthPanelOpen;
  syncAuthPanelVisibility(authSession ? "authenticated" : "sign_in_required");
  if (isAuthPanelOpen) {
    loginEmailInput?.focus();
  }
});

btnCopyDiagnostics?.addEventListener("click", async () => {
  const payload = JSON.stringify(getAuthDiagnostics(), null, 2);
  try {
    await navigator.clipboard.writeText(payload);
    btnCopyDiagnostics.textContent = "Copied";
  } catch {
    btnCopyDiagnostics.textContent = "Copy failed";
  }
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
  if (res.state !== "authenticated") {
    isAuthPanelOpen = true;
  }
  renderAuthState(res);
});

btnLogout?.addEventListener("click", async () => {
  btnLogout.disabled = true;
  const logoutRes = await signOutExtensionSession(authSession);
  btnLogout.disabled = false;
  resetPendingBackendBatch();
  isAuthPanelOpen = false;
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
    handleAutoFetchedReportReady(lastReportScan);
  }
});

btnModeDetail?.addEventListener("click", () => {
  if (lastDetailScan?.isApplicantDetailPage) {
    handleAutoFetchedDetailReady(lastDetailScan);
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
  void runPageDetection(false);
});

btnExtractDeparture?.addEventListener("click", () => {
  void handleExtractDepartureClick();
});

btnCloseDeparture?.addEventListener("click", () => {
  if (departurePreviewCard) departurePreviewCard.style.display = "none";
});

btnCopyDepartureJson?.addEventListener("click", async () => {
  if (!lastDepartureJsonText && !lastDepartureBundle) return;
  const serialized =
    lastDepartureJsonText ||
    JSON.stringify({ report: lastDepartureBundle?.allRecords || [] }, null, 2);
  try {
    await navigator.clipboard.writeText(serialized);
    departureCopyFeedback.textContent = "Copied JSON";
  } catch {
    const ta = document.createElement("textarea");
    ta.value = serialized;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      departureCopyFeedback.textContent = "Copied JSON";
    } catch {
      departureCopyFeedback.textContent = "Copy failed";
    } finally {
      document.body.removeChild(ta);
    }
  }
  setTimeout(() => {
    if (departureCopyFeedback) departureCopyFeedback.textContent = "";
  }, 1800);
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
    showStatus("error", "Could not load next page", "Click Rescan to try again.");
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
  handleAutoFetchedContractsReady();
});

document.addEventListener("DOMContentLoaded", async () => {
  agencyOrigin = await getConfiguredAgencyOrigin();

  await Promise.all([
    detectExistingSession().then((detected) => {
      if (detected.session?.agencyOrigin) {
        agencyOrigin = detected.session.agencyOrigin;
      }
      renderAuthState(detected);
    }),
    refreshPortalAccessState().then(() => runPageDetection(false)),
  ]);
});
