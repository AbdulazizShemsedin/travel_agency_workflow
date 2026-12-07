import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { resolveSelectedMedicalEligibility } from "../src/lib/api/v2/medical";
import {
  resolvePlacementDocumentReadiness,
  advancePlacementToProcessingWithMedicalSyncV2,
} from "../src/lib/api/v2/placements";

describe("Registration Medical FIT Recognition Before Selected -> Processing", () => {
  const refDate = new Date(2026, 11, 6, 23, 30, 0); // 2026-12-06 late evening local time

  test("1. Registration FIT expiring today counts as valid without a Selected-stage exam", () => {
    const res = resolveSelectedMedicalEligibility(
      {
        name: "APP-TODAY",
        medical_status: "FIT",
        medical_expiry_date: "2026-12-06",
      },
      {
        name: "PLM-TODAY",
        medical_selected_status: "",
      },
      refDate
    );

    assert.equal(res.isEligible, true);
    assert.equal(res.coveredByRegistrationMedical, true);
    assert.equal(res.requiresSelectedMedical, false);
    assert.equal(res.daysRemaining, 0);
    assert.equal(res.summaryTitle, "Covered by registration medical");
    assert.equal(res.summaryDetail, "FIT — Expires 2026-12-06");
  });

  test("2. Registration FIT expiring in the future counts as valid even when medical_current reports Selection Pending", () => {
    const res = resolveSelectedMedicalEligibility(
      {
        name: "APP-FUTURE",
        entry_track: "Muayena",
        destination_country: "Kuwait",
        medical_status: "FIT",
        medical_expiry_date: "2027-05-01",
      },
      {
        name: "PLM-FUTURE",
        destination_country: "Kuwait",
        status: "Selected",
        medical_selected_status: "Pending",
        medical_current: { stage: "Selection", status: "Pending" },
      },
      refDate
    );

    assert.equal(res.isEligible, true);
    assert.equal(res.coveredByRegistrationMedical, true);
    assert.equal(res.requiresSelectedMedical, false);
  });

  test("3. Empty-string Frappe applicant/placement fields fall back cleanly to Registration medical_current FIT", () => {
    const res = resolveSelectedMedicalEligibility(
      {
        name: "APP-EMPTY-STR",
        medical_status: "",
        medical_expiry_date: "",
        medical_current: {
          stage: "Registration",
          status: "FIT",
          expiry_date: "2027-01-15",
        },
      },
      { name: "PLM-EMPTY-STR", medical_selected_status: "" },
      refDate
    );

    assert.equal(res.isEligible, true);
    assert.equal(res.coveredByRegistrationMedical, true);
  });

  test("4. Registration FIT with missing expiry date requires Selected-stage medical", () => {
    const res = resolveSelectedMedicalEligibility(
      { name: "APP-NO-EXP", medical_status: "FIT", medical_expiry_date: "" },
      { name: "PLM-NO-EXP", medical_selected_status: "Pending" },
      refDate
    );

    assert.equal(res.isEligible, false);
    assert.equal(res.coveredByRegistrationMedical, false);
    assert.equal(res.requiresSelectedMedical, true);
    assert.equal(res.reasonCode, "registration_missing_expiry");
  });

  test("5. Expired Registration FIT requires Selected-stage medical", () => {
    const res = resolveSelectedMedicalEligibility(
      { name: "APP-EXPIRED", medical_status: "FIT", medical_expiry_date: "2026-12-05" },
      { name: "PLM-EXPIRED", medical_selected_status: "Pending" },
      refDate
    );

    assert.equal(res.isEligible, false);
    assert.equal(res.coveredByRegistrationMedical, false);
    assert.equal(res.requiresSelectedMedical, true);
    assert.equal(res.isExpired, true);
    assert.equal(res.reasonCode, "registration_expired");
  });

  test("6. Missing or non-FIT registration medical requires Selected-stage medical (and UNFIT holds)", () => {
    const missing = resolveSelectedMedicalEligibility({ name: "APP-MISS" }, null, refDate);
    assert.equal(missing.isEligible, false);
    assert.equal(missing.requiresSelectedMedical, true);

    const pending = resolveSelectedMedicalEligibility(
      { name: "APP-PEND", medical_status: "Pending" },
      null,
      refDate
    );
    assert.equal(pending.isEligible, false);
    assert.equal(pending.requiresSelectedMedical, true);

    const unfit = resolveSelectedMedicalEligibility(
      { name: "APP-UNFIT", medical_status: "UNFIT" },
      null,
      refDate
    );
    assert.equal(unfit.isEligible, false);
    assert.equal(unfit.status, "UNFIT");
  });

  test("7. Same registration FIT eligibility rule applies uniformly across Saudi+Standard, Kuwait+Standard, Kuwait+Muayena, and Saudi+Muayena", () => {
    const combos = [
      { country: "Saudi Arabia", track: "Standard" },
      { country: "Kuwait", track: "Standard" },
      { country: "Kuwait", track: "Muayena" },
      { country: "Saudi Arabia", track: "Muayena" },
    ];

    for (const { country, track } of combos) {
      const applicant = {
        name: `APP-${country}-${track}`,
        entry_track: track,
        destination_country: country,
        medical_status: "FIT",
        medical_issue_date: "2026-10-01",
        medical_expiry_date: "2027-06-01",
      };
      const placementBefore = {
        name: `PLM-${country}-${track}`,
        destination_country: country,
        status: "Selected",
        medical_selected_status: "Pending",
      };
      const readinessBefore = resolvePlacementDocumentReadiness(applicant, placementBefore);
      assert.equal(readinessBefore.hasRequiredDocument, false);

      const placementAfter = {
        ...placementBefore,
        contract_file: "file_contract_123",
        contract_number: country === "Saudi Arabia" ? "CON-100" : undefined,
        employment_site: country === "Kuwait" ? "Kuwait City" : undefined,
      };
      const readinessAfter = resolvePlacementDocumentReadiness(applicant, placementAfter);
      const med = resolveSelectedMedicalEligibility(applicant, placementAfter, refDate);
      assert.equal(readinessAfter.hasRequiredDocument, true);
      assert.equal(med.isEligible, true);
      assert.equal(med.coveredByRegistrationMedical, true);
      assert.equal(med.requiresSelectedMedical, false);
    }
  });

  test("8. medical_current overrides expired/UNFIT states and never weakens Medical 2 pre-departure gate", () => {
    const expiredCurrent = resolveSelectedMedicalEligibility(
      {
        name: "APP-MC-EXP",
        medical_status: "FIT",
        medical_expiry_date: "2027-06-01",
        medical_current: {
          stage: "Registration",
          status: "FIT",
          expiry_date: "2027-06-01",
          expired: true,
        },
      },
      null,
      refDate
    );
    assert.equal(expiredCurrent.isEligible, false);
    assert.equal(expiredCurrent.reasonCode, "registration_expired");

    const preDepUnfit = resolveSelectedMedicalEligibility(
      {
        name: "APP-M2-UNFIT",
        medical_status: "FIT",
        medical_expiry_date: "2027-06-01",
        medical_current: { stage: "Registration", status: "FIT", expiry_date: "2027-06-01", expired: false },
      },
      {
        name: "PLM-M2-UNFIT",
        medical_2_status: "Pending",
        medical_current: { stage: "Pre-departure", status: "UNFIT" },
      },
      refDate
    );
    assert.equal(preDepUnfit.isEligible, false);
    assert.equal(preDepUnfit.status, "UNFIT");
  });

  test("9. Kuwait Muayena with valid FIT + extracted contract passes both document readiness and medical eligibility gates", async () => {
    const applicant = {
      name: "APP-KW-MUAYENA",
      entry_track: "Muayena",
      destination_country: "Kuwait",
      medical_status: "FIT",
      medical_expiry_date: "2027-06-01",
    };

    const beforeContract = resolvePlacementDocumentReadiness(applicant, {
      name: "PLM-KW-M1",
      destination_country: "Kuwait",
      status: "Selected",
    });
    assert.equal(beforeContract.hasRequiredDocument, false);

    const placementAfterContract = {
      name: "PLM-KW-M1",
      destination_country: "Kuwait",
      status: "Selected",
      contract_file: "file_contract_kw_01",
      employment_site: "Kuwait City",
      medical_selected_status: "Pending",
    };

    const afterContract = resolvePlacementDocumentReadiness(applicant, placementAfterContract);
    const med = resolveSelectedMedicalEligibility(applicant, placementAfterContract, refDate);
    assert.equal(afterContract.hasRequiredDocument, true);
    assert.equal(med.isEligible, true);
    assert.equal(med.coveredByRegistrationMedical, true);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("csrf")) {
        return new Response(JSON.stringify({ message: "tok" }), { status: 200 });
      }
      return new Response(JSON.stringify({ name: "PLM-KW-M1", status: "Processing" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const advanced = await advancePlacementToProcessingWithMedicalSyncV2({
        placementName: "PLM-KW-M1",
        applicant,
        placement: placementAfterContract,
      });
      assert.equal(advanced.status, "Processing");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("10. UI pages expose Advance/Proceed to Processing cleanly across contractor-doc, applicant detail, and follow-up", () => {
    const root = process.cwd();
    const contractorDoc = fs.readFileSync(
      path.join(root, "src/app/applicants/[id]/contractor-doc/page.tsx"),
      "utf8"
    );
    const detailPage = fs.readFileSync(
      path.join(root, "src/app/applicants/[id]/page.tsx"),
      "utf8"
    );
    const followUp = fs.readFileSync(
      path.join(root, "src/components/operational/workspaces/ApplicantFollowUpWorkspace.tsx"),
      "utf8"
    );

    assert.equal(contractorDoc.includes(".isUnfit"), false);
    assert.ok(contractorDoc.includes("Covered by registration medical"));
    assert.ok(contractorDoc.includes("parseContractFileV2(fileId, destinationCountry)"));
    assert.ok(detailPage.includes("Advance to Processing"));
    assert.ok(detailPage.includes("advancePlacementToProcessingWithMedicalSyncV2"));
    assert.ok(followUp.includes("advancePlacementToProcessingWithMedicalSyncV2("));
  });
});
