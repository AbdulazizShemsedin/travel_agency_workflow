import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { parseLmisContractsInput } from "../src/lib/lmis/contractsImport";
import { getLmisImportV2, importLmisContractsV2, listLmisImportsV2 } from "../src/lib/api/v2/lmisImport";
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

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  click() {
    this.clicked = true;
  }

  matchesSingle(selector: string): boolean {
    const s = selector.trim();
    if (!s) return false;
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
    const lmisSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/LMISWorkspace.tsx"),
      "utf8"
    );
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
    const oldPopupSrc = fs.readFileSync(
      path.join(process.cwd(), "travel-agency-extension/src/popup/popup.html"),
      "utf8"
    );

    assert.ok(lmisSrc.includes("Import Issued Records from LMIS"));
    assert.ok(lmisSrc.includes("LMIS_SELECTABLE_WORKING_STATUSES"));
    assert.ok(followUpSrc.includes("Import Issued Records from LMIS"));
    assert.ok(followUpSrc.includes("LMIS_SELECTABLE_WORKING_STATUSES"));
    assert.ok(appFollowUpSrc.includes("LMIS_SELECTABLE_WORKING_STATUSES"));
    assert.equal(appFollowUpSrc.includes("isLmisFinishOpen"), false);

    // New extension isolation & branding checks
    const manifestJson = JSON.parse(manifestSrc);
    assert.equal(manifestJson.name, "Ethio-LMIS Contracts Collector");
    assert.equal(manifestSrc.includes("<all_urls>"), false);
    assert.equal(Boolean(manifestJson.content_scripts), false);
    assert.equal(Boolean(manifestJson.externally_connectable), false);
    assert.equal(collectorPopupSrc.includes("Autofill"), false);
    assert.equal(collectorPopupSrc.includes("Selected Applicant"), false);

    // Old extension stays separate and untouched
    assert.equal(JSON.parse(oldManifestSrc).name, "Travel Agency Assistant");
    assert.equal(oldPopupSrc.includes("LMIS Contracts"), false);
  });
});
