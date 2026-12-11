import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  PREDEFINED_OCCUPATIONS,
  PREDEFINED_EXPERIENCE_COUNTRIES,
  PREDEFINED_RELATIVE_KINSHIPS,
  PREDEFINED_VISA_TYPES,
  hydrateOtherSelectable,
  resolveOtherSelectablePayload,
  validateOtherSelectable,
  validateInlineOtherText,
  deriveCurrencyForCountry,
} from "../src/lib/applicant/otherFields";
import { formatCleanErrorMessage } from "../src/lib/utils/error-formatter";

describe("Applicant Registration conditional 'Other' dropdown helpers", () => {
  test("preserves all predefined options unchanged", () => {
    assert.ok(PREDEFINED_OCCUPATIONS.includes("HOUSE WORKER"));
    assert.ok(PREDEFINED_EXPERIENCE_COUNTRIES.includes("Kuwait"));
    assert.ok(PREDEFINED_RELATIVE_KINSHIPS.includes("Spouse"));
    assert.ok(PREDEFINED_VISA_TYPES.includes("Work"));
  });

  test("hydrateOtherSelectable maps predefined case-insensitively and preserves custom stored text on edit", () => {
    const predefinedMatch = hydrateOtherSelectable("house worker", PREDEFINED_OCCUPATIONS, "OTHER");
    assert.deepEqual(predefinedMatch, {
      selectValue: "HOUSE WORKER",
      customValue: "",
      isOther: false,
    });

    const emptyPrev = hydrateOtherSelectable("None / First Time", PREDEFINED_EXPERIENCE_COUNTRIES, "Other");
    assert.deepEqual(emptyPrev, {
      selectValue: "",
      customValue: "",
      isOther: false,
    });

    const customSaved = hydrateOtherSelectable("ELDERLY CARE NURSE", PREDEFINED_OCCUPATIONS, "OTHER");
    assert.deepEqual(customSaved, {
      selectValue: "OTHER",
      customValue: "ELDERLY CARE NURSE",
      isOther: true,
    });

    const customKinship = hydrateOtherSelectable("Godmother", PREDEFINED_RELATIVE_KINSHIPS, "Other");
    assert.deepEqual(customKinship, {
      selectValue: "Other",
      customValue: "Godmother",
      isOther: true,
    });
  });

  test("resolveOtherSelectablePayload returns trimmed custom value only when 'Other' is active and prevents stale custom leakage", () => {
    assert.equal(
      resolveOtherSelectablePayload("OTHER", "  PEDIATRIC CAREGIVER  ", "OTHER"),
      "PEDIATRIC CAREGIVER"
    );

    // When switched back to a predefined value, stale customText must NOT leak
    assert.equal(
      resolveOtherSelectablePayload("COOK", "PEDIATRIC CAREGIVER", "OTHER"),
      "COOK"
    );

    assert.equal(
      resolveOtherSelectablePayload("", "Leftover custom", "Other"),
      ""
    );
  });

  test("validateOtherSelectable requires specific custom text when 'Other' is selected and rejects sentinel-only text", () => {
    assert.match(
      validateOtherSelectable({
        label: "Target Occupation",
        selectValue: "OTHER",
        customText: "   ",
        required: true,
        otherSentinel: "OTHER",
      }) || "",
      /Please specify a custom/i
    );

    assert.match(
      validateOtherSelectable({
        label: "Previous Visa Type",
        selectValue: "Other",
        customText: "other",
        required: false,
        otherSentinel: "Other",
      }) || "",
      /instead of "Other"/i
    );

    assert.equal(
      validateOtherSelectable({
        label: "Previous Visa Type",
        selectValue: "Other",
        customText: "Diplomatic",
        required: false,
        otherSentinel: "Other",
      }),
      null
    );
  });

  test("deriveCurrencyForCountry selects corridor-appropriate default salary currency", () => {
    assert.equal(deriveCurrencyForCountry("Kuwait"), "KWD");
    assert.equal(deriveCurrencyForCountry("United Arab Emirates"), "AED");
    assert.equal(deriveCurrencyForCountry("Qatar"), "QAR");
    assert.equal(deriveCurrencyForCountry("Saudi Arabia"), "SAR");
  });

  test("validateInlineOtherText confirms trimmed custom values and rejects empty/sentinel entries", () => {
    assert.deepEqual(validateInlineOtherText("   ", "OTHER"), {
      valid: false,
      value: "",
      error: "Please enter a custom value.",
    });

    assert.deepEqual(validateInlineOtherText("other", "Other"), {
      valid: false,
      value: "",
      error: 'Please enter a specific value instead of "Other".',
    });

    assert.deepEqual(validateInlineOtherText("  Physical Therapist  ", "OTHER"), {
      valid: true,
      value: "Physical Therapist",
      error: null,
    });
  });

  test("Applicant ID, Draft Assign Staff guard, Interview Video removal, and plain-language UI checks", () => {
    const root = process.cwd();
    const formSrc = fs.readFileSync(
      path.join(root, "src/components/applicant/ApplicantRegistrationForm.tsx"),
      "utf8"
    );
    const tableSrc = fs.readFileSync(
      path.join(root, "src/components/applicant/ApplicantTable.tsx"),
      "utf8"
    );
    const detailSrc = fs.readFileSync(
      path.join(root, "src/app/applicants/[id]/page.tsx"),
      "utf8"
    );

    // Applicant ID reads backend name and uses plain language
    assert.ok(formSrc.includes("existingApplicantId ||"));
    assert.ok(formSrc.includes("(initialData as any)?.name"));
    assert.ok(formSrc.includes("Assigned automatically after registration"));
    assert.ok(formSrc.includes("Automatically assigned when the applicant is registered."));
    assert.equal(formSrc.includes("Auto-generated by backend"), false);

    // Separate companion inputs underneath Other dropdowns removed in favor of inline allowOther
    assert.equal(formSrc.includes("Specify occupation"), false);
    assert.equal(formSrc.includes("Specify visa type"), false);
    assert.equal(formSrc.includes("Specify relationship"), false);
    assert.equal(formSrc.includes("Specify experience country"), false);

    // Draft row hides Assign Staff
    assert.ok(tableSrc.includes('stage !== "Draft"'));

    // Interview video UI removed across registration and detail pages
    assert.equal(formSrc.includes("Video Interview"), false);
    assert.equal(detailSrc.includes("SecureVideoPlayer"), false);
    assert.equal(detailSrc.includes("Play Interview Video"), false);

    // Plain-language error formatter never exposes raw technical jargon
    const sampleErrors = [
      "Application not found",
      "Unexpected token < in JSON",
      "HTTP 500 Internal Server Error",
      "Failed to fetch",
    ];
    for (const raw of sampleErrors) {
      const formatted = formatCleanErrorMessage(new Error(raw));
      assert.equal(/\b(backend|server|database|json|http|frappe|doctype)\b/i.test(formatted), false, formatted);
    }
  });
});
