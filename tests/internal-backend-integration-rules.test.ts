import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  checkAdvanceToTicketedGate,
  checkConfirmDepartureGate,
  checkMuayenaPlacementGate,
  checkRescheduleGate,
} from "../src/lib/workflow/prerequisites";
import { recordTicketDetailsV2 } from "../src/lib/api/v2/placements";
import {
  buildFileRefArgs,
  importMusanedReportV2,
  parseContractFileV2,
  parsePassportFileV2,
  uploadFileV2,
} from "../src/lib/api/v2/documents";
import { updateNotificationSettingsV2 } from "../src/lib/api/v2/settings";
import {
  MUSANED_CASE_FIELD_SPECS,
  hasAnyMusanedCaseField,
} from "../src/components/applicant/MusanedCaseFieldsCard";

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get: (h: string) => (h.toLowerCase() === "content-type" ? "application/json" : null),
    } as Headers,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe("Internal Backend Integration Rules", () => {
  test("1. Musaned bulk import sends dry_run=1 for preview and omits dry_run on confirm", async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: any }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return mockJsonResponse({ csrf_token: "csrf_123" });
      }
      if (urlStr.startsWith("/v1/")) {
        return mockJsonResponse({ error: "Not Found" }, 404);
      }
      requests.push({
        url: urlStr,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return mockJsonResponse({
        message: {
          dry_run: requests.length === 1,
          format: "musaned",
          unmapped_columns: ["ExtraCol"],
          summary: { rows: 1, matched: 1, not_found: 0, ambiguous: 0, duplicate: 0, invalid: 0 },
          rows: [{ line: 2, passport_number: "EQ1991143", status: "matched", conflicts: [], warnings: [] }],
        },
      });
    }) as typeof fetch;

    try {
      const preview = await importMusanedReportV2("/private/files/report.xlsx", { dryRun: true });
      assert.equal(preview.dry_run, true);
      assert.equal(requests[0].url.includes("agency_tracking.api.document.write"), true);
      assert.equal(requests[0].body.op, "import_musaned_report");
      assert.equal(requests[0].body.dry_run, 1);

      await importMusanedReportV2("/private/files/report.xlsx");
      assert.equal("dry_run" in requests[1].body, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("2. parseContractFileV2 handles format='musaned' and selects matching passport row for multi-row .xlsx", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return mockJsonResponse({ csrf_token: "csrf_123" });
      }
      if (urlStr.startsWith("/v1/")) {
        return mockJsonResponse({ error: "Not Found" }, 404);
      }
      return mockJsonResponse({
        message: {
          format: "musaned",
          unmapped_columns: ["Unused"],
          rows: [
            {
              passport_number: "OTHER111",
              candidate_name: "OTHER PERSON",
              agency_name: "Agency One",
              contract_number: "CN-111",
            },
            {
              passport_number: "EQ998877",
              candidate_name: "TARGET WORKER",
              agency_name: "Al-Riyadh Agency",
              contract_number: "CN-999",
              salary: "1500",
            },
          ],
        },
      });
    }) as typeof fetch;

    try {
      const parsed = await parseContractFileV2("/private/files/bulk.xlsx", "Saudi Arabia", "EQ998877");
      assert.equal(parsed.format, "musaned");
      assert.equal(parsed.matched_musaned_row?.passport_number, "EQ998877");
      assert.equal(parsed.contract_number, "CN-999");
      assert.equal(parsed.saudi_agency_name, "Al-Riyadh Agency");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("3. checkMuayenaPlacementGate allows empty agency only when uploading an .xlsx workbook", () => {
    const baseApplicant = {
      status: "CV Generated",
      entry_track: "Muayena",
      medical_status: "FIT",
      muayena_agency: "",
    };
    const withoutSheet = checkMuayenaPlacementGate({ applicant: baseApplicant, isSpreadsheetUpload: false });
    assert.equal(withoutSheet.allowed, false);

    const withSheet = checkMuayenaPlacementGate({ applicant: baseApplicant, isSpreadsheetUpload: true });
    assert.equal(withSheet.allowed, true);
  });

  test("4. MUSANED_CASE_FIELD_SPECS exposes all 15 read-only case fields", () => {
    const expectedKeys = [
      "musaned_contract_number",
      "etawtheeq_contract_number",
      "musaned_created_on",
      "musaned_contract_type",
      "border_number",
      "musaned_issuing_authority",
      "musaned_payment_status",
      "musaned_request_status",
      "musaned_epro",
      "embassy_approval_date",
      "epro_approval_date",
      "fmol_approval_date",
      "candidate_arrival_date",
      "musaned_imported_on",
      "musaned_file",
    ];
    assert.deepEqual(
      MUSANED_CASE_FIELD_SPECS.map((s) => s.key),
      expectedKeys
    );
    assert.equal(hasAnyMusanedCaseField({ name: "PLM-1" }), false);
    assert.equal(hasAnyMusanedCaseField({ name: "PLM-1", border_number: "123456" }), true);
  });

  test("5. Ticketing gate blocks pre-Stamped Ticketer, allows Manager with override_reason, and recordTicketDetailsV2 sends override_reason", async () => {
    const ticketer = { email: "ticketer@agency.et", roles: ["Ticketer"], read_only_roles: [] };
    const manager = { email: "mgr@agency.et", roles: ["Manager"], read_only_roles: [] };

    const ticketerGate = checkAdvanceToTicketedGate({
      placement: { status: "Processing" },
      ticketNumber: "ET-12345",
      authUser: ticketer,
    });
    assert.equal(ticketerGate.allowed, false);
    assert.equal(ticketerGate.canOverrideWithReason, false);

    const mgrNoReason = checkAdvanceToTicketedGate({
      placement: { status: "Processing" },
      ticketNumber: "ET-12345",
      authUser: manager,
    });
    assert.equal(mgrNoReason.allowed, false);
    assert.equal(mgrNoReason.canOverrideWithReason, true);

    const mgrWithReason = checkAdvanceToTicketedGate({
      placement: { status: "Processing" },
      ticketNumber: "ET-12345",
      overrideReason: "Urgent airline hold approved",
      authUser: manager,
    });
    assert.equal(mgrWithReason.allowed, true);

    const originalFetch = globalThis.fetch;
    let capturedBody: any = null;
    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return mockJsonResponse({ csrf_token: "csrf_123" });
      }
      if (urlStr.startsWith("/v1/")) {
        return mockJsonResponse({ error: "Not Found" }, 404);
      }
      capturedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      return mockJsonResponse({ message: { status: "ok" } });
    }) as typeof fetch;

    try {
      await recordTicketDetailsV2(
        "PLM-10",
        "ET-12345",
        "2026-12-20",
        45000,
        "14:30",
        "Urgent airline hold approved"
      );
      assert.equal(capturedBody.op, "record_ticket_details");
      assert.equal(capturedBody.override_reason, "Urgent airline hold approved");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("6. Departure gate enforces flight_date <= today, Male M2 exemption, and recorded UNFIT block for all genders", () => {
    const refToday = new Date(2026, 11, 12, 10, 0, 0); // 2026-12-12

    // Future flight date blocked
    const futureFlight = checkConfirmDepartureGate({
      placement: { status: "Ticketed", ticket_number: "ET-101", flight_date: "2026-12-15" },
      gender: "Male",
      referenceDate: refToday,
    });
    assert.equal(futureFlight.allowed, false);
    assert.match(futureFlight.reason || "", /before flight date/i);

    // Male without Medical 2 allowed on flight day
    const maleToday = checkConfirmDepartureGate({
      placement: { status: "Ticketed", ticket_number: "ET-101", flight_date: "2026-12-12" },
      gender: "Male",
      referenceDate: refToday,
    });
    assert.equal(maleToday.allowed, true);

    // Recorded UNFIT blocks even Male applicant
    const maleUnfit = checkConfirmDepartureGate({
      placement: {
        status: "Ticketed",
        ticket_number: "ET-101",
        flight_date: "2026-12-12",
        medical_2_status: "UNFIT",
      },
      gender: "Male",
      referenceDate: refToday,
    });
    assert.equal(maleUnfit.allowed, false);
    assert.match(maleUnfit.reason || "", /UNFIT/i);

    // Female requires Medical 2 FIT on flight day
    const femalePending = checkConfirmDepartureGate({
      placement: { status: "Ticketed", ticket_number: "ET-102", flight_date: "2026-12-12" },
      gender: "Female",
      referenceDate: refToday,
    });
    assert.equal(femalePending.allowed, false);

    const femaleFit = checkConfirmDepartureGate({
      placement: {
        status: "Ticketed",
        ticket_number: "ET-102",
        flight_date: "2026-12-12",
        medical_2_status: "FIT",
      },
      gender: "Female",
      referenceDate: refToday,
    });
    assert.equal(femaleFit.allowed, true);
  });

  test("7. Reschedule gate requires Ticketed placement with valid ticket_number and flight_date", () => {
    const noFlightDate = checkRescheduleGate({
      placement: { status: "Ticketed", ticket_number: "ET-101", flight_date: "" },
    });
    assert.equal(noFlightDate.allowed, false);

    const noTicket = checkRescheduleGate({
      placement: { status: "Ticketed", ticket_number: "TKT-PENDING", flight_date: "2026-12-20" },
    });
    assert.equal(noTicket.allowed, false);

    const valid = checkRescheduleGate({
      placement: { status: "Ticketed", ticket_number: "ET-101", flight_date: "2026-12-20" },
    });
    assert.equal(valid.allowed, true);
  });

  test("8. Notification settings and Service Worker support passport_expiry and contract_end fields & tag/url routing", async () => {
    const swSrc = fs.readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
    assert.equal(swSrc.includes("/agent/"), false);
    assert.ok(swSrc.includes("tag: tag"));
    assert.ok(swSrc.includes('payload.type) || ""'));

    const originalFetch = globalThis.fetch;
    let capturedBody: any = null;
    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return mockJsonResponse({ csrf_token: "csrf_123" });
      }
      if (urlStr.startsWith("/v1/")) {
        return mockJsonResponse({ error: "Not Found" }, 404);
      }
      capturedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      return mockJsonResponse({ message: capturedBody });
    }) as typeof fetch;

    try {
      await updateNotificationSettingsV2({
        passport_expiry_reminders_enabled: 1,
        passport_expiry_reminder_days: "180,90,60,30",
        passport_expiry_reminder_roles: "Admin, Manager",
        contract_end_reminders_enabled: 0,
        contract_end_reminder_days: "60,30,7",
        contract_end_reminder_roles: "Admin",
      });
      assert.equal(capturedBody.passport_expiry_reminders_enabled, 1);
      assert.equal(capturedBody.passport_expiry_reminder_days, "180,90,60,30");
      assert.equal(capturedBody.contract_end_reminders_enabled, 0);
      assert.equal(capturedBody.contract_end_reminder_days, "60,30,7");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("9. uploadFileV2 tries file.write?op=upload_file before raw /api/method/upload_file, and parsePassportFileV2 sends file_url for /private/files/... paths", async () => {
    assert.deepEqual(buildFileRefArgs("file_9f3c2a71"), { file_id: "file_9f3c2a71" });
    assert.deepEqual(buildFileRefArgs("/private/files/passport.jpg"), {
      file_url: "/private/files/passport.jpg",
    });

    const originalFetch = globalThis.fetch;
    const calledEndpoints: string[] = [];
    const sentBodies: any[] = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return mockJsonResponse({ csrf_token: "csrf_123" });
      }
      calledEndpoints.push(urlStr);

      if (urlStr.includes("agency_tracking.api.file.write")) {
        return mockJsonResponse(
          { _server_messages: JSON.stringify([{ message: "Cloudflare R2 is not configured" }]) },
          417
        );
      }
      if (urlStr === "/api/method/upload_file") {
        return mockJsonResponse({
          message: {
            name: "f_doc_001",
            file_name: "passport.jpg",
            file_url: "/private/files/passport.jpg",
            is_private: 1,
          },
        });
      }
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      sentBodies.push(parsedBody);
      if (parsedBody.op === "enqueue_parse_passport_file") {
        return mockJsonResponse(
          { _server_messages: JSON.stringify([{ message: "A valid uploaded File is required." }]) },
          417
        );
      }
      if (parsedBody.op === "parse_passport_file") {
        return mockJsonResponse({
          message: { passport_number: "EP1234567", first_name: "AYNALEM" },
        });
      }
      return mockJsonResponse({ error: "Not Found" }, 404);
    }) as typeof fetch;

    try {
      const sampleFile = new File(["passport-bytes"], "passport.jpg", { type: "image/jpeg" });
      const uploadRes = await uploadFileV2(sampleFile, true);
      assert.equal(uploadRes.file_url, "/private/files/passport.jpg");
      assert.equal(calledEndpoints.includes("/api/method/upload_file"), true);
      assert.equal(
        calledEndpoints.filter((u) => u.includes("agency_tracking.api.file.write")).length,
        2
      );

      const parsed = await parsePassportFileV2(uploadRes.file_url);
      assert.equal(parsed.passport_number, "EP1234567");
      assert.equal(sentBodies[0].op, "enqueue_parse_passport_file");
      assert.equal(sentBodies[0].file_url, "/private/files/passport.jpg");
      assert.equal("file_id" in sentBodies[0], false);
      assert.equal(sentBodies[1].op, "parse_passport_file");
      assert.equal(sentBodies[1].file_url, "/private/files/passport.jpg");
      assert.equal("file_id" in sentBodies[1], false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
