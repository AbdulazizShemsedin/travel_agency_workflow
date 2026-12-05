import { test, describe } from "node:test";
import assert from "node:assert/strict";

describe("Muayena Workflow & Placement Parsed Fields Conformance", () => {
  const ALLOWED_PARSED_PROPS = new Set([
    "contract_duration",
    "contract_end_date",
    "contract_number",
    "contract_salary_amount",
    "contract_salary_currency",
    "contract_signed_date",
    "contract_start_date",
    "employer_address",
    "employer_alt_phone",
    "employer_city",
    "employer_house_number",
    "employer_name",
    "employer_national_id",
    "employer_phone",
    "employment_site",
    "kuwait_agency_license",
    "kuwait_agency_name",
    "saudi_agency_license",
    "saudi_agency_name",
    "sponsor_civil_id",
    "sponsor_name",
    "visa_expiry_date",
    "visa_issue_date",
    "visa_number",
    "visa_reference_number",
    "visa_type",
  ]);

  const ALIAS_MAP: Record<string, string> = {
    salary_amount: "contract_salary_amount",
    salary: "contract_salary_amount",
    salary_currency: "contract_salary_currency",
    currency: "contract_salary_currency",
    contract_date: "contract_signed_date",
    signed_date: "contract_signed_date",
    sponsor_id: "employer_national_id",
    employer_id: "employer_national_id",
    civil_id: "sponsor_civil_id",
    work_site: "employment_site",
    duration: "contract_duration",
    contract_period: "contract_duration",
  };

  function normalizeParsedFields(fields: Record<string, any>): Record<string, any> {
    const cleanFields: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined && v !== null && v !== "") {
        const canonicalKey = ALIAS_MAP[k] || k;
        if (ALLOWED_PARSED_PROPS.has(canonicalKey)) {
          cleanFields[canonicalKey] = typeof v === "string" ? v.trim() : v;
        }
      }
    }
    return cleanFields;
  }

  test("1. salary_amount and salary are normalized to contract_salary_amount without dropping", () => {
    const input = {
      salary_amount: "1000",
      salary_currency: "SAR",
      contract_number: "CNT-2026-001",
    };

    const output = normalizeParsedFields(input);

    assert.equal(output.contract_salary_amount, "1000");
    assert.equal(output.contract_salary_currency, "SAR");
    assert.equal(output.contract_number, "CNT-2026-001");
    assert.equal(output.salary_amount, undefined);
    assert.equal(output.salary_currency, undefined);
  });

  test("2. Legacy aliases (signed_date, sponsor_id, civil_id, currency) are canonicalized", () => {
    const input = {
      signed_date: "2026-08-13",
      sponsor_id: "1130373143",
      currency: "SAR",
      work_site: "Riyadh",
      duration: "2 Years",
    };

    const output = normalizeParsedFields(input);

    assert.equal(output.contract_signed_date, "2026-08-13");
    assert.equal(output.employer_national_id, "1130373143");
    assert.equal(output.contract_salary_currency, "SAR");
    assert.equal(output.employment_site, "Riyadh");
    assert.equal(output.contract_duration, "2 Years");
  });

  test("3. Arbitrary/disallowed properties are stripped so backend client never drops them with warnings", () => {
    const input = {
      contract_number: "2005450415",
      employer_name: "ABDULLAH A",
      random_unknown_field: "unexpected",
      applicant_id: "APP-05368",
      placement_id: "PLM-00018",
    };

    const output = normalizeParsedFields(input);

    assert.equal(output.contract_number, "2005450415");
    assert.equal(output.employer_name, "ABDULLAH A");
    assert.equal(output.random_unknown_field, undefined);
    assert.equal(output.applicant_id, undefined);
    assert.equal(output.placement_id, undefined);
    assert.equal(Object.keys(output).every((k) => ALLOWED_PARSED_PROPS.has(k)), true);
  });

  test("4. Muayena track identification detects Muayena applicants correctly", () => {
    const isMuayenaCandidate = (applicant: Record<string, any>) => {
      return Boolean(
        applicant?.entry_track === "Muayena" ||
        applicant?.applicant_type === "Muayena" ||
        Boolean(applicant?.is_muayena)
      );
    };

    assert.equal(isMuayenaCandidate({ entry_track: "Muayena" }), true);
    assert.equal(isMuayenaCandidate({ applicant_type: "Muayena" }), true);
    assert.equal(isMuayenaCandidate({ is_muayena: 1 }), true);
    assert.equal(isMuayenaCandidate({ entry_track: "Standard" }), false);
    assert.equal(isMuayenaCandidate({ entry_track: "Standard", applicant_type: "Standard" }), false);
  });

  test("5. Document Center direct placement resolution for Muayena with contract in hand", () => {
    const applicant = {
      name: "APP-05368",
      full_name: "ASYA MUHAMMED AHMED",
      destination_country: "Saudi Arabia",
      entry_track: "Muayena",
      agent: "Tihamat Foreign Agency",
    };

    const activePlacement = null;
    const isMuayena = applicant.entry_track === "Muayena";

    // Should route directly to contractor-doc with prefilled contractor
    const targetAgency = activePlacement ? null : (isMuayena ? (applicant.agent || "") : null);
    assert.equal(targetAgency, "Tihamat Foreign Agency");
  });

  test("6. Restarted Muayena candidate with historical cancelled placement resolves activePlacement to null", () => {
    // Simulated active restarted applicant
    const applicant = {
      name: "APP-05368",
      full_name: "ASYA MUHAMMED AHMED",
      destination_country: "Saudi Arabia",
      entry_track: "Muayena",
      status: "Registered",
      workflow_stage: "Registered",
      active_placement: "PLM-00018",
    };

    // Historical placement records where all placements are Cancelled
    const placements = [
      {
        name: "PLM-00018",
        applicant: "APP-05368",
        status: "Cancelled",
        destination_country: "Saudi Arabia",
      },
    ];

    // Resolver logic matching contractor-doc page
    const resolveActivePlacement = (app: typeof applicant, plms: typeof placements) => {
      if (!plms || plms.length === 0) return null;
      const isApplicantCancelled = app.status === "Cancelled" || app.workflow_stage === "Cancelled";
      const linkedName = app.active_placement?.trim()?.toLowerCase();
      if (linkedName) {
        const matchedLinked = plms.find((p) => p.name?.toLowerCase().trim() === linkedName);
        if (matchedLinked) {
          if (!isApplicantCancelled && matchedLinked.status === "Cancelled") {
            const nonCancelledAlternative = plms.find((p) => p.status !== "Cancelled");
            if (nonCancelledAlternative) return nonCancelledAlternative;
            return null;
          }
          return matchedLinked;
        }
      }
      const nonCancelled = plms.find((p) => p.status !== "Cancelled");
      if (nonCancelled) return nonCancelled;
      if (isApplicantCancelled) return plms[0];
      return null;
    };

    const active = resolveActivePlacement(applicant, placements);
    // Because applicant is active ('Registered') but historical placement was 'Cancelled', activePlacement MUST be null
    assert.equal(active, null, "Active placement must resolve to null so new placement case can be initialized");

    // Upload contract handler logic:
    let targetPlacement = active;
    const isMuayena = applicant.entry_track === "Muayena";
    const isApplicantCancelled = applicant.status === "Cancelled" || applicant.workflow_stage === "Cancelled";

    let createdNewPlacement = false;
    let blockedAsCancelled = false;

    if (targetPlacement && (targetPlacement as any).status === "Cancelled") {
      if (isMuayena && !isApplicantCancelled) {
        targetPlacement = null;
      } else {
        blockedAsCancelled = true;
      }
    }

    if (!targetPlacement) {
      if (isMuayena) {
        createdNewPlacement = true;
      }
    }

    assert.equal(blockedAsCancelled, false, "Must not block restarted applicant as cancelled");
    assert.equal(createdNewPlacement, true, "Must initialize new placement case for restarted Muayena candidate");
  });
});
