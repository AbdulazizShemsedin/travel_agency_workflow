import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  parseLmisContractsInput,
  formatReadOnlyLmisStatus,
  formatReadOnlyLaborId,
  resolveApplicantsLmisStatus,
} from "../src/lib/lmis/contractsImport";
import {
  calculateElapsedCalendarDays,
  formatElapsedDuration,
} from "../src/lib/api/v2/medical";
import { fetchOperationalWorkspaceDataV2 } from "../src/lib/api/v2/operational";
import {
  getLmisImportV2,
  importLmisContractsV2,
  importLmisReportV2,
  listLmisChecksV2,
  listLmisImportsV2,
} from "../src/lib/api/v2/lmisImport";
import { updateLmisIssueDateV2 } from "../src/lib/api/v2/clearance";
import {
  getReminderSettingsV2,
  updateReminderSettingsV2,
  validateReminderDays,
} from "../src/lib/api/v2/settings";
import {
  buildLmisStatusToastPayloads,
  extractLmisStatusChangesFromImport,
  extractLmisStatusChangesFromReport,
  importSummaryMayHaveStatusChanges,
  resetLmisWatcherSession,
  selectNewImportsToInspect,
} from "../src/lib/notifications/lmisStatusNotifications";
import {
  classifyNotificationPriority,
  resolveNotificationTarget,
} from "../src/lib/notifications/presentation";
import {
  isAuthorizedPortalDomain,
  extractPortalHostname,
  buildOriginPermissionPattern,
} from "../lmis-contracts-extension/src/lib/collectorConfig";
import {
  scanPageForContractsTables,
  extractContractRows,
  mergeContractRowBatches,
  buildContractsExportPackage,
  buildContractsCsvString,
  stepContractsGridPage,
} from "../lmis-contracts-extension/src/lib/contractsDomScanner";
import { scanPageForApplicantDetail } from "../lmis-contracts-extension/src/lib/applicantDetailScanner";
import { scanPageForLmisReport } from "../lmis-contracts-extension/src/lib/statusReportScanner";
import {
  buildStructuredDetailReportPayload,
  buildUnifiedContractsPackage,
  buildUnifiedDetailPackage,
  submitLmisContractsImport,
  submitLmisReportImport,
} from "../lmis-contracts-extension/src/lib/agencyClient";
import {
  clearAuthDiagnostics,
  detectExistingSession,
  getAuthDiagnostics,
  signInExtensionWithCredentials,
  signOutExtensionSession,
} from "../lmis-contracts-extension/src/lib/extensionAuth";

// Minimal lightweight DOM mock supporting querySelector/querySelectorAll/closest/attributes/textContent
interface MockAttrs {
  [k: string]: string;
}

class MockElement {
  tagName: string;
  attrs: MockAttrs;
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  style: Record<string, string> = {};
  scrollHeight = 0;
  clientHeight = 0;
  scrollTop = 0;
  disabled = false;
  clicked = false;
  private _text = "";

  constructor(tagName: string, attrs: MockAttrs = {}, text = "") {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this._text = text;
  }

  get classList() {
    const classes = (this.attrs.class || "").split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => classes.includes(c),
    };
  }

  append(...nodes: MockElement[]) {
    for (const n of nodes) {
      n.parentElement = this;
      this.children.push(n);
    }
    return this;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join(" ");
  }

  set textContent(v: string) {
    this._text = v;
  }

  get previousElementSibling(): MockElement | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? this.parentElement.children[idx - 1] : null;
  }

  get nextElementSibling(): MockElement | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentElement.children.length
      ? this.parentElement.children[idx + 1]
      : null;
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  click() {
    this.clicked = true;
  }

  matchesSingle(selector: string): boolean {
    const s = selector.trim();
    if (!s) return false;
    if (s === "*") return true;
    if (s.startsWith(":scope > ")) {
      return this.matchesSingle(s.slice(":scope > ".length));
    }
    const attrMatch = s.match(/^([a-zA-Z0-9_-]*)\[([a-zA-Z0-9_-]+)(?:=(?:'([^']*)'|"([^"]*)"))?\]$/);
    if (attrMatch) {
      const [, tag, attr, q1, q2] = attrMatch;
      if (tag && this.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      const val = this.getAttribute(attr);
      if (val === null) return false;
      const expected = q1 ?? q2;
      return expected === undefined ? true : val === expected;
    }
    const containsAttr = s.match(/^\[class\*='([^']+)'\]$/);
    if (containsAttr) {
      return (this.attrs.class || "").includes(containsAttr[1]);
    }
    if (s.startsWith(".")) {
      const clsParts = s.slice(1).split(".");
      if (clsParts.some((part) => part.includes("["))) {
        const dotBase = s.slice(1).split("[")[0];
        return this.classList.contains(dotBase);
      }
      return clsParts.every((c) => this.classList.contains(c));
    }
    return this.tagName.toLowerCase() === s.toLowerCase();
  }

  matches(selectorGroup: string): boolean {
    return selectorGroup.split(",").some((part) => {
      const p = part.trim();
      if (p.includes(" ")) {
        const parts = p.split(/\s+/);
        if (parts.length === 2 && !p.startsWith(":scope")) {
          const [ancSel, selfSel] = parts;
          if (!this.matchesSingle(selfSel)) return false;
          let cur = this.parentElement;
          while (cur) {
            if (cur.matchesSingle(ancSel)) return true;
            cur = cur.parentElement;
          }
          return false;
        }
      }
      return this.matchesSingle(p);
    });
  }

  closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorGroup: string): MockElement[] {
    const selectors = selectorGroup.split(",").map((s) => s.trim()).filter(Boolean);
    const results: MockElement[] = [];

    const walk = (node: MockElement, depth: number) => {
      for (const child of node.children) {
        const directOnly = selectors.every((s) => s.startsWith(":scope > "));
        if (!directOnly || depth === 0) {
          if (child.matches(selectorGroup)) {
            results.push(child);
          }
        }
        walk(child, depth + 1);
      }
    };
    walk(this, 0);
    return results;
  }

  querySelector(selectorGroup: string): MockElement | null {
    return this.querySelectorAll(selectorGroup)[0] || null;
  }
}

function el(tag: string, attrs: MockAttrs = {}, childrenOrText: Array<MockElement | string> | string = []) {
  const node = new MockElement(tag, attrs, typeof childrenOrText === "string" ? childrenOrText : "");
  if (Array.isArray(childrenOrText)) {
    for (const c of childrenOrText) {
      if (typeof c === "string") {
        node.textContent = (node.textContent + " " + c).trim();
      } else {
        node.append(c);
      }
    }
  }
  return node;
}

function makeDoc(params: { href: string; title: string; bodyChildren: MockElement[] }) {
  const body = el("body", {}, params.bodyChildren);
  const url = new URL(params.href);
  return {
    title: params.title,
    body,
    location: { href: params.href, pathname: url.pathname, hostname: url.hostname },
    querySelector: (s: string) => body.querySelector(s),
    querySelectorAll: (s: string) => body.querySelectorAll(s),
  } as unknown as Document;
}

describe("Adaptive Ethiopian LMIS Extension & Bulk Contracts Import", () => {
  test("approved host allowlist handles subdomains, extra hosts, and blocks unknown sites", () => {
    assert.equal(isAuthorizedPortalDomain("https://lmis.gov.et/portal/contracts?page=2"), true);
    assert.equal(isAuthorizedPortalDomain("https://agency.elmis.gov.et/dashboard"), true);
    assert.equal(isAuthorizedPortalDomain("https://random-phishing-site.example.com/contracts"), false);
    assert.equal(
      isAuthorizedPortalDomain("https://mirror-lmis.ethiopia.example/view", ["mirror-lmis.ethiopia.example"]),
      true
    );
    assert.equal(extractPortalHostname("chrome://extensions"), "");
    assert.equal(buildOriginPermissionPattern("https://mirror.lmis.test/a/b"), "https://mirror.lmis.test/*");
  });

  test("detects Contracts table across alternate URL paths, reordered columns, and alias labels without confusing Return Status", () => {
    const doc = makeDoc({
      href: "https://portal.lmis.gov.et/employment/worker-contracts?tab=active&p=3",
      title: "LMIS Portal - Contracts",
      bodyChildren: [
        el("h2", {}, "Employment Contracts List"),
        el("table", { id: "dynamic-grid-99" }, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", {}, "Passport Number"),
              el("th", {}, "Return Information"),
              el("th", {}, "Worker Name"),
              el("th", {}, "Occupation"),
              el("th", {}, "Labour ID"),
            ]),
          ]),
          el("tbody", {}, [
            el("tr", {}, [
              el("td", {}, "eq1991143"),
              el("td", {}, "Normal Return"),
              el("td", {}, "FOZIYA AMAN BUSSER"),
              el("td", {}, "Housemaid"),
              el("td", {}, "LBR-990112"),
            ]),
            el("tr", {}, [
              el("td", {}, "EP4421001"),
              el("td", {}, "Pending Return"),
              el("td", {}, "SEBLE TEKLE"),
              el("td", {}, "Domestic Worker"),
              el("td", {}, "LBR-990113"),
            ]),
          ]),
        ]),
      ],
    });

    const scan = scanPageForContractsTables({}, doc);
    assert.equal(scan.candidates.length, 1);
    const cand = scan.candidates[0];
    assert.equal(cand.confidence, "high");
    assert.equal(cand.hasContractsContext, true);
    assert.deepEqual(cand.unresolvedRequiredFields, []);

    const built = extractContractRows(cand, cand.autoMapping);
    assert.equal(built.records.length, 2);
    assert.deepEqual(built.records[0], {
      line: 1,
      labor_name: "FOZIYA AMAN BUSSER",
      labor_id: "LBR-990112",
      job_position: "Housemaid",
      passport_no: "EQ1991143",
      return_status: "Normal Return",
    });
    assert.equal(built.records[1].return_status, "Pending Return");
  });

  test("extracts ARIA grid and JS div-grid layouts plus detects pagination/virtual scroll and merges pages cleanly", () => {
    const nextBtn = el("button", {}, "Next");
    const scrollBox = el("div", { style: "" });
    scrollBox.scrollHeight = 900;
    scrollBox.clientHeight = 300;
    scrollBox.style.overflowY = "auto";

    const ariaGrid = el("div", { role: "grid", "aria-label": "Contracts" }, [
      el("div", { role: "row" }, [
        el("div", { role: "columnheader" }, "Labor Name"),
        el("div", { role: "columnheader" }, "Labor ID"),
        el("div", { role: "columnheader" }, "Passport No"),
        el("div", { role: "columnheader" }, "Job Position"),
        el("div", { role: "columnheader" }, "Return Status"),
      ]),
      el("div", { role: "row" }, [
        el("div", { role: "gridcell" }, "AMINA HASSEN"),
        el("div", { role: "gridcell" }, "LBR-1001"),
        el("div", { role: "gridcell" }, "EP10001"),
        el("div", { role: "gridcell" }, "Housemaid"),
        el("div", { role: "gridcell" }, "No"),
      ]),
    ]);
    scrollBox.append(ariaGrid);

    const wrapper = el("section", {}, [
      el("h1", {}, "Contracts"),
      scrollBox,
      nextBtn,
    ]);

    const doc = makeDoc({
      href: "https://elmis.gov.et/spa#/contracts",
      title: "ELMIS",
      bodyChildren: [wrapper],
    });

    const scan = scanPageForContractsTables({}, doc);
    assert.equal(scan.candidates.length, 1);
    assert.equal(scan.candidates[0].structureType, "aria_grid");
    assert.equal(scan.candidates[0].confidence, "high");
    assert.equal(scan.candidates[0].paginationDetected, true);
    assert.equal(scan.candidates[0].virtualScrollDetected, true);

    const page1 = extractContractRows(scan.candidates[0], scan.candidates[0].autoMapping).records;
    const step = stepContractsGridPage(doc);
    assert.equal(step.advanced, true);
    assert.equal(step.mode, "pagination");
    assert.equal(nextBtn.clicked, true);

    const merged = mergeContractRowBatches(page1, [
      page1[0], // duplicate across page boundary should dedupe
      {
        line: 1,
        labor_name: "KEDIJA OMER",
        labor_id: "LBR-1002",
        job_position: "Caregiver",
        passport_no: "EP10002",
        return_status: "No",
      },
    ]);
    assert.equal(merged.addedCount, 1);
    assert.equal(merged.merged.length, 2);
    assert.equal(merged.merged[1].line, 2);

    // Also verify JS div-grid layout
    const divGridDoc = makeDoc({
      href: "https://elmis.gov.et/portal/view-contracts",
      title: "Contracts",
      bodyChildren: [
        el("div", { class: "contracts-table" }, [
          el("div", { "data-row": "header" }, [
            el("div", {}, "Employee Name"),
            el("div", {}, "Worker ID"),
            el("div", {}, "Passport"),
            el("div", {}, "Position"),
            el("div", {}, "Return"),
          ]),
          el("div", { "data-row": "item" }, [
            el("div", {}, "SELAMAWIT BELETE"),
            el("div", {}, "LB-5011"),
            el("div", {}, "EP50110"),
            el("div", {}, "Cook"),
            el("div", {}, "Returned"),
          ]),
        ]),
      ],
    });
    const divScan = scanPageForContractsTables({}, divGridDoc);
    assert.equal(divScan.candidates.length, 1);
    assert.equal(divScan.candidates[0].structureType, "div_grid");
    assert.equal(divScan.candidates[0].confidence, "high");
  });

  test("does NOT classify unrelated table as high-confidence Contracts table, and supports remembered column mappings", () => {
    // 1. Unrelated Embassies / Applicant Directory table with Name + Passport No but NO Labor ID or Contracts context
    const unrelatedDoc = makeDoc({
      href: "https://lmis.gov.et/directory/medical-check",
      title: "Medical Checkup Schedule",
      bodyChildren: [
        el("h2", {}, "Medical Schedule"),
        el("table", {}, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", {}, "Applicant Name"),
              el("th", {}, "Passport No"),
              el("th", {}, "Clinic"),
            ]),
          ]),
          el("tbody", {}, [
            el("tr", {}, [
              el("td", {}, "HANA TESFAYE"),
              el("td", {}, "EP555111"),
              el("td", {}, "Addis Clinic"),
            ]),
          ]),
        ]),
      ],
    });

    const unrelatedScan = scanPageForContractsTables({}, unrelatedDoc);
    assert.equal(unrelatedScan.candidates.length, 1);
    assert.notEqual(unrelatedScan.candidates[0].confidence, "high");
    assert.ok(unrelatedScan.candidates[0].unresolvedRequiredFields.includes("laborId"));

    // 2. Unfamiliar column headers that cannot auto-map without user confirmation/memory
    const unfamiliarDoc = makeDoc({
      href: "https://lmis.gov.et/custom/view",
      title: "Contracts Archive",
      bodyChildren: [
        el("h2", {}, "Contracts"),
        el("table", {}, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", {}, "Col A"),
              el("th", {}, "Col B"),
              el("th", {}, "Passport No"),
              el("th", {}, "Col D"),
              el("th", {}, "Col E"),
            ]),
          ]),
          el("tbody", {}, [
            el("tr", {}, [
              el("td", {}, "MERON BEKELE"),
              el("td", {}, "LB-7788"),
              el("td", {}, "EP778899"),
              el("td", {}, "Nanny"),
              el("td", {}, "None"),
            ]),
          ]),
        ]),
      ],
    });

    const firstScan = scanPageForContractsTables({}, unfamiliarDoc);
    assert.equal(firstScan.candidates[0].confidence, "needs_mapping");
    assert.ok(firstScan.candidates[0].unresolvedRequiredFields.includes("laborId"));

    // Once user confirms mapping & remembers it for headerSignature
    const sig = firstScan.candidates[0].headerSignature;
    const rememberedScan = scanPageForContractsTables(
      {
        [sig]: {
          laborName: 0,
          laborId: 1,
          passportNo: 2,
          jobPosition: 3,
          returnStatus: 4,
        },
      },
      unfamiliarDoc
    );
    assert.equal(rememberedScan.candidates[0].confidence, "high");
    assert.equal(rememberedScan.candidates[0].mappingSource, "remembered");
    const rebuilt = extractContractRows(
      rememberedScan.candidates[0],
      rememberedScan.candidates[0].autoMapping
    );
    assert.equal(rebuilt.records[0].labor_id, "LB-7788");
    assert.equal(rebuilt.records[0].job_position, "Nanny");
  });

  const collected = [
    {
      line: 1,
      labor_name: "FOZIYA AMAN BUSSER",
      labor_id: "EF13195427",
      job_position: "House Maid",
      passport_no: "EQ1991143",
      return_status: "Active",
    },
    {
      line: 2,
      labor_name: "ZAHRA ALI",
      labor_id: "00990115",
      job_position: "House Maid",
      passport_no: "EP20002",
      return_status: "No",
    },
  ];
  const exportCollected = () =>
    buildContractsExportPackage({
      sourceHost: "lmis.gov.et",
      sourceUrl: "https://lmis.gov.et/contracts",
      mappingMode: "auto",
      records: collected,
    });
  const expectedRecords = [
    { labor_name: "FOZIYA AMAN BUSSER", labor_id: "EF13195427", job_position: "House Maid", passport_number: "EQ1991143" },
    { labor_name: "ZAHRA ALI", labor_id: "00990115", job_position: "House Maid", passport_number: "EP20002" },
  ];

  test("the extension's copy carries the import contract, with a new batch_id each time and no Return Status", () => {
    const bundle = exportCollected();
    assert.equal(bundle.source, "ethiopian_lmis_contracts");
    assert.equal(bundle.format_version, 1);
    assert.deepEqual(bundle.records, expectedRecords);
    assert.notEqual(bundle.batch_id, exportCollected().batch_id);

    const parsed = parseLmisContractsInput(JSON.stringify(bundle));
    assert.deepEqual(parsed.parseErrors, []);
    assert.equal(parsed.batchId, bundle.batch_id);
    assert.equal(parsed.extractedAt, bundle.extracted_at);
    assert.deepEqual(parsed.rows, expectedRecords);
  });

  test("the parser reads CSV, TSV and copies from the first extension version", () => {
    assert.deepEqual(parseLmisContractsInput("\uFEFF" + buildContractsCsvString(collected)).rows, expectedRecords);

    const oldCopy = { format: "ethiopian_lmis_contracts_v1", exported_at: "2026-12-11T12:00:00Z", records: collected };
    const parsedOld = parseLmisContractsInput(JSON.stringify(oldCopy));
    assert.equal(parsedOld.batchId, undefined);
    assert.deepEqual(parsedOld.rows, expectedRecords);

    // An empty first cell must not shift the columns.
    const tsv = "Labor Name\tLabor ID\tJob Position\tPassport No\n\tEF1\tCook\tep 300-03";
    assert.deepEqual(parseLmisContractsInput(tsv).rows, [
      { labor_name: "", labor_id: "EF1", job_position: "Cook", passport_number: "EP30003" },
    ]);

    assert.equal(parseLmisContractsInput("Name,Clinic\nHANA,Addis").parseErrors.length, 1);
    const tooMany = JSON.stringify({ records: Array.from({ length: 1001 }, () => collected[0]) });
    assert.equal(parseLmisContractsInput(tooMany).parseErrors.length, 1);
  });

  test("import, history and details call the live operations with the documented fields", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: any }> = [];
    const result = { import: null, batch_id: "b1", dry_run: true, summary: { total: 0 }, rows: [] };
    globalThis.fetch = (async (url: any, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : undefined;
      if (String(url).includes("clearance")) calls.push({ url: String(url), body });
      const message = body?.op === "list_lmis_imports" ? [] : body?.op ? result : { csrf_token: "t" };
      return new Response(JSON.stringify({ message }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      const params = { batchId: "b1", extractedAt: "2026-12-11T12:00:00Z", records: expectedRecords };
      await importLmisContractsV2({ ...params, dryRun: true });
      await importLmisContractsV2(params);
      await listLmisImportsV2();
      await getLmisImportV2("LMI-1");
    } finally {
      globalThis.fetch = originalFetch;
    }
    const sent = {
      op: "import_lmis_contracts",
      source: "ethiopian_lmis_contracts",
      format_version: 1,
      batch_id: "b1",
      extracted_at: "2026-12-11T12:00:00Z",
      records: expectedRecords,
    };
    assert.deepEqual(calls.map((c) => c.body), [
      { ...sent, dry_run: 1 },
      sent,
      { op: "list_lmis_imports" },
      { op: "get_lmis_import", import: "LMI-1" },
    ]);
    assert.ok(calls[0].url.endsWith("agency_tracking.api.clearance.write"));
    assert.ok(calls[2].url.endsWith("agency_tracking.api.clearance.read"));
  });

  test("UI removes individual manual LMIS Issued controls and places global bulk import above table", () => {
    const followUpSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/FollowUpWorkspace.tsx"),
      "utf8"
    );
    const appFollowUpSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/ApplicantFollowUpWorkspace.tsx"),
      "utf8"
    );
    const manifestSrc = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension/manifest.json"),
      "utf8"
    );
    const collectorPopupSrc = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension/src/popup/popup.html"),
      "utf8"
    );
    const oldManifestSrc = fs.readFileSync(
      path.join(process.cwd(), "travel-agency-extension/manifest.json"),
      "utf8"
    );
    const bulkModalSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/LmisBulkImportModal.tsx"),
      "utf8"
    );
    const oldPopupSrc = fs.readFileSync(
      path.join(process.cwd(), "travel-agency-extension/src/popup/popup.html"),
      "utf8"
    );

    assert.equal(bulkModalSrc.includes("never overwrites a different one"), false);
    assert.ok(bulkModalSrc.includes("labor_id_replaced"));
    assert.ok(bulkModalSrc.includes("Labor ID corrected"));
    assert.ok(bulkModalSrc.includes("labor_id_conflict"));
    assert.ok(bulkModalSrc.includes("issued_now"));
    assert.ok(bulkModalSrc.includes("already_issued"));
    assert.ok(bulkModalSrc.includes("\"applicant\""));
    assert.ok(bulkModalSrc.includes("\"v2_clearance_queue\""));

    assert.ok(followUpSrc.includes("Import Issued Records from LMIS"));
    assert.equal(followUpSrc.includes("LMIS_SELECTABLE_WORKING_STATUSES"), false);
    assert.equal(followUpSrc.includes("setLmisStatusV2"), false);
    assert.equal(appFollowUpSrc.includes("LMIS_SELECTABLE_WORKING_STATUSES"), false);
    assert.equal(appFollowUpSrc.includes("setLmisStatusV2"), false);
    assert.equal(appFollowUpSrc.includes("isLmisFinishOpen"), false);
    assert.equal(appFollowUpSrc.includes("isLmisRejectOpen"), false);
    assert.ok(appFollowUpSrc.includes("handleSaveLmisIssueDate"));
    assert.ok(appFollowUpSrc.includes("updateLmisIssueDateV2"));

    // Read-only fallback labels
    assert.equal(formatReadOnlyLmisStatus(""), "Awaiting LMIS import");
    assert.equal(formatReadOnlyLmisStatus("Pending"), "Awaiting LMIS import");
    assert.equal(formatReadOnlyLmisStatus("Issued"), "ISSUED");
    assert.equal(formatReadOnlyLaborId(""), "Not yet available");
    assert.equal(formatReadOnlyLaborId("EF1400999"), "EF1400999");

    // New extension isolation, branding & host-permission checks (normal session auth, no cookies/externally_connectable)
    const manifestJson = JSON.parse(manifestSrc);
    assert.equal(manifestJson.name, "Ethio-LMIS Contracts Collector");
    assert.equal(manifestSrc.includes("<all_urls>"), false);
    assert.equal(Boolean(manifestJson.content_scripts), false);
    assert.equal(Boolean(manifestJson.externally_connectable), false);
    assert.equal(manifestJson.permissions.includes("cookies"), false);
    assert.ok(
      manifestJson.host_permissions.includes("https://travel-agency-workflow-c9cp.vercel.app/*")
    );
    assert.equal(collectorPopupSrc.includes("Autofill"), false);
    assert.equal(collectorPopupSrc.includes("Selected Applicant"), false);

    // Old extension stays separate and untouched
    assert.equal(JSON.parse(oldManifestSrc).name, "Travel Agency Assistant");
    assert.equal(oldPopupSrc.includes("LMIS Contracts"), false);
  });
});

function buildApplicantDetailMockDoc(opts: {
  issuedMode: "completed" | "pending" | "unknown" | "conflicting";
  includePassport?: boolean;
  includeExplicitLaborId?: boolean;
}) {
  const doc = {
    location: { href: "https://lmis.gov.et/applicant/1654982" },
    title: "Ethiopian LMIS — Applicant Process Timeline",
    body: el("body", {}, [
      el("aside", {}, [
        el("h1", {}, ["SELAMAWIT BEKELE WORKU"]),
        el("p", {}, ["1654982"]),
        el("dl", {}, [
          ...(opts.includeExplicitLaborId
            ? [
                el("div", {}, [
                  el("dt", {}, ["Labor ID"]),
                  el("dd", {}, ["EF14009876"]),
                ]),
              ]
            : []),
          ...(opts.includePassport !== false
            ? [
                el("div", {}, [
                  el("dt", {}, ["Passport No"]),
                  el("dd", {}, ["EQ7788990"]),
                ]),
              ]
            : []),
          el("div", {}, [el("dt", {}, ["Job Position"]), el("dd", {}, ["House Maid"])]),
          el("div", {}, [el("dt", {}, ["Gender"]), el("dd", {}, ["Female"])]),
          el("div", {}, [el("dt", {}, ["Phone"]), el("dd", {}, ["+251-911-000-112"])]),
          el("div", {}, [el("dt", {}, ["Date of Birth"]), el("dd", {}, ["2000-04-12"])]),
          el("div", {}, [el("dt", {}, ["Medical"]), el("dd", {}, ["FIT"])]),
        ]),
      ]),
      el("section", {}, [
        el("h2", {}, ["Process Timeline"]),
        el("div", {}, ["Employment Contract"]),
        el("div", {}, ["Contract Information"]),
        el("div", {}, ["Flight Ticket"]),
        el("div", {}, ["Documents"]),
        el("div", {}, ["Payment"]),
      ]),
      el("aside", { "aria-label": "Process Timeline" }, [
        el("ol", {}, [
          el("li", { "data-status": "completed", "aria-checked": "true" }, [
            el("p", {}, ["Submitted on"]),
            el("p", {}, ["2026-11-28"]),
          ]),
          el("li", { "data-status": "completed", "aria-checked": "true" }, [
            el("p", {}, ["Payment Verified on"]),
            el("p", {}, ["2026-12-01"]),
          ]),
          el("li", { "data-status": "completed", "aria-checked": "true" }, [
            el("p", {}, ["Checked on"]),
            el("p", {}, ["2026-12-03"]),
          ]),
          el("li", { "data-status": "completed", "aria-checked": "true" }, [
            el("p", {}, ["Verified on"]),
            el("p", {}, ["2026-12-05"]),
          ]),
          opts.issuedMode === "completed"
            ? el("li", { "data-milestone": "issued-on", "data-status": "completed", "aria-checked": "true" }, [
                el("span", {}, ["✓"]),
                el("p", {}, ["Issued on"]),
                el("p", {}, ["2026-12-10"]),
              ])
            : opts.issuedMode === "pending"
            ? el("li", { "data-milestone": "issued-on", "data-status": "pending", "aria-checked": "false" }, [
                el("p", {}, ["Issued on"]),
                el("p", {}, ["Pending"]),
              ])
            : opts.issuedMode === "conflicting"
            ? el("li", { "data-milestone": "issued-on", "data-status": "completed" }, [
                el("p", {}, ["Issued on"]),
                el("p", {}, ["Pending 2026-12-10"]),
              ])
            : el("li", { "data-milestone": "issued-on" }, [
                el("p", {}, ["Issued on"]),
                el("p", {}, ["Status unavailable"]),
              ]),
          el("li", { "data-status": "pending", "aria-checked": "false" }, [
            el("p", {}, ["Departed on"]),
            el("p", {}, ["Pending"]),
          ]),
        ]),
      ]),
    ]),
  };
  return doc as unknown as Document;
}

describe("Mode B applicant detail recognition, unified packages & extension auth", () => {
  test("detects Issued on completed state, extracts minimal safe fields, and ignores unlabeled ref as Labor ID", () => {
    const completedScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({
        issuedMode: "completed",
        includePassport: true,
        includeExplicitLaborId: false,
      })
    );
    assert.equal(completedScan.isApplicantDetailPage, true);
    assert.equal(completedScan.issuedMilestoneState, "completed");
    assert.equal(completedScan.issuedDate, "2026-12-10");
    assert.equal(completedScan.applicant.fullName, "SELAMAWIT BEKELE WORKU");
    assert.equal(completedScan.applicant.passportNumber, "EQ7788990");
    assert.equal(completedScan.applicant.jobPosition, "House Maid");
    assert.equal(completedScan.applicant.laborId, "");
    assert.equal(completedScan.applicant.unclassifiedReference, "1654982");
    assert.equal(completedScan.needsAdditionalVerification, false);
    assert.equal("phone" in (completedScan.applicant as any), false);
    assert.equal("gender" in (completedScan.applicant as any), false);
  });

  test("marks pending, unknown, and conflicting Issued on states conservatively and never falsely emits Issued", () => {
    const pendingScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({ issuedMode: "pending", includeExplicitLaborId: true })
    );
    assert.equal(pendingScan.issuedMilestoneState, "pending");
    assert.equal(pendingScan.applicant.laborId, "EF14009876");

    const unknownScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({ issuedMode: "unknown" })
    );
    assert.equal(unknownScan.issuedMilestoneState, "pending");

    const conflictScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({ issuedMode: "conflicting" })
    );
    assert.equal(conflictScan.issuedMilestoneState, "pending");

    const noIdScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({
        issuedMode: "completed",
        includePassport: false,
        includeExplicitLaborId: false,
      })
    );
    assert.equal(noIdScan.needsAdditionalVerification, true);
    assert.equal(noIdScan.applicant.laborId, "");
    assert.equal(noIdScan.applicant.passportNumber, "");
    assert.equal(noIdScan.applicant.unclassifiedReference, "1654982");

    // Package builder refuses to include non-completed Issued records
    const blockedPkg = buildUnifiedDetailPackage({
      sourceHost: "lmis.gov.et",
      scan: pendingScan,
    });
    assert.equal(blockedPkg.source_mode, "applicant_detail");
    assert.equal(blockedPkg.records.length, 0);
  });

  test("parseLmisContractsInput supports unified applicant_detail package and rejects unconfirmed detail imports", () => {
    const completedScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({
        issuedMode: "completed",
        includePassport: true,
        includeExplicitLaborId: true,
      })
    );
    const detailPkg = buildUnifiedDetailPackage({
      sourceHost: "lmis.gov.et",
      scan: completedScan,
    });
    const parsed = parseLmisContractsInput(JSON.stringify(detailPkg));
    assert.equal(parsed.parseErrors.length, 0);
    assert.equal(parsed.sourceMode, "applicant_detail");
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].passport_number, "EQ7788990");
    assert.equal(parsed.rows[0].labor_id, "EF14009876");
    assert.equal(parsed.rows[0].issued_date, "2026-12-10");

    const rejectedDetail = parseLmisContractsInput(
      JSON.stringify({
        ...detailPkg,
        source_evidence: { issued_milestone_state: "pending" },
      })
    );
    assert.ok(rejectedDetail.parseErrors.length > 0);
    assert.equal(rejectedDetail.rows.length, 0);

    // Contracts wrapper preserves contracts_table source_mode
    const contractsPkg = buildUnifiedContractsPackage({
      sourceHost: "lmis.gov.et",
      sourceUrl: "https://lmis.gov.et/contracts",
      mappingMode: "auto",
      records: [
        {
          line: 1,
          labor_name: "TEST",
          labor_id: "EF1",
          job_position: "House Maid",
          passport_no: "EP1",
          return_status: "",
        },
      ],
    });
    assert.equal(contractsPkg.source_mode, "contracts_table");
    assert.equal(contractsPkg.records[0].passport_number, "EP1");
  });

  test("reuses active agency session automatically, authenticates via /api/method/login, and logs out via /api/method/logout", async () => {
    const calls: Array<{ url: string; method: string; credentials?: string; csrf?: string; body?: any }> = [];
    let isLoggedIn = true;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      const method = String(init?.method || "GET");
      const headers = (init?.headers || {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({
        url: urlStr,
        method,
        credentials: init?.credentials,
        csrf: headers["X-Frappe-CSRF-Token"],
        body,
      });

      const op = new URLSearchParams(urlStr.split("?")[1] || "").get("op") || body?.op;

      if (op === "get_current_user") {
        // Simulate real Frappe behavior: authenticated POST without CSRF throws 400 Invalid Request!
        if (method === "POST" && isLoggedIn && !headers["X-Frappe-CSRF-Token"]) {
          return new Response(
            JSON.stringify({ exc_type: "CSRFTokenError", message: "Invalid Request" }),
            { status: 400, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify(
            isLoggedIn
              ? {
                  message: {
                    user: "lmis@agency.com",
                    full_name: "LMIS Officer",
                    roles: ["LMIS Officer"],
                  },
                }
              : {}
          ),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (op === "get_csrf_token") {
        if (method === "POST" && isLoggedIn && !headers["X-Frappe-CSRF-Token"]) {
          return new Response(
            JSON.stringify({ exc_type: "CSRFTokenError", message: "Invalid Request" }),
            { status: 400, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ message: { csrf_token: "csrf_session_token" } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (urlStr.endsWith("/api/method/login")) {
        if (body?.usr === "lmis@agency.com" && body?.pwd === "valid-pass") {
          isLoggedIn = true;
          return new Response(JSON.stringify({ message: "Logged In" }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ message: "Invalid login credentials" }),
          { status: 401 }
        );
      }

      if (urlStr.endsWith("/api/method/logout")) {
        isLoggedIn = false;
        return new Response(JSON.stringify({ message: "Logged out" }), { status: 200 });
      }

      return new Response("{}", { status: 404 });
    }) as typeof fetch;

    try {
      // 1. Existing active browser session is reused automatically via GET (never hitting 400 CSRFTokenError)
      const autoDetected = await detectExistingSession("https://travel-agency-workflow-c9cp.vercel.app");
      assert.equal(autoDetected.state, "authenticated");
      assert.equal(autoDetected.reusedExistingSession, true);
      assert.equal(autoDetected.session?.user.email, "lmis@agency.com");
      assert.equal(calls[0].credentials, "include");
      assert.equal(calls[0].method, "GET");
      assert.equal(calls[0].url, "https://travel-agency-workflow-c9cp.vercel.app/api/method/agency_tracking.api.auth.read?op=get_current_user");
      assert.equal(calls[1].method, "GET");
      assert.equal(calls[1].url, "https://travel-agency-workflow-c9cp.vercel.app/api/method/agency_tracking.api.auth.read?op=get_csrf_token");

      // 2. Logout clears session with X-Frappe-CSRF-Token
      await signOutExtensionSession(autoDetected.session);
      const logoutCall = calls.find((c) => c.url.endsWith("/api/method/logout"));
      assert.ok(logoutCall);
      assert.equal(logoutCall?.csrf, "csrf_session_token");

      // 3. When Guest, prompts for normal login and rejects invalid credentials honestly
      const guestCheck = await detectExistingSession("https://travel-agency-workflow-c9cp.vercel.app");
      assert.equal(guestCheck.state, "sign_in_required");

      const badLogin = await signInExtensionWithCredentials({
        agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
        email: "lmis@agency.com",
        password: "wrong-password",
      });
      assert.equal(badLogin.state, "sign_in_required");
      assert.equal(badLogin.session, null);
      assert.equal(badLogin.message, "The email or password is incorrect.");

      // 4. Valid staff credentials authenticate via /api/method/login and verify get_current_user via GET
      const goodLogin = await signInExtensionWithCredentials({
        agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
        email: "lmis@agency.com",
        password: "valid-pass",
      });
      assert.equal(goodLogin.state, "authenticated");
      assert.equal(goodLogin.session?.user.email, "lmis@agency.com");
      const loginCall = calls.findLast((c) => c.url.endsWith("/api/method/login"));
      assert.deepEqual(loginCall?.body, { usr: "lmis@agency.com", pwd: "valid-pass" });

      // 5. Proxy 404 or /v1 redirect on GET stops without sending an unsafe POST fallback; diagnostics capture host
      clearAuthDiagnostics();
      const postAttempts: string[] = [];
      globalThis.fetch = (async (_u: any, init?: any) => {
        if ((init?.method || "GET") !== "GET") postAttempts.push(String(_u));
        return new Response("404 page not found", { status: 404 });
      }) as typeof fetch;
      const proxy404Res = await detectExistingSession("https://travel-agency-workflow-c9cp.vercel.app");
      assert.equal(postAttempts.length, 0);
      assert.equal(proxy404Res.state, "service_unavailable");
      assert.equal(proxy404Res.message, "The agency service is temporarily unavailable.");

      const diags = getAuthDiagnostics();
      assert.equal(diags.length, 1);
      assert.equal(diags[0].host, "travel-agency-workflow-c9cp.vercel.app");
      assert.equal(diags[0].errorType, "EndpointNotFound");
      assert.equal(diags[0].source, "proxy");
      const diagDump = JSON.stringify(diags);
      assert.equal(diagDump.includes("valid-pass"), false);
      assert.equal(diagDump.includes("csrf_session_token"), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("extension submits directly to clearance.write?op=import_lmis_contracts without tab/sessionStorage transport, and dry_run -> confirm preserves identical batch records", async () => {
    const extRoot = path.resolve(process.cwd(), "lmis-contracts-extension", "src");
    const popupSrc = fs.readFileSync(path.join(extRoot, "popup", "popup.ts"), "utf8");
    const clientSrc = fs.readFileSync(path.join(extRoot, "lib", "agencyClient.ts"), "utf8");
    const workerSrc = fs.readFileSync(path.join(extRoot, "background", "collectorWorker.ts"), "utf8");
    const followUpSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src", "components", "operational", "workspaces", "FollowUpWorkspace.tsx"),
      "utf8"
    );

    assert.equal(popupSrc.includes("sessionStorage"), false);
    assert.equal(clientSrc.includes("OPEN_AND_DELIVER_LMIS_IMPORT"), false);
    assert.equal(clientSrc.includes("sendPackageToAgencyImportPage"), false);
    assert.equal(workerSrc.includes("sessionStorage"), false);
    assert.equal(workerSrc.includes("OPEN_AND_DELIVER_LMIS_IMPORT"), false);
    assert.equal(followUpSrc.includes("LMIS_EXTENSION_HANDOFF"), false);
    assert.equal(followUpSrc.includes("sessionStorage"), false);

    // Dry-run preview followed by confirmation uses import_lmis_contracts identically without persistent draft ops or tab delivery
    const calls: Array<{ url: string; body: any }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : undefined;
      if (String(url).includes("clearance")) calls.push({ url: String(url), body });
      const message = body?.batch_id
        ? {
            import: body?.dry_run ? null : "LMI-99",
            batch_id: body.batch_id,
            dry_run: Boolean(body.dry_run),
            complete: true,
            replayed: false,
            summary: { total: 1, changed: 1, already_changed: 0, not_found: 0, needs_attention: 0 },
            rows: [],
          }
        : { csrf_token: "t" };
      return new Response(JSON.stringify({ message }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const pkg = buildUnifiedContractsPackage({
        sourceHost: "lmis.gov.et",
        sourceUrl: "https://lmis.gov.et/contracts",
        mappingMode: "auto",
        records: [
          {
            line: 1,
            labor_name: "SELAMAWIT BEKELE WORKU",
            labor_id: "EF14009876",
            job_position: "House Maid",
            passport_no: "EQ7788990",
            return_status: "",
          },
        ],
      });
      const session = {
        agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
        user: { email: "lmis@agency.com", fullName: "LMIS Officer", roles: ["LMIS Officer"] },
      };

      const dryRes = await submitLmisContractsImport({ session, pkg, dryRun: true });
      assert.equal(dryRes.ok, true);
      const confirmRes = await submitLmisContractsImport({ session, pkg, dryRun: false });
      assert.equal(confirmRes.ok, true);

      const batchId = "lmis-test-batch-1";
      await importLmisContractsV2({
        batchId,
        sourceMode: "applicant_detail",
        records: [
          {
            labor_name: "SELAMAWIT BEKELE WORKU",
            labor_id: "EF14009876",
            job_position: "House Maid",
            passport_number: "EQ7788990",
            issued_date: "2026-12-10",
          },
        ],
        dryRun: true,
      });
      await importLmisContractsV2({
        batchId,
        sourceMode: "applicant_detail",
        records: [
          {
            labor_name: "SELAMAWIT BEKELE WORKU",
            labor_id: "EF14009876",
            job_position: "House Maid",
            passport_number: "EQ7788990",
            issued_date: "2026-12-10",
          },
        ],
        dryRun: false,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    assert.equal(calls.length, 4);
    assert.equal(calls[0].body.dry_run, 1);
    assert.equal("dry_run" in calls[1].body, false);
    assert.equal(calls[0].body.batch_id, calls[1].body.batch_id);
    assert.deepEqual(calls[0].body.records, calls[1].body.records);
    assert.equal(calls[2].body.dry_run, 1);
    assert.equal("dry_run" in calls[3].body, false);
    assert.equal("source_mode" in calls[2].body, false);
    assert.deepEqual(calls[2].body.records, calls[3].body.records);
    assert.equal(calls[2].body.records[0].issued_date, "2026-12-10");
  });

  test("scanPageForLmisReport, extension direct import_lmis_contracts / import_lmis_report, list_lmis_checks, set_lmis_issue_date, and centralized reminders conform to backend spec", async () => {
    // 1. Report scanner extracts structured rows on status tables & falls back to page text on detail views
    const reportTableDoc = makeDoc({
      href: "https://lmis.gov.et/reports",
      title: "LMIS Status Report",
      bodyChildren: [
        el("table", {}, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", {}, ["Labor Name"]),
              el("th", {}, ["Passport No"]),
              el("th", {}, ["Application Status"]),
              el("th", {}, ["Remark"]),
            ]),
          ]),
          el("tbody", {}, [
            el("tr", {}, [
              el("td", {}, ["AYELECH BEKELE"]),
              el("td", {}, ["EQ4455661"]),
              el("td", {}, ["Rejected"]),
              el("td", {}, ["Missing Insurance"]),
            ]),
          ]),
        ]),
      ],
    });
    const tableScan = scanPageForLmisReport(reportTableDoc);
    assert.equal(tableScan.hasReportTable, true);
    assert.equal(tableScan.structuredRows.length, 1);
    assert.equal(tableScan.structuredRows[0]["Passport No"], "EQ4455661");

    const detailReportScan = scanPageForLmisReport(
      buildApplicantDetailMockDoc({
        issuedMode: "completed",
        includePassport: true,
        includeExplicitLaborId: true,
      })
    );
    assert.equal(detailReportScan.hasReportTable, false);
    assert.ok(detailReportScan.reportPayload.includes("SELAMAWIT BEKELE WORKU"));

    // 2. Reminder validation enforces backend boundaries
    assert.equal(validateReminderDays([3, 2, 1, 0], "before", 3650), null);
    assert.ok(validateReminderDays([0, 7], "after", 3650)); // after must start at 1
    assert.ok(validateReminderDays([1.5], "before", 3650)); // whole numbers only
    assert.ok(validateReminderDays(Array.from({ length: 13 }, (_, i) => i + 1), "before", 3650));

    // 3. Extension direct import_lmis_contracts blocks non-contracts packages and runs dry_run -> confirm cleanly
    const detailPkg = buildUnifiedDetailPackage({
      sourceHost: "lmis.gov.et",
      scan: scanPageForApplicantDetail(
        buildApplicantDetailMockDoc({ issuedMode: "completed", includePassport: true })
      ),
    });
    const session = {
      agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
      user: { email: "lmis@agency.com", fullName: "LMIS Officer", roles: ["LMIS Officer"] },
      csrfToken: "csrf-ext-1",
    };
    const blockedDetailAsContracts = await submitLmisContractsImport({
      session,
      pkg: detailPkg,
      dryRun: true,
    });
    assert.equal(blockedDetailAsContracts.ok, false);

    // 4. End-to-end backend endpoint wiring for extension + web client
    const recordedCalls: Array<{ url: string; body: any }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      const body = init?.body ? JSON.parse(init.body) : undefined;
      recordedCalls.push({ url: urlStr, body });

      if (urlStr.includes("import_lmis_report") || body?.op === "import_lmis_report") {
        return new Response(
          JSON.stringify({
            message: {
              dry_run: Boolean(body?.dry_run),
              format: "json",
              unmapped_columns: ["Extra"],
              summary: { rows: 1, checked: 1, issued: 0, not_found: 0, issued_in_lmis: 0, needs_attention: 0 },
              rows: [
                {
                  line: 1,
                  passport_number: "EQ4455661",
                  report_status: "Pending",
                  lmis_status: "PENDING",
                  lmis_check_status: body?.dry_run ? "unchecked" : "checked",
                  was_checked: !body?.dry_run,
                  result: "checked",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (urlStr.includes("list_lmis_checks") || body?.op === "list_lmis_checks") {
        return new Response(
          JSON.stringify({
            message: {
              summary: { total: 10, checked: 4, unchecked: 6 },
              start: 0,
              length: 50,
              rows: [],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (urlStr.includes("set_lmis_issue_date") || body?.op === "set_lmis_issue_date") {
        return new Response(
          JSON.stringify({
            message: { name: "CLR-1", lmis_issue_date: body?.lmis_issue_date || null },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (
        urlStr.includes("get_reminder_settings") ||
        urlStr.includes("update_reminder_settings") ||
        body?.op === "get_reminder_settings" ||
        body?.op === "update_reminder_settings"
      ) {
        return new Response(
          JSON.stringify({
            message: { reminders: [], roles: ["Admin", "Manager"], max_days: 3650 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (urlStr.includes("import_lmis_contracts") || body?.op === "import_lmis_contracts") {
        return new Response(
          JSON.stringify({
            message: {
              import: body?.dry_run ? null : "LMI-100",
              batch_id: body?.batch_id,
              dry_run: Boolean(body?.dry_run),
              replayed: false,
              complete: true,
              message: null,
              summary: { total: 1, changed: 1, already_changed: 0, not_found: 0, needs_attention: 0 },
              rows: [],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ message: { csrf_token: "t" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const contractsPkg = buildUnifiedContractsPackage({
        sourceHost: "lmis.gov.et",
        sourceUrl: "https://lmis.gov.et/contracts",
        mappingMode: "auto",
        records: [
          {
            line: 1,
            labor_name: "TEST WORKER",
            labor_id: "EF13195427",
            job_position: "House Maid",
            passport_no: "EQ1881726",
            return_status: "Returned",
          },
        ],
      });
      await submitLmisContractsImport({ session, pkg: contractsPkg, dryRun: true });
      await submitLmisContractsImport({ session, pkg: contractsPkg, dryRun: false });

      await submitLmisReportImport({ session, report: tableScan.reportPayload, dryRun: true });
      await importLmisReportV2({ report: tableScan.reportPayload, dryRun: false });

      const checks = await listLmisChecksV2({ check_status: "unchecked", issued: "0", length: 50 });
      assert.equal(checks.summary.unchecked, 6);

      await assert.rejects(
        () => updateLmisIssueDateV2("CLR-1", "2099-01-01"),
        /future/i
      );
      const issueRes = await updateLmisIssueDateV2("CLR-1", "2026-12-10");
      assert.equal(issueRes.lmis_issue_date, "2026-12-10");
      const clearedRes = await updateLmisIssueDateV2("CLR-1", "");
      assert.equal(clearedRes.lmis_issue_date, "");

      const rem = await getReminderSettingsV2();
      assert.equal(rem.max_days, 3650);
      await updateReminderSettingsV2({ lmis_unchecked: { enabled: 1, days: [3, 7, 14], roles: ["Manager"] } });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const contractCalls = recordedCalls.filter(
      (c) => c.url.includes("import_lmis_contracts") || c.body?.op === "import_lmis_contracts"
    );
    assert.equal(contractCalls.length, 2);
    assert.equal(contractCalls[0].body.dry_run, 1);
    assert.equal("dry_run" in contractCalls[1].body, false);
    assert.equal(contractCalls[0].body.records[0].return_status, undefined);

    const reportCalls = recordedCalls.filter(
      (c) => c.url.includes("import_lmis_report") || c.body?.op === "import_lmis_report"
    );
    assert.equal(reportCalls.length, 2);
    assert.equal(reportCalls[0].body.dry_run, 1);
    assert.equal("dry_run" in reportCalls[1].body, false);

    const issueCalls = recordedCalls.filter(
      (c) => c.url.includes("set_lmis_issue_date") || c.body?.op === "set_lmis_issue_date"
    );
    assert.equal(issueCalls.length, 2);
    assert.equal(issueCalls[0].body.lmis_issue_date, "2026-12-10");
    assert.equal(issueCalls[1].body.lmis_issue_date, "");

    const reminderCalls = recordedCalls.filter(
      (c) => c.url.includes("update_reminder_settings") || c.body?.op === "update_reminder_settings"
    );
    assert.equal(reminderCalls.length, 1);
  });
});

describe("Automatic LMIS status-change notifications", () => {
  test("Acceptance 1-7: emits toasts only for real status changes, excludes dry-run/unchanged/replayed/Labor-ID-only/initial history, and groups bulk batches", () => {
    resetLmisWatcherSession("lmis@agency.com");

    // 7. Opening frontend after imports already exist does NOT replay historical imports
    const initialHistory = [
      {
        name: "LMI-0001",
        batch_id: "b-old-1",
        extracted_at: "2026-12-15T10:00:00Z",
        imported_by: "lmis@agency.com",
        imported_on: "2026-12-15 10:01:00",
        total: 1,
        summary: { total: 1, changed: 1 },
      },
    ];
    assert.deepEqual(selectNewImportsToInspect(initialHistory, "lmis@agency.com"), []);

    // Subsequent poll returning only LMI-0001 does not inspect or re-toast
    assert.deepEqual(selectNewImportsToInspect(initialHistory, "lmis@agency.com"), []);

    // New import with 0 status changes (unchanged / Labor-ID-only) skips get_lmis_import completely
    const laborIdOnlyListItem = {
      name: "LMI-0002",
      batch_id: "b-labor-only",
      extracted_at: null,
      imported_by: "lmis@agency.com",
      imported_on: "2026-12-16 10:05:00",
      total: 2,
      summary: { total: 2, changed: 0, already_issued: 1, labor_id_replaced: 1 },
    };
    assert.equal(importSummaryMayHaveStatusChanges(laborIdOnlyListItem), false);
    assert.deepEqual(
      selectNewImportsToInspect([laborIdOnlyListItem, ...initialHistory], "lmis@agency.com"),
      []
    );

    // 1. Committed Contracts import with 1 real status change -> 1 individual toast with identity, transition, source & applicant link
    const singleNewItem = {
      name: "LMI-0003",
      batch_id: "b-single-3",
      extracted_at: null,
      imported_by: "lmis@agency.com",
      imported_on: "2026-12-16 10:10:00",
      total: 3,
      summary: { total: 3, changed: 2, already_issued: 0, not_found: 1 },
    };
    const toInspect = selectNewImportsToInspect(
      [singleNewItem, laborIdOnlyListItem, ...initialHistory],
      "lmis@agency.com"
    );
    assert.deepEqual(
      toInspect.map((i) => i.name),
      ["LMI-0003"]
    );

    // 4. Polling the same LMI-0003 again produces no duplicate inspect/toast
    assert.deepEqual(
      selectNewImportsToInspect([singleNewItem, laborIdOnlyListItem, ...initialHistory], "lmis@agency.com"),
      []
    );

    const singleDetail = {
      import: "LMI-0003",
      batch_id: "b-single-3",
      extracted_at: null,
      imported_by: "lmis@agency.com",
      imported_on: "2026-12-16 10:10:00",
      dry_run: false,
      replayed: false,
      complete: true,
      message: null,
      summary: { total: 3, changed: 2, not_found: 1 },
      rows: [
        {
          line: 1,
          passport_number: "EQ1991143",
          labor_name: "BUSSER FOZIYA AMAN",
          labor_id: "EF12121212",
          job_position: "House Maid",
          result: "changed" as const,
          reason: "Marked Issued",
          warnings: [],
          applicant: "APP-00012",
          full_name: "BUSSER FOZIYA AMAN",
          placement: "PLM-00012",
          clearance_step: "CLR-00012",
          previous_status: "In Progress",
          lmis_status: "Issued",
          issued_now: true,
        },
        // 6. Labor ID correction alone (even if result === "changed" with already_issued: true, issued_now: false) -> excluded!
        {
          line: 2,
          passport_number: "EP7184843",
          labor_name: "BEGONET PAULOS BEYENE",
          labor_id: "EP7184843",
          previous_labor_id: "EF3433344",
          labor_id_replaced: true,
          already_issued: true,
          issued_now: false,
          job_position: "House Maid",
          result: "changed" as const,
          reason: "Updated Labor ID only",
          warnings: [],
          applicant: "APP-00015",
          full_name: "BEGONET PAULOS BEYENE",
          placement: "PLM-00015",
          clearance_step: "CLR-00015",
          previous_status: "Issued",
          lmis_status: "Issued",
        },
        {
          line: 3,
          passport_number: "E9999999",
          labor_name: "MISSING WORKER",
          labor_id: "EF000",
          job_position: "Cook",
          result: "not_found" as const,
          reason: "No applicant match",
          warnings: [],
          applicant: null,
          full_name: null,
          placement: null,
          clearance_step: null,
          previous_status: null,
        },
      ],
    };

    const singleTransitions = extractLmisStatusChangesFromImport(singleDetail);
    assert.equal(singleTransitions.length, 1);
    assert.equal(singleTransitions[0].applicantName, "BUSSER FOZIYA AMAN");
    assert.equal(singleTransitions[0].passportNumber, "EQ1991143");
    assert.equal(singleTransitions[0].previousStatus, "In Progress");
    assert.equal(singleTransitions[0].newStatus, "Issued");
    assert.equal(singleTransitions[0].sourceLabel, "LMIS Contracts");

    const singleToasts = buildLmisStatusToastPayloads(singleTransitions);
    assert.equal(singleToasts.length, 1);
    assert.equal(singleToasts[0].title, "LMIS Contracts: In Progress → Issued");
    assert.equal(singleToasts[0].description, "BUSSER FOZIYA AMAN (EQ1991143) — In Progress → Issued");
    assert.equal(singleToasts[0].actionHref, "/applicants/APP-00012/follow-up");

    // 3 & 4. Dry-run and replayed imports produce ZERO transitions
    assert.deepEqual(extractLmisStatusChangesFromImport({ ...singleDetail, dry_run: true }), []);
    assert.deepEqual(extractLmisStatusChangesFromImport({ ...singleDetail, replayed: true }), []);

    // 2 & 6. Non-Issued checked report rows & updated_fields=["labor_id"] produce ZERO transitions
    const checkedOnlyReport = extractLmisStatusChangesFromReport({
      dry_run: false,
      format: "table",
      unmapped_columns: [],
      summary: { rows: 2, checked: 1, issued: 0, not_found: 1, issued_in_lmis: 0, needs_attention: 0 },
      rows: [
        {
          line: 1,
          passport_number: "EQ1991143",
          full_name: "BUSSER FOZIYA AMAN",
          previous_lmis_status: "Pending",
          lmis_status: "Pending",
          lmis_check_status: "checked",
          was_checked: true,
          result: "checked",
        },
        {
          line: 2,
          passport_number: "E0000001",
          result: "not_found",
        },
      ],
    });
    assert.deepEqual(checkedOnlyReport, []);

    const laborFieldOnly = extractLmisStatusChangesFromImport({
      ...singleDetail,
      rows: [
        {
          ...singleDetail.rows[0],
          issued_now: undefined,
          updated_fields: ["labor_id"],
          previous_status: "Pending",
          lmis_status: undefined,
        },
      ],
    });
    assert.deepEqual(laborFieldOnly, []);

    // Report transitions (status: Issued with labor_id -> result: "issued", while already_issued does NOT toast)
    const reportTransitions = extractLmisStatusChangesFromReport({
      dry_run: false,
      format: "json",
      unmapped_columns: [],
      summary: { rows: 2, checked: 0, issued: 2, not_found: 0, issued_in_lmis: 0, needs_attention: 0 },
      rows: [
        {
          line: 1,
          passport_number: "EQ1111111",
          full_name: "HANA TESFAYE",
          applicant: "APP-00021",
          previous_lmis_status: "Pending",
          lmis_status: "Issued",
          lmis_check_status: "checked",
          issued_now: true,
          result: "issued",
        },
        {
          line: 2,
          passport_number: "EQ2222222",
          full_name: "MERON ALEMU",
          applicant: "APP-00022",
          previous_lmis_status: "Issued",
          lmis_status: "Issued",
          previous_labor_id: "EF1111",
          labor_id: "EF2222",
          labor_id_replaced: true,
          already_issued: true,
          issued_now: false,
          result: "issued",
        },
      ],
    });
    assert.equal(reportTransitions.length, 1);
    const reportToasts = buildLmisStatusToastPayloads(reportTransitions);
    assert.equal(reportToasts[0].title, "LMIS Status Report: Pending → Issued");

    // 5. Multiple changed applicants (3+) in one batch are grouped into one summary toast with import deep link
    const bulkTransitions = extractLmisStatusChangesFromImport({
      ...singleDetail,
      import: "LMI-0004",
      rows: [1, 2, 3, 4].map((idx) => ({
        ...singleDetail.rows[0],
        line: idx,
        applicant: `APP-0003${idx}`,
        full_name: `APPLICANT ${idx}`,
        passport_number: `EQ00000${idx}`,
      })),
    });
    const groupedToasts = buildLmisStatusToastPayloads(bulkTransitions);
    assert.equal(groupedToasts.length, 1);
    assert.equal(groupedToasts[0].title, "4 applicants updated • LMIS Contracts");
    assert.ok(groupedToasts[0].description.includes("+1 more"));
    assert.equal(groupedToasts[0].actionHref, "/applicants?tab=follow_up&lmis_import=LMI-0004");

    // Live-alert / Web Push LMIS classification & routing
    const liveLmisPrio = classifyNotificationPriority({
      type: "lmis_status_changed",
      title: "LMIS Status Updated",
    });
    assert.equal(liveLmisPrio.shouldToast, true);
    assert.equal(liveLmisPrio.label, "LMIS Update");
    const liveLmisTarget = resolveNotificationTarget({ type: "lmis_status_changed" });
    assert.equal(liveLmisTarget.href, "/applicants?tab=follow_up");

    // LMIS Checks defaults to All / All Issued States so imported Checked+Issued records are visible immediately
    const lmisChecksSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/LmisChecksWorkspace.tsx"),
      "utf8"
    );
    assert.ok(lmisChecksSrc.includes('useState<"unchecked" | "checked" | "all">("all")'));
    assert.ok(lmisChecksSrc.includes('useState<"0" | "1" | "all">("all")'));
  });
});

describe("LMIS Status Presentation Separation & Follow-up Musaned Duration", () => {
  test("Applicants LMIS Status shows actual statuses, preserves In Progress, and never renders Checked/Not checked", () => {
    // 1. Checked + Issued displays Issued, never Checked
    assert.equal(
      resolveApplicantsLmisStatus({ lmis_status: "Issued", step_status: "Issued" }),
      "Issued"
    );
    // 2. Checked + In Progress displays In Progress
    assert.equal(
      resolveApplicantsLmisStatus({ lmis_status: "In Progress", step_status: "In Progress" }),
      "In Progress"
    );
    assert.equal(formatReadOnlyLmisStatus("In Progress"), "In Progress");
    assert.equal(
      resolveApplicantsLmisStatus({ lmis_status: "Rejected", step_status: "Rejected" }),
      "Rejected"
    );
    // 3 & 4. Verification tokens (Checked / Not checked) or missing values never appear as LMIS status
    assert.equal(resolveApplicantsLmisStatus({ lmis_status: "Checked", step_status: null }), "—");
    assert.equal(resolveApplicantsLmisStatus({ lmis_status: "Not checked", step_status: "Pending" }), "Pending");
    assert.equal(resolveApplicantsLmisStatus({ lmis_status: null, step_status: null }), "—");
    assert.equal(formatReadOnlyLmisStatus("Checked"), "Awaiting LMIS import");
    assert.equal(formatReadOnlyLmisStatus("not_checked"), "Awaiting LMIS import");

    // FollowUpWorkspace LMIS STATUS column must NOT render Checked / Not checked verification pill
    const followUpSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/FollowUpWorkspace.tsx"),
      "utf8"
    );
    const lmisColStart = followUpSrc.indexOf('id: "lmisStatus"');
    const lmisColEnd = followUpSrc.indexOf('id: "teshirStatus"');
    const lmisColBlock = followUpSrc.slice(lmisColStart, lmisColEnd);
    assert.equal(lmisColBlock.includes('"Checked"'), false);
    assert.equal(lmisColBlock.includes('"Not checked"'), false);
    assert.ok(lmisColBlock.includes("resolveApplicantsLmisStatus"));

    // LmisChecksWorkspace keeps verification column & filters while separating LMIS Status column
    const checksSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/LmisChecksWorkspace.tsx"),
      "utf8"
    );
    assert.ok(checksSrc.includes('Check Status'));
    assert.ok(checksSrc.includes('LMIS Status'));
    assert.ok(checksSrc.includes('isChecked ? "Checked" : "Unchecked"'));
    assert.ok(checksSrc.includes("resolveApplicantsLmisStatus"));
    assert.ok(checksSrc.includes("lmis_checked_on"));
    assert.ok(checksSrc.includes("lmis_checked_via"));
    assert.ok(checksSrc.includes("lmis_checked_by"));
  });

  test("Duration calculates calendar days from musaned_created_on cleanly and ignores forbidden/invalid/future dates", () => {
    const refToday = new Date(2026, 11, 16, 22, 45, 0); // Dec 16, 2026 late local night

    // 1. Contract date today -> 0 days
    assert.equal(calculateElapsedCalendarDays("2026-12-16", refToday), 0);
    assert.equal(formatElapsedDuration(0), "0 days");

    // 2. Contract date yesterday -> 1 day (singular)
    assert.equal(calculateElapsedCalendarDays("2026-12-15", refToday), 1);
    assert.equal(formatElapsedDuration(1), "1 day");

    // 3. Dec 10 -> Dec 16 = 6 days
    assert.equal(calculateElapsedCalendarDays("2026-12-10", refToday), 6);
    assert.equal(formatElapsedDuration(6), "6 days");

    // 4. Missing and invalid dates -> null / "—"
    assert.equal(calculateElapsedCalendarDays(null, refToday), null);
    assert.equal(calculateElapsedCalendarDays("", refToday), null);
    assert.equal(calculateElapsedCalendarDays("not-a-date", refToday), null);
    assert.equal(calculateElapsedCalendarDays("2026-02-31", refToday), null);
    assert.equal(formatElapsedDuration(null), "—");
    assert.equal(formatElapsedDuration(undefined), "—");
    assert.equal(formatElapsedDuration(Number.NaN), "—");

    // 5. Future dates -> null / "—" (never negative)
    assert.equal(calculateElapsedCalendarDays("2026-12-17", refToday), null);
    assert.equal(calculateElapsedCalendarDays("2099-01-01", refToday), null);
    assert.equal(formatElapsedDuration(-3), "—");

    // 6. Timestamp with late hour still resolves Dec 10 local calendar day without timezone off-by-one
    assert.equal(calculateElapsedCalendarDays("2026-12-10 23:55:00", refToday), 6);
    assert.equal(calculateElapsedCalendarDays("2026-12-10T23:30:00Z", refToday), 6);
  });

  test("fetchOperationalWorkspaceDataV2 hydrates musaned_created_on via get_placement and avoids forbidden fallbacks", async () => {
    const originalFetch = globalThis.fetch;
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 6);
    const yyyy = yesterdayDate.getFullYear();
    const mm = String(yesterdayDate.getMonth() + 1).padStart(2, "0");
    const dd = String(yesterdayDate.getDate()).padStart(2, "0");
    const sixDaysAgoIso = `${yyyy}-${mm}-${dd}`;

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.startsWith("/v1/")) {
        return new Response("Not Found", { status: 404 });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      const op = body?.op || (urlStr.includes("op=") ? new URL("http://x" + urlStr).searchParams.get("op") : "");

      if (op === "get_csrf_token" || urlStr.includes("csrf")) {
        return new Response(JSON.stringify({ message: { csrf_token: "t" } }), {
          headers: { "content-type": "application/json" },
        });
      }
      if (op === "list_applicants") {
        return new Response(
          JSON.stringify({
            message: [
              { name: "APP-M1", full_name: "Applicant With Musaned", creation: "2020-01-01 00:00:00", destination_country: "Saudi Arabia" },
              { name: "APP-M2", full_name: "Applicant Missing Musaned", creation: "2020-01-01 00:00:00", destination_country: "Saudi Arabia" },
            ],
          }),
          { headers: { "content-type": "application/json" } }
        );
      }
      if (op === "list_placements") {
        return new Response(
          JSON.stringify({
            message: [
              // list row omits musaned_created_on while still having contract_signed_date: null
              { name: "PLM-M1", applicant: "APP-M1", status: "Processing", destination_country: "Saudi Arabia", contract_signed_date: null },
              // has musaned_imported_on and contract_signed_date ONLY, NO musaned_created_on -> Duration must remain "—"
              { name: "PLM-M2", applicant: "APP-M2", status: "Processing", destination_country: "Saudi Arabia", contract_signed_date: "2025-01-01", musaned_created_on: null, musaned_imported_on: "2025-01-02" },
            ],
          }),
          { headers: { "content-type": "application/json" } }
        );
      }
      if (op === "get_placement") {
        return new Response(
          JSON.stringify({
            message: {
              name: "PLM-M1",
              applicant: "APP-M1",
              status: "Processing",
              destination_country: "Saudi Arabia",
              musaned_created_on: sixDaysAgoIso,
            },
          }),
          { headers: { "content-type": "application/json" } }
        );
      }
      if (op === "list_my_clearance_steps") {
        return new Response(
          JSON.stringify({
            message: [
              {
                name: "CLR-M1",
                placement: "PLM-M1",
                applicant: "APP-M1",
                step_type: "LMIS Clearance",
                status: "In Progress",
                lmis_status: "In Progress",
                lmis_check_status: "checked",
              },
              {
                name: "CLR-M2",
                placement: "PLM-M2",
                applicant: "APP-M2",
                step_type: "LMIS Clearance",
                status: "",
                lmis_status: null,
                lmis_check_status: "unchecked",
              },
            ],
          }),
          { headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ message: [] }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const rows = await fetchOperationalWorkspaceDataV2("follow_up", "All");
      const r1 = rows.find((r) => r.applicantId === "APP-M1");
      const r2 = rows.find((r) => r.applicantId === "APP-M2");

      assert.ok(r1);
      assert.equal(r1.duration, 6);
      assert.equal(r1.contractDays, "6 days");
      assert.equal(r1.lmisStatus, "In Progress");
      assert.equal(r1.lmisCheckStatus, "checked");

      assert.ok(r2);
      assert.equal(r2.duration, undefined);
      assert.equal(r2.contractDays, "—");
      assert.equal(r2.lmisStatus, "");
      assert.equal(r2.lmisCheckStatus, "unchecked");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("Applicant detail mode formats clean organized JSON report payload and sends native JSON array", async () => {
    const completedPayload = buildStructuredDetailReportPayload({
      detailScan: {
        isApplicantDetailPage: true,
        confidence: "high",
        confidenceReasons: [],
        pageUrl: "https://lmis.gov.et/applicant/1654982",
        pageTitle: "Applicant Detail",
        sourceMode: "applicant_detail",
        issuedMilestoneState: "completed",
        issuedDate: "2026-12-10",
        issuedEvidenceReasons: ["Issued on 2026-12-10"],
        applicant: {
          fullName: "SELAMAWIT BEKELE WORKU",
          laborId: "EF14009876",
          passportNumber: "EQ7788990",
          jobPosition: "House Maid",
          unclassifiedReference: "1654982",
        },
        needsAdditionalVerification: false,
        warnings: [],
      },
      fallbackText: "SELAMAWIT BEKELE WORKU\nPassport No\nEQ7788990",
    });

    const parsedCompleted = JSON.parse(completedPayload);
    assert.deepEqual(parsedCompleted, [
      {
        passport_no: "EQ7788990",
        labor_name: "SELAMAWIT BEKELE WORKU",
        labor_id: "EF14009876",
        status: "Issued",
        date: "2026-12-10",
      },
    ]);

    const pendingPayload = buildStructuredDetailReportPayload({
      detailScan: {
        isApplicantDetailPage: true,
        confidence: "high",
        confidenceReasons: [],
        pageUrl: "https://lmis.gov.et/applicant/1654983",
        pageTitle: "Applicant Detail",
        sourceMode: "applicant_detail",
        issuedMilestoneState: "pending",
        issuedDate: "",
        issuedEvidenceReasons: [],
        applicant: {
          fullName: "AYELECH TADESSE",
          laborId: "EF14009999",
          passportNumber: "EQ7788991",
          jobPosition: "House Maid",
          unclassifiedReference: "",
        },
        needsAdditionalVerification: false,
        warnings: [],
      },
      fallbackText: "raw text",
    });
    assert.deepEqual(JSON.parse(pendingPayload), [
      {
        passport_no: "EQ7788991",
        labor_name: "AYELECH TADESSE",
        labor_id: "EF14009999",
        status: "Pending",
      },
    ]);

    const fallbackOnly = buildStructuredDetailReportPayload({
      detailScan: {
        isApplicantDetailPage: true,
        confidence: "low",
        confidenceReasons: [],
        pageUrl: "https://lmis.gov.et/applicant/1654984",
        pageTitle: "Applicant Detail",
        sourceMode: "applicant_detail",
        issuedMilestoneState: "pending",
        issuedDate: "",
        issuedEvidenceReasons: [],
        applicant: {
          fullName: "NO IDENTIFIERS",
          laborId: "",
          passportNumber: "",
          jobPosition: "",
          unclassifiedReference: "",
        },
        needsAdditionalVerification: true,
        warnings: [],
      },
      fallbackText: "fallback raw detail text",
    });
    assert.equal(fallbackOnly, "fallback raw detail text");

    const postedBodies: any[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: any, init?: any) => {
      postedBodies.push(init?.body ? JSON.parse(init.body) : undefined);
      return new Response(
        JSON.stringify({
          message: {
            dry_run: Boolean(postedBodies[postedBodies.length - 1]?.dry_run),
            format: "json",
            unmapped_columns: [],
            summary: { rows: 1, changed: 1, unchanged: 0, not_found: 0, issued_in_lmis: 1, needs_attention: 0 },
            rows: [],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const session = {
        agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
        user: { email: "lmis@agency.com", fullName: "LMIS Officer", roles: ["LMIS Officer"] },
        csrfToken: "csrf-detail-json",
      };
      const dryRunRes = await submitLmisReportImport({ session, report: completedPayload, dryRun: true });
      const commitRes = await submitLmisReportImport({ session, report: completedPayload, dryRun: false });
      const webRes = await importLmisReportV2({ report: parsedCompleted, dryRun: true });
      assert.equal(dryRunRes.ok, true);
      assert.equal(commitRes.ok, true);
      assert.ok(webRes.summary);
      assert.equal(postedBodies[0].dry_run, 1);
      assert.equal(Array.isArray(postedBodies[0].report), true);
      assert.deepEqual(postedBodies[0].report, parsedCompleted);
      assert.equal("dry_run" in postedBodies[1], false);
      assert.deepEqual(postedBodies[1].report, parsedCompleted);
      assert.equal(Array.isArray(postedBodies[2].report), true);
      assert.deepEqual(postedBodies[2].report, parsedCompleted);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const popupPath = path.join(process.cwd(), "lmis-contracts-extension", "src", "popup", "popup.ts");
    const popupSource = fs.readFileSync(popupPath, "utf8");
    assert.match(popupSource, /buildStructuredDetailReportPayload/);
    assert.match(popupSource, /getActiveReportPayload/);
  });

  test("Redesigned LMIS Applicant Detail page extracts canonical Labor ID, resolves Issue date without misreading DOB or clock time, and only emits Issued/Pending", () => {
    const buildRedesignedDetailDoc = (opts: {
      issuedMode: "completed" | "pending" | "time-only";
    }) =>
      ({
        location: { href: "https://demo-lmis.local/?view=detail" },
        title: "Ethiopian LMIS",
        body: el("body", {}, [
          el("aside", {}, [
            el("h1", { "data-testid": "applicant-name" }, ["haregewoyin kefelegh asfawu"]),
            el("p", {}, ["EF10573645"]),
            el("dl", {}, [
              el("div", {}, [el("dt", {}, ["Gender"]), el("dd", {}, ["Female"])]),
              el("div", {}, [el("dt", {}, ["Date of Birth"]), el("dd", {}, ["2003-01-18"])]),
              el("div", {}, [el("dt", {}, ["Country"]), el("dd", {}, ["Saudi Arabia"])]),
              el("div", {}, [el("dt", {}, ["Job Position"]), el("dd", {}, ["House Maid"])]),
              el("div", {}, [el("dt", {}, ["Created Date"]), el("dd", {}, ["Mon Jun 29 2026"])]),
              el("div", {}, [el("dt", {}, ["Medical Status"]), el("dd", {}, ["Approved"])]),
            ]),
          ]),
          el("section", {}, [
            el("h2", {}, ["Process Timeline"]),
            el("div", {}, ["Employment Contract", "Completed"]),
            el("div", {}, ["Contract", "Completed"]),
            el("div", {}, ["Flight Ticket", "In Progress"]),
          ]),
          el("section", {}, [
            el("div", {}, [el("div", {}, [el("span", {}, ["✓"]), el("span", {}, ["Submitted"])])]),
            el("nav", {}, ["Contract Information", "Emergency Contact", "Documents", "Payment"]),
          ]),
          el("aside", { "aria-label": "Process Timeline" }, [
            el("ol", { "data-testid": "process-timeline" }, [
              el("li", { "data-status": "completed", "aria-checked": "true" }, [
                el("p", {}, ["Submitted on"]),
                el("p", {}, ["Pending"]),
              ]),
              el("li", { "data-status": "completed", "aria-checked": "true" }, [
                el("p", {}, ["Payment Verified on"]),
                el("p", {}, ["09 Jul, 15:29"]),
              ]),
              el("li", { "data-status": "completed", "aria-checked": "true" }, [
                el("p", {}, ["Checked on"]),
                el("p", {}, ["11 Jul, 20:36"]),
              ]),
              el("li", { "data-status": "completed", "aria-checked": "true" }, [
                el("p", {}, ["Verified on"]),
                el("p", {}, ["11 Jul, 21:07"]),
              ]),
              opts.issuedMode === "completed"
                ? el("li", { "data-milestone": "issued-on", "data-status": "completed", "aria-checked": "true" }, [
                    el("svg", { "data-icon": "completed" }, []),
                    el("p", {}, ["Issued on"]),
                    el("p", {}, ["11 Jul, 21:16"]),
                  ])
                : opts.issuedMode === "time-only"
                ? el("li", { "data-milestone": "issued-on", "data-status": "completed", "aria-checked": "true" }, [
                    el("svg", { "data-icon": "completed" }, []),
                    el("p", {}, ["Issued on"]),
                    el("p", {}, ["21:16"]),
                  ])
                : el("li", { "data-milestone": "issued-on", "data-status": "pending", "aria-checked": "false" }, [
                    el("p", {}, ["Issued on"]),
                    el("p", {}, ["Pending"]),
                  ]),
              el("li", { "data-milestone": "departed-on", "data-status": "pending", "aria-checked": "false" }, [
                el("p", {}, ["Departed on"]),
                el("p", {}, ["Pending"]),
              ]),
            ]),
          ]),
        ]),
      }) as unknown as Document;

    // 1. Issued ("11 Jul, 21:16") uses Created Date year 2026 (NOT Date of Birth 2003, NOT time 21:16)
    const issuedScan = scanPageForApplicantDetail(buildRedesignedDetailDoc({ issuedMode: "completed" }));
    assert.equal(issuedScan.isApplicantDetailPage, true);
    assert.equal(issuedScan.applicant.fullName, "haregewoyin kefelegh asfawu");
    assert.equal(issuedScan.applicant.laborId, "EF10573645");
    assert.equal(issuedScan.applicant.passportNumber, "");
    assert.equal(issuedScan.issuedMilestoneState, "completed");
    assert.equal(issuedScan.issuedDate, "2026-07-11");
    assert.deepEqual(
      JSON.parse(buildStructuredDetailReportPayload({ detailScan: issuedScan, fallbackText: "raw" })),
      [
        {
          labor_name: "haregewoyin kefelegh asfawu",
          labor_id: "EF10573645",
          status: "Issued",
          date: "2026-07-11",
        },
      ]
    );

    // 2. Time-only ("21:16") must NEVER produce a fake year/date
    const timeOnlyScan = scanPageForApplicantDetail(buildRedesignedDetailDoc({ issuedMode: "time-only" }));
    assert.equal(timeOnlyScan.issuedDate, "");

    // 3. Pending
    const pendingScan = scanPageForApplicantDetail(buildRedesignedDetailDoc({ issuedMode: "pending" }));
    assert.equal(pendingScan.issuedMilestoneState, "pending");
    assert.deepEqual(
      JSON.parse(buildStructuredDetailReportPayload({ detailScan: pendingScan, fallbackText: "raw" })),
      [
        {
          labor_name: "haregewoyin kefelegh asfawu",
          labor_id: "EF10573645",
          status: "Pending",
        },
      ]
    );
  });

  test("Streamlined extension popup automatically fetches and saves directly to backend on open without Save/Copy clicks", () => {
    const popupHtml = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension", "src", "popup", "popup.html"),
      "utf8"
    );
    const popupTs = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension", "src", "popup", "popup.ts"),
      "utf8"
    );
    const popupCss = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension", "src", "popup", "popup.css"),
      "utf8"
    );

    assert.equal(popupHtml.includes("btn-preview-toggle"), false);
    assert.equal(popupHtml.includes("btn-copy-fallback"), false);
    assert.equal(popupHtml.includes("btn-save-import"), false);
    assert.equal(popupHtml.includes("agency-origin-select"), false);
    assert.equal(popupHtml.includes("preview-section"), false);
    assert.equal(popupHtml.includes("backend-result-box"), false);
    assert.ok(popupHtml.includes("btn-signin-toggle"));
    assert.ok(popupHtml.includes("btn-logout"));
    assert.ok(popupHtml.includes("btn-retry"));
    assert.ok(popupTs.includes("runPageDetection(false)"));
    assert.ok(popupTs.includes("maybeAutoSaveToSystem"));
    assert.ok(popupTs.includes("handleSaveToSystem"));
    assert.ok(popupTs.includes("submitLmisContractsImport"));
    assert.ok(popupTs.includes("submitLmisReportImport"));
    assert.ok(popupTs.includes("notifyOpenAgencyTabsOfImport"));
    assert.ok(popupTs.includes("buildCurrentContractsPackage"));
    assert.ok(popupTs.includes("getActiveReportPayload"));
    assert.equal(popupTs.includes("Ready to copy"), false);
    assert.ok(popupCss.includes("width: 336px"));
  });

  test("Mode B detail scanner detects Issued & Pending cleanly on browser-concatenated textContent without losing applicant name or date", () => {
    const rawEl = (
      tag: string,
      attrs: Record<string, string> = {},
      children: any[] = []
    ): any => {
      const node: any = {
        tagName: tag.toUpperCase(),
        attrs,
        children: [],
        childNodes: [],
        parentElement: null,
        getAttribute(k: string) {
          return k in this.attrs ? this.attrs[k] : null;
        },
        get nextElementSibling() {
          if (!this.parentElement) return null;
          const idx = this.parentElement.children.indexOf(this);
          return idx >= 0 && idx + 1 < this.parentElement.children.length
            ? this.parentElement.children[idx + 1]
            : null;
        },
        get textContent(): string {
          // Real browser DOM joins adjacent elements with no extra space
          return this.childNodes
            .map((c: any) => (typeof c === "string" ? c : c.textContent))
            .join("");
        },
        querySelectorAll(sel: string) {
          const selectors = sel.split(",").map((s) => s.trim().toLowerCase());
          const out: any[] = [];
          const walk = (cur: any) => {
            for (const ch of cur.children) {
              const matched = selectors.some((s) => {
                if (s === "*") return true;
                if (s.startsWith("[")) {
                  const m = s.match(/^\[([^=\]]+)(?:=['"]?([^'"\]]+)['"]?)?\]$/);
                  if (!m) return false;
                  const val = ch.getAttribute(m[1]);
                  return m[2] !== undefined ? val === m[2] : val !== null;
                }
                return ch.tagName.toLowerCase() === s;
              });
              if (matched) out.push(ch);
              walk(ch);
            }
          };
          walk(this);
          return out;
        },
        querySelector(sel: string) {
          return this.querySelectorAll(sel)[0] || null;
        },
      };
      for (const ch of children) {
        if (typeof ch === "string") {
          node.childNodes.push(ch);
        } else if (ch) {
          ch.parentElement = node;
          node.children.push(ch);
          node.childNodes.push(ch);
        }
      }
      return node;
    };

    const doc = {
      location: { href: "https://demo-lmis.local/?view=detail" },
      title: "Ethiopian LMIS",
      body: rawEl("body", {}, [
        rawEl("aside", {}, [
          rawEl("h1", { "data-testid": "applicant-name" }, ["haregewoyin kefelegh asfawu"]),
          rawEl("p", {}, ["EF10573645"]),
          rawEl("dl", {}, [
            rawEl("div", {}, [rawEl("dt", {}, ["Passport No"]), rawEl("dd", {}, ["EQ7788990"])]),
            rawEl("div", {}, [rawEl("dt", {}, ["Created Date"]), rawEl("dd", {}, ["Mon Jun 29 2026"])]),
          ]),
        ]),
        rawEl("section", {}, [
          rawEl("h2", {}, ["Process Timeline"]),
          rawEl("nav", {}, ["Contract Information", "Emergency Contact", "Documents", "Payment"]),
          rawEl("p", {}, ["Name: Kefelegh Asfawu"]),
        ]),
        rawEl("aside", { "aria-label": "Process Timeline" }, [
          rawEl("ol", { "data-testid": "process-timeline" }, [
            rawEl("li", {}, [rawEl("p", {}, ["Submitted on"]), rawEl("p", {}, ["Pending"])]),
            rawEl("li", {}, [rawEl("p", {}, ["Payment Verified on"]), rawEl("p", {}, ["09 Jul, 15:29"])]),
            rawEl("li", {}, [rawEl("p", {}, ["Checked on"]), rawEl("p", {}, ["11 Jul, 20:36"])]),
            rawEl("li", {}, [rawEl("p", {}, ["Verified on"]), rawEl("p", {}, ["11 Jul, 21:07"])]),
            rawEl("li", { "data-milestone": "issued-on", "data-status": "completed", "aria-checked": "true" }, [
              rawEl("p", {}, ["Issued on"]),
              rawEl("p", {}, ["11 Jul, 21:16"]),
            ]),
            rawEl("li", {}, [rawEl("p", {}, ["Departed on"]), rawEl("p", {}, ["Pending"])]),
          ]),
        ]),
      ]),
    } as unknown as Document;

    const scan = scanPageForApplicantDetail(doc);
    assert.equal(scan.isApplicantDetailPage, true);
    assert.equal(scan.issuedMilestoneState, "completed");
    assert.equal(scan.issuedDate, "2026-07-11");
    assert.equal(scan.applicant.fullName, "haregewoyin kefelegh asfawu");
    assert.equal(scan.applicant.laborId, "EF10573645");
    assert.equal(scan.applicant.passportNumber, "EQ7788990");
    assert.deepEqual(
      JSON.parse(buildStructuredDetailReportPayload({ detailScan: scan, fallbackText: "raw" })),
      [
        {
          passport_no: "EQ7788990",
          labor_name: "haregewoyin kefelegh asfawu",
          labor_id: "EF10573645",
          status: "Issued",
          date: "2026-07-11",
        },
      ]
    );
  });

  test("Mode B never treats EF header ID as passport_no and resolves passport_no safely by labor_id or unique full_name so Issued transitions apply", async () => {
    const scanNoPassport = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({
        issuedMode: "completed",
        includeExplicitLaborId: false,
        includePassport: false,
      })
    );
    // In buildApplicantDetailMockDoc without explicit labor id or passport, simulate EF10573645 directly under <h1>
    const efHeaderDoc = {
      location: { href: "https://demo-lmis.local/?view=detail" },
      title: "Ethiopian LMIS",
      body: el("body", {}, [
        el("aside", {}, [
          el("h1", { "data-testid": "applicant-name" }, ["haregewoyin kefelegh asfawu"]),
          el("p", {}, ["EF10573645"]),
          el("dl", {}, [
            el("div", {}, [el("dt", {}, ["Created Date"]), el("dd", {}, ["Mon Jun 29 2026"])]),
          ]),
        ]),
        el("section", {}, [
          el("h2", {}, ["Process Timeline"]),
          el("div", {}, ["Employment Contract", "Completed"]),
          el("div", {}, ["Contract", "Completed"]),
          el("nav", {}, ["Contract Information", "Emergency Contact", "Documents", "Payment"]),
        ]),
        el("aside", { "aria-label": "Process Timeline" }, [
          el("ol", { "data-testid": "process-timeline" }, [
            el("li", {}, [el("p", {}, ["Submitted on"]), el("p", {}, ["Pending"])]),
            el("li", {}, [el("p", {}, ["Payment Verified on"]), el("p", {}, ["09 Jul, 15:29"])]),
            el("li", {}, [el("p", {}, ["Checked on"]), el("p", {}, ["11 Jul, 20:36"])]),
            el("li", {}, [el("p", {}, ["Verified on"]), el("p", {}, ["11 Jul, 21:07"])]),
            el("li", { "data-milestone": "issued-on", "data-status": "completed", "aria-checked": "true" }, [
              el("p", {}, ["Issued on"]),
              el("p", {}, ["11 Jul, 21:16"]),
            ]),
            el("li", {}, [el("p", {}, ["Departed on"]), el("p", {}, ["Pending"])]),
          ]),
        ]),
      ]),
    } as unknown as Document;

    const detailScan = scanPageForApplicantDetail(efHeaderDoc);
    assert.equal(detailScan.isApplicantDetailPage, true);
    assert.equal(detailScan.applicant.laborId, "EF10573645");
    assert.equal(detailScan.applicant.passportNumber, "");
    assert.equal(scanNoPassport.applicant.passportNumber, "");

    const payload = buildStructuredDetailReportPayload({
      detailScan,
      fallbackText: "Developer Simulation Controls\nharegewoyin kefelegh asfawu\nEF10573645\nIssued on",
    });
    const parsedPayload = JSON.parse(payload);
    assert.deepEqual(parsedPayload, [
      {
        labor_name: "haregewoyin kefelegh asfawu",
        labor_id: "EF10573645",
        status: "Issued",
        date: "2026-07-11",
      },
    ]);

    // Also verify high/medium confidence detail page without EF/passport avoids raw-text fallback
    const noEfPayload = buildStructuredDetailReportPayload({
      detailScan: {
        ...detailScan,
        confidence: "high",
        needsAdditionalVerification: false,
        applicant: {
          ...detailScan.applicant,
          laborId: "",
          passportNumber: "",
          unclassifiedReference: "EP7184837",
        },
      },
      fallbackText: "raw text should not be sent",
    });
    assert.deepEqual(JSON.parse(noEfPayload), [
      {
        labor_name: "haregewoyin kefelegh asfawu",
        status: "Issued",
        date: "2026-07-11",
      },
    ]);

    const calls: Array<{ url: string; body: any }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init?: any) => {
      const reqUrl = String(url);
      const reqBody = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({ url: reqUrl, body: reqBody });

      if (reqUrl.includes("op=list_lmis_checks")) {
        if (reqBody.search === "EF10573645") {
          // Suppose another unrelated applicant happened to have passport_number = "EF10573645":
          // MUST NEVER match EF against passport_number! Only match against r.labor_id.
          return new Response(
            JSON.stringify({
              message: {
                rows: [
                  {
                    full_name: "WRONG PERSON",
                    passport_number: "EF10573645",
                    labor_id: "EM9999999",
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            message: {
              rows: [
                {
                  full_name: "HAREGEWOYIN KEFELEGH ASFAWU",
                  passport_number: "EP7184837",
                  labor_id: "",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      assert.match(reqUrl, /op=import_lmis_report/);
      return new Response(
        JSON.stringify({
          message: {
            dry_run: false,
            format: "json",
            unmapped_columns: [],
            summary: { rows: 1, checked: 0, issued: 1, issued_in_lmis: 0, not_found: 0, needs_attention: 0 },
            rows: [
              {
                line: 1,
                passport_number: reqBody.report[0].passport_no,
                name: reqBody.report[0].labor_name,
                labor_id: reqBody.report[0].labor_id,
                result: "issued",
                lmis_check_status: "checked",
                was_checked: false,
                issued_now: true,
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const session = {
        agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
        user: { email: "lmis@agency.com", fullName: "LMIS Officer", roles: ["LMIS Officer"] },
        csrfToken: "csrf-modeb",
      };
      const result = await submitLmisReportImport({ session, report: payload, dryRun: false });
      assert.equal(result.ok, true);
      assert.equal(result.data?.summary.issued, 1);

      const importCall = calls.find((c) => c.url.includes("op=import_lmis_report"));
      assert.ok(importCall);
      assert.deepEqual(importCall.body.report, [
        {
          passport_no: "EP7184837",
          labor_name: "haregewoyin kefelegh asfawu",
          labor_id: "EF10573645",
          status: "Issued",
          date: "2026-07-11",
        },
      ]);

      // Ambiguous exact-name case when Show Passport No is hidden MUST refuse rather than guess
      calls.length = 0;
      globalThis.fetch = (async (url: any, init?: any) => {
        const reqUrl = String(url);
        const reqBody = init?.body ? JSON.parse(init.body) : undefined;
        calls.push({ url: reqUrl, body: reqBody });
        if (reqUrl.includes("op=list_lmis_checks")) {
          if (reqBody.search === "EF10573645") {
            return new Response(JSON.stringify({ message: { rows: [] } }), { status: 200 });
          }
          return new Response(
            JSON.stringify({
              message: {
                rows: [
                  { full_name: "HAREGEWOYIN KEFELEGH ASFAWU", passport_number: "EP7184837", labor_id: "" },
                  { full_name: "HAREGEWOYIN KEFELEGH ASFAWU", passport_number: "EQ9999999", labor_id: "" },
                ],
              },
            }),
            { status: 200 }
          );
        }
        throw new Error("Should not call import_lmis_report when multiple applicants share exact name");
      }) as typeof fetch;

      const ambiguousRes = await submitLmisReportImport({ session, report: payload, dryRun: false });
      assert.equal(ambiguousRes.ok, false);
      assert.equal(ambiguousRes.statusCode, 409);
      assert.match(ambiguousRes.message, /Show Passport No/i);
      assert.equal(calls.some((c) => c.url.includes("op=import_lmis_report")), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
