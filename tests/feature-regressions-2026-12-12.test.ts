import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { updateApplicantV2 } from "../src/lib/api/v2/applicants";
import { classifyNotificationPriority, resolveNotificationTarget } from "../src/lib/notifications/presentation";
import { showsMedical2 } from "../src/lib/workflow/prerequisites";

describe("Partial applicant updates", () => {
  test("a one-field save sends only that field, never invented gender, religion, salary or experience", async () => {
    const originalFetch = globalThis.fetch;
    let body: Record<string, unknown> = {};
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.body) body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ message: {} }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      await updateApplicantV2("APP-1", { application_number: "E123" });
    } finally {
      globalThis.fetch = originalFetch;
    }
    for (const key of ["gender", "religion", "marital_status", "visa_type", "salary_amount", "salary_currency", "experience_period", "target_job", "education", "passport_issue_place"]) {
      assert.equal(key in body, false, `${key} must not be sent`);
    }
    assert.equal(body.application_number, "E123");
  });
});

describe("Departure, visa and medical alerts", () => {
  test("departure wording is treated like a flight alert at 3, 2 and 1 days", () => {
    for (const [title, rank] of [["Departure in 3 days", 2], ["Departure in 2 days", 2], ["Departure in 1 day", 1], ["Departure tomorrow", 1]] as const) {
      const alert = { type: "departure_reminder", title };
      const priority = classifyNotificationPriority(alert);
      assert.equal(priority.rank, rank, title);
      assert.equal(priority.shouldToast, true, title);
      assert.equal(resolveNotificationTarget(alert).category, "flight", title);
    }
    assert.equal(classifyNotificationPriority({ type: "departure_confirmed", title: "Departed" }).shouldToast, false);
  });

  test("quoting a passport number does not turn a visa or medical alert into a passport alert", () => {
    const body = "Passport EP1 expires in 7 days";
    assert.equal(classifyNotificationPriority({ type: "visa_deadline", body }).label, "Visa Expiry");
    assert.equal(classifyNotificationPriority({ type: "medical_expiry", body }).label, "Medical Alert");
    assert.equal(classifyNotificationPriority({ type: "passport_expiry", body }).label, "Passport Expiry");
  });
});

describe("Medical 2 visibility", () => {
  test("hidden for males unless an UNFIT result is recorded; shown for everyone else", () => {
    assert.equal(showsMedical2("Male"), false);
    assert.equal(showsMedical2("male", "FIT"), false);
    assert.equal(showsMedical2("Male", "UNFIT"), true);
    assert.equal(showsMedical2("Female"), true);
    assert.equal(showsMedical2(""), true);
  });
});
