// src/lib/collectorConfig.ts
var APPROVED_PORTAL_DEFAULTS = [
  "lmis.gov.et",
  "elmis.gov.et",
  "molsa.gov.et",
  "mols.gov.et"
];
var STORAGE_KEY_PORTAL_HOSTS = "ethio_lmis_collector_hosts";
var STORAGE_KEY_LAYOUT_MAPS = "ethio_lmis_collector_layouts";
function getChromeRuntime() {
  return globalThis.chrome;
}
function extractPortalHostname(urlString) {
  if (!urlString) return "";
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}
function sanitizeDomainPattern(input) {
  let raw = input.trim().toLowerCase();
  if (!raw) return "";
  if (raw.includes("://")) {
    try {
      raw = new URL(raw).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  raw = raw.replace(/^\*\./, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  if (!raw || !/^[a-z0-9.-]+$/.test(raw)) return "";
  return raw;
}
function buildOriginPermissionPattern(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}
function matchesDomainAllowlist(hostname, allowlist) {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  return allowlist.some((patternRaw) => {
    const pattern = sanitizeDomainPattern(patternRaw);
    if (!pattern) return false;
    return host === pattern || host.endsWith(`.${pattern}`);
  });
}
function isAuthorizedPortalDomain(urlOrHost, customDomains = []) {
  const hostname = urlOrHost.includes("://") ? extractPortalHostname(urlOrHost) : sanitizeDomainPattern(urlOrHost);
  if (!hostname) return false;
  return matchesDomainAllowlist(hostname, [
    ...APPROVED_PORTAL_DEFAULTS,
    ...customDomains
  ]);
}
async function getAuthorizedCustomDomains() {
  return new Promise((resolve) => {
    const c = getChromeRuntime();
    if (!c?.storage?.local) return resolve([]);
    c.storage.local.get([STORAGE_KEY_PORTAL_HOSTS], (res) => {
      const list = res?.[STORAGE_KEY_PORTAL_HOSTS];
      resolve(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
    });
  });
}
async function authorizeCustomPortalDomain(domainInput) {
  const normalized = sanitizeDomainPattern(domainInput);
  if (!normalized) {
    throw new Error("Invalid domain name.");
  }
  const existing = await getAuthorizedCustomDomains();
  if (existing.includes(normalized) || APPROVED_PORTAL_DEFAULTS.includes(normalized)) {
    return existing;
  }
  const next = [...existing, normalized];
  const c = getChromeRuntime();
  if (!c?.storage?.local) return next;
  return new Promise((resolve, reject) => {
    c.storage.local.set({ [STORAGE_KEY_PORTAL_HOSTS]: next }, () => {
      if (c.runtime?.lastError) {
        return reject(new Error(c.runtime.lastError.message));
      }
      resolve(next);
    });
  });
}
async function getRememberedLayoutsForDomain(hostname) {
  const domain = sanitizeDomainPattern(hostname);
  if (!domain) return {};
  return new Promise((resolve) => {
    const c = getChromeRuntime();
    if (!c?.storage?.local) return resolve({});
    c.storage.local.get([STORAGE_KEY_LAYOUT_MAPS], (res) => {
      const all = res?.[STORAGE_KEY_LAYOUT_MAPS] || {};
      const matched = {};
      for (const entry of Object.values(all)) {
        if (entry && entry.domain === domain && entry.headerSignature && entry.mapping) {
          matched[entry.headerSignature] = entry.mapping;
        }
      }
      resolve(matched);
    });
  });
}
async function savePortalLayoutMap(entry) {
  const domain = sanitizeDomainPattern(entry.domain);
  if (!domain || !entry.headerSignature) return;
  const key = `${domain}|${entry.headerSignature}`;
  const c = getChromeRuntime();
  if (!c?.storage?.local) return;
  return new Promise((resolve, reject) => {
    c.storage.local.get([STORAGE_KEY_LAYOUT_MAPS], (res) => {
      const existing = res?.[STORAGE_KEY_LAYOUT_MAPS] || {};
      const next = {
        ...existing,
        [key]: {
          ...entry,
          domain,
          confirmedAt: (/* @__PURE__ */ new Date()).toISOString()
        }
      };
      c.storage.local.set({ [STORAGE_KEY_LAYOUT_MAPS]: next }, () => {
        if (c.runtime?.lastError) {
          return reject(new Error(c.runtime.lastError.message));
        }
        resolve();
      });
    });
  });
}

// src/lib/contractsDomScanner.ts
var MANDATORY_CONTRACT_FIELDS = [
  "laborName",
  "laborId",
  "passportNo"
];
function scanPageForContractsTables(savedMappingsBySig = {}, rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const normalizeHeader = (h) => cleanText(h).toLowerCase().replace(/[_-]+/g, " ").replace(/[^\w\s]/g, "").replace(/\s+/g, " ");
  const ALIASES = {
    laborName: [
      "labor name",
      "labour name",
      "worker name",
      "employee name",
      "candidate name",
      "applicant name",
      "full name",
      "worker",
      "employee",
      "name"
    ],
    laborId: [
      "labor id",
      "labour id",
      "worker id",
      "labor reference",
      "labour reference",
      "labor no",
      "labour no",
      "labor number",
      "labour number"
    ],
    jobPosition: [
      "job position",
      "occupation",
      "position",
      "job title",
      "profession",
      "job",
      "role"
    ],
    passportNo: [
      "passport no",
      "passport number",
      "passport",
      "passport id",
      "pp no",
      "pp number"
    ],
    returnStatus: [
      "return status",
      "return information",
      "return info",
      "return"
    ]
  };
  const matchHeaderToField = (headerText) => {
    const norm = normalizeHeader(headerText);
    if (!norm) return null;
    for (const key of Object.keys(ALIASES)) {
      if (ALIASES[key].some((alias) => normalizeHeader(alias) === norm)) {
        return key;
      }
    }
    if (/\blabou?r\b/.test(norm) && /\b(id|ref|reference|no|number)\b/.test(norm)) {
      return "laborId";
    }
    if (/\bworker\b/.test(norm) && /\bid\b/.test(norm)) {
      return "laborId";
    }
    if (/\bpassport\b/.test(norm) && !/\b(issue|expiry|exp|date|place)\b/.test(norm)) {
      return "passportNo";
    }
    if (/\b(labou?r|worker|employee)\b/.test(norm) && /\bname\b/.test(norm)) {
      return "laborName";
    }
    if (/\b(job\s*position|occupation|profession)\b/.test(norm)) {
      return "jobPosition";
    }
    if (/\breturn\b/.test(norm) && /\b(status|info|information)\b/.test(norm)) {
      return "returnStatus";
    }
    return null;
  };
  const getContextForElement = (el) => {
    const snippets = [];
    if (el.tagName.toLowerCase() === "table") {
      const cap = el.querySelector("caption");
      if (cap?.textContent) snippets.push(cleanText(cap.textContent));
    }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) snippets.push(cleanText(ariaLabel));
    let cur = el;
    for (let depth = 0; depth < 4 && cur; depth++) {
      let prev = cur.previousElementSibling;
      let checkedSibs = 0;
      while (prev && checkedSibs < 3) {
        if (/^H[1-6]$/.test(prev.tagName) || prev.getAttribute("role") === "heading") {
          const txt = cleanText(prev.textContent);
          if (txt) snippets.push(txt);
        } else {
          const innerHeading = prev.querySelector("h1,h2,h3,h4,[role='heading']");
          if (innerHeading?.textContent) snippets.push(cleanText(innerHeading.textContent));
        }
        prev = prev.previousElementSibling;
        checkedSibs++;
      }
      const ownHeading = cur.querySelector(
        ":scope > h1, :scope > h2, :scope > h3, :scope > .card-header, :scope > .panel-heading"
      );
      if (ownHeading?.textContent) {
        snippets.push(cleanText(ownHeading.textContent));
      }
      cur = cur.parentElement;
    }
    const activeNav = doc.querySelector(
      "[aria-current='page'], .active[role='tab'], .nav-link.active, .ant-tabs-tab-active"
    );
    if (activeNav?.textContent) snippets.push(cleanText(activeNav.textContent));
    if (doc.title) snippets.push(cleanText(doc.title));
    const uniqueSnippets = Array.from(new Set(snippets.filter(Boolean)));
    const label = uniqueSnippets[0] || "Detected Table";
    const combined = `${uniqueSnippets.join(" ")} ${doc.location?.pathname || ""}`.toLowerCase();
    const hasContractsContext = /\bcontracts?\b|\bemployment\s+requests?\b/.test(combined);
    return { label, hasContractsContext };
  };
  const detectPaginationAndScroll = (tableEl) => {
    let container = tableEl.parentElement;
    let virtualScrollDetected = false;
    for (let d = 0; d < 3 && container; d++) {
      const styleOverflow = container.style?.overflowY || "";
      if (styleOverflow === "auto" || styleOverflow === "scroll" || container.scrollHeight > 0 && container.clientHeight > 0 && container.scrollHeight > container.clientHeight + 24) {
        virtualScrollDetected = true;
      }
      container = container.parentElement;
    }
    const searchScope = tableEl.parentElement?.parentElement || tableEl.parentElement || doc.body;
    const controls = Array.from(
      searchScope.querySelectorAll("button, a, [role='button']")
    );
    for (const ctrl of controls) {
      if (ctrl.closest("table")) continue;
      const txt = cleanText(ctrl.textContent);
      const aria = cleanText(ctrl.getAttribute("aria-label"));
      const combined = `${txt} ${aria}`.trim().toLowerCase();
      if (/^(next|load more|show more|more rows|›|»|>)$/.test(combined) || /\bnext page\b|\bload more\b/.test(combined)) {
        const disabled = ctrl.disabled || ctrl.getAttribute("aria-disabled") === "true" || ctrl.classList.contains("disabled");
        if (!disabled) {
          return {
            paginationDetected: true,
            paginationControlLabel: txt || aria || "Next",
            virtualScrollDetected
          };
        }
      }
    }
    return { paginationDetected: false, virtualScrollDetected };
  };
  const rawGrids = [];
  const seenElements = /* @__PURE__ */ new Set();
  for (const table of Array.from(doc.querySelectorAll("table"))) {
    if (seenElements.has(table)) continue;
    seenElements.add(table);
    let headers = [];
    const rawRows = [];
    const theadHeaders = Array.from(table.querySelectorAll("thead tr")).pop();
    if (theadHeaders) {
      headers = Array.from(theadHeaders.querySelectorAll("th, td")).map(
        (c) => cleanText(c.textContent)
      );
    }
    const bodyRows = theadHeaders ? Array.from(table.querySelectorAll("tbody tr")) : Array.from(table.querySelectorAll("tr"));
    for (let rIdx = 0; rIdx < bodyRows.length; rIdx++) {
      const tr = bodyRows[rIdx];
      if (tr.closest("thead") || tr.closest("tfoot")) continue;
      const cells = Array.from(tr.querySelectorAll("th, td"));
      if (cells.length === 0) continue;
      if (headers.length === 0 && rIdx === 0) {
        const allTh = cells.every((c) => c.tagName.toLowerCase() === "th");
        if (allTh || cells.length >= 3) {
          headers = cells.map((c) => cleanText(c.textContent));
          continue;
        }
      }
      const rowVals = cells.map((c) => cleanText(c.textContent));
      if (rowVals.some(Boolean)) {
        rawRows.push(rowVals);
      }
    }
    if (headers.length >= 3 && rawRows.length > 0) {
      rawGrids.push({ el: table, structureType: "html_table", headers, rawRows });
    }
  }
  for (const grid of Array.from(
    doc.querySelectorAll("[role='table'], [role='grid'], [role='treegrid']")
  )) {
    if (seenElements.has(grid) || grid.closest("table")) continue;
    seenElements.add(grid);
    const headerCells = Array.from(grid.querySelectorAll("[role='columnheader']"));
    const headers = headerCells.map((c) => cleanText(c.textContent));
    const allAriaRows = Array.from(grid.querySelectorAll("[role='row']"));
    const rawRows = [];
    for (const r of allAriaRows) {
      if (r.querySelector("[role='columnheader']")) continue;
      const cells = Array.from(r.querySelectorAll("[role='cell'], [role='gridcell']"));
      if (cells.length === 0) continue;
      const vals = cells.map((c) => cleanText(c.textContent));
      if (vals.some(Boolean)) rawRows.push(vals);
    }
    if (headers.length >= 3 && rawRows.length > 0) {
      rawGrids.push({ el: grid, structureType: "aria_grid", headers, rawRows });
    }
  }
  for (const container of Array.from(
    doc.querySelectorAll("[data-table], .data-table, .contracts-table, [class*='table-container'], [class*='datagrid']")
  )) {
    if (seenElements.has(container) || container.querySelector("table, [role='table'], [role='grid']")) {
      continue;
    }
    const headerRow = container.querySelector("[data-row='header'], .table-header, .grid-header, thead");
    const dataRowEls = Array.from(
      container.querySelectorAll("[data-row='item'], .table-row, .grid-row")
    );
    if (!headerRow || dataRowEls.length === 0) continue;
    const headers = Array.from(headerRow.children).map((c) => cleanText(c.textContent));
    const rawRows = dataRowEls.map((r) => Array.from(r.children).map((c) => cleanText(c.textContent))).filter((vals) => vals.some(Boolean));
    if (headers.length >= 3 && rawRows.length > 0) {
      seenElements.add(container);
      rawGrids.push({ el: container, structureType: "div_grid", headers, rawRows });
    }
  }
  const candidates = rawGrids.map((grid, idx) => {
    const headerSignature = grid.headers.map(normalizeHeader).join("|");
    const remembered = savedMappingsBySig[headerSignature];
    let mapping = {};
    let mappingSource = "auto";
    if (remembered && Object.keys(remembered).length > 0) {
      mapping = { ...remembered };
      mappingSource = "remembered";
    } else {
      const usedCols = /* @__PURE__ */ new Set();
      grid.headers.forEach((h, colIdx) => {
        const matched = matchHeaderToField(h);
        if (matched && mapping[matched] === void 0 && !usedCols.has(colIdx)) {
          mapping[matched] = colIdx;
          usedCols.add(colIdx);
        }
      });
    }
    const unresolvedRequiredFields = ["laborName", "laborId", "passportNo"].filter((f) => mapping[f] === void 0);
    const { label, hasContractsContext } = getContextForElement(grid.el);
    const { paginationDetected, paginationControlLabel, virtualScrollDetected } = detectPaginationAndScroll(grid.el);
    const mappedCount = Object.keys(mapping).length;
    const hasPassportPattern = mapping.passportNo !== void 0 && grid.rawRows.some((r) => /^[A-Z]{1,2}\d{5,9}$/i.test((r[mapping.passportNo] || "").replace(/[\s-]/g, "")));
    const hasLaborIdPattern = mapping.laborId !== void 0 && grid.rawRows.some((r) => /\d{4,}/.test(r[mapping.laborId] || ""));
    let score = mappedCount * 15;
    if (hasContractsContext) score += 25;
    if (mapping.laborId !== void 0) score += 15;
    if (mapping.returnStatus !== void 0) score += 10;
    if (mapping.jobPosition !== void 0) score += 10;
    if (hasPassportPattern) score += 5;
    if (hasLaborIdPattern) score += 5;
    const reasons = [];
    if (hasContractsContext) {
      reasons.push("Contracts context verified");
    } else {
      reasons.push("Missing explicit Contracts heading");
    }
    if (unresolvedRequiredFields.length > 0) {
      reasons.push(`Missing required column(s): ${unresolvedRequiredFields.join(", ")}`);
    } else {
      reasons.push("Required columns mapped");
    }
    if (mappingSource === "remembered") {
      reasons.push("Using saved domain layout");
    }
    let confidence;
    if (mappingSource === "remembered" && unresolvedRequiredFields.length === 0) {
      confidence = "high";
    } else if (unresolvedRequiredFields.length === 0 && (hasContractsContext || mapping.jobPosition !== void 0 && mapping.returnStatus !== void 0)) {
      confidence = "high";
    } else if (unresolvedRequiredFields.length === 0) {
      confidence = "needs_confirmation";
    } else if (mappedCount >= 2 || hasContractsContext) {
      confidence = "needs_mapping";
    } else {
      confidence = "low";
    }
    return {
      candidateId: `grid-${idx + 1}`,
      structureType: grid.structureType,
      contextLabel: label,
      hasContractsContext,
      headers: grid.headers,
      headerSignature,
      rowCount: grid.rawRows.length,
      rawRows: grid.rawRows,
      autoMapping: mapping,
      mappingSource,
      unresolvedRequiredFields,
      confidence,
      confidenceReasons: reasons,
      score,
      paginationDetected,
      paginationControlLabel,
      virtualScrollDetected
    };
  });
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  const recommendedCandidateId = top && top.confidence !== "low" ? top.candidateId : null;
  return {
    pageUrl: doc.location?.href || "",
    pageTitle: cleanText(doc.title),
    candidates,
    recommendedCandidateId
  };
}
function extractContractRows(candidate, mapping) {
  const unresolvedRequired = MANDATORY_CONTRACT_FIELDS.filter(
    (field) => mapping[field] === void 0 || mapping[field] === null || mapping[field] < 0
  );
  if (unresolvedRequired.length > 0) {
    return { records: [], unresolvedRequired };
  }
  const readCell = (row, colIdx) => {
    if (colIdx === void 0 || colIdx === null || colIdx < 0 || colIdx >= row.length) {
      return "";
    }
    return String(row[colIdx] ?? "").trim();
  };
  const records = [];
  const seenKeys = /* @__PURE__ */ new Set();
  candidate.rawRows.forEach((rawRow) => {
    const laborName = readCell(rawRow, mapping.laborName);
    const laborId = readCell(rawRow, mapping.laborId);
    const jobPosition = readCell(rawRow, mapping.jobPosition);
    const passportNo = readCell(rawRow, mapping.passportNo).toUpperCase().replace(/[\s-]+/g, "");
    const returnStatus = readCell(rawRow, mapping.returnStatus);
    if (!laborName && !laborId && !passportNo) return;
    const dedupeKey = `${passportNo}|${laborId}|${laborName.toUpperCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    records.push({
      line: records.length + 1,
      labor_name: laborName,
      labor_id: laborId,
      job_position: jobPosition,
      passport_no: passportNo,
      return_status: returnStatus
    });
  });
  return { records, unresolvedRequired: [] };
}
function mergeContractRowBatches(existing, incoming) {
  const seen = new Set(
    existing.map(
      (r) => `${r.passport_no.toUpperCase()}|${r.labor_id.trim()}|${r.labor_name.trim().toUpperCase()}`
    )
  );
  const merged = [...existing];
  let addedCount = 0;
  for (const row of incoming) {
    const key = `${row.passport_no.toUpperCase()}|${row.labor_id.trim()}|${row.labor_name.trim().toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      ...row,
      line: merged.length + 1
    });
    addedCount++;
  }
  return { merged, addedCount };
}
function stepContractsGridPage(rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const tables = Array.from(doc.querySelectorAll("table, [role='table'], [role='grid']"));
  for (const table of tables) {
    const scope = table.parentElement?.parentElement || table.parentElement || doc.body;
    const controls = Array.from(scope.querySelectorAll("button, a, [role='button']"));
    for (const ctrl of controls) {
      if (ctrl.closest("table")) continue;
      const combined = `${cleanText(ctrl.textContent)} ${cleanText(
        ctrl.getAttribute("aria-label")
      )}`.trim().toLowerCase();
      const isDisabled = ctrl.disabled || ctrl.getAttribute("aria-disabled") === "true" || ctrl.classList.contains("disabled");
      if (!isDisabled && (/^(next|load more|show more|›|»|>)$/.test(combined) || /\bnext page\b|\bload more\b/.test(combined))) {
        ctrl.click();
        return {
          advanced: true,
          mode: "pagination",
          detail: `Loaded '${cleanText(ctrl.textContent) || "Next"}'. Scanning rows...`
        };
      }
    }
    let container = table.parentElement;
    for (let d = 0; d < 3 && container; d++) {
      if (container.scrollHeight > container.clientHeight + 24) {
        const prevTop = container.scrollTop;
        container.scrollTop = Math.min(
          container.scrollHeight,
          container.scrollTop + Math.max(container.clientHeight * 0.85, 300)
        );
        if (container.scrollTop > prevTop) {
          return {
            advanced: true,
            mode: "scroll",
            detail: "Scrolled virtualized table container for additional rows."
          };
        }
      }
      container = container.parentElement;
    }
  }
  return {
    advanced: false,
    mode: "none",
    detail: "No enabled pagination button or scrollable container found."
  };
}
function buildContractsExportPackage(params) {
  return {
    source: "ethiopian_lmis_contracts",
    format_version: 1,
    batch_id: `lmis-${crypto.randomUUID()}`,
    extracted_at: (/* @__PURE__ */ new Date()).toISOString(),
    source_host: params.sourceHost,
    source_url: params.sourceUrl,
    mapping_mode: params.mappingMode,
    confirmed_contracts_table: true,
    records: params.records.map((r) => ({
      labor_name: r.labor_name,
      labor_id: r.labor_id,
      job_position: r.job_position,
      passport_number: r.passport_no
    }))
  };
}
function escapeCsvCell(val) {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}
function buildContractsCsvString(records) {
  const header = "Labor Name,Labor ID,Job Position,Passport No,Return Status";
  const lines = records.map(
    (r) => [
      escapeCsvCell(r.labor_name),
      escapeCsvCell(r.labor_id),
      escapeCsvCell(r.job_position),
      escapeCsvCell(r.passport_no),
      escapeCsvCell(r.return_status)
    ].join(",")
  );
  return [header, ...lines].join("\r\n");
}

// src/popup/popup.ts
var chromeExt = globalThis.chrome;
var statusNotice = document.getElementById("status-notice");
var statusNoticeText = document.getElementById("status-notice-text");
var portalDomainLabel = document.getElementById("portal-domain-label");
var portalAccessPill = document.getElementById("portal-access-pill");
var domainUnapprovedBox = document.getElementById("domain-unapproved-box");
var btnAuthorizeDomain = document.getElementById("btn-authorize-domain");
var btnScanGrid = document.getElementById("btn-scan-grid");
var btnNextPage = document.getElementById("btn-next-page");
var gridPickerSection = document.getElementById("grid-picker-section");
var gridCandidateSelect = document.getElementById("grid-candidate-select");
var gridCandidateMeta = document.getElementById("grid-candidate-meta");
var columnMapperSection = document.getElementById("column-mapper-section");
var mapperAlertBox = document.getElementById("mapper-alert-box");
var colSelects = {
  laborName: document.getElementById("col-laborName"),
  laborId: document.getElementById("col-laborId"),
  passportNo: document.getElementById("col-passportNo"),
  jobPosition: document.getElementById("col-jobPosition"),
  returnStatus: document.getElementById("col-returnStatus")
};
var chkVerifyContracts = document.getElementById("chk-verify-contracts");
var chkSaveLayout = document.getElementById("chk-save-layout");
var btnConfirmMapping = document.getElementById("btn-confirm-mapping");
var exportPreviewSection = document.getElementById("export-preview-section");
var exportRowCount = document.getElementById("export-row-count");
var exportPreviewTbody = document.getElementById("export-preview-tbody");
var btnClearRows = document.getElementById("btn-clear-rows");
var btnCopyJson = document.getElementById("btn-copy-json");
var btnSaveJson = document.getElementById("btn-save-json");
var btnSaveCsv = document.getElementById("btn-save-csv");
var activeTabId = null;
var activeTabUrl = "";
var activeDomain = "";
var domainAuthorized = false;
var lastScan = null;
var currentCandidate = null;
var activeMappingMode = "auto";
var collectedRows = [];
var confirmedContractsTable = false;
function showNotice(message, isError = false) {
  statusNoticeText.textContent = message;
  statusNotice.style.display = "block";
  statusNotice.style.backgroundColor = isError ? "var(--err-bg)" : "var(--ok-bg)";
  statusNotice.style.color = isError ? "var(--err-text)" : "var(--ok-text)";
  statusNotice.style.borderColor = isError ? "var(--err-border)" : "var(--ok-border)";
  setTimeout(() => {
    statusNotice.style.display = "none";
  }, 4500);
}
async function copyText(text) {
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
function triggerDownload(filename, mimeType, content) {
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
    portalDomainLabel.textContent = activeTabUrl.startsWith("chrome://") ? "Browser System Page" : "Unsupported Page";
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
function populateMapperSelects(candidate) {
  const fields = [
    "laborName",
    "laborId",
    "passportNo",
    "jobPosition",
    "returnStatus"
  ];
  fields.forEach((field) => {
    const sel = colSelects[field];
    sel.innerHTML = "";
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "\u2014 Ignore / Unmapped \u2014";
    sel.appendChild(blank);
    candidate.headers.forEach((header, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${header || "(Blank)"} [Col ${idx + 1}]`;
      sel.appendChild(opt);
    });
    const mapped = candidate.autoMapping[field];
    sel.value = mapped !== void 0 ? String(mapped) : "";
  });
}
function renderExportPreview() {
  if (!confirmedContractsTable || collectedRows.length === 0) {
    exportPreviewSection.style.display = "none";
    return;
  }
  exportPreviewSection.style.display = "flex";
  exportRowCount.textContent = `${collectedRows.length} contract row${collectedRows.length === 1 ? "" : "s"} prepared`;
  exportPreviewTbody.innerHTML = "";
  collectedRows.slice(0, 50).forEach((rec) => {
    const tr = document.createElement("tr");
    [
      String(rec.line),
      rec.passport_no || "\u2014",
      rec.labor_name || "\u2014",
      rec.labor_id || "\u2014",
      rec.return_status || "\u2014"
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
function applySelectedCandidate(candidate, appendMode = false) {
  currentCandidate = candidate;
  gridCandidateMeta.textContent = `Layout: ${candidate.structureType} \u2022 Visible Rows: ${candidate.rowCount} \u2022 ${candidate.confidenceReasons.join(
    " \u2022 "
  )}`;
  btnNextPage.style.display = candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";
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
    chkVerifyContracts.checked = candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;
    if (candidate.unresolvedRequiredFields.length > 0) {
      mapperAlertBox.textContent = `Missing required columns (${candidate.unresolvedRequiredFields.join(
        ", "
      )}). Match the headings below and verify this is the LMIS Contracts table.`;
    } else {
      mapperAlertBox.textContent = "Review the detected columns and confirm this is the Ethiopian LMIS Contracts table before exporting.";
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
      args: [savedLayouts]
    });
    const scanResult = exec?.[0]?.result;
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
      opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows \u2022 ${cand.confidence})`;
      gridCandidateSelect.appendChild(opt);
    });
    const targetId = appendMode && currentCandidate ? currentCandidate.candidateId : scanResult.recommendedCandidateId || scanResult.candidates[0].candidateId;
    gridCandidateSelect.value = targetId;
    const chosen = scanResult.candidates.find((c) => c.candidateId === targetId) || scanResult.candidates[0];
    applySelectedCandidate(chosen, appendMode);
  } catch (err) {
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
  } catch (err) {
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
      func: stepContractsGridPage
    });
    const outcome = res?.[0]?.result;
    if (!outcome?.advanced) {
      showNotice(outcome?.detail || "No additional page or scrollable area found.", true);
      return;
    }
    await new Promise((r) => setTimeout(r, 750));
    await runGridScan(true);
  } catch (err) {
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
  const manualMap = {};
  Object.keys(colSelects).forEach((field) => {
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
      mapping: manualMap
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
    records: collectedRows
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
    records: collectedRows
  });
  triggerDownload(
    `ethio_lmis_contracts_${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`,
    "application/json",
    JSON.stringify(pkg, null, 2)
  );
  showNotice("Saved JSON batch file.");
});
btnSaveCsv?.addEventListener("click", () => {
  if (!confirmedContractsTable || collectedRows.length === 0) return;
  const csv = buildContractsCsvString(collectedRows);
  triggerDownload(
    `ethio_lmis_contracts_${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8",
    csv
  );
  showNotice("Saved CSV batch file.");
});
document.addEventListener("DOMContentLoaded", refreshPortalAccessState);
//# sourceMappingURL=popup.js.map
