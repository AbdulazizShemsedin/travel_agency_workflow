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
  detectExistingSession,
  getConfiguredAgencyOrigin,
  setConfiguredAgencyOrigin,
  signInExtensionWithCredentials,
  signOutExtensionSession,
  type ExtensionAuthResult,
  type ExtensionAuthSession,
} from "../lib/extensionAuth";
import {
  buildUnifiedContractsPackage,
  buildUnifiedDetailPackage,
  sendPackageToAgencyImportPage,
  type UnifiedLmisPackage,
} from "../lib/agencyClient";

const chromeExt = (globalThis as any).chrome;

// Auth DOM elements
const agencyOriginSelect = document.getElementById("agency-origin-select") as HTMLSelectElement;
const authBadge = document.getElementById("auth-badge") as HTMLDivElement;
const authUserLine = document.getElementById("auth-user-line") as HTMLDivElement;
const btnLogout = document.getElementById("btn-logout") as HTMLButtonElement;
const authHandoffRow = document.getElementById("auth-handoff-row") as HTMLElement;
const btnConnectSession = document.getElementById("btn-connect-session") as HTMLButtonElement;
const authLoginForm = document.getElementById("auth-login-form") as HTMLFormElement;
const loginEmailInput = document.getElementById("login-email") as HTMLInputElement;
const loginPasswordInput = document.getElementById("login-password") as HTMLInputElement;
const btnLoginSubmit = document.getElementById("btn-login-submit") as HTMLButtonElement;

// Scan & preview DOM elements
const statusCard = document.getElementById("status-card") as HTMLElement;
const statusTitle = document.getElementById("status-title") as HTMLDivElement;
const statusDetail = document.getElementById("status-detail") as HTMLDivElement;

const portalDomainLabel = document.getElementById("portal-domain-label") as HTMLElement;
const domainUnapprovedBox = document.getElementById("domain-unapproved-box") as HTMLElement;
const btnAuthorizeDomain = document.getElementById("btn-authorize-domain") as HTMLButtonElement;

const modeSwitchBar = document.getElementById("mode-switch-bar") as HTMLElement;
const btnModeTable = document.getElementById("btn-mode-table") as HTMLButtonElement;
const btnModeDetail = document.getElementById("btn-mode-detail") as HTMLButtonElement;

const gridPickerSection = document.getElementById("grid-picker-section") as HTMLElement;
const gridCandidateSelect = document.getElementById("grid-candidate-select") as HTMLSelectElement;
const btnNextPage = document.getElementById("btn-next-page") as HTMLButtonElement;
const btnRetry = document.getElementById("btn-retry") as HTMLButtonElement;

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

const previewSection = document.getElementById("preview-section") as HTMLElement;
const previewModeBadge = document.getElementById("preview-mode-badge") as HTMLSpanElement;
const previewCounts = document.getElementById("preview-counts") as HTMLSpanElement;
const previewWarnings = document.getElementById("preview-warnings") as HTMLDivElement;
const previewTableWrap = document.getElementById("preview-table-wrap") as HTMLDivElement;
const previewTableBody = document.getElementById("preview-table-body") as HTMLTableSectionElement;
const previewDetailWrap = document.getElementById("preview-detail-wrap") as HTMLDivElement;
const btnSendToSystem = document.getElementById("btn-send-to-system") as HTMLButtonElement;
const btnCopyFallback = document.getElementById("btn-copy-fallback") as HTMLButtonElement;
const linkOpenReview = document.getElementById("link-open-review") as HTMLAnchorElement;

type FrameCandidate = ContractGridCandidate & { frameId: number };

let activeTabId: number | null = null;
let activeTabUrl = "";
let activeDomain = "";
let domainAuthorized = false;

let agencyOrigin = "https://travel-agency-workflow-8n47.vercel.app";
let authSession: ExtensionAuthSession | null = null;
type UiAuthState = ExtensionAuthResult["state"] | "connecting";

let lastScan: FrameCandidate[] = [];
let currentCandidate: FrameCandidate | null = null;
let lastDetailScan: ApplicantDetailScanResult | null = null;
let activeMode: "contracts_table" | "applicant_detail" | null = null;
let blockedFrameUrl = "";
let activeMappingMode: "auto" | "remembered" | "manual_confirmed" = "auto";
let collectedRows: CollectedContractRow[] = [];

function showStatus(kind: "working" | "success" | "error", title: string, detail = "") {
  statusCard.className = `status-card status-${kind}`;
  statusTitle.textContent = title;
  statusDetail.textContent = detail;
  btnRetry.style.display = kind !== "working" && domainAuthorized ? "inline-flex" : "none";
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
    service_unavailable: "Service unavailable",
  };

  const cssSuffix = res.state === "authenticated" ? "signed_in" : res.state;
  authBadge.textContent = badgeLabels[res.state];
  authBadge.className = `auth-badge auth-${cssSuffix}`;

  if (res.state === "authenticated" && res.session) {
    authUserLine.textContent = `${res.session.user.fullName} (${res.session.user.email}) • Connected`;
    btnLogout.style.display = "inline-block";
    authHandoffRow.style.display = "none";
    authLoginForm.style.display = "none";
  } else {
    authUserLine.textContent = res.message;
    btnLogout.style.display = "none";
    const showForms = res.state !== "connecting";
    authHandoffRow.style.display = showForms ? "flex" : "none";
    authLoginForm.style.display = showForms ? "flex" : "none";
  }

  updateTransferButtonsState();
}

function updateTransferButtonsState() {
  const pkg = buildCurrentPackage();
  const canTransferRecords =
    Boolean(pkg) &&
    (pkg!.source_mode === "contracts_table"
      ? pkg!.records.some((r) => Boolean(r.passport_number && r.labor_id))
      : pkg!.source_evidence.issued_milestone_state === "completed" &&
        !pkg!.source_evidence.needs_additional_verification &&
        pkg!.records.length === 1);

  btnSendToSystem.disabled = !authSession || !canTransferRecords;
  btnCopyFallback.disabled = !canTransferRecords;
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

function buildCurrentPackage(): UnifiedLmisPackage | null {
  if (activeMode === "contracts_table" && collectedRows.length > 0) {
    return buildUnifiedContractsPackage({
      sourceHost: activeDomain,
      sourceUrl: activeTabUrl,
      mappingMode: activeMappingMode,
      records: collectedRows,
    });
  }
  if (activeMode === "applicant_detail" && lastDetailScan?.isApplicantDetailPage) {
    return buildUnifiedDetailPackage({
      sourceHost: activeDomain,
      scan: lastDetailScan,
    });
  }
  return null;
}

function clearElement(el: HTMLElement) {
  while (el.firstChild) el.removeChild(el.firstChild);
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
  previewSection.style.display = "flex";
  previewDetailWrap.style.display = "none";
  previewTableWrap.style.display = "block";
  linkOpenReview.style.display = "none";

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

  previewModeBadge.textContent = "MODE A • CONTRACTS TABLE";
  previewCounts.textContent = `Total ${collectedRows.length} • Valid ${valid} • Incomplete ${incomplete} • Duplicates ${dupKeys.size}`;

  const warnings: string[] = [];
  if (incomplete > 0) {
    warnings.push(`${incomplete} row(s) are missing required fields.`);
  }
  if (dupKeys.size > 0) {
    warnings.push(`${dupKeys.size} duplicate passport/Labor ID key(s) detected.`);
  }
  appendWarnings(warnings);

  clearElement(previewTableBody);
  collectedRows.slice(0, 50).forEach((r) => {
    const tr = document.createElement("tr");
    [r.labor_name || "—", r.labor_id || "—", r.passport_no || "—", r.return_status || ""].forEach(
      (val) => {
        const td = document.createElement("td");
        td.textContent = val;
        tr.appendChild(td);
      }
    );
    previewTableBody.appendChild(tr);
  });

  updateTransferButtonsState();
}

function renderModeBPreview(scan: ApplicantDetailScanResult) {
  activeMode = "applicant_detail";
  lastDetailScan = scan;
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";

  previewSection.style.display = "flex";
  previewTableWrap.style.display = "none";
  previewDetailWrap.style.display = "grid";
  linkOpenReview.style.display = "none";

  previewModeBadge.textContent = "LMIS APPLICANT DETAIL";
  const stateLabel =
    scan.issuedMilestoneState === "completed"
      ? "Issued milestone confirmed"
      : scan.issuedMilestoneState === "pending"
      ? "The applicant's Issued status is not yet confirmed."
      : "Issued state unknown";
  previewCounts.textContent = stateLabel;

  appendWarnings(scan.warnings);

  clearElement(previewDetailWrap);
  const rows: Array<[string, string]> = [
    ["Source", "LMIS Applicant Detail"],
    ["Applicant Name", scan.applicant.fullName || "—"],
    ["Verified Labor ID", scan.applicant.laborId || "Not labeled"],
    ["Passport No", scan.applicant.passportNumber || "Not visible"],
    ["Job Position", scan.applicant.jobPosition || "—"],
    ["Issued Milestone", stateLabel],
    ["Issued Date", scan.issuedDate || "—"],
    [
      "Matching Status",
      scan.needsAdditionalVerification
        ? "Additional verification required"
        : "Identifier available for matching",
    ],
  ];
  if (scan.applicant.unclassifiedReference && !scan.applicant.laborId) {
    rows.push(["Profile Reference", `${scan.applicant.unclassifiedReference} (unlabeled)`]);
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

  if (scan.issuedMilestoneState === "completed") {
    showStatus(
      "success",
      scan.needsAdditionalVerification ? "Issued confirmed — review required" : "Issued milestone confirmed",
      scan.needsAdditionalVerification
        ? "Some applicant identification information is missing. Additional verification is required."
        : "Review the extracted details below and click Send to Agency System."
    );
  } else if (scan.issuedMilestoneState === "pending") {
    showStatus(
      "error",
      "Applicant not Issued yet",
      "The applicant's Issued status is not yet confirmed."
    );
  } else {
    showStatus(
      "error",
      "Issued status could not be verified",
      "The Issued milestone state is unclear or ambiguous, so an Issued import cannot be prepared."
    );
  }

  updateTransferButtonsState();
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
    showStatus("error", "Open the LMIS website first", "Then click this extension on the Contracts or Applicant Detail page.");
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
    showStatus("error", "This website is not allowed yet", "Nothing on the page has been read.");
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
    showStatus(
      "success",
      `Found ${collectedRows.length} contract record${collectedRows.length === 1 ? "" : "s"}`,
      "Review below, then click Send to Agency System (nothing is sent until you confirm)."
    );
    return;
  }

  if (!appendMode) collectedRows = [];
  previewSection.style.display = "none";
  columnMapperSection.style.display = "flex";
  chkVerifyContracts.checked =
    candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;
  showStatus(
    "error",
    "Confirm table columns first",
    "Choose the matching columns below, tick that this is the Contracts table, then preview."
  );
}

/** Reads the tables in the page and in every embedded frame on an allowed website. */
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

/** Address of the largest embedded frame that may not be read yet, or "". */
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

async function runPageDetection(appendMode = false) {
  if (!activeTabId || !domainAuthorized) return;

  showStatus("working", "Scanning LMIS page…");
  try {
    const candidates = await scanAllFrames();
    const detailScan = appendMode ? lastDetailScan : await scanDetailAllFrames();
    lastDetailScan = detailScan;
    blockedFrameUrl = "";
    domainUnapprovedBox.style.display = "none";

    const strongTable = candidates.find((c) => c.confidence !== "low");
    modeSwitchBar.style.display =
      strongTable && detailScan?.isApplicantDetailPage ? "grid" : "none";

    if (candidates.length > 0 && (strongTable || !detailScan?.isApplicantDetailPage)) {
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

    // Mode B fallback: no confident Contracts table found -> inspect Applicant Detail page
    if (!appendMode) collectedRows = [];
    if (detailScan?.isApplicantDetailPage) {
      renderModeBPreview(detailScan);
      return;
    }

    gridPickerSection.style.display = "none";
    columnMapperSection.style.display = "none";
    previewSection.style.display = "none";
    btnNextPage.style.display = "none";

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
      "Open an LMIS Contracts table or an individual Applicant Detail page, then try again."
    );
  } catch {
    showStatus("error", "Could not read this page", "Reload the LMIS page, then try again.");
  }
}

agencyOriginSelect?.addEventListener("change", async () => {
  try {
    agencyOrigin = await setConfiguredAgencyOrigin(agencyOriginSelect.value);
    const current = await detectExistingSession(agencyOrigin);
    renderAuthState(current);
  } catch {
    showStatus("error", "Invalid server selection");
  }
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
  await signOutExtensionSession(authSession);
  btnLogout.disabled = false;
  renderAuthState({
    state: "sign_in_required",
    session: null,
    message: "Signed out of your Travel Agency System session.",
  });
});

btnModeTable?.addEventListener("click", () => {
  if (lastScan.length > 0) {
    const chosen = currentCandidate || lastScan[0];
    gridPickerSection.style.display = lastScan.length > 1 ? "flex" : "none";
    void applySelectedCandidate(chosen, false);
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
        showStatus("error", "Permission was declined", "Click the button below and choose Allow.");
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

btnRetry?.addEventListener("click", () => void runPageDetection(false));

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
    showStatus("error", "Could not load the next page", "Rows already extracted remain ready below.");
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
  showStatus(
    "success",
    `Prepared ${collectedRows.length} contract record${collectedRows.length === 1 ? "" : "s"}`,
    "Review below, then click Send to Agency System."
  );
});

btnSendToSystem?.addEventListener("click", async () => {
  const pkg = buildCurrentPackage();
  if (!pkg || !authSession) return;

  btnSendToSystem.disabled = true;
  showStatus("working", "Sending extracted LMIS records to Agency System…");

  const res = await sendPackageToAgencyImportPage({ session: authSession, pkg });
  btnSendToSystem.disabled = false;

  if (!res.ok) {
    showStatus("error", "Transfer to Agency System paused", res.message);
    return;
  }

  showStatus("success", "Sent to Agency System preview", res.message);
  if (res.targetUrl) {
    linkOpenReview.href = res.targetUrl;
    linkOpenReview.style.display = "block";
  }
});

btnCopyFallback?.addEventListener("click", async () => {
  const pkg = buildCurrentPackage();
  if (!pkg) return;
  const copied = await copyText(JSON.stringify(pkg, null, 2));
  if (!copied) {
    showStatus("error", "Could not copy", "Clipboard access failed.");
    return;
  }
  showStatus(
    "success",
    `Copied ${pkg.records.length} record${pkg.records.length === 1 ? "" : "s"}`,
    "Open Follow-up → Import Issued Records from LMIS and paste."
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
