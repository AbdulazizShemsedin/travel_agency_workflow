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
  buildContractsExportPackage,
  extractContractRows,
  mergeContractRowBatches,
  scanPageForContractsTables,
  stepContractsGridPage,
  type CollectedContractRow,
  type ContractGridCandidate,
  type ContractsPageScanOutput,
} from "../lib/contractsDomScanner";

const chromeExt = (globalThis as any).chrome;

const statusCard = document.getElementById("status-card") as HTMLElement;
const statusTitle = document.getElementById("status-title") as HTMLDivElement;
const statusDetail = document.getElementById("status-detail") as HTMLDivElement;

const portalDomainLabel = document.getElementById("portal-domain-label") as HTMLElement;
const domainUnapprovedBox = document.getElementById("domain-unapproved-box") as HTMLElement;
const btnAuthorizeDomain = document.getElementById("btn-authorize-domain") as HTMLButtonElement;

const btnRetry = document.getElementById("btn-retry") as HTMLButtonElement;
const btnNextPage = document.getElementById("btn-next-page") as HTMLButtonElement;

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

let activeTabId: number | null = null;
let activeTabUrl = "";
let activeDomain = "";
let domainAuthorized = false;
let lastScan: ContractsPageScanOutput | null = null;
let currentCandidate: ContractGridCandidate | null = null;
let activeMappingMode: "auto" | "remembered" | "manual_confirmed" = "auto";
let collectedRows: CollectedContractRow[] = [];

function showStatus(kind: "working" | "success" | "error", title: string, detail = "") {
  statusCard.className = `status-card status-${kind}`;
  statusTitle.textContent = title;
  statusDetail.textContent = detail;
  btnRetry.style.display = kind === "error" && domainAuthorized ? "inline-flex" : "none";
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

async function copyCollectedRows() {
  if (collectedRows.length === 0) {
    showStatus("error", "Nothing was copied", "The Contracts table on this page has no records.");
    return;
  }
  const pkg = buildContractsExportPackage({
    sourceHost: activeDomain,
    sourceUrl: activeTabUrl,
    mappingMode: activeMappingMode,
    records: collectedRows,
  });
  if (!(await copyText(JSON.stringify(pkg, null, 2)))) {
    showStatus("error", "Could not copy", "Click the button below to try again.");
    return;
  }
  const count = `${collectedRows.length} record${collectedRows.length === 1 ? "" : "s"}`;
  showStatus(
    "success",
    `✓ Copied ${count}`,
    "Now open our system, go to Follow-Up, click “Import Issued Records from LMIS” and paste."
  );
}

async function refreshPortalAccessState() {
  const [tab] = await chromeExt.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || "";
  activeDomain = extractPortalHostname(activeTabUrl);

  if (!activeDomain) {
    domainUnapprovedBox.style.display = "none";
    domainAuthorized = false;
    showStatus("error", "Open the LMIS website first", "Then click this extension again on the Contracts page.");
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

async function applySelectedCandidate(candidate: ContractGridCandidate, appendMode = false) {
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
    await copyCollectedRows();
    return;
  }

  if (!appendMode) collectedRows = [];
  columnMapperSection.style.display = "flex";
  chkVerifyContracts.checked =
    candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;
  showStatus(
    "error",
    "Nothing copied yet",
    "Choose the matching columns below, tick that this is the Contracts table, then confirm."
  );
  btnRetry.style.display = "none";
}

async function runGridScan(appendMode = false) {
  if (!activeTabId || !domainAuthorized) return;

  showStatus("working", "Reading the table…");
  try {
    const savedLayouts = await getRememberedLayoutsForDomain(activeDomain);
    const exec = await chromeExt.scripting.executeScript({
      target: { tabId: activeTabId },
      func: scanPageForContractsTables,
      args: [savedLayouts],
    });

    const scanResult = exec?.[0]?.result as ContractsPageScanOutput | undefined;
    if (!scanResult || scanResult.candidates.length === 0) {
      gridPickerSection.style.display = "none";
      columnMapperSection.style.display = "none";
      btnNextPage.style.display = "none";
      if (!appendMode) collectedRows = [];
      showStatus("error", "No table found", "Open the LMIS Contracts page, then try again.");
      return;
    }

    lastScan = scanResult;
    gridPickerSection.style.display = scanResult.candidates.length > 1 ? "flex" : "none";
    gridCandidateSelect.innerHTML = "";
    scanResult.candidates.forEach((cand) => {
      const opt = document.createElement("option");
      opt.value = cand.candidateId;
      opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows)`;
      gridCandidateSelect.appendChild(opt);
    });

    const targetId =
      appendMode && currentCandidate
        ? currentCandidate.candidateId
        : scanResult.recommendedCandidateId || scanResult.candidates[0].candidateId;
    gridCandidateSelect.value = targetId;

    const chosen =
      scanResult.candidates.find((c) => c.candidateId === targetId) || scanResult.candidates[0];
    await applySelectedCandidate(chosen, appendMode);
  } catch {
    showStatus("error", "Could not read this page", "Reload the LMIS page, then try again.");
  }
}

btnAuthorizeDomain?.addEventListener("click", async () => {
  if (!activeDomain || !activeTabUrl) return;
  const originPattern = buildOriginPermissionPattern(activeTabUrl);
  try {
    if (originPattern && chromeExt.permissions?.request) {
      const granted = await chromeExt.permissions.request({ origins: [originPattern] });
      if (!granted) {
        showStatus("error", "Permission was declined", "Click the button below and choose Allow.");
        return;
      }
    }
    await authorizeCustomPortalDomain(activeDomain);
    await refreshPortalAccessState();
    await runGridScan(false);
  } catch {
    showStatus("error", "Could not allow this website", "Please try again.");
  }
});

btnRetry?.addEventListener("click", () => runGridScan(false));

btnNextPage?.addEventListener("click", async () => {
  if (!activeTabId || !domainAuthorized) return;
  btnNextPage.disabled = true;
  try {
    const res = await chromeExt.scripting.executeScript({
      target: { tabId: activeTabId },
      func: stepContractsGridPage,
    });
    const outcome = res?.[0]?.result;
    if (!outcome?.advanced) {
      btnNextPage.style.display = "none";
      showStatus("success", "✓ Already copied", "There is no further page to add.");
      return;
    }
    await new Promise((r) => setTimeout(r, 750));
    await runGridScan(true);
  } catch {
    showStatus("error", "Could not open the next page", "The records copied before are still on your clipboard.");
  } finally {
    btnNextPage.disabled = false;
  }
});

gridCandidateSelect?.addEventListener("change", () => {
  if (!lastScan) return;
  const found = lastScan.candidates.find((c) => c.candidateId === gridCandidateSelect.value);
  if (found) applySelectedCandidate(found, false);
});

btnConfirmMapping?.addEventListener("click", async () => {
  if (!currentCandidate) return;
  if (!chkVerifyContracts.checked) {
    showStatus("error", "Nothing copied yet", "Tick that this is the Contracts table.");
    btnRetry.style.display = "none";
    return;
  }

  const manualMap: ContractColumnMap = {};
  (Object.keys(colSelects) as ContractColumnKey[]).forEach((field) => {
    const val = colSelects[field].value;
    if (val !== "") manualMap[field] = Number(val);
  });

  const built = extractContractRows(currentCandidate, manualMap);
  if (built.unresolvedRequired.length > 0) {
    showStatus("error", "Nothing copied yet", "Choose a column for every field marked *.");
    btnRetry.style.display = "none";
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
  await copyCollectedRows();
});

document.addEventListener("DOMContentLoaded", async () => {
  await refreshPortalAccessState();
  await runGridScan(false);
});
