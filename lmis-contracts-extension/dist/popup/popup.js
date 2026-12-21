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
    const isTicketOrDetailContext = /\bfor this contract\b|\bflight tickets?\b|\bcontract information\b|\bemployment contract\b/.test(
      combined
    );
    const hasContractsContext = !isTicketOrDetailContext && /\bcontracts?\b|\bemployment\s+requests?\b/.test(combined);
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
  const isTicketOrDialogTable = (tbl, headers) => {
    if (typeof tbl.closest === "function" && tbl.closest(
      "[role='dialog'], [aria-modal='true'], [aria-label='Flight Ticket PDF Viewer'], [aria-label='Flight Ticket QR Code']"
    )) {
      return true;
    }
    const lowerHeaders = headers.map((h) => normalizeHeader(h));
    if (lowerHeaders.some(
      (h) => h.includes("eticket") || h.includes("e ticket") || h.includes("frequent flyer") || h === "seats"
    )) {
      return true;
    }
    return false;
  };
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
    if (headers.length >= 3 && rawRows.length > 0 && !isTicketOrDialogTable(table, headers)) {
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

// src/lib/applicantDetailScanner.ts
function scanPageForApplicantDetail(rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const pageUrl = doc.location?.href || "";
  const pageTitle = cleanText(doc.title);
  const emptyResult = (reasons = ["Page does not match an LMIS Applicant Detail view."]) => ({
    isApplicantDetailPage: false,
    confidence: "none",
    confidenceReasons: reasons,
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    issuedMilestoneState: "pending",
    issuedDate: "",
    issuedEvidenceReasons: [],
    applicant: {
      fullName: "",
      laborId: "",
      passportNumber: "",
      jobPosition: "",
      unclassifiedReference: ""
    },
    needsAdditionalVerification: true,
    warnings: []
  });
  const bodyEl = doc.body || doc.documentElement;
  if (!bodyEl) return emptyResult();
  const getSpacedText = (node) => {
    if (!node) return "";
    if (typeof node.innerText === "string" && node.innerText.trim().length > 0 && node.innerText !== node.textContent) {
      return cleanText(node.innerText);
    }
    if (node.childNodes && typeof node.childNodes.length === "number") {
      const parts = [];
      for (const child of Array.from(node.childNodes)) {
        if (typeof child === "string") {
          const t = cleanText(child);
          if (t) parts.push(t);
        } else if (child && child.nodeType === 3) {
          const t = cleanText(child.nodeValue ?? child.textContent);
          if (t) parts.push(t);
        } else if (child && typeof child === "object") {
          const tag = String(child.tagName || "").toLowerCase();
          if (tag === "script" || tag === "style") continue;
          const t = getSpacedText(child);
          if (t) parts.push(t);
        }
      }
      if (parts.length > 0) return cleanText(parts.join(" "));
    }
    if (node.children && typeof node.children.length === "number") {
      const chArr = Array.from(node.children);
      if (chArr.length > 0) {
        const parts = chArr.filter((c) => {
          const t = String(c?.tagName || "").toLowerCase();
          return t !== "script" && t !== "style";
        }).map((c) => getSpacedText(c)).filter(Boolean);
        if (parts.length > 0) return cleanText(parts.join(" "));
      }
    }
    return cleanText(node.textContent);
  };
  const fullPageText = getSpacedText(bodyEl);
  const fullPageLower = fullPageText.toLowerCase();
  const TIMELINE_MARKERS = [
    "submitted on",
    "payment verified on",
    "checked on",
    "verified on",
    "issued on",
    "departed on"
  ];
  const DETAIL_CONTEXT_MARKERS = [
    "process timeline",
    "employment contract",
    "flight ticket",
    "contract information",
    "emergency contact",
    "documents",
    "payment"
  ];
  const foundTimelineMarkers = TIMELINE_MARKERS.filter((m) => fullPageLower.includes(m));
  const foundContextMarkers = DETAIL_CONTEXT_MARKERS.filter((m) => fullPageLower.includes(m));
  const hasIssuedHeading = /\bissued\s+on\b/i.test(fullPageText);
  if (!hasIssuedHeading || foundTimelineMarkers.length < 2 || foundContextMarkers.length < 2) {
    return emptyResult([
      `Found ${foundTimelineMarkers.length} timeline marker(s) and ${foundContextMarkers.length} detail context section(s).`
    ]);
  }
  const OTHER_MILESTONE_PATTERNS = [
    /\bsubmitted\s+on\b/i,
    /\bpayment\s+verified\s+on\b/i,
    /\bchecked\s+on\b/i,
    /\bverified\s+on\b/i,
    /\bdeparted\s+on\b/i,
    /\bflight\s+ticket\b/i
  ];
  const allNodes = Array.from(bodyEl.querySelectorAll("*"));
  const candidateStepNodes = [];
  for (const el of allNodes) {
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "html" || tag === "body") continue;
    const text = getSpacedText(el);
    if (!/\bissued\s+on\b/i.test(text)) continue;
    if (text.length > 180) continue;
    const wrapsSiblingMilestone = OTHER_MILESTONE_PATTERNS.some((re) => re.test(text));
    if (wrapsSiblingMilestone) continue;
    candidateStepNodes.push(el);
  }
  const topStepContainers = candidateStepNodes.filter((el) => {
    const p = el.parentElement;
    return !p || !candidateStepNodes.includes(p);
  });
  const MONTH_MAP = {
    jan: "01",
    january: "01",
    feb: "02",
    february: "02",
    mar: "03",
    march: "03",
    apr: "04",
    april: "04",
    may: "05",
    jun: "06",
    june: "06",
    jul: "07",
    july: "07",
    aug: "08",
    august: "08",
    sep: "09",
    sept: "09",
    september: "09",
    oct: "10",
    october: "10",
    nov: "11",
    november: "11",
    dec: "12",
    december: "12"
  };
  const inferRecordYear = () => {
    const dtEls = Array.from(bodyEl.querySelectorAll("dt"));
    for (const dt of dtEls) {
      const label = cleanText(dt.textContent).toLowerCase();
      if (/birth|dob/.test(label)) continue;
      if (/created|updated|registered|submitted/.test(label)) {
        const dd = dt.nextElementSibling;
        const val = dd && dd.tagName.toLowerCase() === "dd" ? getSpacedText(dd) : "";
        const ym = val.match(/\b(20\d{2})\b/);
        if (ym) return ym[1];
      }
    }
    const createdOrUpdateMatch = fullPageText.match(
      /\b(?:created\s+date|last\s+update)\s*:?\s*[A-Za-z0-9,\s-]*?\b(20\d{2})\b/i
    );
    if (createdOrUpdateMatch) return createdOrUpdateMatch[1];
    return String((/* @__PURE__ */ new Date()).getFullYear());
  };
  const inferredRecordYear = inferRecordYear();
  const extractDateString = (text) => {
    const sanitized = text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?\b/gi, " ");
    const iso = sanitized.match(/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) return iso[0];
    const slash = sanitized.match(/\b(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2}|\d{2})\b/);
    if (slash) {
      const p1 = Number(slash[1]);
      const p2 = Number(slash[2]);
      const yr = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
      const month = p1 > 12 ? p2 : p1;
      const day = p1 > 12 ? p1 : p2;
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${yr}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      return "";
    }
    const namedMonthWithYear = sanitized.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/i
    );
    if (namedMonthWithYear) {
      const mm = MONTH_MAP[namedMonthWithYear[1].toLowerCase()];
      const dayNum = Number(namedMonthWithYear[2]);
      if (mm && dayNum >= 1 && dayNum <= 31) {
        return `${namedMonthWithYear[3]}-${mm}-${String(dayNum).padStart(2, "0")}`;
      }
    }
    const dayFirstWithYear = sanitized.match(
      /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*,?\s+((?:19|20)\d{2})\b/i
    );
    if (dayFirstWithYear) {
      const mm = MONTH_MAP[dayFirstWithYear[2].toLowerCase()];
      const dayNum = Number(dayFirstWithYear[1]);
      if (mm && dayNum >= 1 && dayNum <= 31) {
        return `${dayFirstWithYear[3]}-${mm}-${String(dayNum).padStart(2, "0")}`;
      }
    }
    const dayFirstNoYear = sanitized.match(
      /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i
    );
    if (dayFirstNoYear) {
      const mm = MONTH_MAP[dayFirstNoYear[2].toLowerCase()];
      const dayNum = Number(dayFirstNoYear[1]);
      if (mm && dayNum >= 1 && dayNum <= 31) {
        return `${inferredRecordYear}-${mm}-${String(dayNum).padStart(2, "0")}`;
      }
    }
    const monthFirstNoYear = sanitized.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\b/i
    );
    if (monthFirstNoYear) {
      const mm = MONTH_MAP[monthFirstNoYear[1].toLowerCase()];
      const dayNum = Number(monthFirstNoYear[2]);
      if (mm && dayNum >= 1 && dayNum <= 31) {
        return `${inferredRecordYear}-${mm}-${String(dayNum).padStart(2, "0")}`;
      }
    }
    return "";
  };
  const inspectIssuedNode = (node) => {
    const stepText = getSpacedText(node);
    const afterIssuedText = stepText.replace(/^.*?\bissued\s+on\b[:\s-]*/i, "").trim();
    const date = extractDateString(afterIssuedText) || extractDateString(stepText);
    const reasons = [];
    const ownAndChildElements = [node, ...Array.from(node.querySelectorAll("*"))];
    const attrBlob = ownAndChildElements.map((el) => {
      const cls = el.getAttribute("class") || "";
      const status = el.getAttribute("data-status") || el.getAttribute("data-state") || "";
      const milestoneState = el.getAttribute("data-milestone-status") || "";
      const completedAttr = el.getAttribute("data-completed") || "";
      const ariaChecked = el.getAttribute("aria-checked") || "";
      const ariaLabel = el.getAttribute("aria-label") || "";
      const ariaDisabled = el.getAttribute("aria-disabled") || "";
      return `${cls} ${status} ${milestoneState} ${completedAttr} ${ariaChecked} ${ariaLabel} ${ariaDisabled}`;
    }).join(" ").toLowerCase();
    const hasPendingText = /\b(pending|not\s+yet|not\s+issued|awaiting|in\s+progress|incomplete|upcoming)\b/i.test(
      stepText
    );
    const hasPendingSemantics = /\b(pending|inactive|incomplete|disabled|not-reached|gray|grey|slate)\b/.test(attrBlob) || ownAndChildElements.some(
      (el) => el.getAttribute("data-status") === "pending" || el.getAttribute("data-state") === "pending" || el.getAttribute("aria-disabled") === "true" || el.getAttribute("data-completed") === "false"
    );
    const hasCompletedStatusAttr = ownAndChildElements.some((el) => {
      const ds = (el.getAttribute("data-status") || el.getAttribute("data-state") || "").toLowerCase();
      const ms = (el.getAttribute("data-milestone-status") || "").toLowerCase();
      return ds === "completed" || ds === "complete" || ds === "done" || ms === "completed" || ms === "complete" || el.getAttribute("data-completed") === "true" || el.getAttribute("aria-checked") === "true";
    });
    const hasCompletedClass = /\b(completed|complete|done|is-completed|milestone-complete|checked|verified|emerald|bg-emerald|text-emerald|bg-green|text-green)\b/.test(
      attrBlob
    );
    const hasCheckIcon = ownAndChildElements.some((el) => {
      if (el.tagName.toLowerCase() !== "svg") return false;
      const svgAria = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("class") || ""} ${el.getAttribute("data-icon") || ""}`.toLowerCase();
      if (/\b(check|tick|done|completed)\b/.test(svgAria)) return true;
      const paths = Array.from(el.querySelectorAll("path, polyline"));
      return paths.some((p) => {
        const d = (p.getAttribute("d") || "").toLowerCase();
        return d.includes("5 13l4 4") || d.includes("20 6 9 17") || p.tagName.toLowerCase() === "polyline";
      });
    });
    let hasGreenComputedStyle = false;
    if (typeof globalThis.getComputedStyle === "function") {
      try {
        for (const el of ownAndChildElements.slice(0, 8)) {
          const cs = globalThis.getComputedStyle(el);
          for (const prop of [cs?.color, cs?.backgroundColor, cs?.borderColor]) {
            const m = String(prop || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (m) {
              const r = Number(m[1]);
              const g = Number(m[2]);
              const b = Number(m[3]);
              if (g > r + 20 && g >= b) {
                hasGreenComputedStyle = true;
              }
            }
          }
        }
      } catch {
      }
    }
    const explicitCompletedText = /\b(completed|done|issued\s+on\s*[:-]?\s*\S*\d)\b/i.test(stepText);
    const hasPositiveSemantic = hasCompletedStatusAttr || hasCompletedClass || hasCheckIcon || hasGreenComputedStyle;
    const hasContradiction = (hasPendingText || hasPendingSemantics) && (hasCompletedStatusAttr || hasCheckIcon || Boolean(date));
    if (hasPendingText) reasons.push("Pending status label found on Issued milestone.");
    if (hasPendingSemantics) reasons.push("Inactive/pending milestone indicator found.");
    if (date) reasons.push(`Issued milestone date detected (${date}).`);
    if (hasCompletedStatusAttr) reasons.push("Completed milestone status attribute verified.");
    if (hasCheckIcon) reasons.push("Completion checkmark icon present on Issued milestone.");
    if (hasCompletedClass || hasGreenComputedStyle) {
      reasons.push("Completed visual styling matches milestone state.");
    }
    if (hasContradiction) {
      reasons.push("Conflicting completion and pending signals on Issued milestone.");
      return { state: "pending", date: "", reasons };
    }
    if (!hasPendingText && !hasPendingSemantics && (Boolean(date) && (hasPositiveSemantic || explicitCompletedText) || hasCompletedStatusAttr && (hasCompletedClass || hasCheckIcon || Boolean(date)))) {
      return { state: "completed", date, reasons };
    }
    if (!hasPendingText && !hasPendingSemantics) {
      reasons.push("Issued milestone could not be confirmed as completed; treating conservatively as pending.");
    }
    return { state: "pending", date: "", reasons };
  };
  let issuedMilestoneState = "pending";
  let issuedDate = "";
  let issuedEvidenceReasons = [];
  if (topStepContainers.length === 1) {
    const inspected = inspectIssuedNode(topStepContainers[0]);
    issuedMilestoneState = inspected.state;
    issuedDate = inspected.date;
    issuedEvidenceReasons = inspected.reasons;
  } else if (topStepContainers.length > 1) {
    const outcomes = topStepContainers.map((n) => inspectIssuedNode(n));
    const distinctStates = new Set(outcomes.map((o) => o.state));
    if (distinctStates.size === 1) {
      issuedMilestoneState = outcomes[0].state;
      issuedDate = outcomes.find((o) => o.date)?.date || "";
      issuedEvidenceReasons = outcomes[0].reasons;
    } else {
      issuedMilestoneState = "pending";
      issuedEvidenceReasons = [
        "Multiple conflicting 'Issued on' timeline elements found on page."
      ];
    }
  } else {
    issuedEvidenceReasons = ["No isolated 'Issued on' timeline node was detected."];
  }
  const FORBIDDEN_FIELD_LABEL = /\b(phone|mobile|tel|gender|sex|age|date\s+of\s+birth|dob|birth|marital|medical|health|emergency|created|sponsor)\b/i;
  const isSectionHeading = (text) => {
    const norm = text.toLowerCase();
    return [
      "process timeline",
      "employment contract",
      "contract",
      "flight ticket",
      "contract information",
      "emergency contact",
      "documents",
      "payment",
      "lmis",
      "applicant details",
      "applicant profile"
    ].includes(norm);
  };
  const labelValuePairs = [];
  for (const el of allNodes) {
    const df = el.getAttribute("data-field") || el.getAttribute("data-label") || "";
    if (!df || FORBIDDEN_FIELD_LABEL.test(df)) continue;
    const val = cleanText(el.textContent);
    if (val && val.length <= 120) {
      labelValuePairs.push({ label: cleanText(df.replace(/[_-]+/g, " ")), value: val });
    }
  }
  for (const el of Array.from(bodyEl.querySelectorAll("dt"))) {
    const dd = el.nextElementSibling;
    if (dd && dd.tagName.toLowerCase() === "dd") {
      const lbl = cleanText(el.textContent);
      const val = cleanText(dd.textContent);
      if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
        labelValuePairs.push({ label: lbl, value: val });
      }
    }
  }
  for (const tr of Array.from(bodyEl.querySelectorAll("tr"))) {
    const cells = Array.from(tr.querySelectorAll("th, td"));
    if (cells.length === 2) {
      const lbl = cleanText(cells[0].textContent);
      const val = cleanText(cells[1].textContent);
      if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
        labelValuePairs.push({ label: lbl, value: val });
      }
    }
  }
  for (const el of allNodes) {
    if (el.children.length === 2) {
      const c1 = cleanText(el.children[0].textContent);
      const c2 = cleanText(el.children[1].textContent);
      if (c1 && c2 && c1.length <= 40 && c2.length <= 100 && !FORBIDDEN_FIELD_LABEL.test(c1) && !TIMELINE_MARKERS.some((m) => c1.toLowerCase().includes(m))) {
        labelValuePairs.push({ label: c1.replace(/:$/, ""), value: c2 });
      }
    } else if (el.children.length === 0) {
      const txt = cleanText(el.textContent);
      const colonMatch = txt.match(/^([A-Za-z][A-Za-z0-9\s/_-]{1,35}):\s*(.+)$/);
      if (colonMatch) {
        const lbl = cleanText(colonMatch[1]);
        const val = cleanText(colonMatch[2]);
        if (lbl && val && val.length <= 100 && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
          labelValuePairs.push({ label: lbl, value: val });
        }
      }
    }
  }
  const pickLabeled = (pattern) => {
    for (const pair of labelValuePairs) {
      const cleanLabel = pair.label.replace(/:$/, "").trim();
      if (pattern.test(cleanLabel) && pair.value && pair.value.toLowerCase() !== cleanLabel.toLowerCase()) {
        return pair.value;
      }
    }
    return "";
  };
  const nameTestIdEl = bodyEl.querySelector("[data-testid='applicant-name']");
  const nameFromTestId = nameTestIdEl ? cleanText(nameTestIdEl.textContent) : "";
  let fullName = nameFromTestId && !isSectionHeading(nameFromTestId) ? nameFromTestId : pickLabeled(/^(?:full\s*name|applicant\s*name|worker\s*name|labor\s*name)$/i);
  if (!fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    for (const h of headings) {
      const txt = cleanText(h.textContent);
      if (txt && txt.length >= 3 && txt.length <= 80 && !isSectionHeading(txt)) {
        fullName = txt;
        break;
      }
    }
  }
  if (!fullName) {
    fullName = pickLabeled(/^name$/i);
  }
  let laborId = pickLabeled(/^(?:labou?r\s*id|labou?r\s*ref(?:erence)?|labou?r\s*no\.?)$/i);
  const passportNumber = pickLabeled(/^(?:passport(?:\s*(?:no\.?|number|id))?)$/i);
  const jobPosition = pickLabeled(/^(?:job\s*position|occupation|position|job\s*title)$/i);
  let unclassifiedReference = "";
  const explicitRef = pickLabeled(/^(?:reference|ref(?:\s*no\.?)?|applicant\s*(?:id|no\.?|code)|code|id)$/i);
  const CANONICAL_LABOR_ID_PATTERN = /^(?:E[FM]-?[A-Z0-9]{4,}|LBR-[A-Z0-9-]+)$/i;
  if (explicitRef && explicitRef !== laborId && explicitRef !== passportNumber) {
    if (!laborId && CANONICAL_LABOR_ID_PATTERN.test(explicitRef)) {
      laborId = explicitRef;
    } else {
      unclassifiedReference = explicitRef;
    }
  } else if (!laborId && fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    const nameEl = headings.find((h) => cleanText(h.textContent) === fullName);
    const nextSib = nameEl?.nextElementSibling;
    const sibText = cleanText(nextSib?.textContent);
    if (sibText && sibText.length >= 3 && sibText.length <= 40 && /[A-Z0-9-]{3,}/i.test(sibText) && !FORBIDDEN_FIELD_LABEL.test(sibText) && !isSectionHeading(sibText) && sibText !== passportNumber) {
      if (CANONICAL_LABOR_ID_PATTERN.test(sibText)) {
        laborId = sibText;
      } else {
        unclassifiedReference = sibText;
      }
    }
  }
  const warnings = [];
  if (issuedMilestoneState === "pending") {
    warnings.push("The applicant's Issued status is not yet confirmed.");
  }
  const needsAdditionalVerification = !passportNumber && !laborId;
  if (needsAdditionalVerification) {
    warnings.push(
      "Some applicant identification information is missing. Additional verification is required."
    );
  } else if (!passportNumber && laborId) {
    warnings.push(
      "Passport number is not shown on this view; matching depends on verified Labor ID."
    );
  }
  if (unclassifiedReference && !laborId) {
    warnings.push(
      `Profile reference '${unclassifiedReference}' is unlabeled and was kept separate from Labor ID.`
    );
  }
  return {
    isApplicantDetailPage: true,
    confidence: fullName ? "high" : "low",
    confidenceReasons: [
      `Detected Process Timeline (${foundTimelineMarkers.length} milestones) and detail sections (${foundContextMarkers.slice(0, 3).join(", ")}).`
    ],
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    issuedMilestoneState,
    issuedDate,
    issuedEvidenceReasons,
    applicant: {
      fullName,
      laborId,
      passportNumber,
      jobPosition,
      unclassifiedReference
    },
    needsAdditionalVerification,
    warnings
  };
}

// src/lib/departureDetailScanner.ts
function scanPageForApplicantDeparture(rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const emptyNull = (v) => v ? v : null;
  const isPlaceholderValue = (v) => {
    const norm = cleanText(v).toLowerCase();
    return !norm || norm === "-" || norm === "\u2014" || norm === "n/a" || norm === "none" || norm === "null" || norm === "pending" || norm === "unavailable" || norm === "not available" || norm === "status unavailable";
  };
  const pageUrl = doc.location?.href || "";
  const pageTitle = cleanText(doc.title);
  const emptyResult = (reasons = ["Page does not match an LMIS Applicant Detail view."]) => ({
    isApplicantDetailPage: false,
    confidence: "none",
    confidenceReasons: reasons,
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    departure_status: "Pending",
    status: "Pending",
    applicant: {
      applicant_name: null,
      passport_number: null,
      labor_id: null,
      unclassified_reference: null,
      job_position: null,
      destination_country: null
    },
    departure: {
      milestone_label: null,
      raw_departure_status: null,
      normalized_departure_status: "missing",
      dom_status_attribute: null,
      raw_datetime_text: null,
      departure_date: null,
      departure_time: null,
      departure_local_datetime: null,
      timezone_in_source: null,
      date_validation_status: "missing",
      time_validation_status: "missing",
      year_source: "not_applicable",
      created_date_raw: null,
      flight_ticket_stage_raw: null,
      is_historical: false,
      evidence_reasons: []
    },
    ticket: {
      ticket_number: null,
      booking_reference: null,
      pnr: null,
      ticket_status: "Pending",
      airline: null,
      flight_number: null,
      flight_departure_date: null,
      flight_departure_time: null,
      flight_departure_raw: null,
      flight_ticket_panel_visible: false,
      ticket_itinerary_modal_open: false,
      missing_itinerary_fields: [],
      itinerary_complete: true
    },
    needsAdditionalVerification: true,
    warnings: []
  });
  const bodyEl = doc.body || doc.documentElement;
  if (!bodyEl) return emptyResult();
  const getSpacedText = (node) => {
    if (!node) return "";
    if (typeof node.innerText === "string" && node.innerText.trim().length > 0 && node.innerText !== node.textContent) {
      return cleanText(node.innerText);
    }
    if (node.childNodes && typeof node.childNodes.length === "number") {
      const parts = [];
      for (const child of Array.from(node.childNodes)) {
        if (typeof child === "string") {
          const t = cleanText(child);
          if (t) parts.push(t);
        } else if (child && child.nodeType === 3) {
          const t = cleanText(child.nodeValue ?? child.textContent);
          if (t) parts.push(t);
        } else if (child && typeof child === "object") {
          const tag = String(child.tagName || "").toLowerCase();
          if (tag === "script" || tag === "style") continue;
          const t = getSpacedText(child);
          if (t) parts.push(t);
        }
      }
      if (parts.length > 0) return cleanText(parts.join(" "));
    }
    if (node.children && typeof node.children.length === "number") {
      const chArr = Array.from(node.children);
      if (chArr.length > 0) {
        const parts = chArr.filter((c) => {
          const t = String(c?.tagName || "").toLowerCase();
          return t !== "script" && t !== "style";
        }).map((c) => getSpacedText(c)).filter(Boolean);
        if (parts.length > 0) return cleanText(parts.join(" "));
      }
    }
    return cleanText(node.textContent);
  };
  const fullPageText = getSpacedText(bodyEl);
  const fullPageLower = fullPageText.toLowerCase();
  const TIMELINE_MARKERS = [
    "submitted on",
    "payment verified on",
    "checked on",
    "verified on",
    "issued on",
    "departed on"
  ];
  const DETAIL_CONTEXT_MARKERS = [
    "process timeline",
    "employment contract",
    "flight ticket",
    "flight tickets",
    "contract information",
    "emergency contact",
    "documents",
    "payment"
  ];
  const foundTimelineMarkers = TIMELINE_MARKERS.filter((m) => fullPageLower.includes(m));
  const foundContextMarkers = DETAIL_CONTEXT_MARKERS.filter((m) => fullPageLower.includes(m));
  const isContractsListDominant = /\bcontracts?\b/i.test(pageTitle) && foundTimelineMarkers.length < 2 && foundContextMarkers.length < 2;
  if (isContractsListDominant || foundTimelineMarkers.length < 2 || foundContextMarkers.length < 2) {
    return emptyResult([
      `Found ${foundTimelineMarkers.length} timeline marker(s) and ${foundContextMarkers.length} detail context section(s).`
    ]);
  }
  const SIBLING_MILESTONE_PATTERNS = [
    /\bsubmitted\s+on\b/i,
    /\bpayment\s+verified\s+on\b/i,
    /\bchecked\s+on\b/i,
    /\bverified\s+on\b/i,
    /\bissued\s+on\b/i,
    /\bprocess\s+timeline\b/i
  ];
  const allNodes = Array.from(bodyEl.querySelectorAll("*"));
  const candidateStepNodes = [];
  const explicitDepartedNodes = Array.from(
    bodyEl.querySelectorAll("[data-milestone='departed-on']")
  ).filter((el) => !SIBLING_MILESTONE_PATTERNS.some((re) => re.test(getSpacedText(el))));
  if (explicitDepartedNodes.length > 0) {
    candidateStepNodes.push(...explicitDepartedNodes);
  } else {
    for (const el of allNodes) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "html" || tag === "body") continue;
      const text = getSpacedText(el);
      if (!/\bdeparted\s+on\b/i.test(text)) continue;
      if (text.length > 180) continue;
      if (SIBLING_MILESTONE_PATTERNS.some((re) => re.test(text))) continue;
      candidateStepNodes.push(el);
    }
  }
  const topStepContainers = candidateStepNodes.filter((el) => {
    const p = el.parentElement;
    return !p || !candidateStepNodes.includes(p);
  });
  let createdDateRaw = "";
  let createdYear = "";
  for (const dt of Array.from(bodyEl.querySelectorAll("dt"))) {
    const label = cleanText(dt.textContent).toLowerCase();
    if (/birth|dob/.test(label)) continue;
    if (/created|updated|registered|submitted/.test(label)) {
      const dd = dt.nextElementSibling;
      const val = dd && dd.tagName.toLowerCase() === "dd" ? getSpacedText(dd) : "";
      if (!createdDateRaw && /^created\s+date$/i.test(label) && val) {
        createdDateRaw = val;
      }
      const ym = val.match(/\b((?:19|20)\d{2})\b/);
      if (ym && !createdYear) {
        createdYear = ym[1];
      }
    }
  }
  if (!createdYear) {
    const createdMatch = fullPageText.match(
      /\b(?:created\s+date|last\s+update)\s*:?\s*([A-Za-z0-9,\s-]*?\b(20\d{2})\b)/i
    );
    if (createdMatch) {
      if (!createdDateRaw) createdDateRaw = cleanText(createdMatch[1]);
      createdYear = createdMatch[2];
    }
  }
  const MONTH_MAP = {
    jan: 1,
    january: 1,
    feb: 2,
    february: 2,
    mar: 3,
    march: 3,
    apr: 4,
    april: 4,
    may: 5,
    jun: 6,
    june: 6,
    jul: 7,
    july: 7,
    aug: 8,
    august: 8,
    sep: 9,
    sept: 9,
    september: 9,
    oct: 10,
    october: 10,
    nov: 11,
    november: 11,
    dec: 12,
    december: 12
  };
  const isValidCalendarDate = (year, month, day) => {
    if (!Number.isInteger(year) || year < 1900 || year > 2100) return false;
    if (!Number.isInteger(month) || month < 1 || month > 12) return false;
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    const isLeap = year % 4 === 0 && year % 100 !== 0 || year % 400 === 0;
    const maxDays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    return day <= maxDays;
  };
  const parseStrictDateAndTime = (rawValue) => {
    const validationReasons = [];
    const text = cleanText(rawValue);
    if (!text) {
      return {
        departureDate: null,
        departureTime: null,
        dateStatus: "missing",
        timeStatus: "missing",
        yearSource: "not_applicable",
        validationReasons
      };
    }
    let departureTime = null;
    let timeStatus = "missing";
    const timeMatch = text.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap]m))?\b/i);
    if (timeMatch) {
      let hh = Number(timeMatch[1]);
      const mm = Number(timeMatch[2]);
      const ss = timeMatch[3] !== void 0 ? Number(timeMatch[3]) : 0;
      const meridiem = timeMatch[4]?.toLowerCase() || "";
      let validTime = mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59;
      if (meridiem) {
        validTime = validTime && hh >= 1 && hh <= 12;
        if (validTime) {
          if (meridiem === "am" && hh === 12) hh = 0;
          else if (meridiem === "pm" && hh < 12) hh += 12;
        }
      } else {
        validTime = validTime && hh >= 0 && hh <= 23;
      }
      if (validTime) {
        departureTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        timeStatus = "valid";
      } else {
        timeStatus = "invalid";
        validationReasons.push(`Invalid clock time ('${timeMatch[0]}').`);
      }
    }
    const dateOnlyText = cleanText(
      text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?\b/gi, " ")
    );
    const resolveYear = () => {
      if (createdYear) {
        return { year: Number(createdYear), source: "inferred_from_created_date" };
      }
      validationReasons.push(
        "Date omitted year and Created Date was unavailable; inferred current calendar year."
      );
      return { year: (/* @__PURE__ */ new Date()).getFullYear(), source: "inferred_from_current_year" };
    };
    const formatIsoDate = (y, m, d) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const isoMatch = dateOnlyText.match(/\b((?:19|20)\d{2})[/-](\d{1,2})[/-](\d{1,2})\b/);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const m = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (isValidCalendarDate(y, m, d)) {
        return {
          departureDate: formatIsoDate(y, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons
        };
      }
      validationReasons.push(`Invalid calendar date ('${isoMatch[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    const slashMatch = dateOnlyText.match(/\b(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2}|\d{2})\b/);
    if (slashMatch) {
      const p1 = Number(slashMatch[1]);
      const p2 = Number(slashMatch[2]);
      const y = Number(slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3]);
      const month = p1 > 12 ? p2 : p1;
      const day = p1 > 12 ? p1 : p2;
      if (isValidCalendarDate(y, month, day)) {
        return {
          departureDate: formatIsoDate(y, month, day),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons
        };
      }
      validationReasons.push(`Invalid calendar date ('${slashMatch[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    const namedMonthFirstYear = dateOnlyText.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/i
    );
    if (namedMonthFirstYear) {
      const m = MONTH_MAP[namedMonthFirstYear[1].toLowerCase()];
      const d = Number(namedMonthFirstYear[2]);
      const y = Number(namedMonthFirstYear[3]);
      if (m && isValidCalendarDate(y, m, d)) {
        return {
          departureDate: formatIsoDate(y, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons
        };
      }
      validationReasons.push(`Invalid calendar date ('${namedMonthFirstYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    const dayFirstYear = dateOnlyText.match(
      /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*,?\s+((?:19|20)\d{2})\b/i
    );
    if (dayFirstYear) {
      const d = Number(dayFirstYear[1]);
      const m = MONTH_MAP[dayFirstYear[2].toLowerCase()];
      const y = Number(dayFirstYear[3]);
      if (m && isValidCalendarDate(y, m, d)) {
        return {
          departureDate: formatIsoDate(y, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons
        };
      }
      validationReasons.push(`Invalid calendar date ('${dayFirstYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    const dayFirstNoYear = dateOnlyText.match(
      /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i
    );
    if (dayFirstNoYear) {
      const d = Number(dayFirstNoYear[1]);
      const m = MONTH_MAP[dayFirstNoYear[2].toLowerCase()];
      const yr = resolveYear();
      if (m && isValidCalendarDate(yr.year, m, d)) {
        return {
          departureDate: formatIsoDate(yr.year, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: yr.source,
          validationReasons
        };
      }
      validationReasons.push(`Invalid calendar date ('${dayFirstNoYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    const monthFirstNoYear = dateOnlyText.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\b/i
    );
    if (monthFirstNoYear) {
      const m = MONTH_MAP[monthFirstNoYear[1].toLowerCase()];
      const d = Number(monthFirstNoYear[2]);
      const yr = resolveYear();
      if (m && isValidCalendarDate(yr.year, m, d)) {
        return {
          departureDate: formatIsoDate(yr.year, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: yr.source,
          validationReasons
        };
      }
      validationReasons.push(`Invalid calendar date ('${monthFirstNoYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    const strippedStatusWords = cleanText(
      dateOnlyText.replace(
        /\b(pending|completed|complete|done|departed|not\s+departed|status\s+unavailable|unavailable|unknown|delayed|on\s+hold|scheduled|awaiting)\b/gi,
        " "
      ).replace(/[,:;()[\]-]/g, " ")
    );
    if (/\d/.test(strippedStatusWords) || /\binvalid\s+date\b/i.test(dateOnlyText)) {
      validationReasons.push(`Unrecognized or invalid date expression ('${dateOnlyText}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    if (departureTime && timeStatus === "valid") {
      validationReasons.push("Clock time present without a calendar date.");
      return {
        departureDate: null,
        departureTime,
        dateStatus: "time_only",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons
      };
    }
    return {
      departureDate: null,
      departureTime,
      dateStatus: "missing",
      timeStatus,
      yearSource: "not_applicable",
      validationReasons
    };
  };
  const inspectDepartedNode = (node) => {
    const stepText = getSpacedText(node);
    const childParagraphs = Array.from(node.querySelectorAll("p, span, div")).map((el) => cleanText(el.textContent)).filter(Boolean);
    const headingMatch = childParagraphs.find((t) => /^departed\b/i.test(t));
    const milestoneLabel = headingMatch || "Departed on";
    const afterDepartedText = cleanText(
      stepText.replace(/^.*?\bdeparted(?:\s+on)?\b\s*:?\s*/i, "")
    );
    const ownAndChildElements = [node, ...Array.from(node.querySelectorAll("*"))];
    let domStatusAttribute = null;
    for (const el of ownAndChildElements) {
      const ds = el.getAttribute("data-status") || el.getAttribute("data-milestone-status") || el.getAttribute("data-state") || "";
      if (cleanText(ds)) {
        domStatusAttribute = cleanText(ds).toLowerCase();
        break;
      }
    }
    const attrBlob = ownAndChildElements.map((el) => {
      const cls = el.getAttribute("class") || "";
      const status = el.getAttribute("data-status") || el.getAttribute("data-state") || "";
      const milestoneState = el.getAttribute("data-milestone-status") || "";
      const completedAttr = el.getAttribute("data-completed") || "";
      const ariaChecked = el.getAttribute("aria-checked") || "";
      const ariaLabel = el.getAttribute("aria-label") || "";
      const ariaDisabled = el.getAttribute("aria-disabled") || "";
      return `${cls} ${status} ${milestoneState} ${completedAttr} ${ariaChecked} ${ariaLabel} ${ariaDisabled}`;
    }).join(" ").toLowerCase();
    const parsedDT = parseStrictDateAndTime(afterDepartedText);
    const reasons = [...parsedDT.validationReasons];
    const isExplicitNotDepartedText = /\b(not\s+departed|did\s+not\s+depart|no\s+departure)\b/i.test(afterDepartedText);
    const isExplicitPendingText = !isExplicitNotDepartedText && /\b(pending|not\s+yet|awaiting|in\s+progress|incomplete|upcoming)\b/i.test(
      afterDepartedText
    );
    const isExplicitUnavailableText = /^(?:status\s+unavailable|unavailable|unknown|n\/?a|tbd|not\s+available|\?|-+|—)$/i.test(
      afterDepartedText
    ) || /\b(status\s+unavailable|unavailable|unknown)\b/i.test(afterDepartedText);
    const isExplicitCompletedWordText = !isExplicitNotDepartedText && !isExplicitPendingText && /\b(completed|complete|done|departed|traveled)\b/i.test(afterDepartedText);
    const hasCompletedAttr = ownAndChildElements.some((el) => {
      const ds = (el.getAttribute("data-status") || el.getAttribute("data-state") || "").toLowerCase();
      const ms = (el.getAttribute("data-milestone-status") || "").toLowerCase();
      return ds === "completed" || ds === "complete" || ds === "done" || ds === "departed" || ms === "completed" || ms === "complete" || el.getAttribute("data-completed") === "true" || el.getAttribute("aria-checked") === "true";
    });
    const hasPendingAttr = ownAndChildElements.some((el) => {
      const ds = (el.getAttribute("data-status") || el.getAttribute("data-state") || "").toLowerCase();
      const ms = (el.getAttribute("data-milestone-status") || "").toLowerCase();
      return ds === "pending" || ms === "pending" || el.getAttribute("aria-disabled") === "true" || el.getAttribute("data-completed") === "false" || el.getAttribute("aria-checked") === "false";
    });
    const hasCompletedClass = /\b(completed|complete|done|is-completed|milestone-complete|checked|verified|emerald|bg-emerald|text-emerald|bg-green|text-green)\b/.test(
      attrBlob
    );
    const hasPendingClass = /\b(pending|inactive|incomplete|disabled|not-reached|gray|grey|slate)\b/.test(attrBlob);
    const hasUnknownClass = /\b(unknown|amber|bg-amber|border-amber|text-amber)\b/.test(attrBlob) || childParagraphs.includes("?");
    const hasDateOrTime = Boolean(parsedDT.departureDate) || Boolean(parsedDT.departureTime) || parsedDT.dateStatus === "invalid" || parsedDT.timeStatus === "invalid";
    const hasNonDateStatusText = Boolean(afterDepartedText) && (isExplicitPendingText || isExplicitNotDepartedText || isExplicitUnavailableText || isExplicitCompletedWordText || !hasDateOrTime);
    const rawDepartureStatus = hasNonDateStatusText ? afterDepartedText : domStatusAttribute || null;
    const rawDatetimeText = emptyNull(afterDepartedText);
    if (domStatusAttribute) {
      reasons.push(`DOM milestone status attribute='${domStatusAttribute}'.`);
    }
    if (afterDepartedText) {
      reasons.push(`Milestone text='${afterDepartedText}'.`);
    }
    let normalizedStatus;
    const hasContradiction = (hasPendingAttr || isExplicitPendingText || isExplicitNotDepartedText) && (hasCompletedAttr || isExplicitCompletedWordText || hasDateOrTime) || isExplicitUnavailableText && (hasCompletedAttr || hasPendingAttr) || hasCompletedAttr && !hasCompletedClass && hasPendingClass && !hasDateOrTime;
    if (hasContradiction) {
      normalizedStatus = "ambiguous";
      reasons.push("Conflicting completion, pending, or timestamp signals on Departed milestone.");
    } else if (isExplicitNotDepartedText) {
      normalizedStatus = "not_departed";
    } else if (isExplicitPendingText || hasPendingAttr && !afterDepartedText && !hasUnknownClass) {
      normalizedStatus = "pending";
    } else if (isExplicitUnavailableText || hasUnknownClass && !hasCompletedAttr && !hasPendingAttr) {
      normalizedStatus = "unknown";
    } else if (hasCompletedAttr || isExplicitCompletedWordText || hasCompletedClass && (Boolean(parsedDT.departureDate) || Boolean(parsedDT.departureTime))) {
      normalizedStatus = "departed";
    } else if (!afterDepartedText && !domStatusAttribute) {
      normalizedStatus = "missing";
      reasons.push("Departed milestone rendered without status text or status attribute.");
    } else if (hasDateOrTime && !hasCompletedAttr && !hasCompletedClass && !isExplicitCompletedWordText) {
      normalizedStatus = "ambiguous";
      reasons.push(
        "Date/time present on Departed milestone without completion confirmation; refusing to infer Departed from date alone."
      );
    } else {
      normalizedStatus = "unknown";
      reasons.push(`Unrecognized Departed status text ('${afterDepartedText}').`);
    }
    const departureLocalDatetime = parsedDT.departureDate && parsedDT.departureTime ? `${parsedDT.departureDate}T${parsedDT.departureTime}:00` : null;
    return {
      milestone_label: milestoneLabel,
      raw_departure_status: rawDepartureStatus,
      normalized_departure_status: normalizedStatus,
      dom_status_attribute: domStatusAttribute,
      raw_datetime_text: rawDatetimeText,
      departure_date: parsedDT.departureDate,
      departure_time: parsedDT.departureTime,
      departure_local_datetime: departureLocalDatetime,
      timezone_in_source: null,
      date_validation_status: parsedDT.dateStatus,
      time_validation_status: parsedDT.timeStatus,
      year_source: parsedDT.yearSource,
      created_date_raw: emptyNull(createdDateRaw),
      flight_ticket_stage_raw: null,
      is_historical: false,
      evidence_reasons: reasons
    };
  };
  let departure;
  if (topStepContainers.length === 1) {
    departure = inspectDepartedNode(topStepContainers[0]);
  } else if (topStepContainers.length > 1) {
    const inspectedList = topStepContainers.map((n) => inspectDepartedNode(n));
    const distinctStatuses = new Set(inspectedList.map((d) => d.normalized_departure_status));
    const distinctDates = new Set(inspectedList.map((d) => d.departure_date || ""));
    if (distinctStatuses.size === 1 && distinctDates.size <= 1) {
      departure = inspectedList[0];
    } else {
      departure = {
        ...inspectedList[0],
        normalized_departure_status: "ambiguous",
        departure_date: null,
        departure_time: null,
        departure_local_datetime: null,
        evidence_reasons: [
          "Multiple conflicting 'Departed on' timeline nodes detected on page."
        ]
      };
    }
  } else {
    departure = {
      milestone_label: null,
      raw_departure_status: null,
      normalized_departure_status: "missing",
      dom_status_attribute: null,
      raw_datetime_text: null,
      departure_date: null,
      departure_time: null,
      departure_local_datetime: null,
      timezone_in_source: null,
      date_validation_status: "missing",
      time_validation_status: "missing",
      year_source: "not_applicable",
      created_date_raw: emptyNull(createdDateRaw),
      flight_ticket_stage_raw: null,
      is_historical: false,
      evidence_reasons: ["No 'Departed on' milestone node was found in the Process Timeline."]
    };
  }
  let flightTicketStageRaw = null;
  for (const el of allNodes) {
    if (el.children.length === 2) {
      const c1 = cleanText(el.children[0].textContent);
      const c2 = cleanText(el.children[1].textContent);
      if (/^flight\s*ticket$/i.test(c1) && c2 && c2.length <= 40 && !/employment\s+contract/i.test(c2)) {
        flightTicketStageRaw = c2;
        break;
      }
    }
  }
  departure.flight_ticket_stage_raw = flightTicketStageRaw;
  const FORBIDDEN_FIELD_LABEL = /\b(phone|mobile|tel|gender|sex|age|date\s+of\s+birth|dob|birth|marital|medical|health|emergency|created(?:\s*at)?|paid(?:\s*at)?|ticketed(?:\s*at)?|expires(?:\s*at)?|last\s*updated|updated(?:\s*at)?|sponsor)\b/i;
  const isSectionHeading = (text) => {
    const norm = text.toLowerCase();
    return [
      "process timeline",
      "employment contract",
      "contract",
      "flight ticket",
      "flight tickets",
      "contract information",
      "emergency contact",
      "documents",
      "payment",
      "lmis",
      "applicant details",
      "applicant profile"
    ].includes(norm);
  };
  const labelValuePairs = [];
  for (const el of allNodes) {
    const df = el.getAttribute("data-field") || el.getAttribute("data-label") || "";
    if (!df || FORBIDDEN_FIELD_LABEL.test(df)) continue;
    const val = cleanText(el.textContent);
    if (val && val.length <= 120) {
      labelValuePairs.push({ label: cleanText(df.replace(/[_-]+/g, " ")), value: val });
    }
  }
  for (const el of Array.from(bodyEl.querySelectorAll("dt"))) {
    const dd = el.nextElementSibling;
    if (dd && dd.tagName.toLowerCase() === "dd") {
      const lbl = cleanText(el.textContent);
      const val = getSpacedText(dd) || cleanText(dd.textContent);
      if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
        labelValuePairs.push({ label: lbl, value: val });
      }
    }
  }
  for (const tbl of Array.from(bodyEl.querySelectorAll("table"))) {
    const theadRow = tbl.querySelector("thead tr");
    if (theadRow) {
      const headers = Array.from(theadRow.querySelectorAll("th, td")).map(
        (c) => cleanText(c.textContent)
      );
      const bodyRows = Array.from(tbl.querySelectorAll("tbody tr"));
      for (const tr of bodyRows) {
        const cells = Array.from(tr.querySelectorAll("td, th")).map(
          (c) => cleanText(c.textContent)
        );
        headers.forEach((h, idx) => {
          const v = cells[idx] || "";
          if (h && v && !FORBIDDEN_FIELD_LABEL.test(h)) {
            labelValuePairs.push({ label: h, value: v });
          }
        });
      }
    }
    for (const tr of Array.from(tbl.querySelectorAll("tr"))) {
      const cells = Array.from(tr.querySelectorAll("th, td"));
      if (cells.length === 2) {
        const lbl = cleanText(cells[0].textContent);
        const val = cleanText(cells[1].textContent);
        if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
          labelValuePairs.push({ label: lbl, value: val });
        }
      }
    }
  }
  for (const el of allNodes) {
    if (el.children.length === 2) {
      const c1 = cleanText(el.children[0].textContent);
      const c2 = cleanText(el.children[1].textContent);
      if (c1 && c2 && c1.length <= 40 && c2.length <= 100 && !FORBIDDEN_FIELD_LABEL.test(c1) && !TIMELINE_MARKERS.some((m) => c1.toLowerCase().includes(m))) {
        labelValuePairs.push({ label: c1.replace(/:$/, ""), value: c2 });
      }
    } else if (el.children.length === 0) {
      const txt = cleanText(el.textContent);
      const colonMatch = txt.match(/^([A-Za-z][A-Za-z0-9\s/_().-]{1,35}):\s*(.+)$/);
      if (colonMatch) {
        const lbl = cleanText(colonMatch[1]);
        const val = cleanText(colonMatch[2]);
        if (lbl && val && val.length <= 100 && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
          labelValuePairs.push({ label: lbl, value: val });
        }
      }
    }
  }
  const pickLabeled = (pattern, rejectPlaceholder = false) => {
    for (const pair of labelValuePairs) {
      const cleanLabel = pair.label.replace(/:$/, "").trim();
      if (pattern.test(cleanLabel) && pair.value && pair.value.toLowerCase() !== cleanLabel.toLowerCase()) {
        if (rejectPlaceholder && isPlaceholderValue(pair.value)) {
          continue;
        }
        return pair.value;
      }
    }
    return "";
  };
  const nameTestIdEl = bodyEl.querySelector("[data-testid='applicant-name']");
  const nameFromTestId = nameTestIdEl ? cleanText(nameTestIdEl.textContent) : "";
  let fullName = nameFromTestId && !isSectionHeading(nameFromTestId) ? nameFromTestId : pickLabeled(/^(?:full\s*name|applicant\s*name|worker\s*name|labor\s*name)$/i);
  if (!fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    for (const h of headings) {
      const txt = cleanText(h.textContent);
      if (txt && txt.length >= 3 && txt.length <= 80 && !isSectionHeading(txt)) {
        fullName = txt;
        break;
      }
    }
  }
  if (!fullName) {
    fullName = pickLabeled(/^name$/i);
  }
  let laborId = pickLabeled(/^(?:labou?r\s*id|labou?r\s*ref(?:erence)?|labou?r\s*no\.?)$/i);
  const passportNumber = pickLabeled(/^(?:passport(?:\s*(?:no\.?|number|id))?)$/i, true);
  const jobPosition = pickLabeled(/^(?:job\s*position|occupation|position|job\s*title)$/i, true);
  const destinationCountry = pickLabeled(/^(?:destination(?:\s*country)?|country)$/i, true);
  let unclassifiedReference = "";
  const explicitRef = pickLabeled(
    /^(?:reference|ref(?:\s*no\.?)?|applicant\s*(?:id|no\.?|code)|code|id)$/i
  );
  const CANONICAL_LABOR_ID_PATTERN = /^(?:E[FM]-?[A-Z0-9]{4,}|LBR-[A-Z0-9-]+)$/i;
  if (explicitRef && explicitRef !== laborId && explicitRef !== passportNumber) {
    if (!laborId && CANONICAL_LABOR_ID_PATTERN.test(explicitRef)) {
      laborId = explicitRef;
    } else {
      unclassifiedReference = explicitRef;
    }
  } else if (!laborId && fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    const nameEl = headings.find((h) => cleanText(h.textContent) === fullName);
    const nextSib = nameEl?.nextElementSibling;
    const sibText = cleanText(nextSib?.textContent);
    if (sibText && sibText.length >= 3 && sibText.length <= 40 && /[A-Z0-9-]{3,}/i.test(sibText) && !FORBIDDEN_FIELD_LABEL.test(sibText) && !isSectionHeading(sibText) && sibText !== passportNumber) {
      if (CANONICAL_LABOR_ID_PATTERN.test(sibText)) {
        laborId = sibText;
      } else {
        unclassifiedReference = sibText;
      }
    }
  }
  const flightTicketPanelVisible = /\bflight\s+tickets\b/i.test(fullPageText) && (/\bbooking\s+reference\b/i.test(fullPageText) || /\bpnr\b/i.test(fullPageText));
  const pdfViewerModal = bodyEl.querySelector("[aria-label='Flight Ticket PDF Viewer']");
  const qrModal = bodyEl.querySelector("[aria-label='Flight Ticket QR Code']");
  const ticketItineraryModalOpen = Boolean(pdfViewerModal);
  const pnr = pickLabeled(/^(?:pnr|reservation\s*code)$/i, true);
  const paymentReference = pickLabeled(/^payment\s*reference$/i, true);
  const bookingReference = flightTicketPanelVisible ? pickLabeled(/^booking\s*reference$/i, true) : "";
  const isEstablishedTicketReceipt = (rawVal) => {
    const val = cleanText(rawVal);
    if (!val || isPlaceholderValue(val)) return false;
    if (pnr && val.toUpperCase() === pnr.toUpperCase()) return false;
    if (paymentReference && val.toUpperCase() === paymentReference.toUpperCase()) return false;
    const digitCount = val.replace(/\D/g, "").length;
    return /^\d[\d\s-]{8,19}\d$/.test(val) && digitCount >= 10 && digitCount <= 15;
  };
  let ticketNumber = pickLabeled(
    /^(?:e-?ticket(?:\s*(?:receipt(?:\(s\))?|no\.?|number))?|ticket\s*(?:no\.?|number|id))$/i,
    true
  );
  if (!ticketNumber && isEstablishedTicketReceipt(bookingReference)) {
    ticketNumber = bookingReference;
  }
  const airline = pickLabeled(/^(?:airline(?:\s*name)?|carrier(?:\s*name)?|airways)$/i, true);
  let flightNumber = pickLabeled(/^(?:flight\s*(?:no\.?|number|code))$/i, true);
  let flightDepartureRaw = pickLabeled(
    /^(?:flight\s*)?departure\s*(?:date(?:\s*(?:and|&|\/)\s*time)?|datetime|time)$/i,
    true
  );
  const normalizeFlightCode = (raw) => cleanText(raw).replace(/\s+/g, "").toUpperCase();
  if (pdfViewerModal) {
    const isToolbarContainer = (node, text) => {
      const lower = text.toLowerCase();
      if (lower.includes("download") || lower.includes("print") || lower.includes("zoom out") || lower.includes("zoom in") || /\b\d+\s*\/\s*\d+\b/.test(text) && text.length < 25 && /\b\d{2,3}%/.test(lower)) {
        return true;
      }
      const btns = Array.from(node.querySelectorAll("button"));
      return btns.some(
        (b) => /^(download|print|close|−|\+)$/i.test(cleanText(b.textContent))
      );
    };
    const modalNodes = Array.from(pdfViewerModal.querySelectorAll("div"));
    const threeColNodes = modalNodes.filter(
      (n) => n.children.length === 3 && (n.classList.contains("grid-cols-3") || !isToolbarContainer(n, getSpacedText(n)))
    );
    threeColNodes.sort(
      (a, b) => Number(b.classList.contains("grid-cols-3")) - Number(a.classList.contains("grid-cols-3"))
    );
    for (const grid of threeColNodes) {
      const originEl = grid.children[0];
      const midEl = grid.children[1];
      const destEl = grid.children[2];
      const originColText = getSpacedText(originEl);
      const midText = getSpacedText(midEl);
      const destText = getSpacedText(destEl);
      if (!originColText || !midText && !destText) continue;
      const originParagraphs = Array.from(originEl.querySelectorAll("p")).map((p) => cleanText(p.textContent)).filter(Boolean);
      let matchedFlight = "";
      let matchedDepRaw = "";
      for (const pText of originParagraphs) {
        if (!matchedFlight && /^[A-Z]{2}\s*\d{1,4}[A-Z]?$/i.test(pText)) {
          matchedFlight = normalizeFlightCode(pText);
        } else if (!matchedDepRaw) {
          const probe = parseStrictDateAndTime(pText);
          if (probe.departureDate && probe.departureTime) {
            matchedDepRaw = pText;
          } else if (probe.departureDate || probe.departureTime) {
            matchedDepRaw = pText;
          }
        }
      }
      if (!matchedFlight) {
        const fnMatch = originColText.match(/\b([A-Z]{2}\s?\d{1,4}[A-Z]?)\b/);
        if (fnMatch) matchedFlight = normalizeFlightCode(fnMatch[1]);
      }
      if (!matchedDepRaw) {
        const wholeProbe = parseStrictDateAndTime(originColText);
        if (wholeProbe.departureDate || wholeProbe.departureTime) {
          matchedDepRaw = originColText;
        }
      }
      if (matchedFlight || matchedDepRaw) {
        if (!flightNumber && matchedFlight) flightNumber = matchedFlight;
        if (!flightDepartureRaw && matchedDepRaw) flightDepartureRaw = matchedDepRaw;
        if (flightNumber && flightDepartureRaw) break;
      }
    }
  }
  if (qrModal) {
    const qrText = getSpacedText(qrModal);
    if (!ticketNumber) {
      const refMatch = qrText.match(/\bRef:\s*([A-Z0-9-]{4,})\b/i);
      if (refMatch && !isPlaceholderValue(refMatch[1]) && isEstablishedTicketReceipt(refMatch[1])) {
        ticketNumber = cleanText(refMatch[1]);
      }
    }
    if (!flightNumber) {
      const qrFlightMatch = qrText.match(/•\s*([A-Z]{2}\s?\d{1,4}[A-Z]?)\b/);
      if (qrFlightMatch) {
        flightNumber = normalizeFlightCode(qrFlightMatch[1]);
      }
    }
  }
  let flightDepartureDate = null;
  let flightDepartureTime = null;
  if (flightDepartureRaw) {
    const parsedFlightDT = parseStrictDateAndTime(flightDepartureRaw);
    flightDepartureDate = parsedFlightDT.departureDate;
    flightDepartureTime = parsedFlightDT.departureTime;
  }
  const ticketStatus = ticketNumber ? "Ticketed" : "Pending";
  const missingItineraryFields = [];
  if (ticketStatus === "Ticketed") {
    if (!flightNumber) missingItineraryFields.push("flight_number");
    if (!flightDepartureDate) missingItineraryFields.push("departure_date");
    if (!flightDepartureTime) missingItineraryFields.push("departure_time");
  }
  const itineraryComplete = ticketStatus !== "Ticketed" || missingItineraryFields.length === 0;
  let independentDepartureStatus;
  if (departure.normalized_departure_status === "departed") {
    independentDepartureStatus = "Departed";
  } else if (departure.normalized_departure_status === "not_departed") {
    independentDepartureStatus = "Not departed";
  } else if (departure.normalized_departure_status === "ambiguous") {
    independentDepartureStatus = "Ambiguous";
  } else if (departure.normalized_departure_status === "unknown") {
    independentDepartureStatus = "Unknown";
  } else {
    independentDepartureStatus = "Pending";
  }
  const warnings = [];
  const needsAdditionalVerification = !passportNumber && !laborId;
  if (needsAdditionalVerification) {
    warnings.push(
      "Both Passport No and Labor ID are missing from this view; additional verification is required before matching."
    );
  } else if (!passportNumber && laborId) {
    warnings.push(
      "Passport No is not visible on this LMIS view; applicant matching relies on Labor ID until Passport No is available."
    );
  }
  if (unclassifiedReference && !laborId) {
    warnings.push(
      `Profile reference '${unclassifiedReference}' is unlabeled and was kept separate from Labor ID and Passport No.`
    );
  }
  if (departure.normalized_departure_status === "missing" && !flightTicketPanelVisible && !ticketNumber) {
    warnings.push("Departure milestone ('Departed on') was not found or has no status.");
  } else if (departure.normalized_departure_status === "unknown") {
    warnings.push(
      `Departure milestone status is '${departure.raw_departure_status || "unavailable"}'.`
    );
  } else if (departure.normalized_departure_status === "ambiguous") {
    warnings.push("Conflicting departure status or date signals were detected on the timeline.");
  }
  if (departure.date_validation_status === "invalid") {
    warnings.push("Departed milestone contains an invalid calendar date.");
  } else if (departure.date_validation_status === "time_only") {
    warnings.push("Departed milestone contains a clock time without a calendar date.");
  }
  if (departure.time_validation_status === "invalid") {
    warnings.push("Departed milestone contains an invalid clock time.");
  }
  if (ticketStatus === "Ticketed" && missingItineraryFields.length > 0) {
    warnings.push(
      "Open 'Get Ticket' on LMIS, then click Rescan to include the flight number and flight date."
    );
  }
  if (!flightTicketPanelVisible && departure.normalized_departure_status !== "departed" && !ticketNumber) {
    warnings.push(
      "Flight Ticket section is not open in this tab; click 'Flight Ticket' on LMIS if booked."
    );
  }
  return {
    isApplicantDetailPage: true,
    confidence: fullName ? "high" : "low",
    confidenceReasons: [
      `Detected Process Timeline (${foundTimelineMarkers.length} milestones) and detail sections (${foundContextMarkers.slice(0, 3).join(", ")}).`
    ],
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    departure_status: independentDepartureStatus,
    status: independentDepartureStatus,
    applicant: {
      applicant_name: emptyNull(fullName),
      passport_number: emptyNull(passportNumber),
      labor_id: emptyNull(laborId),
      unclassified_reference: emptyNull(unclassifiedReference),
      job_position: emptyNull(jobPosition),
      destination_country: emptyNull(destinationCountry)
    },
    departure,
    ticket: {
      ticket_number: emptyNull(ticketNumber),
      booking_reference: emptyNull(bookingReference),
      pnr: emptyNull(pnr),
      ticket_status: ticketStatus,
      airline: emptyNull(airline),
      flight_number: emptyNull(flightNumber),
      flight_departure_date: flightDepartureDate,
      flight_departure_time: flightDepartureTime,
      flight_departure_raw: emptyNull(flightDepartureRaw),
      flight_ticket_panel_visible: flightTicketPanelVisible,
      ticket_itinerary_modal_open: ticketItineraryModalOpen,
      missing_itinerary_fields: missingItineraryFields,
      itinerary_complete: itineraryComplete
    },
    needsAdditionalVerification,
    warnings
  };
}
function buildSeparatedDepartureTicketRecords(params) {
  const { scan } = params;
  if (!scan.isApplicantDetailPage) {
    return null;
  }
  const baseIds = {
    ...scan.applicant.passport_number ? { passport_no: scan.applicant.passport_number } : {},
    ...scan.applicant.applicant_name ? { labor_name: scan.applicant.applicant_name } : {},
    ...scan.applicant.labor_id ? { labor_id: scan.applicant.labor_id } : {}
  };
  let departureRecord = null;
  if (scan.departure.normalized_departure_status === "departed") {
    departureRecord = {
      ...baseIds,
      status: "Departed",
      ...scan.departure.departure_date && scan.departure.date_validation_status === "valid" ? { date: scan.departure.departure_date } : {},
      ...scan.departure.departure_time && scan.departure.time_validation_status === "valid" ? { time: scan.departure.departure_time } : {}
    };
  } else if (scan.departure.normalized_departure_status === "pending") {
    departureRecord = {
      ...baseIds,
      status: "Pending"
    };
  }
  const hasTicketContext = scan.ticket.flight_ticket_panel_visible || Boolean(scan.ticket.ticket_number) || scan.ticket.ticket_itinerary_modal_open;
  let ticketRecord = null;
  if (hasTicketContext) {
    if (scan.ticket.ticket_number) {
      ticketRecord = {
        ...baseIds,
        status: "Ticketed",
        ticket_status: "Ticketed",
        ticket_number: scan.ticket.ticket_number,
        ...scan.ticket.airline ? { airline: scan.ticket.airline } : {},
        ...scan.ticket.flight_number ? { flight_number: scan.ticket.flight_number } : {},
        ...scan.ticket.flight_departure_date ? { departure_date: scan.ticket.flight_departure_date } : {},
        ...scan.ticket.flight_departure_time ? { departure_time: scan.ticket.flight_departure_time } : {}
      };
    } else {
      ticketRecord = {
        ...baseIds,
        status: "Pending",
        ticket_status: "Pending"
      };
    }
  }
  const ticketComplete = !ticketRecord || scan.ticket.itinerary_complete;
  const missingTicketFields = [...scan.ticket.missing_itinerary_fields];
  const allRecords = [
    ...departureRecord ? [departureRecord] : [],
    ...ticketRecord ? [ticketRecord] : []
  ];
  const submittableRecords = [
    ...departureRecord ? [departureRecord] : [],
    ...ticketRecord && ticketComplete ? [ticketRecord] : []
  ];
  return {
    departure: departureRecord,
    ticket: ticketRecord,
    ticketComplete,
    missingTicketFields,
    submittableRecords,
    allRecords
  };
}

// src/lib/statusReportScanner.ts
function scanPageForLmisReport(rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const pageUrl = doc.location?.href || "";
  const pageTitle = cleanText(doc.title);
  const KNOWN_REPORT_HEADER_TOKENS = [
    "passport",
    "status",
    "application status",
    "reason",
    "remark",
    "labor name",
    "labour name",
    "full name",
    "labor id",
    "labour id",
    "agency",
    "taken by",
    "phone",
    "date"
  ];
  const structuredRows = [];
  let detectedColumns = [];
  const queryRoot = typeof doc.querySelectorAll === "function" ? doc : doc.body || doc.documentElement;
  const tables = queryRoot && typeof queryRoot.querySelectorAll === "function" ? Array.from(queryRoot.querySelectorAll("table")) : [];
  for (const tbl of tables) {
    const headerRow = tbl.querySelector("thead tr") || tbl.querySelector("tr");
    if (!headerRow) continue;
    const headers = Array.from(headerRow.querySelectorAll("th, td")).map(
      (c) => cleanText(c.textContent)
    );
    if (headers.length < 2) continue;
    const lowerHeaders = headers.map((h) => h.toLowerCase());
    const hasPassport = lowerHeaders.some((h) => h.includes("passport"));
    const hasStatusOrReason = lowerHeaders.some(
      (h) => h.includes("status") || h.includes("reason") || h.includes("remark")
    );
    const matchesKnown = lowerHeaders.filter(
      (h) => KNOWN_REPORT_HEADER_TOKENS.some((tok) => h.includes(tok))
    ).length;
    if (!hasPassport || !hasStatusOrReason && matchesKnown < 3) {
      continue;
    }
    const bodyRows = tbl.querySelector("tbody") ? Array.from(tbl.querySelectorAll("tbody tr")) : Array.from(tbl.querySelectorAll("tr")).slice(1);
    if (bodyRows.length === 0) continue;
    detectedColumns = headers;
    for (const tr of bodyRows) {
      const cells = Array.from(tr.querySelectorAll("td, th")).map(
        (c) => cleanText(c.textContent)
      );
      if (cells.length === 0 || cells.every((c) => !c)) continue;
      const obj = {};
      headers.forEach((h, i) => {
        if (h) obj[h] = cells[i] ?? "";
      });
      structuredRows.push(obj);
    }
    break;
  }
  const bodyEl = doc.body || doc.documentElement;
  const rawInnerText = bodyEl ? String(bodyEl.innerText || bodyEl.textContent || "").trim() : "";
  const pageText = rawInnerText.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const hasReportTable = structuredRows.length > 0;
  const reportPayload = hasReportTable ? JSON.stringify(structuredRows) : pageText;
  return {
    hasReportTable,
    pageUrl,
    pageTitle,
    detectedColumns,
    structuredRows,
    pageText,
    reportPayload,
    previewSummaryText: hasReportTable ? `Found status report table (${structuredRows.length} rows).` : "Prepared page text for status report check."
  };
}

// src/lib/extensionAuth.ts
var DEFAULT_AGENCY_ORIGIN = "https://travel-agency-workflow-c9cp.vercel.app";
var APPROVED_AGENCY_ORIGINS = [
  "https://travel-agency-workflow-c9cp.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
];
var AGENCY_ORIGIN_PREF_KEY = "lmis_collector_agency_origin_v1";
var MAX_DIAGNOSTIC_EVENTS = 20;
var authDiagnosticsBuffer = [];
function getAuthDiagnostics() {
  return [...authDiagnosticsBuffer];
}
function environmentLabelForOrigin(origin) {
  const norm = normalizeAgencyOrigin(origin);
  if (norm === DEFAULT_AGENCY_ORIGIN) return "Production";
  if (norm.includes("localhost") || norm.includes("127.0.0.1")) return "Local Dev";
  return norm || "Unknown";
}
function sanitizePathForDiagnostic(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const op = parsed.searchParams.get("op");
    return op ? `${parsed.pathname}?op=${op}` : parsed.pathname;
  } catch {
    return rawUrl.split("?")[0] || rawUrl;
  }
}
function sanitizeHostForDiagnostic(rawUrl) {
  try {
    return new URL(rawUrl).host;
  } catch {
    return "";
  }
}
function recordAuthDiagnostic(evt) {
  const entry = {
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    stage: evt.stage,
    environment: environmentLabelForOrigin(evt.origin),
    host: sanitizeHostForDiagnostic(evt.rawUrl || evt.origin),
    method: evt.method,
    path: sanitizePathForDiagnostic(evt.rawUrl),
    status: evt.status,
    contentType: evt.contentType,
    errorType: evt.errorType,
    redirectedPath: evt.redirectedPath,
    credentialsIncluded: evt.credentialsIncluded,
    csrfHeaderSent: evt.csrfHeaderSent,
    tokenRefreshAttempted: evt.tokenRefreshAttempted,
    userState: evt.userState,
    source: evt.source
  };
  authDiagnosticsBuffer.push(entry);
  if (authDiagnosticsBuffer.length > MAX_DIAGNOSTIC_EVENTS) {
    authDiagnosticsBuffer.shift();
  }
}
function getChromeApi() {
  return globalThis.chrome;
}
function normalizeAgencyOrigin(input) {
  const raw = String(input || "").trim();
  if (!raw) return DEFAULT_AGENCY_ORIGIN;
  try {
    const parsed = new URL(raw);
    const origin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
    return origin;
  } catch {
    return "";
  }
}
function isApprovedAgencyOrigin(origin) {
  const norm = normalizeAgencyOrigin(origin);
  return Boolean(norm && APPROVED_AGENCY_ORIGINS.includes(norm));
}
async function readLocalPref(key) {
  const chrome = getChromeApi();
  if (chrome?.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (res) => {
        const v = res?.[key];
        resolve(typeof v === "string" ? v : null);
      });
    });
  }
  return null;
}
async function writeLocalPref(key, val) {
  const chrome = getChromeApi();
  if (chrome?.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: val }, () => resolve());
    });
  }
}
async function getConfiguredAgencyOrigin() {
  const saved = await readLocalPref(AGENCY_ORIGIN_PREF_KEY);
  if (saved && isApprovedAgencyOrigin(saved)) {
    return normalizeAgencyOrigin(saved);
  }
  return DEFAULT_AGENCY_ORIGIN;
}
async function setConfiguredAgencyOrigin(originInput) {
  const norm = normalizeAgencyOrigin(originInput);
  if (!isApprovedAgencyOrigin(norm)) {
    throw new Error("Only approved Travel Agency System HTTPS/localhost origins are permitted.");
  }
  await writeLocalPref(AGENCY_ORIGIN_PREF_KEY, norm);
  return norm;
}
async function findOpenApprovedOrigins() {
  const chrome = getChromeApi();
  if (!chrome?.tabs?.query) return [];
  const found = [];
  for (const origin of APPROVED_AGENCY_ORIGINS) {
    try {
      const tabs = await chrome.tabs.query({ url: [`${origin}/*`] });
      if (Array.isArray(tabs) && tabs.length > 0) {
        found.push(origin);
      }
    } catch {
    }
  }
  return found;
}
async function fetchJsonWithSession(url, init = {}) {
  try {
    const res = await fetch(url, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...init.headers || {}
      }
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw_error: text.slice(0, 160) };
    }
    let redirectedPath = null;
    if (res.redirected && res.url) {
      redirectedPath = sanitizePathForDiagnostic(res.url);
    }
    return {
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get("content-type"),
      redirectedPath,
      data: parsed
    };
  } catch {
    return {
      ok: false,
      status: 0,
      contentType: null,
      redirectedPath: null,
      data: null
    };
  }
}
function unwrapCurrentUser(data) {
  if (!data || typeof data !== "object") return null;
  const payload = data.message && typeof data.message === "object" && !Array.isArray(data.message) ? data.message : data;
  const user = String(payload.user || payload.email || "").trim();
  if (!user || user === "Guest") {
    return null;
  }
  return {
    email: user,
    fullName: String(payload.full_name || payload.fullName || user).trim(),
    roles: Array.isArray(payload.roles) ? payload.roles.map((r) => String(r)).filter(Boolean) : []
  };
}
async function fetchSessionCsrfToken(agencyOrigin2, tokenRefreshAttempted = false) {
  const getUrl = `${agencyOrigin2}/api/method/agency_tracking.api.auth.read?op=get_csrf_token`;
  const res = await fetchJsonWithSession(getUrl, { method: "GET" });
  const msg = res.data?.message;
  const token = res.ok && res.data ? String(
    (typeof msg === "string" ? msg : null) || (msg && typeof msg === "object" ? msg.csrf_token || "" : "") || res.data.csrf_token || ""
  ).trim() : "";
  const isProxyRedirect = res.status === 404 || Boolean(res.redirectedPath?.startsWith("/v1/"));
  const errorType = res.ok ? null : res.redirectedPath?.startsWith("/v1/") ? "ProxyV1Redirect404" : res.status === 404 ? "EndpointNotFound" : res.data?.exc_type || (res.status === 0 ? "NetworkError" : `HTTP_${res.status}`);
  recordAuthDiagnostic({
    stage: "csrf_fetch",
    origin: agencyOrigin2,
    rawUrl: getUrl,
    method: "GET",
    status: res.status,
    contentType: res.contentType,
    errorType,
    redirectedPath: res.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: false,
    tokenRefreshAttempted,
    userState: "unknown",
    source: res.status === 0 ? "network" : isProxyRedirect ? "proxy" : "backend"
  });
  return token || void 0;
}
function isCsrfFailure(status, data) {
  if (status !== 400) return false;
  const serverMsg = extractFriendlyMessage(data).toLowerCase();
  return data?.exc_type === "CSRFTokenError" || serverMsg.includes("invalid request");
}
function classifyFailure(status, data, context = {}) {
  const serverMsg = extractFriendlyMessage(data);
  if (status === 403) {
    return {
      state: "unauthorized",
      session: null,
      message: "Your account does not have permission to use this feature."
    };
  }
  if (status === 401) {
    return {
      state: "sign_in_required",
      session: null,
      message: context.isLoginAttempt ? "The email or password is incorrect." : "Your sign-in session has expired. Please sign in again."
    };
  }
  if (isCsrfFailure(status, data)) {
    return {
      state: "invalid_request",
      session: null,
      message: "We could not verify your session. Please sign in again."
    };
  }
  if (status === 400 || status === 417 || status === 422) {
    return {
      state: "invalid_request",
      session: null,
      message: serverMsg || "We could not complete sign-in. Please try again or contact your administrator."
    };
  }
  if (status === 404 || status >= 500) {
    return {
      state: "service_unavailable",
      session: null,
      message: "The agency service is temporarily unavailable."
    };
  }
  if (status === 0) {
    return {
      state: "service_unavailable",
      session: null,
      message: "Unable to connect to your agency account. Check your connection and try again."
    };
  }
  return {
    state: "invalid_request",
    session: null,
    message: "We could not complete sign-in. Please try again or contact your administrator."
  };
}
function extractFriendlyMessage(data) {
  if (!data) return "";
  if (typeof data._server_messages === "string") {
    try {
      const arr = JSON.parse(data._server_messages);
      if (Array.isArray(arr) && arr.length > 0) {
        const first = typeof arr[0] === "string" ? JSON.parse(arr[0]) : arr[0];
        if (first?.message) return String(first.message).replace(/<[^>]*>/g, " ").trim();
      }
    } catch {
    }
  }
  const candidate = data.message || data.detail || data.exception || "";
  return typeof candidate === "string" ? candidate.replace(/<[^>]*>/g, " ").trim() : "";
}
async function probeOriginSession(origin, stage = "session_check") {
  const getUrl = `${origin}/api/method/agency_tracking.api.auth.read?op=get_current_user`;
  const res = await fetchJsonWithSession(getUrl, { method: "GET" });
  const wasRedirectedToV1 = Boolean(res.redirectedPath?.startsWith("/v1/"));
  if (res.ok && !wasRedirectedToV1) {
    const identity = unwrapCurrentUser(res.data);
    recordAuthDiagnostic({
      stage,
      origin,
      rawUrl: getUrl,
      method: "GET",
      status: res.status,
      contentType: res.contentType,
      errorType: null,
      redirectedPath: res.redirectedPath,
      credentialsIncluded: true,
      csrfHeaderSent: false,
      tokenRefreshAttempted: false,
      userState: identity ? "authenticated" : "guest",
      source: "backend"
    });
    if (identity) {
      const csrfToken = await fetchSessionCsrfToken(origin, false);
      await writeLocalPref(AGENCY_ORIGIN_PREF_KEY, origin);
      return {
        state: "authenticated",
        session: {
          agencyOrigin: origin,
          user: identity,
          csrfToken
        },
        reusedExistingSession: true,
        message: `Signed in as ${identity.fullName || identity.email}.`
      };
    }
    return {
      state: "sign_in_required",
      session: null,
      message: "Sign in with your Travel Agency staff email and password."
    };
  }
  const isProxyFailure = res.status === 404 || wasRedirectedToV1;
  const errorType = wasRedirectedToV1 ? "ProxyV1Redirect404" : res.status === 404 ? "EndpointNotFound" : isCsrfFailure(res.status, res.data) ? "CSRFTokenError" : res.data?.exc_type || (res.status === 0 ? "NetworkError" : `HTTP_${res.status}`);
  recordAuthDiagnostic({
    stage,
    origin,
    rawUrl: getUrl,
    method: "GET",
    status: res.status,
    contentType: res.contentType,
    errorType,
    redirectedPath: res.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: false,
    tokenRefreshAttempted: false,
    userState: "unknown",
    source: res.status === 0 ? "network" : isProxyFailure ? "proxy" : "backend"
  });
  if (wasRedirectedToV1 || res.status === 404) {
    return {
      state: "service_unavailable",
      session: null,
      message: "The agency service is temporarily unavailable."
    };
  }
  return classifyFailure(res.status, res.data);
}
async function detectExistingSession(originOverride) {
  if (originOverride) {
    const target = normalizeAgencyOrigin(originOverride);
    if (!isApprovedAgencyOrigin(target)) {
      return {
        state: "invalid_request",
        session: null,
        message: "Selected Travel Agency System URL is not an approved origin."
      };
    }
    return probeOriginSession(target, "session_check");
  }
  const configured = await getConfiguredAgencyOrigin();
  const primaryResult = await probeOriginSession(configured, "session_check");
  if (primaryResult.state === "authenticated") {
    return primaryResult;
  }
  const openOrigins = await findOpenApprovedOrigins();
  for (const openOrigin of openOrigins) {
    if (openOrigin === configured) continue;
    const tabResult = await probeOriginSession(openOrigin, "session_check");
    if (tabResult.state === "authenticated") {
      return tabResult;
    }
  }
  return primaryResult;
}
async function signInExtensionWithCredentials(params) {
  const origin = normalizeAgencyOrigin(params.agencyOrigin);
  if (!isApprovedAgencyOrigin(origin)) {
    return {
      state: "service_unavailable",
      session: null,
      message: "Selected Travel Agency System URL is not an approved origin."
    };
  }
  const usr = params.email.trim();
  const pwd = params.password;
  if (!usr || !pwd) {
    return {
      state: "sign_in_required",
      session: null,
      message: "Enter both your staff email address and password."
    };
  }
  const loginUrl = `${origin}/api/method/login`;
  const doLogin = () => fetchJsonWithSession(loginUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usr, pwd })
  });
  let loginRes = await doLogin();
  if (!loginRes.ok && loginRes.status === 417) {
    const bodyMsg = extractFriendlyMessage(loginRes.data);
    if (bodyMsg.includes("Document has been modified") || loginRes.data?.exc_type === "TimestampMismatchError") {
      await new Promise((r) => setTimeout(r, 600));
      loginRes = await doLogin();
    }
  }
  recordAuthDiagnostic({
    stage: "login",
    origin,
    rawUrl: loginUrl,
    method: "POST",
    status: loginRes.status,
    contentType: loginRes.contentType,
    errorType: loginRes.ok ? null : isCsrfFailure(loginRes.status, loginRes.data) ? "CSRFTokenError" : loginRes.data?.exc_type || (loginRes.status === 0 ? "NetworkError" : `HTTP_${loginRes.status}`),
    redirectedPath: loginRes.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: false,
    tokenRefreshAttempted: false,
    userState: "unknown",
    source: loginRes.status === 0 ? "network" : "backend"
  });
  if (!loginRes.ok) {
    return classifyFailure(loginRes.status, loginRes.data, { isLoginAttempt: true });
  }
  const verified = await probeOriginSession(origin, "user_verify");
  if (verified.state === "authenticated" && verified.session) {
    const returnedEmail = verified.session.user.email.trim().toLowerCase();
    const submittedUser = usr.toLowerCase();
    if (submittedUser.includes("@") && returnedEmail.includes("@") && returnedEmail !== submittedUser) {
      return {
        state: "invalid_request",
        session: null,
        message: "We could not verify your session. Please sign in again."
      };
    }
    await setConfiguredAgencyOrigin(origin);
    return {
      ...verified,
      reusedExistingSession: false,
      message: `Signed in as ${verified.session.user.fullName || verified.session.user.email}.`
    };
  }
  return {
    state: verified.state,
    session: null,
    message: verified.state === "sign_in_required" ? "We could not verify your session. Please sign in again." : verified.message
  };
}
async function signOutExtensionSession(session) {
  if (!session || !isApprovedAgencyOrigin(session.agencyOrigin)) {
    return { ok: true, message: "Signed out." };
  }
  const csrfToken = session.csrfToken || await fetchSessionCsrfToken(session.agencyOrigin, true);
  const headers = {};
  if (csrfToken) {
    headers["X-Frappe-CSRF-Token"] = csrfToken;
  }
  const logoutUrl = `${session.agencyOrigin}/api/method/logout`;
  const res = await fetchJsonWithSession(logoutUrl, {
    method: "POST",
    headers
  });
  recordAuthDiagnostic({
    stage: "logout",
    origin: session.agencyOrigin,
    rawUrl: logoutUrl,
    method: "POST",
    status: res.status,
    contentType: res.contentType,
    errorType: res.ok ? null : res.data?.exc_type || `HTTP_${res.status}`,
    redirectedPath: res.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: Boolean(csrfToken),
    tokenRefreshAttempted: false,
    userState: res.ok ? "guest" : "unknown",
    source: res.status === 0 ? "network" : "backend"
  });
  return { ok: true, message: "Signed out (shared browser session ended)." };
}
async function ensureSessionCsrfToken(session, forceRefresh = false) {
  if (!forceRefresh && session.csrfToken) return session.csrfToken;
  const fresh = await fetchSessionCsrfToken(session.agencyOrigin, forceRefresh);
  if (fresh) {
    session.csrfToken = fresh;
  } else if (forceRefresh) {
    session.csrfToken = void 0;
  }
  return fresh;
}
function extractBackendErrorMessage(data, fallback = "Request failed.") {
  return extractFriendlyMessage(data) || fallback;
}

// src/lib/agencyClient.ts
function generateBatchId() {
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2, 12);
  return `lmis-${Date.now()}-${rand}`;
}
function buildUnifiedContractsPackage(params) {
  return {
    source: "ethiopian_lmis_contracts",
    source_mode: "contracts_table",
    format_version: 1,
    batch_id: generateBatchId(),
    extracted_at: (/* @__PURE__ */ new Date()).toISOString(),
    source_host: params.sourceHost,
    source_url: params.sourceUrl,
    mapping_mode: params.mappingMode,
    confirmed_contracts_table: true,
    source_evidence: {
      issued_milestone_state: "completed",
      reasons: ["Extracted from verified Ethiopian LMIS Contracts table."]
    },
    records: params.records.map((r) => ({
      labor_name: String(r.labor_name || "").trim(),
      labor_id: String(r.labor_id || "").trim(),
      job_position: String(r.job_position || "").trim(),
      passport_number: String(r.passport_no || "").trim()
    }))
  };
}
async function postAgencyRpc(session, methodPath, op, body, isCsrfRetry = false) {
  if (!isApprovedAgencyOrigin(session.agencyOrigin)) {
    return {
      ok: false,
      statusCode: 0,
      message: "Unapproved Travel Agency System origin."
    };
  }
  try {
    const hadCachedToken = Boolean(session.csrfToken);
    const csrfToken = await ensureSessionCsrfToken(session, isCsrfRetry);
    const requestUrl = `${session.agencyOrigin}/api/method/${methodPath}?op=${encodeURIComponent(op)}`;
    const res = await fetch(requestUrl, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...csrfToken ? { "X-Frappe-CSRF-Token": csrfToken } : {}
      },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    const rawMsg = extractBackendErrorMessage(parsed, "");
    const isCsrfError = res.status === 400 && (parsed?.exc_type === "CSRFTokenError" || rawMsg.toLowerCase().includes("invalid request"));
    recordAuthDiagnostic({
      stage: methodPath.endsWith(".read") ? "session_check" : "protected_write",
      origin: session.agencyOrigin,
      rawUrl: requestUrl,
      method: "POST",
      status: res.status,
      contentType: res.headers.get("content-type"),
      errorType: res.ok ? null : isCsrfError ? "CSRFTokenError" : parsed?.exc_type || `HTTP_${res.status}`,
      redirectedPath: res.redirected && res.url ? res.url : null,
      credentialsIncluded: true,
      csrfHeaderSent: Boolean(csrfToken),
      tokenRefreshAttempted: isCsrfRetry,
      userState: res.status === 401 ? "guest" : "authenticated",
      source: res.redirected ? "proxy" : "backend"
    });
    if (isCsrfError && !isCsrfRetry) {
      const previousToken = csrfToken;
      session.csrfToken = void 0;
      const freshToken = await ensureSessionCsrfToken(session, true);
      if (freshToken && (!hadCachedToken || freshToken !== previousToken)) {
        return postAgencyRpc(session, methodPath, op, body, true);
      }
      return {
        ok: false,
        statusCode: 400,
        message: "We could not verify your session. Please sign in again."
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.status,
        message: res.status === 400 && isCsrfError ? "We could not verify your session. Please sign in again." : res.status === 401 ? "Your sign-in session has expired. Please sign in again." : res.status === 403 ? "Your account does not have permission to use this feature." : rawMsg || (res.status >= 500 ? "The agency service is temporarily unavailable." : "We could not complete the request. Please try again.")
      };
    }
    const payload = parsed && typeof parsed === "object" && "message" in parsed && parsed.message !== void 0 ? parsed.message : parsed;
    const payloadObj = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const hasEmbeddedExc = Boolean(parsed?.exc || parsed?.exc_type || parsed?.exception);
    const hasPayloadFailureFlag = payloadObj !== null && (payloadObj.ok === false || payloadObj.success === false || Boolean(payloadObj.error) || Array.isArray(payloadObj.errors) && payloadObj.errors.length > 0);
    if (hasEmbeddedExc || hasPayloadFailureFlag) {
      const embeddedErrMsg = typeof payloadObj?.error === "string" && payloadObj.error.trim() || (Array.isArray(payloadObj?.errors) && payloadObj.errors.length > 0 ? payloadObj.errors.map(
        (e) => typeof e === "string" ? e : e?.message || e?.reason || JSON.stringify(e)
      ).filter(Boolean).join(" \u2022 ") : "") || typeof payloadObj?.reason === "string" && payloadObj.reason.trim() || typeof payloadObj?.message === "string" && payloadObj.message.trim() || extractBackendErrorMessage(parsed, "") || "The backend rejected this update.";
      return {
        ok: false,
        statusCode: res.status,
        data: payload,
        message: embeddedErrMsg
      };
    }
    return {
      ok: true,
      statusCode: res.status,
      data: payload,
      message: "OK"
    };
  } catch {
    recordAuthDiagnostic({
      stage: methodPath.endsWith(".read") ? "session_check" : "protected_write",
      origin: session.agencyOrigin,
      rawUrl: `${session.agencyOrigin}/api/method/${methodPath}?op=${encodeURIComponent(op)}`,
      method: "POST",
      status: 0,
      contentType: null,
      errorType: "NetworkError",
      redirectedPath: null,
      credentialsIncluded: true,
      csrfHeaderSent: Boolean(session.csrfToken),
      tokenRefreshAttempted: isCsrfRetry,
      userState: "unknown",
      source: "network"
    });
    return {
      ok: false,
      statusCode: 0,
      message: "Unable to connect to your agency account. Check your connection and try again."
    };
  }
}
async function postClearanceWrite(session, op, body) {
  return postAgencyRpc(session, "agency_tracking.api.clearance.write", op, body);
}
async function submitLmisContractsImport(params) {
  if (params.pkg.source_mode !== "contracts_table" || !params.pkg.confirmed_contracts_table) {
    return {
      ok: false,
      statusCode: 400,
      message: "Only confirmed LMIS Contracts tables can use Contracts Import (Issued)."
    };
  }
  if (params.pkg.records.length === 0) {
    return { ok: false, statusCode: 400, message: "No contract records to import." };
  }
  if (params.pkg.records.length > 1e3) {
    return { ok: false, statusCode: 400, message: "Maximum 1000 records per call." };
  }
  return postClearanceWrite(params.session, "import_lmis_contracts", {
    source: "ethiopian_lmis_contracts",
    format_version: 1,
    batch_id: params.pkg.batch_id,
    extracted_at: params.pkg.extracted_at,
    records: params.pkg.records.map((r) => ({
      labor_name: r.labor_name,
      labor_id: r.labor_id,
      job_position: r.job_position,
      passport_number: r.passport_number
    })),
    ...params.dryRun ? { dry_run: 1 } : {}
  });
}
function normalizeLmisReportPayload(report) {
  if (typeof report !== "string") {
    return report;
  }
  const trimmed = report.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed) || parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
    }
  }
  return trimmed;
}
function buildStructuredDetailReportPayload(params) {
  const { detailScan, fallbackText } = params;
  const fallback = String(fallbackText || "").trim();
  if (!detailScan?.isApplicantDetailPage) {
    return fallback;
  }
  const passportNo = String(detailScan.applicant?.passportNumber || "").trim();
  const laborId = String(detailScan.applicant?.laborId || "").trim();
  const laborName = String(detailScan.applicant?.fullName || "").trim();
  const issuedDate = String(detailScan.issuedDate || "").trim();
  if (!passportNo && !laborId && (detailScan.needsAdditionalVerification || !laborName)) {
    return fallback;
  }
  const row = {};
  if (passportNo) row.passport_no = passportNo;
  if (laborName) row.labor_name = laborName;
  if (laborId) row.labor_id = laborId;
  if (detailScan.issuedMilestoneState === "completed") {
    row.status = "Issued";
    if (issuedDate) row.date = issuedDate;
  } else {
    row.status = "Pending";
  }
  return JSON.stringify([row], null, 2);
}
function normalizeIdToken(value) {
  return String(value ?? "").trim().replace(/[\s-]+/g, "").toUpperCase();
}
function normalizePersonName(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}
function extractLookupRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const obj = payload;
  for (const key of ["rows", "applicants", "data", "items", "message"]) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return [];
}
function getCandidateDisplayName(item) {
  return String(item.full_name || "").trim() || [item.first_name, item.middle_name, item.last_name].map((part) => String(part || "").trim()).filter(Boolean).join(" ");
}
function pickUniqueCandidate(candidates, predicate) {
  const distinct = /* @__PURE__ */ new Map();
  for (const item of candidates) {
    if (!item || typeof item !== "object" || !predicate(item)) continue;
    const rawPassport = String(item.passport_number || "").trim();
    const normPassport = normalizeIdToken(rawPassport);
    if (!normPassport) continue;
    if (!distinct.has(normPassport)) {
      distinct.set(normPassport, {
        passportNo: rawPassport,
        displayName: getCandidateDisplayName(item)
      });
    }
  }
  if (distinct.size === 1) {
    const only = Array.from(distinct.values())[0];
    return { status: "matched", passportNo: only.passportNo, displayName: only.displayName };
  }
  if (distinct.size > 1) {
    return { status: "ambiguous" };
  }
  return { status: "none" };
}
function pickUniquePassport(candidates, predicate) {
  const res = pickUniqueCandidate(candidates, predicate);
  if (res.status === "matched") {
    return { status: "matched", passportNo: res.passportNo };
  }
  return res;
}
function namesShareAnyToken(nameA, nameB) {
  const tokensA = normalizePersonName(nameA).split(" ").filter((t) => t.length >= 2);
  const tokensB = new Set(
    normalizePersonName(nameB).split(" ").filter((t) => t.length >= 2)
  );
  if (tokensA.length === 0 || tokensB.size === 0) return true;
  return tokensA.some((t) => tokensB.has(t));
}
async function resolveMissingPassportsInReportRows(session, rows) {
  const needsResolution = rows.some(
    (item) => Boolean(item) && typeof item === "object" && !Array.isArray(item) && !String(item.passport_no ?? item.passport_number ?? "").trim() && (Boolean(String(item.labor_id ?? "").trim()) || Boolean(String(item.labor_name ?? item.full_name ?? item.name ?? "").trim()))
  );
  if (!needsResolution) {
    return { ok: true, rows };
  }
  const resolvedRows = [];
  for (const item of rows) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      resolvedRows.push(item);
      continue;
    }
    const row = item;
    const existingPassport = String(row.passport_no ?? row.passport_number ?? "").trim();
    if (existingPassport) {
      resolvedRows.push(row);
      continue;
    }
    const laborId = String(row.labor_id || "").trim();
    const normLaborId = normalizeIdToken(laborId);
    const laborName = String(row.labor_name || row.full_name || row.name || "").trim();
    const normLaborName = normalizePersonName(laborName);
    let matchedPassport = "";
    if (normLaborId) {
      const checksByIdRes = await postAgencyRpc(
        session,
        "agency_tracking.api.clearance.read",
        "list_lmis_checks",
        {
          check_status: "all",
          issued: "all",
          search: laborId,
          include_departed: 1,
          start: 0,
          length: 50
        }
      );
      if (checksByIdRes.statusCode === 401) {
        return { ok: false, statusCode: 401, message: checksByIdRes.message };
      }
      if (checksByIdRes.ok) {
        const pick = pickUniqueCandidate(
          extractLookupRows(checksByIdRes.data),
          (c) => normalizeIdToken(c.labor_id) === normLaborId
        );
        if (pick.status === "ambiguous") {
          return {
            ok: false,
            statusCode: 409,
            message: `Multiple applicants matched Labor ID "${laborId}". Enable Show Passport No on the LMIS page to identify the right applicant.`
          };
        }
        if (pick.status === "matched") {
          if (normLaborName && pick.displayName && !namesShareAnyToken(laborName, pick.displayName)) {
            return {
              ok: false,
              statusCode: 409,
              message: `Labor ID "${laborId}" is assigned to "${pick.displayName}" in the Travel Agency System, not "${laborName}". Enable Show Passport No on LMIS or correct the Labor ID.`
            };
          }
          matchedPassport = pick.passportNo;
        }
      }
    }
    if (!matchedPassport && normLaborName) {
      const searchQueueByName = async (query) => {
        const res = await postAgencyRpc(
          session,
          "agency_tracking.api.clearance.read",
          "list_lmis_checks",
          {
            check_status: "all",
            issued: "all",
            search: query,
            include_departed: 1,
            start: 0,
            length: 100
          }
        );
        if (res.statusCode === 401) {
          return { authError: res.message, rows: [], ok: false };
        }
        return { authError: "", rows: res.ok ? extractLookupRows(res.data) : [], ok: res.ok };
      };
      const firstSearch = await searchQueueByName(laborName);
      if (firstSearch.authError) {
        return { ok: false, statusCode: 401, message: firstSearch.authError };
      }
      let pick = pickUniquePassport(
        firstSearch.rows,
        (c) => normalizePersonName(getCandidateDisplayName(c)) === normLaborName
      );
      if (pick.status === "none" && firstSearch.ok && laborName.includes(" ")) {
        const firstToken = laborName.split(/\s+/)[0];
        if (firstToken && firstToken.length >= 2) {
          const broader = await searchQueueByName(firstToken);
          if (broader.authError) {
            return { ok: false, statusCode: 401, message: broader.authError };
          }
          pick = pickUniquePassport(
            broader.rows,
            (c) => normalizePersonName(getCandidateDisplayName(c)) === normLaborName
          );
        }
      }
      if (pick.status === "ambiguous") {
        return {
          ok: false,
          statusCode: 409,
          message: `Multiple applicants share the name "${laborName}". Enable Show Passport No on the LMIS page to identify the right applicant.`
        };
      }
      if (pick.status === "matched") {
        matchedPassport = pick.passportNo;
      }
    }
    if (!matchedPassport && (normLaborId || normLaborName)) {
      const filters = normLaborId ? JSON.stringify([["labor_id", "=", laborId]]) : JSON.stringify([["full_name", "like", `%${laborName.split(/\s+/)[0]}%`]]);
      const applicantsRes = await postAgencyRpc(
        session,
        "agency_tracking.api.applicant.read",
        "list_applicants",
        {
          filters,
          limit_page_length: 50
        }
      );
      if (applicantsRes.ok) {
        const appRows = extractLookupRows(applicantsRes.data);
        if (normLaborId) {
          const byId = pickUniqueCandidate(
            appRows,
            (c) => normalizeIdToken(c.labor_id) === normLaborId
          );
          if (byId.status === "ambiguous") {
            return {
              ok: false,
              statusCode: 409,
              message: `Multiple applicants matched Labor ID "${laborId}". Enable Show Passport No on the LMIS page to identify the right applicant.`
            };
          }
          if (byId.status === "matched") {
            if (normLaborName && byId.displayName && !namesShareAnyToken(laborName, byId.displayName)) {
              return {
                ok: false,
                statusCode: 409,
                message: `Labor ID "${laborId}" is assigned to "${byId.displayName}" in the Travel Agency System, not "${laborName}". Enable Show Passport No on LMIS or correct the Labor ID.`
              };
            }
            matchedPassport = byId.passportNo;
          }
        }
        if (!matchedPassport && normLaborName) {
          const byName = pickUniquePassport(
            appRows,
            (c) => normalizePersonName(getCandidateDisplayName(c)) === normLaborName
          );
          if (byName.status === "ambiguous") {
            return {
              ok: false,
              statusCode: 409,
              message: `Multiple applicants share the name "${laborName}". Enable Show Passport No on the LMIS page to identify the right applicant.`
            };
          }
          if (byName.status === "matched") matchedPassport = byName.passportNo;
        }
      }
    }
    resolvedRows.push(matchedPassport ? { ...row, passport_no: matchedPassport } : row);
  }
  return { ok: true, rows: resolvedRows };
}
async function submitLmisReportImport(params) {
  let normalizedReport = normalizeLmisReportPayload(params.report);
  const isEmpty = typeof normalizedReport === "string" ? normalizedReport.length === 0 : Array.isArray(normalizedReport) ? normalizedReport.length === 0 : Object.keys(normalizedReport || {}).length === 0;
  if (isEmpty) {
    return { ok: false, statusCode: 400, message: "No LMIS report content to submit." };
  }
  if (Array.isArray(normalizedReport)) {
    const resolved = await resolveMissingPassportsInReportRows(params.session, normalizedReport);
    if (!resolved.ok) {
      return resolved;
    }
    normalizedReport = resolved.rows;
  }
  return postClearanceWrite(params.session, "import_lmis_report", {
    report: normalizedReport,
    ...params.dryRun ? { dry_run: 1 } : {}
  });
}
var UPDATED_RESULT_TOKENS = /* @__PURE__ */ new Set([
  "updated",
  "changed",
  "saved",
  "recorded",
  "persisted",
  "issued",
  "ticketed",
  "departed",
  "completed",
  "success",
  "ok"
]);
var UNCHANGED_RESULT_TOKENS = /* @__PURE__ */ new Set([
  "unchanged",
  "not_departed",
  "already_changed",
  "already_recorded",
  "already_departed",
  "already_ticketed",
  "already_issued",
  "replayed"
]);
var FAILED_RESULT_TOKENS = /* @__PURE__ */ new Set([
  "not_found",
  "ambiguous",
  "conflict",
  "labor_id_conflict",
  "needs_attention",
  "needs_review",
  "invalid",
  "failed",
  "error",
  "rejected",
  "blocked",
  "skipped"
]);
function classifyRowResultToken(raw) {
  const norm = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!norm) return "unknown";
  if (UPDATED_RESULT_TOKENS.has(norm)) return "updated";
  if (UNCHANGED_RESULT_TOKENS.has(norm)) return "unchanged";
  if (FAILED_RESULT_TOKENS.has(norm)) return "failed";
  return "unknown";
}
function inferSubmittedKindForLine(submitted, lineNum) {
  if (!lineNum || lineNum < 1 || lineNum > submitted.length) return null;
  const item = submitted[lineNum - 1];
  if (!item) return null;
  return item.ticket_status || String(item.status || "") === "Ticketed" ? "ticket" : "departure";
}
function inferRowKind(row, submitted, idx) {
  const explicitType = String(row.type || row.record_type || "").trim().toLowerCase();
  if (explicitType === "ticket" || explicitType === "flight_ticket") return "ticket";
  if (explicitType === "departure") return "departure";
  if (row.ticket_status !== void 0 && row.ticket_status !== null && String(row.ticket_status).trim() !== "") {
    return "ticket";
  }
  if (row.ticket_number !== void 0 && row.ticket_number !== null && String(row.ticket_number).trim() !== "") {
    return "ticket";
  }
  if (String(row.status || "").trim().toLowerCase() === "ticketed") {
    return "ticket";
  }
  const byLine = inferSubmittedKindForLine(submitted, Number(row.line || idx + 1));
  if (byLine) return byLine;
  return "unknown";
}
function combineGroupOutcomes(outcomes) {
  if (outcomes.length === 0) return { outcome: "none" };
  const failed = outcomes.find((o) => o.outcome === "failed");
  if (failed) {
    return { outcome: "failed", reason: failed.reason };
  }
  if (outcomes.some((o) => o.outcome === "updated")) {
    return { outcome: "updated" };
  }
  return { outcome: "unchanged" };
}
function evaluateDepartureImportResponse(data, submittedRecords = []) {
  const wantDeparture = submittedRecords.some(
    (r) => !r.ticket_status && String(r.status || "") !== "Ticketed"
  );
  const wantTicket = submittedRecords.some(
    (r) => Boolean(r.ticket_status) || String(r.status || "") === "Ticketed"
  );
  if (!data || typeof data !== "object") {
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: false,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: "Backend returned an empty response and did not confirm saving changes.",
      successSummaryText: ""
    };
  }
  if (data.dry_run === true || data.dry_run === 1) {
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: true,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: "Backend returned a preview (dry run) without saving changes to the database.",
      successSummaryText: ""
    };
  }
  if (data.ok === false || data.success === false || Boolean(data.error) || Array.isArray(data.errors) && data.errors.length > 0) {
    const errText = typeof data.error === "string" && data.error.trim() || (Array.isArray(data.errors) && data.errors.length > 0 ? data.errors.map((e) => typeof e === "string" ? e : JSON.stringify(e)).join(" \u2022 ") : "") || String(data.message || data.reason || "").trim() || "Backend rejected the Departure/Ticket update.";
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: false,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      departureReason: wantDeparture ? errText : void 0,
      ticketReason: wantTicket ? errText : void 0,
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: errText,
      successSummaryText: ""
    };
  }
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const summary = data.summary && typeof data.summary === "object" ? data.summary : void 0;
  if (rows.length > 0) {
    const depItems = [];
    const tktItems = [];
    const genericItems = [];
    const failureReasons = [];
    const persistedDescriptions = [];
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;
    rows.forEach((row, idx) => {
      const cls = classifyRowResultToken(row.result || row.outcome || row.status);
      const rowReason = String(row.reason || row.error || row.message || "").trim();
      let mapped;
      if (cls === "updated") {
        mapped = "updated";
        updatedCount++;
      } else if (cls === "unchanged") {
        mapped = "unchanged";
        unchangedCount++;
      } else if (cls === "failed") {
        mapped = "failed";
        failedCount++;
      } else {
        mapped = "failed";
        failedCount++;
      }
      if (mapped === "failed") {
        const prefix = row.result ? `${row.result}: ` : "";
        failureReasons.push(
          rowReason ? `${prefix}${rowReason}` : `${row.result || "unconfirmed"} on line ${row.line || idx + 1}`
        );
      } else {
        const labelParts = [
          row.departure_status ? `Departure: ${row.departure_status}` : "",
          row.ticket_status ? `Ticket: ${row.ticket_status}${row.ticket_number ? ` (${row.ticket_number}${row.flight_number ? ` \u2022 ${row.flight_number}` : ""})` : ""}` : ""
        ].filter(Boolean);
        if (labelParts.length > 0) {
          persistedDescriptions.push(labelParts.join(" \u2022 "));
        }
      }
      const kind = inferRowKind(row, submittedRecords, idx);
      const entry = { outcome: mapped, reason: rowReason || row.result || void 0 };
      if (kind === "departure") depItems.push(entry);
      else if (kind === "ticket") tktItems.push(entry);
      else genericItems.push(entry);
    });
    const depRes = depItems.length > 0 ? combineGroupOutcomes(depItems) : wantDeparture && genericItems.length > 0 ? combineGroupOutcomes(genericItems) : wantDeparture ? { outcome: "none" } : { outcome: "none" };
    const tktRes = tktItems.length > 0 ? combineGroupOutcomes(tktItems) : wantTicket && genericItems.length > 0 ? combineGroupOutcomes(genericItems) : wantTicket ? { outcome: "none" } : { outcome: "none" };
    const successCount = updatedCount + unchangedCount;
    const persisted = successCount > 0;
    const allSucceeded = persisted && failedCount === 0;
    const partialFailure = persisted && failedCount > 0;
    const serverMsg2 = String(data.message || data.reason || "").trim();
    return {
      persisted,
      allSucceeded,
      partialFailure,
      isDryRun: false,
      departureOutcome: depRes.outcome,
      departureReason: depRes.reason,
      ticketOutcome: tktRes.outcome,
      ticketReason: tktRes.reason,
      updatedCount,
      unchangedCount,
      failedCount,
      errorMessage: failedCount > 0 ? failureReasons.join(" \u2022 ") || serverMsg2 || "One or more records were not saved by backend." : void 0,
      successSummaryText: serverMsg2 || persistedDescriptions.join(" \u2022 ") || `${updatedCount} updated${unchangedCount > 0 ? `, ${unchangedCount} already up to date` : ""}`
    };
  }
  if (summary) {
    const updatedCount = Number(
      summary.updated ?? summary.changed ?? summary.saved ?? summary.recorded ?? summary.persisted ?? 0
    );
    const unchangedCount = Number(
      summary.unchanged ?? summary.not_departed ?? summary.already_changed ?? summary.already_recorded ?? summary.already_departed ?? summary.already_ticketed ?? summary.already_issued ?? 0
    );
    const failedCount = Number(summary.not_found ?? 0) + Number(summary.ambiguous ?? 0) + Number(summary.conflict ?? 0) + Number(summary.labor_id_conflict ?? 0) + Number(summary.needs_attention ?? 0) + Number(summary.needs_review ?? 0) + Number(summary.invalid ?? 0) + Number(summary.failed ?? 0) + Number(summary.rejected ?? 0) + Number(summary.blocked ?? 0) + Number(summary.skipped ?? 0);
    const successCount = updatedCount + unchangedCount;
    const persisted = successCount > 0;
    const allSucceeded = persisted && failedCount === 0;
    const partialFailure = persisted && failedCount > 0;
    const serverMsg2 = String(data.message || data.reason || "").trim();
    const summaryFailParts = [];
    for (const k of [
      "not_found",
      "ambiguous",
      "conflict",
      "labor_id_conflict",
      "needs_attention",
      "needs_review",
      "invalid",
      "failed",
      "rejected",
      "blocked",
      "skipped"
    ]) {
      if (Number(summary[k] ?? 0) > 0) {
        summaryFailParts.push(`${summary[k]} ${k.replace(/_/g, " ")}`);
      }
    }
    return {
      persisted,
      allSucceeded,
      partialFailure,
      isDryRun: false,
      departureOutcome: wantDeparture ? allSucceeded ? updatedCount > 0 ? "updated" : "unchanged" : persisted ? "unchanged" : "failed" : "none",
      ticketOutcome: wantTicket ? allSucceeded ? updatedCount > 0 ? "updated" : "unchanged" : "failed" : "none",
      updatedCount,
      unchangedCount,
      failedCount: failedCount || (persisted ? 0 : submittedRecords.length || 1),
      errorMessage: !allSucceeded ? serverMsg2 || summaryFailParts.join(", ") || "Backend processed the request with 0 saved updates." : void 0,
      successSummaryText: serverMsg2 || `${updatedCount} updated${unchangedCount > 0 ? `, ${unchangedCount} already up to date` : ""}`
    };
  }
  const flatResultClass = classifyRowResultToken(data.result);
  const hasExplicitPersistenceSignal = flatResultClass === "updated" || flatResultClass === "unchanged" || Array.isArray(data.updated_fields) && data.updated_fields.length > 0 || data.ok === true && Boolean(
    data.placement || data.applicant || data.departure_status || data.ticket_status || data.ticket_number || data.departed_on
  );
  if (flatResultClass === "failed" || !hasExplicitPersistenceSignal) {
    const serverMsg2 = String(data.message || data.reason || "").trim();
    return {
      persisted: false,
      allSucceeded: false,
      partialFailure: false,
      isDryRun: false,
      departureOutcome: wantDeparture ? "failed" : "none",
      ticketOutcome: wantTicket ? "failed" : "none",
      updatedCount: 0,
      unchangedCount: 0,
      failedCount: submittedRecords.length || 1,
      errorMessage: serverMsg2 || "Backend returned HTTP 200 without confirming any database update.",
      successSummaryText: ""
    };
  }
  const outcomeKind = flatResultClass === "unchanged" ? "unchanged" : "updated";
  const serverMsg = String(data.message || data.reason || "").trim();
  const flatParts = [
    data.departure_status ? `Departure: ${data.departure_status}` : "",
    data.ticket_status ? `Ticket: ${data.ticket_status}${data.ticket_number ? ` (${data.ticket_number}${data.flight_number ? ` \u2022 ${data.flight_number}` : ""})` : ""}` : ""
  ].filter(Boolean);
  return {
    persisted: true,
    allSucceeded: true,
    partialFailure: false,
    isDryRun: false,
    departureOutcome: wantDeparture ? outcomeKind : "none",
    ticketOutcome: wantTicket ? outcomeKind : "none",
    updatedCount: outcomeKind === "updated" ? submittedRecords.length || 1 : 0,
    unchangedCount: outcomeKind === "unchanged" ? submittedRecords.length || 1 : 0,
    failedCount: 0,
    successSummaryText: serverMsg || flatParts.join(" \u2022 ") || "Saved to Travel Agency System."
  };
}
function isTicketReportRow(row) {
  return Boolean(
    String(row.ticket_status || "").trim() || String(row.status || "").trim().toLowerCase() === "ticketed"
  );
}
function mergeGroupOutcomeValues(a, b) {
  if (a === "failed" || b === "failed") return "failed";
  if (a === "updated" || b === "updated") return "updated";
  if (a === "unchanged" || b === "unchanged") return "unchanged";
  return "none";
}
function mergeWaveEvaluations(evaluations, wantedDeparture, wantedTicket) {
  if (evaluations.length === 1) {
    return evaluations[0];
  }
  let departureOutcome = "none";
  let ticketOutcome = "none";
  const departureReasons = [];
  const ticketReasons = [];
  const errorMessages = [];
  const successParts = [];
  let updatedCount = 0;
  let unchangedCount = 0;
  let failedCount = 0;
  let isDryRun = false;
  for (const ev of evaluations) {
    departureOutcome = mergeGroupOutcomeValues(departureOutcome, ev.departureOutcome);
    ticketOutcome = mergeGroupOutcomeValues(ticketOutcome, ev.ticketOutcome);
    if (ev.departureReason) departureReasons.push(ev.departureReason);
    if (ev.ticketReason) ticketReasons.push(ev.ticketReason);
    if (ev.errorMessage) errorMessages.push(ev.errorMessage);
    if (ev.successSummaryText) successParts.push(ev.successSummaryText);
    updatedCount += ev.updatedCount;
    unchangedCount += ev.unchangedCount;
    failedCount += ev.failedCount;
    if (ev.isDryRun) isDryRun = true;
  }
  if (wantedDeparture && departureOutcome === "none") departureOutcome = "failed";
  if (wantedTicket && ticketOutcome === "none") ticketOutcome = "failed";
  const persisted = updatedCount + unchangedCount > 0;
  const allSucceeded = persisted && failedCount === 0 && (!wantedDeparture || departureOutcome === "updated" || departureOutcome === "unchanged") && (!wantedTicket || ticketOutcome === "updated" || ticketOutcome === "unchanged");
  const partialFailure = persisted && !allSucceeded;
  return {
    persisted,
    allSucceeded,
    partialFailure,
    isDryRun,
    departureOutcome,
    ...departureReasons[0] ? { departureReason: departureReasons.join(" \u2022 ") } : {},
    ticketOutcome,
    ...ticketReasons[0] ? { ticketReason: ticketReasons.join(" \u2022 ") } : {},
    updatedCount,
    unchangedCount,
    failedCount,
    ...errorMessages.length > 0 ? { errorMessage: errorMessages.join(" \u2022 ") } : {},
    successSummaryText: successParts.join(" \u2022 ")
  };
}
async function submitLmisDepartureImport(params) {
  const inputRecords = Array.isArray(params.records) && params.records.length > 0 ? params.records : params.payload ? [params.payload] : [];
  if (inputRecords.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      message: "No complete Departure or Ticket record is ready to sync."
    };
  }
  for (const rec of inputRecords) {
    const hasAnyId = Boolean(
      String(rec.passport_no || "").trim() || String(rec.labor_id || "").trim() || String(rec.labor_name || "").trim()
    );
    if (!hasAnyId) {
      return {
        ok: false,
        statusCode: 400,
        message: "Applicant identifier (Passport No or Labor ID) is required."
      };
    }
  }
  let reportRows = inputRecords.map((r) => ({ ...r }));
  const needsLookup = reportRows.some((r) => !String(r.passport_no || "").trim());
  if (needsLookup) {
    const resolved = await resolveMissingPassportsInReportRows(params.session, reportRows);
    if (!resolved.ok) {
      return resolved;
    }
    reportRows = resolved.rows.filter(
      (item) => Boolean(item) && typeof item === "object" && !Array.isArray(item)
    );
  }
  const missingPassportAfterLookup = reportRows.some(
    (r) => !String(r.passport_no || "").trim()
  );
  if (missingPassportAfterLookup) {
    return {
      ok: false,
      statusCode: 400,
      message: "Passport No is required to match this applicant safely; enable Show Passport No on LMIS or verify Labor ID in the Travel Agency System."
    };
  }
  const ticketWave = reportRows.filter((r) => isTicketReportRow(r));
  const departureWave = reportRows.filter((r) => !isTicketReportRow(r));
  const waves = [];
  if (ticketWave.length > 0) waves.push({ kind: "ticket", rows: ticketWave });
  if (departureWave.length > 0) waves.push({ kind: "departure", rows: departureWave });
  const waveEvaluations = [];
  let lastSuccessData;
  let lastStatusCode = 200;
  for (const wave of waves) {
    const rpcRes = await postAgencyRpc(
      params.session,
      "agency_tracking.api.placement.write",
      "import_departure_report",
      {
        report: wave.rows
      }
    );
    lastStatusCode = rpcRes.statusCode;
    if (!rpcRes.ok) {
      if (rpcRes.statusCode === 401 || rpcRes.statusCode === 403 || rpcRes.statusCode === 0) {
        return rpcRes;
      }
      waveEvaluations.push({
        persisted: false,
        allSucceeded: false,
        partialFailure: false,
        isDryRun: false,
        departureOutcome: wave.kind === "departure" ? "failed" : "none",
        ...wave.kind === "departure" ? { departureReason: rpcRes.message } : {},
        ticketOutcome: wave.kind === "ticket" ? "failed" : "none",
        ...wave.kind === "ticket" ? { ticketReason: rpcRes.message } : {},
        updatedCount: 0,
        unchangedCount: 0,
        failedCount: wave.rows.length,
        errorMessage: rpcRes.message,
        successSummaryText: ""
      });
      continue;
    }
    lastSuccessData = rpcRes.data;
    const ev = evaluateDepartureImportResponse(rpcRes.data, wave.rows);
    waveEvaluations.push(ev);
  }
  const evaluation = mergeWaveEvaluations(
    waveEvaluations,
    departureWave.length > 0,
    ticketWave.length > 0
  );
  if (!evaluation.persisted) {
    return {
      ok: false,
      statusCode: lastStatusCode,
      data: lastSuccessData,
      evaluation,
      message: evaluation.errorMessage || "Backend did not save Departure or Ticket changes."
    };
  }
  return {
    ok: true,
    statusCode: lastStatusCode,
    data: lastSuccessData,
    evaluation,
    message: evaluation.partialFailure ? evaluation.errorMessage || "Partial sync failure." : evaluation.successSummaryText
  };
}

// src/popup/popup.ts
var chromeExt = globalThis.chrome;
var headerUserSub = document.getElementById("header-user-sub");
var btnSigninToggle = document.getElementById("btn-signin-toggle");
var btnLogout = document.getElementById("btn-logout");
var authPanel = document.getElementById("auth-panel");
var authBadge = document.getElementById("auth-badge");
var authUserLine = document.getElementById("auth-user-line");
var authHandoffRow = document.getElementById("auth-handoff-row");
var btnConnectSession = document.getElementById("btn-connect-session");
var authLoginForm = document.getElementById("auth-login-form");
var loginEmailInput = document.getElementById("login-email");
var loginPasswordInput = document.getElementById("login-password");
var btnLoginSubmit = document.getElementById("btn-login-submit");
var authDiagnosticsBox = document.getElementById("auth-diagnostics-box");
var authDiagnosticsPre = document.getElementById("auth-diagnostics-pre");
var btnCopyDiagnostics = document.getElementById("btn-copy-diagnostics");
var btnRetry = document.getElementById("btn-retry");
var btnNextPage = document.getElementById("btn-next-page");
var departurePreviewCard = document.getElementById("departure-preview-card");
var departureStatusPill = document.getElementById("departure-status-pill");
var ticketStatusPill = document.getElementById("ticket-status-pill");
var departureNotice = document.getElementById("departure-notice");
var departureDetailsGrid = document.getElementById("departure-details-grid");
var departureWarnings = document.getElementById("departure-warnings");
var statusCard = document.getElementById("status-card");
var statusTitle = document.getElementById("status-title");
var statusDetail = document.getElementById("status-detail");
var portalDomainLabel = document.getElementById("portal-domain-label");
var domainUnapprovedBox = document.getElementById("domain-unapproved-box");
var btnAuthorizeDomain = document.getElementById("btn-authorize-domain");
var modeSwitchBar = document.getElementById("mode-switch-bar");
var btnModeTable = document.getElementById("btn-mode-table");
var btnModeReport = document.getElementById("btn-mode-report");
var btnModeDetail = document.getElementById("btn-mode-detail");
var gridPickerSection = document.getElementById("grid-picker-section");
var gridCandidateSelect = document.getElementById("grid-candidate-select");
var columnMapperSection = document.getElementById("column-mapper-section");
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
var activeTabId = null;
var activeTabUrl = "";
var activeDomain = "";
var domainAuthorized = false;
var agencyOrigin = DEFAULT_AGENCY_ORIGIN;
var authSession = null;
var isAuthChecking = true;
var isAuthPanelOpen = false;
var lastScan = [];
var currentCandidate = null;
var lastDetailScan = null;
var lastDepartureScan = null;
var lastReportScan = null;
var activeMode = null;
var blockedFrameUrl = "";
var activeMappingMode = "auto";
var collectedRows = [];
var pendingContractsPkg = null;
var pendingReportText = "";
var hasSavedCurrentExtraction = false;
var lastSubmittedDepartureKey = "";
var isSubmittingBackend = false;
function showStatus(kind, title = "", detail = "") {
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
function syncAuthPanelVisibility(resState) {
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
function renderAuthState(res) {
  isAuthChecking = res.state === "connecting";
  authSession = res.session;
  const badgeLabels = {
    connecting: "Checking agency session\u2026",
    authenticated: "Signed in",
    sign_in_required: "Sign-in required",
    unauthorized: "Unauthorized",
    invalid_request: "Request error",
    service_unavailable: "Service unavailable"
  };
  if (res.state === "authenticated" && res.session) {
    headerUserSub.textContent = `Signed in \u2022 ${res.session.user.email}`;
    btnSigninToggle.style.display = "none";
    btnLogout.style.display = "inline-flex";
    syncAuthPanelVisibility(res.state);
  } else {
    headerUserSub.textContent = res.state === "connecting" ? "Checking agency session\u2026" : "Not signed in";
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
function getActiveReportPayload() {
  if (activeMode === "applicant_detail") {
    return buildStructuredDetailReportPayload({
      detailScan: lastDetailScan,
      fallbackText: lastReportScan?.reportPayload
    });
  }
  return lastReportScan?.reportPayload || "";
}
function isCurrentExtractionReady() {
  const contracts = activeMode === "contracts_table" && collectedRows.some((r) => Boolean(r.passport_no && r.labor_id));
  const report = (activeMode === "status_report" || activeMode === "applicant_detail") && Boolean(getActiveReportPayload().trim());
  return { contracts, report, any: contracts || report };
}
function getFetchedCountDescription() {
  if (activeMode === "contracts_table") {
    const count = collectedRows.length;
    return count === 1 ? "1 contract record fetched" : `${count} contract records fetched`;
  }
  if (activeMode === "applicant_detail") {
    const who = lastDetailScan?.applicant.fullName || lastDetailScan?.applicant.laborId || lastDetailScan?.applicant.passportNumber;
    return who ? `Applicant detail fetched (${who})` : "Applicant detail fetched";
  }
  const rowCount = lastReportScan?.hasReportTable ? lastReportScan.structuredRows.length : 1;
  return lastReportScan?.hasReportTable ? rowCount === 1 ? "1 status report row fetched" : `${rowCount} status report rows fetched` : "Page status text fetched";
}
function updateActionButtonsState() {
  btnRetry.disabled = isSubmittingBackend;
  btnNextPage.disabled = isSubmittingBackend;
}
function appendDetailGridRow(container, label, value) {
  const lbl = document.createElement("span");
  lbl.className = "detail-label";
  lbl.textContent = label;
  const val = document.createElement("span");
  val.className = "detail-value";
  val.textContent = value;
  container.appendChild(lbl);
  container.appendChild(val);
}
function appendDetailGroupTitle(container, title) {
  const heading = document.createElement("div");
  heading.className = "detail-group-title";
  heading.textContent = title;
  container.appendChild(heading);
}
function getDepartureCssSuffix(status) {
  if (status === "Departed") return "departed";
  if (status === "Not departed") return "not_departed";
  if (status === "Unknown") return "unknown";
  if (status === "Ambiguous") return "ambiguous";
  return "pending";
}
function hideDepartureSummary() {
  if (!departurePreviewCard) return;
  departurePreviewCard.style.display = "none";
  departureDetailsGrid.innerHTML = "";
  departureWarnings.innerHTML = "";
  departureNotice.textContent = "";
  departureNotice.style.display = "none";
}
function renderDeparturePreview(scan, bundle, message) {
  if (!departurePreviewCard) return;
  if (!scan || !scan.isApplicantDetailPage || !bundle) {
    hideDepartureSummary();
    return;
  }
  const { departure, ticket } = scan;
  departurePreviewCard.style.display = "flex";
  departureStatusPill.textContent = `Departure: ${scan.departure_status}`;
  departureStatusPill.className = `dep-status-pill dep-${getDepartureCssSuffix(scan.departure_status)}`;
  if (ticketStatusPill) {
    if (bundle.ticket) {
      ticketStatusPill.style.display = "inline-flex";
      ticketStatusPill.textContent = `Ticket: ${ticket.ticket_status}`;
      ticketStatusPill.className = ticket.ticket_status === "Ticketed" ? "dep-status-pill dep-ticketed" : "dep-status-pill dep-pending";
    } else {
      ticketStatusPill.style.display = "none";
    }
  }
  if (message) {
    departureNotice.textContent = message;
    departureNotice.style.display = "block";
  } else {
    departureNotice.textContent = "";
    departureNotice.style.display = "none";
  }
  departureDetailsGrid.innerHTML = "";
  appendDetailGroupTitle(departureDetailsGrid, "Departure");
  appendDetailGridRow(departureDetailsGrid, "Status", scan.departure_status);
  if (departure.normalized_departure_status === "departed") {
    if (departure.departure_date) {
      appendDetailGridRow(departureDetailsGrid, "Date", departure.departure_date);
    }
    if (departure.departure_time) {
      appendDetailGridRow(departureDetailsGrid, "Time", departure.departure_time);
    }
  }
  if (bundle.ticket) {
    appendDetailGroupTitle(departureDetailsGrid, "Ticket");
    appendDetailGridRow(departureDetailsGrid, "Ticket Status", ticket.ticket_status);
    if (ticket.ticket_number) {
      appendDetailGridRow(departureDetailsGrid, "Ticket No", ticket.ticket_number);
    }
    if (ticket.flight_number) {
      appendDetailGridRow(departureDetailsGrid, "Flight No", ticket.flight_number);
    }
    const scheduledFlightDT = [ticket.flight_departure_date, ticket.flight_departure_time].filter(Boolean).join(" ");
    if (scheduledFlightDT) {
      appendDetailGridRow(departureDetailsGrid, "Flight Date", scheduledFlightDT);
    }
  }
  departureDetailsGrid.style.display = "grid";
  departureWarnings.innerHTML = "";
  if (bundle.ticket && !bundle.ticketComplete) {
    const div = document.createElement("div");
    div.textContent = "Open 'Get Ticket' on LMIS, then click Rescan to include the flight number and flight date.";
    departureWarnings.appendChild(div);
    departureWarnings.style.display = "flex";
  } else {
    departureWarnings.style.display = "none";
  }
}
async function scanDepartureAllFrames() {
  if (!activeTabId) return null;
  const customDomains = await getAuthorizedCustomDomains();
  const runOnce = async () => {
    const exec = await chromeExt.scripting.executeScript({
      target: { tabId: activeTabId, allFrames: true },
      func: scanPageForApplicantDeparture
    });
    for (const frame of exec || []) {
      const res = frame?.result;
      if (!res?.isApplicantDetailPage) continue;
      const host = extractPortalHostname(res.pageUrl);
      if (frame.frameId !== 0 && host && host !== activeDomain && !isAuthorizedPortalDomain(host, customDomains)) {
        continue;
      }
      return res;
    }
    return null;
  };
  let scan = await runOnce();
  for (let attempt = 0; attempt < 6; attempt++) {
    const waitingForTimeline = !scan?.isApplicantDetailPage || scan.departure.normalized_departure_status === "missing";
    const waitingForModalItinerary = Boolean(scan?.ticket.ticket_itinerary_modal_open) && !scan?.ticket.flight_number && !scan?.ticket.flight_departure_date;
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
async function syncDeparturePayloadToBackend(scan, bundle) {
  if (!authSession) {
    return {
      attempted: false,
      ok: false,
      incompleteTicketOnly: false,
      requiresAuth: true,
      summaryText: "Sign in with your agency account above to save to Travel Agency System."
    };
  }
  if (bundle.submittableRecords.length === 0) {
    if (!bundle.ticketComplete && bundle.missingTicketFields.length > 0) {
      return {
        attempted: false,
        ok: false,
        incompleteTicketOnly: true,
        summaryText: "Open 'Get Ticket' on LMIS, then click Rescan to include the flight number and flight date."
      };
    }
    return {
      attempted: false,
      ok: false,
      incompleteTicketOnly: false,
      summaryText: `Departure status is ${scan.departure_status} \u2014 unable to sync automatically.`
    };
  }
  const dedupKey = JSON.stringify({
    origin: authSession.agencyOrigin,
    records: bundle.submittableRecords
  });
  if (lastSubmittedDepartureKey === dedupKey) {
    return {
      attempted: false,
      ok: true,
      incompleteTicketOnly: !bundle.ticketComplete,
      summaryText: !bundle.ticketComplete ? `Departure already synced (${scan.departure_status}). Open 'Get Ticket' on LMIS, then click Rescan for flight details.` : "Already synced for current Departure & Ticket details."
    };
  }
  const depRes = await submitLmisDepartureImport({
    session: authSession,
    records: bundle.submittableRecords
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
      evaluation: depRes.evaluation,
      summaryText: depRes.message || "Departure & Ticket sync failed."
    };
  }
  const evaluation = depRes.evaluation;
  const heldTicketNote = !bundle.ticketComplete ? "Open 'Get Ticket' on LMIS and Rescan to sync flight number and flight date" : "";
  if (evaluation?.partialFailure) {
    void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);
    const parts = [];
    if (evaluation.departureOutcome === "updated" || evaluation.departureOutcome === "unchanged") {
      parts.push(
        `Departure ${evaluation.departureOutcome === "unchanged" ? "verified" : "saved"} (${scan.departure_status})`
      );
    } else if (evaluation.departureOutcome === "failed") {
      parts.push(
        `Departure failed${evaluation.departureReason ? ` (${evaluation.departureReason})` : ""}`
      );
    }
    if (evaluation.ticketOutcome === "updated" || evaluation.ticketOutcome === "unchanged") {
      parts.push(
        `Ticket ${evaluation.ticketOutcome === "unchanged" ? "verified" : "saved"} (${scan.ticket.ticket_status})`
      );
    } else if (evaluation.ticketOutcome === "failed") {
      parts.push(
        `Ticket failed${evaluation.ticketReason ? ` (${evaluation.ticketReason})` : ""}`
      );
    }
    if (heldTicketNote) parts.push(heldTicketNote);
    return {
      attempted: true,
      ok: false,
      partialFailure: true,
      incompleteTicketOnly: !bundle.ticketComplete,
      evaluation,
      summaryText: parts.join(" \u2022 ") || evaluation.errorMessage || "Partial sync failure."
    };
  }
  lastSubmittedDepartureKey = dedupKey;
  void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);
  const verifiedParts = [];
  if (evaluation?.departureOutcome === "updated" || evaluation?.departureOutcome === "unchanged") {
    const verb = evaluation.departureOutcome === "updated" ? "saved" : scan.departure_status === "Pending" ? "not departed" : "unchanged";
    verifiedParts.push(`Departure: ${scan.departure_status} (${verb})`);
  }
  if (evaluation?.ticketOutcome === "updated" || evaluation?.ticketOutcome === "unchanged") {
    const verb = evaluation.ticketOutcome === "updated" ? "saved" : "unchanged";
    const tktLabel = scan.ticket.ticket_status === "Ticketed" && scan.ticket.ticket_number ? `${scan.ticket.ticket_status} (${scan.ticket.ticket_number}${scan.ticket.flight_number ? ` \u2022 ${scan.ticket.flight_number}` : ""})` : scan.ticket.ticket_status;
    verifiedParts.push(`Ticket: ${tktLabel} (${verb})`);
  }
  if (verifiedParts.length === 0 && evaluation?.successSummaryText) {
    verifiedParts.push(evaluation.successSummaryText);
  }
  if (heldTicketNote) verifiedParts.push(heldTicketNote);
  return {
    attempted: true,
    ok: true,
    incompleteTicketOnly: !bundle.ticketComplete,
    evaluation,
    summaryText: verifiedParts.join(" \u2022 ") || "Saved to Travel Agency System."
  };
}
function buildCurrentContractsPackage() {
  if (activeMode === "contracts_table" && collectedRows.length > 0) {
    return buildUnifiedContractsPackage({
      sourceHost: activeDomain,
      sourceUrl: activeTabUrl,
      mappingMode: activeMappingMode,
      records: collectedRows
    });
  }
  return null;
}
function handleAutoFetchedContractsReady() {
  activeMode = "contracts_table";
  updateModeTabsUI();
  resetPendingBackendBatch();
  hideDepartureSummary();
  let valid = 0;
  let incomplete = 0;
  collectedRows.forEach((r) => {
    if (r.labor_name && r.labor_id && r.passport_no) valid++;
    else incomplete++;
  });
  const count = collectedRows.length;
  const title = count === 1 ? "1 contract record fetched" : `${count} contract records fetched`;
  const detail = incomplete > 0 ? `${valid} valid \u2022 ${incomplete} incomplete \u2022 Sending to Travel Agency System\u2026` : `Sending to Travel Agency System\u2026`;
  showStatus("working", title, detail);
  updateActionButtonsState();
  void maybeAutoSaveToSystem();
}
function handleAutoFetchedDetailReady(scan) {
  activeMode = "applicant_detail";
  updateModeTabsUI();
  lastDetailScan = scan;
  resetPendingBackendBatch();
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";
  if (lastDepartureScan?.isApplicantDetailPage) {
    const bundle = buildSeparatedDepartureTicketRecords({ scan: lastDepartureScan });
    renderDeparturePreview(lastDepartureScan, bundle);
  } else {
    hideDepartureSummary();
  }
  const who = scan.applicant.fullName || scan.applicant.laborId || scan.applicant.passportNumber;
  const statusLabel = scan.issuedMilestoneState === "completed" ? "Issued" : "Pending";
  const parts = [
    who ? `${who}` : "",
    scan.applicant.laborId ? scan.applicant.laborId : "",
    `Status: ${statusLabel}`,
    "Sending to Travel Agency System\u2026"
  ].filter(Boolean);
  showStatus("working", "Applicant detail fetched", parts.join(" \u2022 "));
  updateActionButtonsState();
  void maybeAutoSaveToSystem();
}
function handleAutoFetchedReportReady(reportScan) {
  activeMode = "status_report";
  updateModeTabsUI();
  lastReportScan = reportScan;
  resetPendingBackendBatch();
  gridPickerSection.style.display = "none";
  columnMapperSection.style.display = "none";
  btnNextPage.style.display = "none";
  hideDepartureSummary();
  const rowCount = reportScan.hasReportTable ? reportScan.structuredRows.length : 1;
  const title = reportScan.hasReportTable ? rowCount === 1 ? "1 status report row fetched" : `${rowCount} status report rows fetched` : "Page status text fetched";
  showStatus("working", title, "Sending to Travel Agency System\u2026");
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
      `${getFetchedCountDescription()} \u2014 Sign in with your agency account above to update the system automatically.`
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
    message: "Checking existing Travel Agency System session\u2026"
  });
  const detected = await detectExistingSession();
  if (detected.session?.agencyOrigin) {
    agencyOrigin = detected.session.agencyOrigin;
  }
  renderAuthState(detected);
  if (detected.state !== "authenticated" && openLoginIfMissing) {
    const matchingTabs = await chromeExt?.tabs?.query?.({
      url: [`${agencyOrigin}/*`]
    });
    if (!Array.isArray(matchingTabs) || matchingTabs.length === 0) {
      await chromeExt?.tabs?.create?.({
        url: `${agencyOrigin}/login`,
        active: true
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
async function applySelectedCandidate(candidate, appendMode = false) {
  currentCandidate = candidate;
  btnNextPage.style.display = "none";
  hideDepartureSummary();
  populateMapperSelects(candidate);
  if (candidate.confidence === "high" && candidate.unresolvedRequiredFields.length === 0) {
    columnMapperSection.style.display = "none";
    activeMappingMode = candidate.mappingSource;
    const { records } = extractContractRows(candidate, candidate.autoMapping);
    collectedRows = appendMode ? mergeContractRowBatches(collectedRows, records).merged : records;
    btnNextPage.style.display = candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";
    handleAutoFetchedContractsReady();
    return;
  }
  activeMode = "contracts_table";
  updateModeTabsUI();
  if (!appendMode) collectedRows = [];
  resetPendingBackendBatch();
  columnMapperSection.style.display = "flex";
  chkVerifyContracts.checked = candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;
  showStatus(
    "error",
    "Match table columns",
    "Select the required columns below and tick Contracts table to continue."
  );
  updateActionButtonsState();
}
async function scanAllFrames() {
  const savedLayouts = await getRememberedLayoutsForDomain(activeDomain);
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: scanPageForContractsTables,
    args: [savedLayouts]
  });
  const customDomains = await getAuthorizedCustomDomains();
  return (exec || []).flatMap((frame) => {
    const scan = frame.result;
    if (!scan) return [];
    const host = extractPortalHostname(scan.pageUrl);
    if (frame.frameId !== 0 && host && host !== activeDomain && !isAuthorizedPortalDomain(host, customDomains)) {
      return [];
    }
    return scan.candidates.map((c) => ({
      ...c,
      candidateId: `${frame.frameId}:${c.candidateId}`,
      frameId: frame.frameId
    }));
  }).sort((a, b) => b.score - a.score);
}
async function scanDetailAllFrames() {
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: scanPageForApplicantDetail
  });
  const customDomains = await getAuthorizedCustomDomains();
  for (const frame of exec || []) {
    const res = frame?.result;
    if (!res?.isApplicantDetailPage) continue;
    const host = extractPortalHostname(res.pageUrl);
    if (frame.frameId !== 0 && host && host !== activeDomain && !isAuthorizedPortalDomain(host, customDomains)) {
      continue;
    }
    return res;
  }
  return null;
}
async function findBlockedFrame() {
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId },
    func: () => Array.from(document.querySelectorAll("iframe")).map((f) => ({ url: f.src, area: f.offsetWidth * f.offsetHeight })).filter((f) => f.url.startsWith("https://") && f.area > 4e4).sort((a, b) => b.area - a.area).map((f) => f.url)
  });
  for (const url of exec?.[0]?.result || []) {
    const origin = buildOriginPermissionPattern(url);
    if (origin && !await chromeExt.permissions.contains({ origins: [origin] })) return url;
  }
  return "";
}
async function scanReportAllFrames() {
  const exec = await chromeExt.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: scanPageForLmisReport
  });
  const results = (exec || []).map((f) => f?.result).filter((r) => Boolean(r));
  return results.find((r) => r.hasReportTable) || results[0] || null;
}
async function runPageDetection(appendMode = false) {
  if (!activeTabId || !domainAuthorized) return;
  resetPendingBackendBatch();
  showStatus("working", "Fetching LMIS records\u2026");
  try {
    const [candidates, detailScan, reportScan, departureScan] = await Promise.all([
      scanAllFrames(),
      appendMode ? Promise.resolve(lastDetailScan) : scanDetailAllFrames(),
      appendMode ? Promise.resolve(lastReportScan) : scanReportAllFrames(),
      appendMode ? Promise.resolve(lastDepartureScan) : scanDepartureAllFrames()
    ]);
    lastDetailScan = detailScan;
    lastReportScan = reportScan;
    lastDepartureScan = departureScan;
    blockedFrameUrl = "";
    domainUnapprovedBox.style.display = "none";
    const hasDetailPage = Boolean(detailScan?.isApplicantDetailPage);
    const effectiveCandidates = hasDetailPage ? candidates.filter(
      (c) => c.hasContractsContext && c.confidence === "high" && c.rowCount >= 2 && c.unresolvedRequiredFields.length === 0
    ) : candidates;
    const hasContractsTable = effectiveCandidates.length > 0;
    const hasStatusReportTable = !hasDetailPage && Boolean(reportScan?.hasReportTable);
    const strongContractsTable = effectiveCandidates.find(
      (c) => c.hasContractsContext && c.confidence !== "low"
    );
    const detectedModesCount = Number(hasContractsTable) + Number(hasStatusReportTable) + Number(hasDetailPage);
    modeSwitchBar.style.display = detectedModesCount > 1 ? "flex" : "none";
    if (btnModeTable) btnModeTable.style.display = hasContractsTable ? "inline-flex" : "none";
    if (btnModeReport) btnModeReport.style.display = hasStatusReportTable ? "inline-flex" : "none";
    if (btnModeDetail) btnModeDetail.style.display = hasDetailPage ? "inline-flex" : "none";
    if (hasDetailPage && detailScan && !strongContractsTable) {
      if (!appendMode) collectedRows = [];
      lastScan = effectiveCandidates;
      handleAutoFetchedDetailReady(detailScan);
      return;
    }
    if (hasStatusReportTable && !strongContractsTable && reportScan) {
      if (!appendMode) collectedRows = [];
      lastScan = effectiveCandidates;
      handleAutoFetchedReportReady(reportScan);
      return;
    }
    if (effectiveCandidates.length > 0 && (strongContractsTable || !hasDetailPage && !hasStatusReportTable)) {
      lastScan = effectiveCandidates;
      gridPickerSection.style.display = effectiveCandidates.length > 1 ? "flex" : "none";
      gridCandidateSelect.innerHTML = "";
      effectiveCandidates.forEach((cand) => {
        const opt = document.createElement("option");
        opt.value = cand.candidateId;
        opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows)`;
        gridCandidateSelect.appendChild(opt);
      });
      const previousId = appendMode ? currentCandidate?.candidateId : void 0;
      const chosen = effectiveCandidates.find((c) => c.candidateId === previousId) || effectiveCandidates[0];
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
async function notifyOpenAgencyTabsOfImport(origin) {
  try {
    const tabs = await chromeExt?.tabs?.query?.({ url: [`${origin}/*`] });
    if (!Array.isArray(tabs)) return;
    for (const tab of tabs) {
      if (!tab?.id) continue;
      await chromeExt?.scripting?.executeScript?.({
        target: { tabId: tab.id },
        func: () => {
          window.dispatchEvent(new CustomEvent("LMIS_IMPORT_COMPLETED"));
        }
      }).catch(() => {
      });
    }
  } catch {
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
      showStatus("working", `Sending ${pkg.records.length} contract record(s)\u2026`, "Updating Travel Agency System database\u2026");
      const res2 = await submitLmisContractsImport({ session: authSession, pkg, dryRun: false });
      if (!res2.ok || !res2.data) {
        if (res2.statusCode === 401) {
          hasSavedCurrentExtraction = false;
          isAuthPanelOpen = true;
          renderAuthState({ state: "sign_in_required", session: null, message: res2.message });
        } else {
          hasSavedCurrentExtraction = false;
        }
        showStatus("error", "Save failed", `${res2.message} Click Rescan to try again.`);
        return;
      }
      void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);
      if (res2.data.replayed) {
        showStatus(
          "success",
          "Already synced to Travel Agency System",
          res2.data.message || "This batch was already processed. The agency database is up to date."
        );
        return;
      }
      const statusChangeCount = res2.data.rows.filter(
        (r) => r.issued_now === true || (r.result === "changed" || r.result === "updated") && r.issued_now !== false && !(r.already_issued && !r.issued_now) && !(r.labor_id_replaced && (!r.previous_status || String(r.previous_status).trim().toLowerCase() === String(r.lmis_status || "Issued").trim().toLowerCase()))
      ).length;
      const replacedCount = res2.data.summary.labor_id_replaced ?? res2.data.rows.filter((r) => r.labor_id_replaced).length;
      const alreadyCount = (res2.data.summary.already_changed ?? 0) + (res2.data.summary.already_issued ?? 0);
      const notFoundCount = res2.data.summary.not_found ?? 0;
      const issueCount = (res2.data.summary.needs_attention ?? 0) + (res2.data.summary.needs_review ?? 0) + (res2.data.summary.labor_id_conflict ?? 0) + (res2.data.summary.failed ?? 0) + (res2.data.summary.invalid ?? 0);
      const summaryParts = [
        `${statusChangeCount} status change(s)`,
        ...replacedCount > 0 ? [`${replacedCount} Labor ID updated`] : [],
        ...alreadyCount > 0 ? [`${alreadyCount} already Issued`] : [],
        ...notFoundCount > 0 ? [`${notFoundCount} not found`] : [],
        ...issueCount > 0 ? [`${issueCount} need attention`] : []
      ];
      showStatus(
        "success",
        issueCount > 0 && statusChangeCount === 0 ? "Saved with attention needed" : "Saved to Travel Agency System",
        res2.data.message || summaryParts.join(" \u2022 ")
      );
      return;
    }
    const reportPayload = pendingReportText || getActiveReportPayload();
    if (!reportPayload.trim()) return;
    pendingReportText = reportPayload;
    showStatus("working", "Sending status update\u2026", "Updating Travel Agency System database\u2026");
    const res = await submitLmisReportImport({
      session: authSession,
      report: reportPayload,
      dryRun: false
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
      ...issued > 0 ? [`${issued} issued`] : [],
      ...checked > 0 || issued === 0 && issuedInLmis === 0 && notFound === 0 && needsAttention === 0 ? [`${checked} checked`] : [],
      ...notFound > 0 ? [`${notFound} not found`] : [],
      ...issuedInLmis > 0 ? [`${issuedInLmis} issued without Labor ID (marked Checked only)`] : [],
      ...needsAttention > 0 ? [`${needsAttention} need attention`] : [],
      ...issued === 0 && checked === 0 && firstReason ? [firstReason] : [],
      ...issued === 0 && checked === 0 && notFound > 0 && !firstReason ? ["Verify applicant name or enable Show Passport No on LMIS"] : []
    ];
    const noChangesApplied = issued === 0 && checked === 0;
    let departureNote = "";
    let departureFailedMsg = "";
    let incompleteTicketMsg = "";
    if (activeMode === "applicant_detail" && lastDepartureScan?.isApplicantDetailPage) {
      const bundle = buildSeparatedDepartureTicketRecords({ scan: lastDepartureScan });
      if (bundle) {
        const depSync = await syncDeparturePayloadToBackend(lastDepartureScan, bundle);
        if (depSync.ok && !depSync.incompleteTicketOnly) {
          departureNote = depSync.summaryText;
          renderDeparturePreview(lastDepartureScan, bundle);
        } else if (depSync.incompleteTicketOnly) {
          if (depSync.ok) {
            departureNote = depSync.summaryText;
          }
          incompleteTicketMsg = !depSync.ok ? depSync.summaryText : "Open 'Get Ticket' on LMIS, then click Rescan to include the flight number and flight date.";
          renderDeparturePreview(lastDepartureScan, bundle);
        } else if (depSync.attempted) {
          departureFailedMsg = depSync.summaryText;
          renderDeparturePreview(lastDepartureScan, bundle, depSync.summaryText);
        }
      }
    }
    const lmisCheckSaved = !noChangesApplied;
    const combinedDetails = [
      ...parts,
      ...departureNote ? [departureNote] : [],
      ...incompleteTicketMsg ? [incompleteTicketMsg] : [],
      ...departureFailedMsg ? [departureFailedMsg] : []
    ];
    if (departureFailedMsg) {
      hasSavedCurrentExtraction = false;
      const depPartOk = Boolean(departureNote);
      showStatus(
        "error",
        lmisCheckSaved && depPartOk ? "LMIS check saved \u2014 Partial Departure/Ticket failure" : lmisCheckSaved ? "LMIS check saved \u2014 Departure/Ticket sync failed" : depPartOk ? "Partial Departure/Ticket sync failure" : "LMIS & Departure sync failed",
        combinedDetails.join(" \u2022 ")
      );
      return;
    }
    if (incompleteTicketMsg) {
      hasSavedCurrentExtraction = false;
      showStatus(
        "warning",
        lmisCheckSaved ? "LMIS check saved \u2014 Open Get Ticket for flight details" : "Open Get Ticket for flight details",
        combinedDetails.join(" \u2022 ")
      );
      return;
    }
    showStatus(
      noChangesApplied && (notFound > 0 || needsAttention > 0) && !departureNote ? "error" : "success",
      noChangesApplied && notFound > 0 && !departureNote ? "Applicant not found in system" : noChangesApplied && needsAttention > 0 && !departureNote ? "Needs attention" : issued === 0 && issuedInLmis > 0 && !departureNote ? "Marked Checked (Labor ID required for Issued)" : "Saved to Travel Agency System",
      combinedDetails.join(" \u2022 ")
    );
  } finally {
    isSubmittingBackend = false;
    updateActionButtonsState();
  }
}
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
    message: "Signing in\u2026"
  });
  const res = await signInExtensionWithCredentials({
    agencyOrigin,
    email,
    password: pwd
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
    message: logoutRes.message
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
btnNextPage?.addEventListener("click", async () => {
  if (!activeTabId || !domainAuthorized) return;
  btnNextPage.disabled = true;
  try {
    const res = await chromeExt.scripting.executeScript({
      target: { tabId: activeTabId, frameIds: [currentCandidate?.frameId ?? 0] },
      func: stepContractsGridPage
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
  const manualMap = {};
  Object.keys(colSelects).forEach((field) => {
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
      mapping: manualMap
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
    refreshPortalAccessState().then(() => runPageDetection(false))
  ]);
});
//# sourceMappingURL=popup.js.map
