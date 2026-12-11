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
  buildContractsCsvString,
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

const statusNotice = document.getElementById("status-notice") as HTMLDivElement;
const statusNoticeText = document.getElementById("status-notice-text") as HTMLSpanElement;

const portalDomainLabel = document.getElementById("portal-domain-label") as HTMLDivElement;
const portalAccessPill = document.getElementById("portal-access-pill") as HTMLSpanElement;
const domainUnapprovedBox = document.getElementById("domain-unapproved-box") as HTMLDivElement;
const btnAuthorizeDomain = document.getElementById("btn-authorize-domain") as HTMLButtonElement;

const btnScanGrid = document.getElementById("btn-scan-grid") as HTMLButtonElement;
const btnNextPage = document.getElementById("btn-next-page") as HTMLButtonElement;

const gridPickerSection = document.getElementById("grid-picker-section") as HTMLElement;
const gridCandidateSelect = document.getElementById("grid-candidate-select") as HTMLSelectElement;
const gridCandidateMeta = document.getElementById("grid-candidate-meta") as HTMLDivElement;

const columnMapperSection = document.getElementById("column-mapper-section") as HTMLElement;
const mapperAlertBox = document.getElementById("mapper-alert-box") as HTMLDivElement;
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

const exportPreviewSection = document.getElementById("export-preview-section") as HTMLElement;
const exportRowCount = document.getElementById("export-row-count") as HTMLSpanElement;
const exportPreviewTbody = document.getElementById("export-preview-tbody") as HTMLTableSectionElement;
const btnClearRows = document.getElementById("btn-clear-rows") as HTMLButtonElement;
const btnCopyJson = document.getElementById("btn-copy-json") as HTMLButtonElement;
const btnSaveJson = document.getElementById("btn-save-json") as HTMLButtonElement;
const btnSaveCsv = document.getElementById("btn-save-csv") as HTMLButtonElement;

let activeTabId: number | null = null;
let activeTabUrl = "";
let activeDomain = "";
let domainAuthorized = false;
let lastScan: ContractsPageScanOutput | null = null;
let currentCandidate: ContractGridCandidate | null = null;
let activeMappingMode: "auto" | "remembered" | "manual_confirmed" = "auto";
let collectedRows: CollectedContractRow[] = [];
let confirmedContractsTable = false;

function showNotice(message: string, isError = false) {
  statusNoticeText.textContent = message;
  statusNotice.style.display = "block";
  statusNotice.style.backgroundColor = isError ? "var(--err-bg)" : "var(--ok-bg)";
  statusNotice.style.color = isError ? "var(--err-text)" : "var(--ok-text)";
  statusNotice.style.borderColor = isError ? "var(--err-border)" : "var(--ok-border)";
  setTimeout(() => {
    statusNotice.style.display = "none";
  }, 4500);
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
}

function triggerDownload(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function refreshPortalAccessState() {
  const [tab] = await chromeExt.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || "";
  activeDomain = extractPortalHostname(activeTabUrl);

  if (!activeDomain) {
    portalDomainLabel.textContent = activeTabUrl.startsWith("chrome://")
      ? "Browser System Page"
      : "Unsupported Page";
    portalAccessPill.textContent = "Unavailable";
    portalAccessPill.className = "access-pill access-muted";
    domainUnapprovedBox.style.display = "none";
    domainAuthorized = false;
    btnScanGrid.disabled = true;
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

  if (domainAuthorized && hasBrowserPermission) {
    portalAccessPill.textContent = "Authorized Domain";
    portalAccessPill.className = "access-pill access-ok";
    domainUnapprovedBox.style.display = "none";
    btnScanGrid.disabled = false;
  } else {
    portalAccessPill.textContent = "Needs Authorization";
    portalAccessPill.className = "access-pill access-warn";
    domainUnapprovedBox.style.display = "flex";
    btnScanGrid.disabled = true;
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

function renderExportPreview() {
  if (!confirmedContractsTable || collectedRows.length === 0) {
    exportPreviewSection.style.display = "none";
    return;
  }

  exportPreviewSection.style.display = "flex";
  exportRowCount.textContent = `${collectedRows.length} contract row${
    collectedRows.length === 1 ? "" : "s"
  } prepared`;
  exportPreviewTbody.innerHTML = "";

  collectedRows.slice(0, 50).forEach((rec) => {
    const tr = document.createElement("tr");
    [
      String(rec.line),
      rec.passport_no || "—",
      rec.labor_name || "—",
      rec.labor_id || "—",
      rec.return_status || "—",
    ].forEach((val, i) => {
      const td = document.createElement("td");
      td.textContent = val;
      if (i === 1 || i === 3) td.className = "mono";
      tr.appendChild(td);
    });
    exportPreviewTbody.appendChild(tr);
  });

  if (collectedRows.length > 50) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = `+ ${collectedRows.length - 50} more rows included in export`;
    tr.appendChild(td);
    exportPreviewTbody.appendChild(tr);
  }
}

function applySelectedCandidate(candidate: ContractGridCandidate, appendMode = false) {
  currentCandidate = candidate;
  gridCandidateMeta.textContent = `Layout: ${candidate.structureType} • Visible Rows: ${candidate.rowCount} • ${candidate.confidenceReasons.join(
    " • "
  )}`;
  btnNextPage.style.display =
    candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";

  populateMapperSelects(candidate);

  if (candidate.confidence === "high" && candidate.unresolvedRequiredFields.length === 0) {
    columnMapperSection.style.display = "none";
    activeMappingMode = candidate.mappingSource;
    confirmedContractsTable = true;

    const { records } = extractContractRows(candidate, candidate.autoMapping);
    if (appendMode) {
      const merged = mergeContractRowBatches(collectedRows, records);
      collectedRows = merged.merged;
      showNotice(`Added ${merged.addedCount} row(s) (${collectedRows.length} total).`);
    } else {
      collectedRows = records;
      showNotice(`Found Contracts table (${records.length} row(s)).`);
    }
    renderExportPreview();
  } else {
    confirmedContractsTable = false;
    if (!appendMode) collectedRows = [];
    renderExportPreview();
    columnMapperSection.style.display = "flex";
    chkVerifyContracts.checked =
      candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;

    if (candidate.unresolvedRequiredFields.length > 0) {
      mapperAlertBox.textContent = `Missing required columns (${candidate.unresolvedRequiredFields.join(
        ", "
      )}). Match the headings below and verify this is the LMIS Contracts table.`;
    } else {
      mapperAlertBox.textContent =
        "Review the detected columns and confirm this is the Ethiopian LMIS Contracts table before exporting.";
    }
  }
}

async function runGridScan(appendMode = false) {
  if (!activeTabId || !domainAuthorized) {
    showNotice("Authorize this LMIS domain before scanning.", true);
    return;
  }

  btnScanGrid.disabled = true;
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
      if (!appendMode) {
        collectedRows = [];
        confirmedContractsTable = false;
        renderExportPreview();
      }
      showNotice("No contract tables detected on this page.", true);
      return;
    }

    lastScan = scanResult;
    gridPickerSection.style.display = "flex";
    gridCandidateSelect.innerHTML = "";
    scanResult.candidates.forEach((cand) => {
      const opt = document.createElement("option");
      opt.value = cand.candidateId;
      opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows • ${cand.confidence})`;
      gridCandidateSelect.appendChild(opt);
    });

    const targetId =
      appendMode && currentCandidate
        ? currentCandidate.candidateId
        : scanResult.recommendedCandidateId || scanResult.candidates[0].candidateId;
    gridCandidateSelect.value = targetId;

    const chosen =
      scanResult.candidates.find((c) => c.candidateId === targetId) || scanResult.candidates[0];
    applySelectedCandidate(chosen, appendMode);
  } catch (err: any) {
    showNotice(err?.message || "Failed to read table from active tab.", true);
  } finally {
    btnScanGrid.disabled = !domainAuthorized;
  }
}

btnAuthorizeDomain?.addEventListener("click", async () => {
  if (!activeDomain || !activeTabUrl) return;
  const originPattern = buildOriginPermissionPattern(activeTabUrl);
  try {
    if (originPattern && chromeExt.permissions?.request) {
      const granted = await chromeExt.permissions.request({ origins: [originPattern] });
      if (!granted) {
        showNotice("Host access permission was declined.", true);
        return;
      }
    }
    await authorizeCustomPortalDomain(activeDomain);
    await refreshPortalAccessState();
    showNotice(`Authorized LMIS portal: ${activeDomain}`);
  } catch (err: any) {
    showNotice(err?.message || "Failed to authorize domain.", true);
  }
});

btnScanGrid?.addEventListener("click", () => runGridScan(false));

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
      showNotice(outcome?.detail || "No additional page or scrollable area found.", true);
      return;
    }
    await new Promise((r) => setTimeout(r, 750));
    await runGridScan(true);
  } catch (err: any) {
    showNotice(err?.message || "Unable to advance page.", true);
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
    showNotice("Confirm that this table lists Ethiopian LMIS Contracts.", true);
    return;
  }

  const manualMap: ContractColumnMap = {};
  (Object.keys(colSelects) as ContractColumnKey[]).forEach((field) => {
    const val = colSelects[field].value;
    if (val !== "") manualMap[field] = Number(val);
  });

  const built = extractContractRows(currentCandidate, manualMap);
  if (built.unresolvedRequired.length > 0) {
    showNotice(`Map required column(s): ${built.unresolvedRequired.join(", ")}`, true);
    return;
  }

  activeMappingMode = "manual_confirmed";
  confirmedContractsTable = true;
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
  renderExportPreview();
  showNotice(`Prepared ${collectedRows.length} contract row(s).`);
});

btnClearRows?.addEventListener("click", () => {
  collectedRows = [];
  confirmedContractsTable = false;
  renderExportPreview();
});

btnCopyJson?.addEventListener("click", async () => {
  if (!confirmedContractsTable || collectedRows.length === 0) return;
  const pkg = buildContractsExportPackage({
    sourceHost: activeDomain,
    sourceUrl: activeTabUrl,
    mappingMode: activeMappingMode,
    records: collectedRows,
  });
  await copyText(JSON.stringify(pkg, null, 2));
  showNotice(`Copied ${collectedRows.length} contract row(s) to clipboard.`);
});

btnSaveJson?.addEventListener("click", () => {
  if (!confirmedContractsTable || collectedRows.length === 0) return;
  const pkg = buildContractsExportPackage({
    sourceHost: activeDomain,
    sourceUrl: activeTabUrl,
    mappingMode: activeMappingMode,
    records: collectedRows,
  });
  triggerDownload(
    `ethio_lmis_contracts_${new Date().toISOString().slice(0, 10)}.json`,
    "application/json",
    JSON.stringify(pkg, null, 2)
  );
  showNotice("Saved JSON batch file.");
});

btnSaveCsv?.addEventListener("click", () => {
  if (!confirmedContractsTable || collectedRows.length === 0) return;
  const csv = buildContractsCsvString(collectedRows);
  triggerDownload(
    `ethio_lmis_contracts_${new Date().toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8",
    csv
  );
  showNotice("Saved CSV batch file.");
});

document.addEventListener("DOMContentLoaded", refreshPortalAccessState);
