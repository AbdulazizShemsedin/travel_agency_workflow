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
    issuedMilestoneState: "unknown",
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
  const fullPageText = cleanText(bodyEl.textContent);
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
    const text = cleanText(el.textContent);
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
  const extractDateString = (text) => {
    const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (iso) return iso[1];
    const slash = text.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
    if (slash) return slash[1];
    const namedMonth = text.match(
      /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/i
    );
    if (namedMonth) return namedMonth[0];
    const dayFirst = text.match(
      /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/i
    );
    if (dayFirst) return dayFirst[0];
    return "";
  };
  const inspectIssuedNode = (node) => {
    const stepText = cleanText(node.textContent);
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
      return { state: "unknown", date, reasons };
    }
    if (!hasPendingText && !hasPendingSemantics && (Boolean(date) && (hasPositiveSemantic || explicitCompletedText) || hasCompletedStatusAttr && (hasCompletedClass || hasCheckIcon || Boolean(date)))) {
      return { state: "completed", date, reasons };
    }
    if (hasPendingText || hasPendingSemantics) {
      return { state: "pending", date: "", reasons };
    }
    reasons.push("Issued milestone state could not be confirmed from available DOM evidence.");
    return { state: "unknown", date, reasons };
  };
  let issuedMilestoneState = "unknown";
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
    if (distinctStates.size === 1 && !distinctStates.has("unknown")) {
      issuedMilestoneState = outcomes[0].state;
      issuedDate = outcomes.find((o) => o.date)?.date || "";
      issuedEvidenceReasons = outcomes[0].reasons;
    } else {
      issuedMilestoneState = "unknown";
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
  let fullName = pickLabeled(/^(?:full\s*name|applicant\s*name|worker\s*name|labor\s*name|name)$/i);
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
  const laborId = pickLabeled(/^(?:labou?r\s*id|labou?r\s*ref(?:erence)?|labou?r\s*no\.?)$/i);
  const passportNumber = pickLabeled(/^(?:passport(?:\s*(?:no\.?|number|id))?)$/i);
  const jobPosition = pickLabeled(/^(?:job\s*position|occupation|position|job\s*title)$/i);
  let unclassifiedReference = "";
  const explicitRef = pickLabeled(/^(?:reference|ref(?:\s*no\.?)?|applicant\s*(?:id|no\.?|code)|code|id)$/i);
  if (explicitRef && explicitRef !== laborId && explicitRef !== passportNumber) {
    unclassifiedReference = explicitRef;
  } else if (!laborId && fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    const nameEl = headings.find((h) => cleanText(h.textContent) === fullName);
    const nextSib = nameEl?.nextElementSibling;
    const sibText = cleanText(nextSib?.textContent);
    if (sibText && sibText.length >= 3 && sibText.length <= 40 && /[A-Z0-9-]{3,}/i.test(sibText) && !FORBIDDEN_FIELD_LABEL.test(sibText) && !isSectionHeading(sibText) && sibText !== passportNumber) {
      unclassifiedReference = sibText;
    }
  }
  const warnings = [];
  if (issuedMilestoneState === "pending") {
    warnings.push("The applicant's Issued status is not yet confirmed.");
  } else if (issuedMilestoneState === "unknown") {
    warnings.push("Issued milestone status could not be confirmed reliably on this page.");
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
function clearAuthDiagnostics() {
  authDiagnosticsBuffer.length = 0;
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
async function postClearanceWrite(session, op, body, isCsrfRetry = false) {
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
    const requestUrl = `${session.agencyOrigin}/api/method/agency_tracking.api.clearance.write?op=${encodeURIComponent(op)}`;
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
      stage: "protected_write",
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
        return postClearanceWrite(session, op, body, true);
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
    const payload = parsed && typeof parsed === "object" && "message" in parsed && parsed.message ? parsed.message : parsed;
    return {
      ok: true,
      statusCode: res.status,
      data: payload,
      message: "OK"
    };
  } catch {
    recordAuthDiagnostic({
      stage: "protected_write",
      origin: session.agencyOrigin,
      rawUrl: `${session.agencyOrigin}/api/method/agency_tracking.api.clearance.write?op=${encodeURIComponent(op)}`,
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
  if (!passportNo && !laborId) {
    return fallback;
  }
  const row = {};
  if (passportNo) row.passport_no = passportNo;
  if (laborName) row.labor_name = laborName;
  if (laborId) row.labor_id = laborId;
  if (detailScan.issuedMilestoneState === "completed") {
    row.status = "Issued";
  } else if (detailScan.issuedMilestoneState === "pending") {
    row.status = "Pending";
  }
  if (issuedDate) {
    row.date = issuedDate;
  }
  return JSON.stringify([row], null, 2);
}
async function submitLmisReportImport(params) {
  const normalizedReport = normalizeLmisReportPayload(params.report);
  const isEmpty = typeof normalizedReport === "string" ? normalizedReport.length === 0 : Array.isArray(normalizedReport) ? normalizedReport.length === 0 : Object.keys(normalizedReport || {}).length === 0;
  if (isEmpty) {
    return { ok: false, statusCode: 400, message: "No LMIS report content to submit." };
  }
  return postClearanceWrite(params.session, "import_lmis_report", {
    report: normalizedReport,
    ...params.dryRun ? { dry_run: 1 } : {}
  });
}

// src/popup/popup.ts
var chromeExt = globalThis.chrome;
var agencyOriginSelect = document.getElementById("agency-origin-select");
var headerUserSub = document.getElementById("header-user-sub");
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
var btnCopyFallback = document.getElementById("btn-copy-fallback");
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
var previewSection = document.getElementById("preview-section");
var previewWarnings = document.getElementById("preview-warnings");
var summaryView = document.getElementById("summary-view");
var summaryModePill = document.getElementById("summary-mode-pill");
var summaryCountNum = document.getElementById("summary-count-num");
var summaryHeadline = document.getElementById("summary-headline");
var summarySubtext = document.getElementById("summary-subtext");
var previewView = document.getElementById("preview-view");
var previewModeBadge = document.getElementById("preview-mode-badge");
var previewCounts = document.getElementById("preview-counts");
var btnPreviewBack = document.getElementById("btn-preview-back");
var previewTableWrap = document.getElementById("preview-table-wrap");
var previewTableBody = document.getElementById("preview-table-body");
var previewDetailWrap = document.getElementById("preview-detail-wrap");
var backendResultBox = document.getElementById("backend-result-box");
var backendResultHeader = document.getElementById("backend-result-header");
var backendResultCounts = document.getElementById("backend-result-counts");
var backendResultNote = document.getElementById("backend-result-note");
var backendResultRows = document.getElementById("backend-result-rows");
var btnSaveImport = document.getElementById("btn-save-import");
var btnPreviewToggle = document.getElementById("btn-preview-toggle");
var activeTabId = null;
var activeTabUrl = "";
var activeDomain = "";
var domainAuthorized = false;
var agencyOrigin = DEFAULT_AGENCY_ORIGIN;
var authSession = null;
var lastScan = [];
var currentCandidate = null;
var lastDetailScan = null;
var lastReportScan = null;
var activeMode = null;
var isPreviewViewOpen = false;
var blockedFrameUrl = "";
var activeMappingMode = "auto";
var collectedRows = [];
var pendingContractsPkg = null;
var pendingReportText = "";
var hasDryRunPreview = false;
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
function setPreviewView(open) {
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
function renderAuthState(res) {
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
    headerUserSub.textContent = `Connected \u2022 ${res.session.user.email}`;
    btnLogout.style.display = "inline-flex";
    authPanel.style.display = "none";
  } else {
    headerUserSub.textContent = res.state === "connecting" ? "Checking session\u2026" : "Sign in to save to Travel Agency";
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
function updateActionButtonsState() {
  const ready = isCurrentExtractionReady();
  const canSubmit = Boolean(authSession) && !isSubmittingBackend && ready.any;
  btnSaveImport.disabled = !canSubmit;
  btnPreviewToggle.disabled = isSubmittingBackend || !ready.any;
  btnCopyFallback.disabled = !ready.any;
  btnRetry.disabled = isSubmittingBackend;
}
async function copyText(text) {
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
function formatContractResultLabel(result, isPreview) {
  switch (result) {
    case "changed":
    case "updated":
      return isPreview ? "Ready to update" : "Updated";
    case "labor_id_replaced":
      return isPreview ? "Will replace Labor ID" : "Updated \u2014 Labor ID replaced";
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
function formatReportResultLabel(result) {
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
function clearElement(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}
function renderContractsBackendResult(res) {
  backendResultBox.style.display = "flex";
  backendResultHeader.textContent = res.dry_run ? `Preview check (${res.summary.total} record${res.summary.total === 1 ? "" : "s"}) \u2014 Not saved yet` : res.replayed ? "Already saved \u2014 No duplicate changes made" : `Saved (${res.import || res.batch_id})`;
  clearElement(backendResultCounts);
  const updatedCount = (res.summary.changed ?? 0) + (res.summary.updated ?? 0);
  const rowReplacedCount = res.rows.filter(
    (r) => r.labor_id_replaced || Boolean(
      (r.previous_labor_id || r.old_labor_id) && r.labor_id && String(r.previous_labor_id || r.old_labor_id).trim() !== r.labor_id
    )
  ).length;
  const replacedCount = res.summary.labor_id_replaced ?? rowReplacedCount;
  const conflictCount = res.summary.labor_id_conflict ?? res.rows.filter((r) => r.labor_id_conflict || r.result === "labor_id_conflict").length;
  const alreadyCount = (res.summary.already_changed ?? 0) + (res.summary.already_issued ?? 0);
  const reviewCount = (res.summary.needs_attention ?? 0) + (res.summary.needs_review ?? 0);
  const chipTexts = [
    `${res.dry_run ? "Ready to update" : "Changed"}: ${updatedCount}`,
    ...replacedCount > 0 ? [`${res.dry_run ? "Labor ID to replace" : "Labor ID corrected"}: ${replacedCount}`] : [],
    `Already Issued: ${alreadyCount}`,
    `Not found: ${res.summary.not_found ?? 0}`,
    ...(res.summary.ambiguous ?? 0) > 0 ? [`Ambiguous: ${res.summary.ambiguous}`] : [],
    ...conflictCount > 0 ? [`Labor ID conflict: ${conflictCount}`] : [],
    ...(res.summary.invalid ?? 0) > 0 ? [`Invalid: ${res.summary.invalid}`] : [],
    ...(res.summary.failed ?? 0) > 0 ? [`Failed: ${res.summary.failed}`] : [],
    `Needs attention: ${reviewCount}`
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
    const rowLabel = r.labor_id_conflict ? "Labor ID conflict" : r.result === "changed" && r.already_issued && !r.issued_now ? res.dry_run ? "Already Issued (will correct Labor ID)" : "Already Issued \u2014 Labor ID corrected" : formatContractResultLabel(r.result, res.dry_run);
    summaryLine.textContent = `#${r.line} ${r.passport_number || "\u2014"} \u2022 ${r.full_name || r.labor_name || "\u2014"} \u2014 ${rowLabel}`;
    item.appendChild(summaryLine);
    const prevLaborId = String(r.previous_labor_id || r.old_labor_id || "").trim();
    if ((r.labor_id_replaced || prevLaborId && r.labor_id && prevLaborId !== r.labor_id) && prevLaborId && r.labor_id) {
      const replaceEl = document.createElement("div");
      replaceEl.textContent = res.dry_run ? `Will update Labor ID: ${prevLaborId} \u2192 ${r.labor_id}` : `Labor ID corrected: ${prevLaborId} \u2192 ${r.labor_id}`;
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
function renderStatusReportBackendResult(res) {
  backendResultBox.style.display = "flex";
  backendResultHeader.textContent = res.dry_run ? `Status report check (${res.summary.rows} row${res.summary.rows === 1 ? "" : "s"}) \u2014 Not saved yet` : `Status report saved (${res.summary.rows} row${res.summary.rows === 1 ? "" : "s"})`;
  clearElement(backendResultCounts);
  [
    `${res.dry_run ? "Ready to update" : "Updated"}: ${res.summary.changed ?? 0}`,
    `No change: ${res.summary.unchanged ?? 0}`,
    `Not found: ${res.summary.not_found ?? 0}`,
    `Issued in LMIS: ${res.summary.issued_in_lmis ?? 0}`,
    `Needs attention: ${res.summary.needs_attention ?? 0}`
  ].forEach((txt) => {
    const span = document.createElement("span");
    span.className = "result-chip";
    span.textContent = txt;
    backendResultCounts.appendChild(span);
  });
  const notes = [];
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
    line1.textContent = `#${r.line} ${r.passport_number || "\u2014"} \u2022 ${r.full_name || r.name || "\u2014"} \u2014 ${formatReportResultLabel(r.result)} (${checkText})`;
    item.appendChild(line1);
    const line2 = document.createElement("div");
    const nextLmisStatus = r.lmis_status || r.report_status || "\u2014";
    const statusText = r.previous_lmis_status && r.lmis_status && r.previous_lmis_status.trim().toLowerCase() !== r.lmis_status.trim().toLowerCase() ? `${r.previous_lmis_status} \u2192 ${nextLmisStatus}` : nextLmisStatus;
    line2.textContent = `LMIS: ${statusText}${r.reason ? ` \u2014 ${r.reason}` : ""}`;
    item.appendChild(line2);
    if (r.source_text) {
      const src = document.createElement("div");
      src.textContent = `Page text: ${r.source_text.slice(0, 120)}`;
      item.appendChild(src);
    }
    backendResultRows.appendChild(item);
  });
}
function appendWarnings(messages) {
  clearElement(previewWarnings);
  if (messages.length === 0) {
    previewWarnings.style.display = "none";
    return;
  }
  messages.forEach((msg) => {
    const item = document.createElement("div");
    item.textContent = `\u2022 ${msg}`;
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
  const dupKeys = /* @__PURE__ */ new Set();
  const seenKeys = /* @__PURE__ */ new Set();
  collectedRows.forEach((r) => {
    const complete = Boolean(r.labor_name && r.labor_id && r.passport_no);
    if (complete) valid++;
    else incomplete++;
    const key = `${r.passport_no.toUpperCase()}|${r.labor_id}`;
    if (r.passport_no && seenKeys.has(key)) dupKeys.add(key);
    if (r.passport_no) seenKeys.add(key);
  });
  const count = collectedRows.length;
  summaryModePill.textContent = "CONTRACTS TABLE";
  summaryCountNum.textContent = String(count);
  summaryHeadline.textContent = count === 1 ? "RECORD HAS BEEN CAPTURED" : "RECORDS HAVE BEEN CAPTURED";
  summarySubtext.textContent = incomplete > 0 ? `${valid} valid \u2022 ${incomplete} incomplete \u2022 Ready to preview or save` : `All ${count} valid from LMIS Contracts \u2022 Ready to save`;
  previewModeBadge.textContent = "CONTRACTS TABLE";
  previewCounts.textContent = `${count} record${count === 1 ? "" : "s"}`;
  const warnings = [];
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
    nameDiv.textContent = r.labor_name || "\u2014";
    nameTd.appendChild(nameDiv);
    if (r.passport_no) {
      const passDiv = document.createElement("div");
      passDiv.className = "applicant-passport-sub";
      passDiv.textContent = r.passport_no;
      nameTd.appendChild(passDiv);
    }
    const idTd = document.createElement("td");
    idTd.className = "col-right labor-id-cell";
    idTd.textContent = r.labor_id || "\u2014";
    tr.appendChild(nameTd);
    tr.appendChild(idTd);
    previewTableBody.appendChild(tr);
  });
  showStatus("hidden");
  updateActionButtonsState();
}
function renderModeBPreview(scan) {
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
  summarySubtext.textContent = scan.applicant.fullName ? `${scan.applicant.fullName} \u2022 Status report check` : "Ready to preview or save status check";
  previewModeBadge.textContent = "APPLICANT DETAIL";
  const stateLabel = scan.issuedMilestoneState === "completed" ? "Issued milestone shown (use Contracts table to mark Issued)" : scan.issuedMilestoneState === "pending" ? "Issued status pending" : "Status check";
  previewCounts.textContent = stateLabel;
  appendWarnings(scan.warnings);
  clearElement(previewDetailWrap);
  const issuedStateText = scan.issuedMilestoneState === "completed" ? "Completed" : scan.issuedMilestoneState === "pending" ? "Pending" : "Unknown";
  const rows = [
    ["Applicant Name", scan.applicant.fullName || "\u2014"],
    ["Labour ID", scan.applicant.laborId || "Not labeled"],
    ["Passport No", scan.applicant.passportNumber || "Not visible"],
    ["Job Position", scan.applicant.jobPosition || "\u2014"],
    ["Issued Milestone", issuedStateText],
    ["Issued Date", scan.issuedDate || "\u2014"]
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
function renderStatusReportPreview(reportScan) {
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
  summaryHeadline.textContent = rowCount === 1 ? "REPORT RECORD CAPTURED" : "REPORT RECORDS CAPTURED";
  summarySubtext.textContent = "LMIS Status Report \u2022 Ready to preview or save";
  previewModeBadge.textContent = "STATUS REPORT";
  previewCounts.textContent = reportScan.hasReportTable ? `${reportScan.structuredRows.length} row(s)` : "Page text";
  appendWarnings(
    reportScan.hasReportTable ? [] : ["No report table was found, so visible page text will be checked."]
  );
  if (reportScan.hasReportTable) {
    clearElement(previewTableBody);
    reportScan.structuredRows.slice(0, 100).forEach((row) => {
      const tr = document.createElement("tr");
      const nameVal = row["Labor Name"] || row["Worker Name"] || row["Applicant Name"] || row["Full Name"] || row["Name"] || Object.values(row)[0] || "\u2014";
      const idOrStatusVal = row["Labor ID"] || row["Labour ID"] || row["Status"] || row["Passport No"] || "\u2014";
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
    const items = [
      ["Report Type", "Status Report (updates working LMIS statuses)"],
      ["Source", "Page Text"],
      ["Sample", (reportScan.reportPayload || "").slice(0, 140) || "\u2014"]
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
    message: "Checking existing Travel Agency System session\u2026"
  });
  const detected = await detectExistingSession(agencyOrigin);
  if (detected.session?.agencyOrigin) {
    agencyOrigin = detected.session.agencyOrigin;
    if (agencyOriginSelect) agencyOriginSelect.value = agencyOrigin;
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
  populateMapperSelects(candidate);
  if (candidate.confidence === "high" && candidate.unresolvedRequiredFields.length === 0) {
    columnMapperSection.style.display = "none";
    activeMappingMode = candidate.mappingSource;
    const { records } = extractContractRows(candidate, candidate.autoMapping);
    collectedRows = appendMode ? mergeContractRowBatches(collectedRows, records).merged : records;
    btnNextPage.style.display = candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";
    renderModeAPreview();
    return;
  }
  if (!appendMode) collectedRows = [];
  previewSection.style.display = "none";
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
  showStatus("working", "Scanning LMIS page\u2026");
  try {
    const [candidates, detailScan, reportScan] = await Promise.all([
      scanAllFrames(),
      appendMode ? Promise.resolve(lastDetailScan) : scanDetailAllFrames(),
      appendMode ? Promise.resolve(lastReportScan) : scanReportAllFrames()
    ]);
    lastDetailScan = detailScan;
    lastReportScan = reportScan;
    blockedFrameUrl = "";
    domainUnapprovedBox.style.display = "none";
    const strongContractsTable = candidates.find(
      (c) => c.hasContractsContext && c.confidence !== "low"
    );
    const hasStatusReportTable = Boolean(reportScan?.hasReportTable);
    modeSwitchBar.style.display = (strongContractsTable || hasStatusReportTable || detailScan?.isApplicantDetailPage) && candidates.length > 0 ? "flex" : "none";
    if (hasStatusReportTable && !strongContractsTable && reportScan) {
      if (!appendMode) collectedRows = [];
      lastScan = candidates;
      renderStatusReportPreview(reportScan);
      return;
    }
    if (candidates.length > 0 && (strongContractsTable || !detailScan?.isApplicantDetailPage && !hasStatusReportTable)) {
      lastScan = candidates;
      gridPickerSection.style.display = candidates.length > 1 ? "flex" : "none";
      gridCandidateSelect.innerHTML = "";
      candidates.forEach((cand) => {
        const opt = document.createElement("option");
        opt.value = cand.candidateId;
        opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows)`;
        gridCandidateSelect.appendChild(opt);
      });
      const previousId = appendMode ? currentCandidate?.candidateId : void 0;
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
async function runBackendPreviewCheck() {
  if (!authSession) return false;
  if (activeMode === "contracts_table") {
    const pkg = pendingContractsPkg || buildCurrentContractsPackage();
    if (!pkg) return false;
    pendingContractsPkg = pkg;
    showStatus("working", "Checking contracts against system\u2026");
    const res2 = await submitLmisContractsImport({ session: authSession, pkg, dryRun: true });
    if (!res2.ok || !res2.data) {
      if (res2.statusCode === 401) {
        renderAuthState({ state: "sign_in_required", session: null, message: res2.message });
      }
      showStatus("error", "Preview check failed", res2.message);
      return false;
    }
    renderContractsBackendResult(res2.data);
    if (res2.data.replayed) {
      hasDryRunPreview = false;
      showStatus(
        "success",
        "Already saved previously",
        res2.data.message || "This batch was already imported. The existing result is shown below."
      );
      return false;
    }
    hasDryRunPreview = true;
    showStatus(
      "success",
      "Preview ready \u2014 nothing saved yet",
      "Review matched records below, then click Save."
    );
    return true;
  }
  const reportPayload = pendingReportText || getActiveReportPayload();
  if (!reportPayload.trim()) return false;
  pendingReportText = reportPayload;
  showStatus("working", "Checking status report\u2026");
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
    res.data.summary.rows === 0 ? "No matching records found on this page." : "Review matched records below, then click Save."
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
    if (!hasDryRunPreview) {
      const okToProceed = await runBackendPreviewCheck();
      if (!okToProceed) return;
    }
    if (activeMode === "contracts_table") {
      const pkg = pendingContractsPkg;
      if (!pkg) return;
      showStatus("working", "Saving contracts to Travel Agency System\u2026");
      const res2 = await submitLmisContractsImport({ session: authSession, pkg, dryRun: false });
      if (!res2.ok || !res2.data) {
        if (res2.statusCode === 401) {
          renderAuthState({ state: "sign_in_required", session: null, message: res2.message });
        }
        showStatus("error", "Save failed", res2.message);
        return;
      }
      renderContractsBackendResult(res2.data);
      hasDryRunPreview = false;
      if (res2.data.replayed) {
        showStatus(
          "success",
          "Batch already saved",
          res2.data.message || "This batch was already imported. The existing result is shown below."
        );
        return;
      }
      const statusChangeCount = res2.data.rows.filter(
        (r) => r.issued_now === true || (r.result === "changed" || r.result === "updated") && r.issued_now !== false && !(r.already_issued && !r.issued_now) && !(r.labor_id_replaced && (!r.previous_status || String(r.previous_status).trim().toLowerCase() === String(r.lmis_status || "Issued").trim().toLowerCase()))
      ).length;
      const alreadyCount = (res2.data.summary.already_changed ?? 0) + (res2.data.summary.already_issued ?? 0);
      const notFoundCount = res2.data.summary.not_found ?? 0;
      const issueCount = (res2.data.summary.needs_attention ?? 0) + (res2.data.summary.needs_review ?? 0) + (res2.data.summary.labor_id_conflict ?? 0) + (res2.data.summary.failed ?? 0) + (res2.data.summary.invalid ?? 0);
      const summaryParts = [
        `${statusChangeCount} status change(s)`,
        `${alreadyCount} already Issued`,
        ...notFoundCount > 0 ? [`${notFoundCount} not found`] : [],
        ...issueCount > 0 ? [`${issueCount} need attention`] : []
      ];
      showStatus(
        "success",
        issueCount > 0 && statusChangeCount === 0 ? "Saved with attention needed" : "Saved to Travel Agency System",
        res2.data.message || summaryParts.join(" \u2022 ")
      );
      void notifyOpenAgencyTabsOfImport(authSession.agencyOrigin);
      return;
    }
    const reportPayload = pendingReportText || getActiveReportPayload();
    if (!reportPayload.trim()) return;
    showStatus("working", "Saving status report\u2026");
    const res = await submitLmisReportImport({
      session: authSession,
      report: reportPayload,
      dryRun: false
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
      `${changed} status change(s) \u2022 ${unchanged} unchanged \u2022 ${notFound} not found${issuedInLmis > 0 ? ` \u2022 ${issuedInLmis} issued in LMIS` : ""}`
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
      message: "Checking agency session\u2026"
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
    message: "Signing in\u2026"
  });
  const res = await signInExtensionWithCredentials({
    agencyOrigin,
    email,
    password: pwd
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
  renderModeAPreview();
});
btnPreviewToggle?.addEventListener("click", () => void handleOpenPreview());
btnPreviewBack?.addEventListener("click", () => setPreviewView(false));
btnSaveImport?.addEventListener("click", () => void handleSaveToSystem());
btnCopyFallback?.addEventListener("click", async () => {
  if (activeMode === "contracts_table") {
    const pkg = pendingContractsPkg || buildCurrentContractsPackage();
    if (!pkg) return;
    const copied2 = await copyText(JSON.stringify(pkg, null, 2));
    showStatus(
      copied2 ? "success" : "error",
      copied2 ? `${pkg.records.length} record(s) copied` : "Could not copy",
      copied2 ? "Copied to clipboard for manual paste." : "Clipboard access failed."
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
//# sourceMappingURL=popup.js.map
