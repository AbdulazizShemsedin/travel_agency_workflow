import { SelectedApplicant } from "../lib/types";
import {
  getSelectedApplicant,
  clearSelectedApplicant,
  onSelectedApplicantChange,
} from "../lib/storage";
import { executeAutofill } from "../lib/autofillEngine";
import {
  addApprovedCustomLmisHost,
  extractHostname,
  getApprovedCustomLmisHosts,
  getSavedLmisMappingsForHost,
  isApprovedLmisHost,
  saveLmisLayoutMapping,
  toOriginPermissionPattern,
  type LmisColumnMapping,
  type LmisContractFieldKey,
} from "../lib/lmisConfig";
import {
  advanceContractsTablePageInTab,
  buildLmisContractsCsv,
  buildLmisContractsExportBundle,
  buildRecordsFromCandidate,
  mergeExtractedContractRecords,
  scanPageDomForContracts,
  type DetectedCandidateTable,
  type ExtractedLmisContractRecord,
  type LmisDomScanResult,
} from "../lib/lmisExtractor";

// Tabs & Panels
const tabBtnContracts = document.getElementById("tab-btn-contracts") as HTMLButtonElement;
const tabBtnAutofill = document.getElementById("tab-btn-autofill") as HTMLButtonElement;
const panelContracts = document.getElementById("panel-contracts") as HTMLElement;
const panelAutofill = document.getElementById("panel-autofill") as HTMLElement;

// Banner
const autofillBanner = document.getElementById("autofill-banner") as HTMLDivElement;
const autofillBannerText = document.getElementById("autofill-banner-text") as HTMLSpanElement;

// Contracts Panel Elements
const lmisHostLabel = document.getElementById("lmis-host-label") as HTMLDivElement;
const lmisHostBadge = document.getElementById("lmis-host-badge") as HTMLSpanElement;
const lmisHostUnapproved = document.getElementById("lmis-host-unapproved") as HTMLDivElement;
const btnApproveHost = document.getElementById("btn-approve-host") as HTMLButtonElement;
const btnScanContracts = document.getElementById("btn-scan-contracts") as HTMLButtonElement;
const btnCollectMore = document.getElementById("btn-collect-more") as HTMLButtonElement;

const candidatePickerBox = document.getElementById("candidate-picker-box") as HTMLDivElement;
const candidateSelect = document.getElementById("candidate-select") as HTMLSelectElement;
const candidateMeta = document.getElementById("candidate-meta") as HTMLDivElement;

const mappingBox = document.getElementById("mapping-box") as HTMLDivElement;
const mappingWarning = document.getElementById("mapping-warning") as HTMLDivElement;
const mapSelects: Record<LmisContractFieldKey, HTMLSelectElement> = {
  laborName: document.getElementById("map-laborName") as HTMLSelectElement,
  laborId: document.getElementById("map-laborId") as HTMLSelectElement,
  passportNo: document.getElementById("map-passportNo") as HTMLSelectElement,
  jobPosition: document.getElementById("map-jobPosition") as HTMLSelectElement,
  returnStatus: document.getElementById("map-returnStatus") as HTMLSelectElement,
};
const chkConfirmTable = document.getElementById("chk-confirm-contracts-table") as HTMLInputElement;
const chkRememberMapping = document.getElementById("chk-remember-mapping") as HTMLInputElement;
const btnApplyMapping = document.getElementById("btn-apply-mapping") as HTMLButtonElement;

const previewSection = document.getElementById("contracts-preview-section") as HTMLDivElement;
const previewCountLabel = document.getElementById("preview-count-label") as HTMLSpanElement;
const previewTbody = document.getElementById("contracts-preview-tbody") as HTMLTableSectionElement;
const btnClearExtracted = document.getElementById("btn-clear-extracted") as HTMLButtonElement;
const btnCopyContracts = document.getElementById("btn-copy-contracts") as HTMLButtonElement;
const btnDownloadJson = document.getElementById("btn-download-json") as HTMLButtonElement;
const btnDownloadCsv = document.getElementById("btn-download-csv") as HTMLButtonElement;

// Candidate Autofill Elements
const loadingState = document.getElementById("loading-state") as HTMLDivElement;
const emptyState = document.getElementById("empty-state") as HTMLDivElement;
const selectedState = document.getElementById("selected-state") as HTMLDivElement;

const applicantAvatar = document.getElementById("applicant-avatar") as HTMLDivElement;
const applicantFullName = document.getElementById("applicant-fullname") as HTMLHeadingElement;
const applicantId = document.getElementById("applicant-id") as HTMLSpanElement;
const applicantPassport = document.getElementById("applicant-passport") as HTMLSpanElement;
const applicantDestination = document.getElementById("applicant-destination") as HTMLSpanElement;
const applicantJob = document.getElementById("applicant-job") as HTMLSpanElement;
const applicantPob = document.getElementById("applicant-pob") as HTMLSpanElement;
const applicantReligion = document.getElementById("applicant-religion") as HTMLSpanElement;
const applicantDob = document.getElementById("applicant-dob") as HTMLSpanElement;
const applicantTimestamp = document.getElementById("applicant-timestamp") as HTMLSpanElement;

const btnAutofill = document.getElementById("btn-autofill") as HTMLButtonElement;
const btnClear = document.getElementById("btn-clear") as HTMLButtonElement;
const copyNameBtn = document.getElementById("copy-name") as HTMLButtonElement;
const copyPassportBtn = document.getElementById("copy-passport") as HTMLButtonElement;
const copyDobBtn = document.getElementById("copy-dob") as HTMLButtonElement;

// State
let currentApplicant: SelectedApplicant | null = null;
let activeTabId: number | null = null;
let activeTabUrl = "";
let activeHostname = "";
let hostApproved = false;
let latestScanResult: LmisDomScanResult | null = null;
let selectedCandidate: DetectedCandidateTable | null = null;
let verifiedMapping: LmisColumnMapping = {};
let verifiedMappingMode: "auto" | "remembered" | "manual_confirmed" = "auto";
let extractedRecords: ExtractedLmisContractRecord[] = [];
let hasExplicitTableConfirmation = false;

function showBanner(message: string, isError: boolean = false) {
  if (!autofillBanner || !autofillBannerText) return;
  autofillBannerText.textContent = message;
  autofillBanner.style.display = "block";
  autofillBanner.style.backgroundColor = isError
    ? "rgba(225, 29, 72, 0.1)"
    : "var(--brand-emerald-light)";
  autofillBanner.style.color = isError ? "var(--danger-color)" : "var(--brand-emerald)";
  autofillBanner.style.borderColor = isError
    ? "rgba(225, 29, 72, 0.3)"
    : "var(--brand-emerald-border)";
  setTimeout(() => {
    autofillBanner.style.display = "none";
  }, 4500);
}

function switchTab(mode: "contracts" | "autofill") {
  const isContracts = mode === "contracts";
  tabBtnContracts.classList.toggle("active", isContracts);
  tabBtnAutofill.classList.toggle("active", !isContracts);
  tabBtnContracts.setAttribute("aria-selected", String(isContracts));
  tabBtnAutofill.setAttribute("aria-selected", String(!isContracts));
  panelContracts.style.display = isContracts ? "flex" : "none";
  panelAutofill.style.display = isContracts ? "none" : "block";
}

function getInitials(name: string): string {
  if (!name) return "AA";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatTime(isoStr: string): string {
  try {
    return new Date(isoStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "Just now";
  }
}

async function copyToClipboard(text: string, btn?: HTMLElement) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const originalHTML = btn.innerHTML;
      btn.innerHTML = `<span style="color:#10b981; font-size:10px; font-weight:bold;">✓</span>`;
      setTimeout(() => {
        btn.innerHTML = originalHTML;
      }, 1500);
    }
  } catch {
    const input = document.createElement("textarea");
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    document.body.removeChild(input);
  }
}

function downloadFile(filename: string, mimeType: string, content: string) {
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

async function refreshActiveHostStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || "";
  activeHostname = extractHostname(activeTabUrl);

  if (!activeHostname) {
    lmisHostLabel.textContent = activeTabUrl.startsWith("chrome://")
      ? "Browser Internal Page"
      : "Unsupported Page";
    lmisHostBadge.textContent = "Unavailable";
    lmisHostBadge.className = "pill pill-muted";
    lmisHostUnapproved.style.display = "none";
    hostApproved = false;
    btnScanContracts.disabled = true;
    return;
  }

  lmisHostLabel.textContent = activeHostname;
  const customHosts = await getApprovedCustomLmisHosts();
  hostApproved = isApprovedLmisHost(activeHostname, customHosts);

  // Also ensure browser host permission is granted when using custom hosts
  const originPattern = toOriginPermissionPattern(activeTabUrl);
  let hasPermission = hostApproved;
  if (hostApproved && originPattern && chrome.permissions?.contains) {
    try {
      hasPermission = await chrome.permissions.contains({ origins: [originPattern] });
    } catch {
      hasPermission = hostApproved;
    }
  }

  if (hostApproved && hasPermission) {
    lmisHostBadge.textContent = "Approved Host";
    lmisHostBadge.className = "pill pill-ok";
    lmisHostUnapproved.style.display = "none";
    btnScanContracts.disabled = false;
  } else {
    lmisHostBadge.textContent = "Approval Required";
    lmisHostBadge.className = "pill pill-warn";
    lmisHostUnapproved.style.display = "flex";
    btnScanContracts.disabled = true;
  }
}

function populateMappingDropdowns(candidate: DetectedCandidateTable) {
  const fields: LmisContractFieldKey[] = [
    "laborName",
    "laborId",
    "passportNo",
    "jobPosition",
    "returnStatus",
  ];
  fields.forEach((field) => {
    const selectEl = mapSelects[field];
    selectEl.innerHTML = "";
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = "— Select Column —";
    selectEl.appendChild(emptyOpt);

    candidate.headers.forEach((header, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${header || "(Unnamed)"} [Col ${idx + 1}]`;
      selectEl.appendChild(opt);
    });

    const mappedIdx = candidate.autoMapping[field];
    selectEl.value = mappedIdx !== undefined ? String(mappedIdx) : "";
  });
}

function renderExtractedPreview() {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) {
    previewSection.style.display = "none";
    return;
  }

  previewSection.style.display = "flex";
  previewCountLabel.textContent = `${extractedRecords.length} record${
    extractedRecords.length === 1 ? "" : "s"
  } ready for import`;
  previewTbody.innerHTML = "";

  extractedRecords.slice(0, 50).forEach((rec) => {
    const tr = document.createElement("tr");
    const cells = [
      String(rec.line),
      rec.passport_no || "—",
      rec.labor_name || "—",
      rec.labor_id || "—",
      rec.return_status || "—",
    ];
    cells.forEach((val, idx) => {
      const td = document.createElement("td");
      td.textContent = val;
      if (idx === 1 || idx === 3) td.className = "font-mono";
      tr.appendChild(td);
    });
    previewTbody.appendChild(tr);
  });

  if (extractedRecords.length > 50) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = `...and ${extractedRecords.length - 50} more extracted records included in export.`;
    tr.appendChild(td);
    previewTbody.appendChild(tr);
  }
}

function selectCandidateTable(candidate: DetectedCandidateTable, mergeMode = false) {
  selectedCandidate = candidate;
  candidateMeta.textContent = `Structure: ${candidate.structureType} • Rows: ${candidate.rowCount} • ${candidate.confidenceReasons.join(
    " • "
  )}`;
  btnCollectMore.style.display =
    candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";

  populateMappingDropdowns(candidate);

  if (candidate.confidence === "high" && candidate.unresolvedRequiredFields.length === 0) {
    mappingBox.style.display = "none";
    verifiedMapping = { ...candidate.autoMapping };
    verifiedMappingMode = candidate.mappingSource;
    hasExplicitTableConfirmation = true;

    const { records } = buildRecordsFromCandidate(candidate, verifiedMapping);
    if (mergeMode) {
      const merged = mergeExtractedContractRecords(extractedRecords, records);
      extractedRecords = merged.merged;
      showBanner(`Collected ${merged.addedCount} additional row(s) (${extractedRecords.length} total).`);
    } else {
      extractedRecords = records;
      showBanner(`Detected Contracts table with ${records.length} record(s).`);
    }
    renderExtractedPreview();
  } else {
    hasExplicitTableConfirmation = false;
    if (!mergeMode) extractedRecords = [];
    renderExtractedPreview();
    mappingBox.style.display = "flex";
    chkConfirmTable.checked = candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;

    if (candidate.unresolvedRequiredFields.length > 0) {
      mappingWarning.textContent = `Unfamiliar layout or missing required fields (${candidate.unresolvedRequiredFields.join(
        ", "
      )}). Map the columns below and confirm this is the Contracts table before copying.`;
    } else {
      mappingWarning.textContent =
        "This table could not be confirmed automatically as the LMIS Contracts table. Review the column mapping and confirm explicitly before copying.";
    }
  }
}

async function handleScanContractsClick(mergeMode = false) {
  if (!activeTabId || !hostApproved) {
    showBanner("Approve this LMIS host before scanning.", true);
    return;
  }

  btnScanContracts.disabled = true;
  try {
    const savedMappings = await getSavedLmisMappingsForHost(activeHostname);
    const execResults = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      func: scanPageDomForContracts,
      args: [savedMappings],
    });
    const scanResult = execResults?.[0]?.result as LmisDomScanResult | undefined;
    if (!scanResult || scanResult.candidates.length === 0) {
      candidatePickerBox.style.display = "none";
      mappingBox.style.display = "none";
      if (!mergeMode) {
        extractedRecords = [];
        hasExplicitTableConfirmation = false;
        renderExtractedPreview();
      }
      showBanner("No tables with applicant columns were found on this page.", true);
      return;
    }

    latestScanResult = scanResult;
    candidatePickerBox.style.display = "flex";
    candidateSelect.innerHTML = "";
    scanResult.candidates.forEach((cand) => {
      const opt = document.createElement("option");
      opt.value = cand.candidateId;
      opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows • ${cand.confidence})`;
      candidateSelect.appendChild(opt);
    });

    const targetId =
      mergeMode && selectedCandidate
        ? selectedCandidate.candidateId
        : scanResult.recommendedCandidateId || scanResult.candidates[0].candidateId;
    candidateSelect.value = targetId;

    const chosen =
      scanResult.candidates.find((c) => c.candidateId === targetId) || scanResult.candidates[0];
    selectCandidateTable(chosen, mergeMode);
  } catch (err: any) {
    showBanner(err?.message || "Unable to read the active page table.", true);
  } finally {
    btnScanContracts.disabled = !hostApproved;
  }
}

async function handleCollectMoreClick() {
  if (!activeTabId || !hostApproved) return;
  btnCollectMore.disabled = true;
  try {
    const stepRes = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      func: advanceContractsTablePageInTab,
    });
    const outcome = stepRes?.[0]?.result;
    if (!outcome?.advanced) {
      showBanner(outcome?.detail || "No additional page or scroll rows found.", true);
      return;
    }
    // Brief settle delay for dynamic DOM update after clicking Next / scrolling
    await new Promise((r) => setTimeout(r, 750));
    await handleScanContractsClick(true);
  } catch (err: any) {
    showBanner(err?.message || "Failed to advance table pagination.", true);
  } finally {
    btnCollectMore.disabled = false;
  }
}

// Preserved Candidate Autofill UI
function renderAutofillUI(applicant: SelectedApplicant | null) {
  currentApplicant = applicant;
  loadingState.style.display = "none";

  if (!applicant) {
    emptyState.style.display = "flex";
    selectedState.style.display = "none";
    return;
  }

  emptyState.style.display = "none";
  selectedState.style.display = "flex";

  applicantAvatar.textContent = getInitials(applicant.fullName);
  applicantFullName.textContent = applicant.fullName;
  applicantId.textContent = applicant.applicantId;
  applicantPassport.textContent = applicant.passportNumber || "—";
  applicantDestination.textContent = applicant.destinationCountry || "Saudi Arabia";
  applicantJob.textContent = applicant.jobApplied || "Housemaid";
  applicantPob.textContent = applicant.placeOfBirth || "—";
  applicantReligion.textContent = applicant.religion || "—";
  applicantDob.textContent = applicant.dateOfBirth || "—";
  applicantTimestamp.textContent = formatTime(applicant.selectedAt);
}

async function handleAutofillClick() {
  if (!currentApplicant) {
    showBanner("No candidate loaded in memory.", true);
    return;
  }
  btnAutofill.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      showBanner("No active browser tab found.", true);
      return;
    }
    if (
      tab.url?.startsWith("chrome://") ||
      tab.url?.startsWith("edge://") ||
      tab.url?.startsWith("about:")
    ) {
      showBanner("Cannot autofill on internal browser pages.", true);
      return;
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: executeAutofill,
      args: [currentApplicant],
    });
    const result = results?.[0]?.result;
    if (result?.success) {
      showBanner(`✓ Filled ${result.filledCount} field${result.filledCount > 1 ? "s" : ""} on page!`);
    } else {
      showBanner(result?.message || "No matching form fields found on this page.", true);
    }
  } catch (err: any) {
    showBanner(err?.message || "Failed to access active page for autofill.", true);
  } finally {
    btnAutofill.disabled = false;
  }
}

async function init() {
  await refreshActiveHostStatus();
  try {
    const current = await getSelectedApplicant();
    renderAutofillUI(current);
  } catch {
    renderAutofillUI(null);
  }
}

// Listeners
tabBtnContracts?.addEventListener("click", () => switchTab("contracts"));
tabBtnAutofill?.addEventListener("click", () => switchTab("autofill"));

btnApproveHost?.addEventListener("click", async () => {
  if (!activeHostname || !activeTabUrl) return;
  const originPattern = toOriginPermissionPattern(activeTabUrl);
  try {
    if (originPattern && chrome.permissions?.request) {
      const granted = await chrome.permissions.request({ origins: [originPattern] });
      if (!granted) {
        showBanner("Browser host permission was declined.", true);
        return;
      }
    }
    await addApprovedCustomLmisHost(activeHostname);
    await refreshActiveHostStatus();
    showBanner(`Approved LMIS host: ${activeHostname}`);
  } catch (err: any) {
    showBanner(err?.message || "Could not approve host.", true);
  }
});

btnScanContracts?.addEventListener("click", () => handleScanContractsClick(false));
btnCollectMore?.addEventListener("click", handleCollectMoreClick);

candidateSelect?.addEventListener("change", () => {
  if (!latestScanResult) return;
  const found = latestScanResult.candidates.find((c) => c.candidateId === candidateSelect.value);
  if (found) selectCandidateTable(found, false);
});

btnApplyMapping?.addEventListener("click", async () => {
  if (!selectedCandidate) return;
  if (!chkConfirmTable.checked) {
    showBanner("Please confirm this is the Ethiopian LMIS Contracts table.", true);
    return;
  }
  const manualMap: LmisColumnMapping = {};
  (Object.keys(mapSelects) as LmisContractFieldKey[]).forEach((field) => {
    const val = mapSelects[field].value;
    if (val !== "") manualMap[field] = Number(val);
  });

  const built = buildRecordsFromCandidate(selectedCandidate, manualMap);
  if (built.unresolvedRequired.length > 0) {
    showBanner(
      `Map required column(s) first: ${built.unresolvedRequired.join(", ")}`,
      true
    );
    return;
  }

  verifiedMapping = manualMap;
  verifiedMappingMode = "manual_confirmed";
  hasExplicitTableConfirmation = true;
  extractedRecords = built.records;

  if (chkRememberMapping.checked && activeHostname && selectedCandidate.headerSignature) {
    await saveLmisLayoutMapping({
      host: activeHostname,
      headerSignature: selectedCandidate.headerSignature,
      headers: selectedCandidate.headers,
      mapping: manualMap,
    });
  }

  mappingBox.style.display = "none";
  renderExtractedPreview();
  showBanner(`Prepared ${extractedRecords.length} Contracts record(s).`);
});

btnClearExtracted?.addEventListener("click", () => {
  extractedRecords = [];
  hasExplicitTableConfirmation = false;
  renderExtractedPreview();
});

btnCopyContracts?.addEventListener("click", async () => {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) return;
  const bundle = buildLmisContractsExportBundle({
    sourceHost: activeHostname,
    sourceUrl: activeTabUrl,
    mappingMode: verifiedMappingMode,
    records: extractedRecords,
  });
  await copyToClipboard(JSON.stringify(bundle, null, 2));
  showBanner(`Copied ${extractedRecords.length} LMIS Contracts record(s) to clipboard!`);
});

btnDownloadJson?.addEventListener("click", () => {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) return;
  const bundle = buildLmisContractsExportBundle({
    sourceHost: activeHostname,
    sourceUrl: activeTabUrl,
    mappingMode: verifiedMappingMode,
    records: extractedRecords,
  });
  downloadFile(
    `lmis_contracts_${new Date().toISOString().slice(0, 10)}.json`,
    "application/json",
    JSON.stringify(bundle, null, 2)
  );
  showBanner("Downloaded JSON export.");
});

btnDownloadCsv?.addEventListener("click", () => {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) return;
  const csv = buildLmisContractsCsv(extractedRecords);
  downloadFile(
    `lmis_contracts_${new Date().toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8",
    csv
  );
  showBanner("Downloaded CSV export.");
});

btnAutofill?.addEventListener("click", handleAutofillClick);
btnClear?.addEventListener("click", async () => {
  btnClear.disabled = true;
  try {
    await clearSelectedApplicant();
    renderAutofillUI(null);
  } finally {
    btnClear.disabled = false;
  }
});
copyNameBtn?.addEventListener("click", () => {
  if (currentApplicant?.fullName) copyToClipboard(currentApplicant.fullName, copyNameBtn);
});
copyPassportBtn?.addEventListener("click", () => {
  if (currentApplicant?.passportNumber) copyToClipboard(currentApplicant.passportNumber, copyPassportBtn);
});
copyDobBtn?.addEventListener("click", () => {
  if (currentApplicant?.dateOfBirth) copyToClipboard(currentApplicant.dateOfBirth, copyDobBtn);
});

onSelectedApplicantChange((updatedApplicant) => {
  renderAutofillUI(updatedApplicant);
});

document.addEventListener("DOMContentLoaded", init);
