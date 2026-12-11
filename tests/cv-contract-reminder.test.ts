import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  classifyNotificationPriority,
  resolveNotificationTarget,
  evaluateCvToContractFollowupEligibility,
} from "../src/lib/notifications/presentation";

describe("CV-to-contract 30-day follow-up eligibility & new notification types", () => {
  const DEC_31 = new Date("2026-12-31T10:00:00Z");

  test("returns evaluable:false when authoritative CV timestamp or contract-sent status is unavailable", () => {
    const noCvTs = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-001",
      entryTrack: "Standard",
      applicantStatus: "CV Generated",
      cvGeneratedOn: null,
      contractSent: false,
      referenceDate: DEC_31,
    });
    assert.equal(noCvTs.evaluable, false);
    assert.equal(noCvTs.shouldNotify, false);

    const noContractSent = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-001",
      entryTrack: "Standard",
      applicantStatus: "CV Generated",
      cvGeneratedOn: "2026-12-01",
      contractSent: undefined,
      contractSentAt: undefined,
      referenceDate: DEC_31,
    });
    assert.equal(noContractSent.evaluable, false);
    assert.equal(noContractSent.shouldNotify, false);
  });

  test("enforces exact 30-day threshold (Dec 1 -> Dec 30 = 29d false, Dec 31 = 30d true, Jan 1 = 31d stable key)", () => {
    const day29 = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-001",
      entryTrack: "Standard",
      applicantStatus: "CV Generated",
      cycleNumber: 1,
      cvRecord: "CV-0001",
      cvGeneratedOn: "2026-12-01 09:00:00",
      contractSent: false,
      referenceDate: new Date("2026-12-30T10:00:00Z"),
    });
    assert.equal(day29.evaluable, true);
    assert.equal(day29.elapsedDays, 29);
    assert.equal(day29.shouldNotify, false);

    const day30 = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-001",
      entryTrack: "Standard",
      applicantStatus: "CV Generated",
      cycleNumber: 1,
      cvRecord: "CV-0001",
      cvGeneratedOn: "2026-12-01 09:00:00",
      contractSent: false,
      referenceDate: DEC_31,
    });
    assert.equal(day30.evaluable, true);
    assert.equal(day30.elapsedDays, 30);
    assert.equal(day30.shouldNotify, true);
    assert.equal(day30.dedupKey, "cv_contract_followup:APP-001:cycle_1:CV-0001");

    // Day 31 recovery produces the exact same cycle dedupKey
    const day31 = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-001",
      entryTrack: "Standard",
      applicantStatus: "CV Generated",
      cycleNumber: 1,
      cvRecord: "CV-0001",
      cvGeneratedOn: "2026-12-01 09:00:00",
      contractSent: false,
      referenceDate: new Date("2027-01-01T10:00:00Z"),
    });
    assert.equal(day31.shouldNotify, true);
    assert.equal(day31.dedupKey, day30.dedupKey);
  });

  test("suppresses or resolves reminders when contract sent, cancelled, Muayena, or restarted to new cycle", () => {
    const completedBefore30 = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-002",
      entryTrack: "Standard",
      applicantStatus: "Selected",
      cvGeneratedOn: "2026-11-15",
      contractSent: true,
      contractSentAt: "2026-12-01",
      referenceDate: DEC_31,
    });
    assert.equal(completedBefore30.shouldNotify, false);
    assert.equal(completedBefore30.resolved, true);

    const cancelled = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-003",
      entryTrack: "Standard",
      applicantStatus: "Cancelled",
      cvGeneratedOn: "2026-11-01",
      contractSent: false,
      referenceDate: DEC_31,
    });
    assert.equal(cancelled.shouldNotify, false);

    const muayena = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-004",
      entryTrack: "Muayena",
      applicantStatus: "Registered",
      cvGeneratedOn: null,
      contractSent: false,
      referenceDate: DEC_31,
    });
    assert.equal(muayena.shouldNotify, false);

    // Restarted applicant generates new cycle_2 dedupKey & counts from new CV date
    const restarted = evaluateCvToContractFollowupEligibility({
      applicantName: "APP-005",
      entryTrack: "Standard",
      applicantStatus: "CV Generated",
      cycleNumber: 2,
      cvRecord: "CV-0099",
      cvGeneratedOn: "2026-12-10",
      contractSent: false,
      referenceDate: DEC_31,
    });
    assert.equal(restarted.elapsedDays, 21);
    assert.equal(restarted.shouldNotify, false);
    assert.equal(restarted.dedupKey, "cv_contract_followup:APP-005:cycle_2:CV-0099");
  });

  test("classifies & routes cv_contract_followup, passport_expiry, and contract_end_date notifications", () => {
    const cvAlert = { type: "cv_contract_followup", title: "Contract Follow-up Required" };
    assert.equal(classifyNotificationPriority(cvAlert).rank, 4);
    assert.equal(classifyNotificationPriority(cvAlert).label, "Contract Follow-up");
    assert.equal(resolveNotificationTarget(cvAlert).href, "/workspaces?tab=follow_up");

    const ppAlert = { type: "passport_expiry", title: "Passport Expiry Warning" };
    assert.equal(classifyNotificationPriority(ppAlert).rank, 3);
    assert.equal(classifyNotificationPriority(ppAlert).label, "Passport Expiry");
    assert.equal(resolveNotificationTarget(ppAlert).href, "/notifications");

    const ceAlert = { type: "contract_end_date", title: "Contract End Date Approaching" };
    assert.equal(classifyNotificationPriority(ceAlert).label, "Contract End Date");
    assert.equal(resolveNotificationTarget(ceAlert).href, "/notifications");
  });
});
