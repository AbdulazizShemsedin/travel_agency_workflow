import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

import { parseMusanedWorkbookBuffer } from "../src/lib/musaned/parser";
import {
  matchMusanedAgencies,
  matchMusanedApplicants,
  validateNewAgencyDraft,
  executeMusanedImport,
} from "../src/lib/musaned/matcher";
import { V2ApplicantDetails } from "../src/lib/api/v2/applicants";
import { V2ContractorItem } from "../src/lib/api/v2/contractors";

async function buildXlsxBuffer(buildFn: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  buildFn(wb);
  const out = await wb.xlsx.writeBuffer();
  return new Uint8Array(out as ArrayBuffer);
}

describe("Musaned Bulk Excel Extractor, Matching & Agency Registration", () => {
  test("parses multi-sheet .xlsx, skips title rows & blank rows, flags conflicting duplicates and invalid cells", async () => {
    const buf = await buildXlsxBuffer((wb) => {
      const infoSheet = wb.addWorksheet("Summary");
      infoSheet.addRow(["Report Exported By Musaned"]);

      const ws = wb.addWorksheet("Workers");
      ws.addRow(["MUSANED EXPORT 2026"]);
      ws.addRow([]);
      ws.addRow(["Full Name", "Passport No", "Musaned Ref", "Musaned Status", "Salary", "Foreign Agency", "Country"]);
      ws.addRow(["AMINA HASSEN", "EP10001", "MUS-01", "Registered", 1200, "Al Noor Agency", "Saudi Arabia"]);
      ws.addRow([]); // empty row skipped
      ws.addRow(["AMINA HASSEN", "EP10001", "MUS-02", "Registered", 1200, "Al Noor Agency", "Saudi Arabia"]); // conflicting dup
      ws.addRow(["FATUMA ALI", "EP10002", "MUS-03", "BOGUS_STATUS", "not-a-number", "Al Noor Agency", "Saudi Arabia"]);
    });

    const parsed = await parseMusanedWorkbookBuffer(buf, "musaned_export.xlsx");
    assert.equal(parsed.format, "xlsx");
    assert.equal(parsed.defaultSheetName, "Workers");
    const sheet = parsed.sheets.find((s) => s.sheetName === "Workers")!;
    assert.equal(sheet.headerRowNumber, 3);
    assert.equal(sheet.rows.length, 3);
    assert.equal(sheet.emptyRowCount, 1);

    assert.equal(sheet.rows[0].normalizedMusanedStatus, "Registered");
    assert.equal(sheet.rows[1].duplicateOfRowId, sheet.rows[0].rowId);
    assert.equal(sheet.rows[1].isDuplicateConflicting, true);
    assert.ok(sheet.rows[2].validationErrors.length >= 2);
  });

  test("rejects unsupported files (empty, PDF, legacy OLE2 binary .xls)", async () => {
    await assert.rejects(
      () => parseMusanedWorkbookBuffer(new Uint8Array(0), "empty.xlsx"),
      /empty/i
    );
    await assert.rejects(
      () => parseMusanedWorkbookBuffer(new TextEncoder().encode("%PDF-1.5"), "contract.pdf"),
      /PDF files cannot be parsed/i
    );
    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await assert.rejects(
      () => parseMusanedWorkbookBuffer(ole2, "old.xls"),
      /Legacy binary Excel 97-2003/i
    );
  });

  test("parses HTML-table .xls and CSV cleanly", async () => {
    const csv = "Full Name,Passport Number,Musaned Ref,Musaned Status\nHANA BEKELE,EP7771,MUS-77,Registered\n";
    const parsedCsv = await parseMusanedWorkbookBuffer(new TextEncoder().encode(csv), "musaned.csv");
    assert.equal(parsedCsv.format, "csv");
    assert.equal(parsedCsv.sheets[0].rows[0].extracted.passport_number, "EP7771");

    const html = "<html><body><table><tr><th>Full Name</th><th>Passport</th></tr><tr><td>MERON ABebe</td><td>EP8881</td></tr></table></body></html>";
    const parsedHtml = await parseMusanedWorkbookBuffer(new TextEncoder().encode(html), "export.xls");
    assert.equal(parsedHtml.format, "html-xls");
    assert.equal(parsedHtml.sheets[0].rows[0].extracted.passport_number, "EP8881");
  });

  test("never matches by name alone, flags ambiguous identifiers, and handles 30 applicants across 4 agencies", async () => {
    const existingApplicants: V2ApplicantDetails[] = [];
    const excelRowsInput: Array<Array<string | number>> = [
      ["Full Name", "Passport Number", "National ID", "Musaned Ref", "Musaned Status", "Foreign Agency", "Country"],
    ];

    const agencyNames = [
      "Existing Royal Office",
      "Saudi Elite Co.",
      "Kuwait Horizon Agency",
      "Riyadh Future Office",
    ];

    for (let i = 1; i <= 30; i++) {
      const pp = `EP200${String(i).padStart(2, "0")}`;
      const nid = `NID-${1000 + i}`;
      const agName = agencyNames[(i - 1) % 4];
      existingApplicants.push({
        name: `APP-00${String(i).padStart(3, "0")}`,
        full_name: `WORKER ${i}`,
        gender: "Female",
        nationality: "Ethiopia",
        entry_track: i % 5 === 0 ? "Muayena" : "Standard",
        passport_number: pp,
        national_id: nid,
        musaned_status: "Not Registered",
      });
      excelRowsInput.push([`WORKER ${i}`, pp, nid, `MUS-${500 + i}`, "Registered", agName, "Saudi Arabia"]);
    }

    // Add name-only row (different passport) -> MUST NOT match
    existingApplicants.push({
      name: "APP-00999",
      full_name: "SEBLE TARIKU",
      gender: "Female",
      nationality: "Ethiopia",
      passport_number: "EP99999",
    });
    excelRowsInput.push(["SEBLE TARIKU", "", "", "MUS-999", "Registered", "Existing Royal Office", "Saudi Arabia"]);

    // Add ambiguous row sharing national_id across 2 different applicants
    existingApplicants.push(
      { name: "APP-A", full_name: "DUP A", gender: "Female", nationality: "Ethiopia", passport_number: "EPA", national_id: "SHARED-NID" },
      { name: "APP-B", full_name: "DUP B", gender: "Female", nationality: "Ethiopia", passport_number: "EPB", national_id: "SHARED-NID" }
    );
    excelRowsInput.push(["DUP CANDIDATE", "", "SHARED-NID", "MUS-DUP", "Registered", "Existing Royal Office", "Saudi Arabia"]);

    const buf = await buildXlsxBuffer((wb) => {
      const ws = wb.addWorksheet("Sheet1");
      excelRowsInput.forEach((r) => ws.addRow(r));
    });

    const parsed = await parseMusanedWorkbookBuffer(buf, "bulk30.xlsx");
    const existingContractors: V2ContractorItem[] = [
      { name: "Existing Royal Office", contractor_name: "Existing Royal Office", country: "Saudi Arabia" },
      { name: "Saudi Pioneer Office", contractor_name: "Saudi Pioneer Office", country: "Saudi Arabia" },
    ];

    const agencies = matchMusanedAgencies(parsed.sheets[0].rows, existingContractors);
    assert.equal(agencies.length, 4);
    assert.equal(agencies.find((a) => a.extractedName === "Existing Royal Office")?.matchStatus, "existing");
    assert.equal(agencies.filter((a) => a.matchStatus === "new").length, 3);

    const matches = matchMusanedApplicants(parsed.sheets[0].rows, existingApplicants, agencies);
    const matched30 = matches.slice(0, 30);
    assert.equal(matched30.filter((m) => m.matchStatus === "matched").length, 30);

    // Name-only row rejected from auto-matching
    assert.equal(matches[30].matchStatus, "unmatched");
    assert.match(matches[30].matchReason, /name-only/i);

    // Ambiguous identifier flagged
    assert.equal(matches[31].matchStatus, "ambiguous");
    assert.equal(matches[31].candidateMatches.length, 2);
  });

  test("validates required contractor fields before registration and handles partial failure cleanly", async () => {
    const csv = [
      "Full Name,Passport Number,Musaned Ref,Musaned Status,Foreign Agency,Agency Country,Agency Email,Contact Person",
      "CAND ONE,EP501,MUS-501,Registered,New Gulf Agency,Saudi Arabia,gulf@example.com,Omar",
      "CAND TWO,EP502,MUS-502,Registered,New Gulf Agency,Saudi Arabia,gulf@example.com,Omar",
    ].join("\n");

    const parsed = await parseMusanedWorkbookBuffer(new TextEncoder().encode(csv), "test.csv");
    const agencies = matchMusanedAgencies(parsed.sheets[0].rows, []);
    assert.equal(agencies.length, 1);
    assert.equal(validateNewAgencyDraft(agencies[0]), null);

    // Missing email caught
    const invalidAgency = { ...agencies[0], newEmail: "" };
    assert.match(validateNewAgencyDraft(invalidAgency) || "", /email is required/i);

    const existingApps: V2ApplicantDetails[] = [
      { name: "APP-501", full_name: "CAND ONE", gender: "Female", nationality: "Ethiopia", passport_number: "EP501" },
      { name: "APP-502", full_name: "CAND TWO", gender: "Female", nationality: "Ethiopia", passport_number: "EP502" },
    ];
    const matches = matchMusanedApplicants(parsed.sheets[0].rows, existingApps, agencies);

    const originalFetch = globalThis.fetch;
    let contractorCreates = 0;
    let applicantUpdates = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("create_contractor") || url.includes("/v1/contractors")) {
        contractorCreates += 1;
        return new Response(
          JSON.stringify({ message: { name: "New Gulf Agency", contractor_name: "New Gulf Agency" } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("update_applicant") || url.includes("/v1/applicants/")) {
        applicantUpdates += 1;
        const bodyText = typeof init?.body === "string" ? init.body : "";
        if (bodyText.includes("APP-502") || url.includes("APP-502")) {
          return new Response(
            JSON.stringify({ exc_type: "ValidationError", exception: "Simulated row 2 failure" }),
            { status: 417, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ message: { name: "APP-501" } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    }) as any;

    try {
      const res = await executeMusanedImport({
        agencies,
        applicantMatches: matches,
        existingContractors: [],
      });
      // Deduped new agency created only ONCE for 2 rows
      assert.equal(contractorCreates, 1);
      assert.equal(applicantUpdates, 2);
      assert.equal(res.agenciesRegistered.length, 1);
      assert.equal(res.applicantsUpdated.length, 1);
      assert.equal(res.applicantsFailed.length, 1);
      assert.equal(res.applicantsFailed[0].applicantName, "APP-502");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("ApplicantTable renders single global Musaned Doc link to /applicants/musaned without per-row Contract Doc actions", () => {
    const repoRoot = path.resolve(__dirname, "..");
    const tableSrc = fs.readFileSync(
      path.join(repoRoot, "src/components/applicant/ApplicantTable.tsx"),
      "utf8"
    );
    const musanedPagePath = path.join(repoRoot, "src/app/applicants/musaned/page.tsx");
    const musanedPageSrc = fs.readFileSync(musanedPagePath, "utf8");
    const followUpSrc = fs.readFileSync(
      path.join(repoRoot, "src/components/operational/workspaces/ApplicantFollowUpWorkspace.tsx"),
      "utf8"
    );

    // 1. No obsolete "Contract Doc" label or per-row Muayena Upload Contract action in ApplicantTable
    assert.equal(tableSrc.includes('"Contract Doc"'), false);
    assert.equal(tableSrc.includes("Upload Contract (Muayena)"), false);

    // 2. Single global "Musaned Doc" button linking to /applicants/musaned above the table
    assert.ok(tableSrc.includes('href="/applicants/musaned"'));
    assert.ok(tableSrc.includes("<span>Musaned Doc</span>"));

    // 3. Real route page exists and renders MusanedExtractorWorkspace
    assert.ok(fs.existsSync(musanedPagePath));
    assert.ok(musanedPageSrc.includes("MusanedExtractorWorkspace"));

    // 4. Placement-level contract workflow elsewhere stays intact
    assert.ok(followUpSrc.includes("/contractor-doc"));
  });

  test("importMusanedReportV2 forwards allow_gap and gap_reason and workspace supports Manager/Admin overlap override", async () => {
    const repoRoot = path.resolve(__dirname, "..");
    const { importMusanedReportV2 } = await import("../src/lib/api/v2/documents");
    const docsCalls: Array<Record<string, unknown>> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || "{}"));
      if (parsed.op !== "import_musaned_report") {
        return new Response(JSON.stringify({ message: { csrf_token: "test-csrf" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      docsCalls.push(parsed);
      return new Response(
        JSON.stringify({
          message: {
            dry_run: Boolean(parsed.dry_run),
            format: "musaned",
            continuity: {
              shared_candidates: 0,
              gap_allowed: Boolean(parsed.allow_gap),
              gap_reason: parsed.gap_reason || null,
            },
            summary: { rows: 1, matched: 1, created: 0, would_create: 0 },
            rows: [],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const res = await importMusanedReportV2("/private/files/musaned.xlsx", {
        dryRun: true,
        allowGap: true,
        gapReason: "Missed one daily report",
      });
      assert.equal(docsCalls.length, 1);
      assert.equal(docsCalls[0].allow_gap, 1);
      assert.equal(docsCalls[0].gap_reason, "Missed one daily report");
      assert.equal(docsCalls[0].dry_run, 1);
      assert.equal(res.continuity?.gap_allowed, true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const wsSrc = fs.readFileSync(
      path.join(repoRoot, "src/components/applicant/MusanedExtractorWorkspace.tsx"),
      "utf8"
    );
    assert.ok(wsSrc.includes('hasAnyRole(["Admin", "Manager"])'));
    assert.ok(wsSrc.includes("Import anyway"));
    assert.ok(wsSrc.includes("activeResponse.continuity"));
  });

  test("Musaned Doc accepts .xls, .xlsx, .xlsm, .xlsb, and .csv without frontend .xls rejection", async () => {
    const repoRoot = path.resolve(__dirname, "..");
    const {
      isSupportedMusanedSpreadsheetFile,
      MUSANED_SPREADSHEET_INPUT_ACCEPT,
    } = await import("../src/lib/musaned/file-formats");

    for (const validName of [
      "musaned.xlsx",
      "legacy-export.xls",
      "MACRO_WORKBOOK.XLSM",
      "binary-sheet.xlsb",
      "report.csv",
      "  trimmed-report.XLS  ",
    ]) {
      assert.equal(isSupportedMusanedSpreadsheetFile(validName), true, validName);
    }

    for (const invalidName of ["", ".xls", ".xlsx", "contract.pdf", "passport.png", "notes.docx"]) {
      assert.equal(isSupportedMusanedSpreadsheetFile(invalidName), false, invalidName);
    }

    for (const ext of [".xlsx", ".xls", ".xlsm", ".xlsb", ".csv"]) {
      assert.ok(MUSANED_SPREADSHEET_INPUT_ACCEPT.includes(ext), ext);
    }

    const wsSrc = fs.readFileSync(
      path.join(repoRoot, "src/components/applicant/MusanedExtractorWorkspace.tsx"),
      "utf8"
    );
    assert.equal(wsSrc.includes("Old .xls Excel files are not supported"), false);
    assert.ok(wsSrc.includes("isSupportedMusanedSpreadsheetFile"));
    assert.ok(wsSrc.includes("accept={MUSANED_SPREADSHEET_INPUT_ACCEPT}"));
  });
});
