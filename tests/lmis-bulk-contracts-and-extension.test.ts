import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  parseLmisContractsInput,
  formatReadOnlyLmisStatus,
  formatReadOnlyLaborId,
} from "../src/lib/lmis/contractsImport";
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
  buildUnifiedContractsPackage,
  buildUnifiedDetailPackage,
  sendPackageToAgencyImportPage,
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
    assert.equal(unknownScan.issuedMilestoneState, "unknown");

    const conflictScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({ issuedMode: "conflicting" })
    );
    assert.equal(conflictScan.issuedMilestoneState, "unknown");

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

  test("tab handoff blocks non-completed Mode B packages and dry_run -> confirm preserves identical batch records", async () => {
    const pendingScan = scanPageForApplicantDetail(
      buildApplicantDetailMockDoc({
        issuedMode: "pending",
        includePassport: true,
        includeExplicitLaborId: true,
      })
    );
    const pendingPkg = buildUnifiedDetailPackage({
      sourceHost: "lmis.gov.et",
      scan: pendingScan,
    });

    const blockedTransfer = await sendPackageToAgencyImportPage({
      session: {
        agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
        user: { email: "lmis@agency.com", fullName: "LMIS Officer", roles: ["LMIS Officer"] },
      },
      pkg: pendingPkg,
    });
    assert.equal(blockedTransfer.ok, false);

    // Dry-run preview followed by confirmation uses import_lmis_contracts identically without persistent draft ops
    const calls: Array<{ url: string; body: any }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : undefined;
      if (String(url).includes("clearance")) calls.push({ url: String(url), body });
      const message = body?.op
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

    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.dry_run, 1);
    assert.equal("dry_run" in calls[1].body, false);
    assert.equal("source_mode" in calls[0].body, false);
    assert.deepEqual(calls[0].body.records, calls[1].body.records);
    assert.equal(calls[0].body.records[0].issued_date, "2026-12-10");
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
              summary: { rows: 1, changed: 1, unchanged: 0, not_found: 0, issued_in_lmis: 0, needs_attention: 0 },
              rows: [
                {
                  line: 1,
                  passport_number: "EQ4455661",
                  report_status: "Rejected",
                  lmis_status: "REJECTED",
                  lmis_check_status: body?.dry_run ? "not_checked" : "checked",
                  result: "changed",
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
              summary: { total: 10, checked: 4, not_checked: 6 },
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

      const checks = await listLmisChecksV2({ check_status: "not_checked", issued: "0", length: 50 });
      assert.equal(checks.summary.not_checked, 6);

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
      await updateReminderSettingsV2({ lmis_not_checked: { enabled: 1, days: [3, 7, 14], roles: ["Manager"] } });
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
