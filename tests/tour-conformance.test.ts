import test from "node:test";
import assert from "node:assert/strict";
import {
  PRESENTATION_SECTIONS,
  ONBOARDING_STEPS,
  SHORTCUTS_LIST,
  getTotalTourSteps,
} from "../src/components/tour/tourConfig";

test("Tour Conformance & Coverage Suite", async (t) => {
  await t.test("1. Module inventory & presentation coverage", () => {
    // Must have at least 12 distinct functional modules reflecting the full ERP
    assert.ok(
      PRESENTATION_SECTIONS.length >= 12,
      `Expected at least 12 modules, got ${PRESENTATION_SECTIONS.length}`
    );

    const moduleIds = PRESENTATION_SECTIONS.map((s) => s.id);
    const uniqueIds = new Set(moduleIds);
    assert.equal(uniqueIds.size, moduleIds.length, "Section IDs must be unique");

    // Key required modules from user specifications
    const requiredSections = [
      "sec-overview",
      "sec-intake",
      "sec-cv-database",
      "sec-applicant-directory",
      "sec-follow-up",
      "sec-country-bans",
      "sec-past-records",
      "sec-chat",
      "sec-foreign-agencies",
      "sec-commission",
      "sec-finance",
      "sec-reports",
      "sec-admin",
    ];

    for (const reqSec of requiredSections) {
      assert.ok(
        moduleIds.includes(reqSec),
        `Required section '${reqSec}' must be registered in PRESENTATION_SECTIONS`
      );
    }

    // Verify obsolete standalone clearance section is removed as per Phase 3 consolidation
    assert.ok(
      !moduleIds.includes("sec-clearance-pipeline"),
      "Obsolete standalone section 'sec-clearance-pipeline' must be removed in favor of consolidated follow-up"
    );
  });

  await t.test("2. Follow-Up feature coverage", () => {
    const followUpSec = PRESENTATION_SECTIONS.find((s) => s.id === "sec-follow-up");
    assert.ok(followUpSec, "Follow-Up section must exist");
    assert.ok(followUpSec.steps.length >= 7, "Follow-Up must have at least 7 steps covering table, nav, header, and 4 cards");

    const tableStep = followUpSec.steps.find((st) => st.id === "pres-followup-table");
    assert.ok(tableStep, "Follow-Up must include the main follow_up table step");
    assert.ok(tableStep.targetSelector.includes("followup-workspace-table"), "Target selector must reference followup-workspace-table");

    const rowStep = followUpSec.steps.find((st) => st.id === "pres-followup-row-nav");
    assert.ok(rowStep, "Follow-Up must include candidate row navigation step");

    const headerStep = followUpSec.steps.find((st) => st.id === "pres-followup-header");
    assert.ok(headerStep, "Follow-Up must include candidate header step");
    assert.equal(headerStep.targetSelector, '[data-tour="followup-header"]');

    const cardLmis = followUpSec.steps.find((st) => st.id === "pres-followup-card-lmis");
    assert.ok(cardLmis, "Follow-Up must include Card 1 LMIS step");
    assert.equal(cardLmis.targetSelector, '[data-tour="followup-card-lmis"]');
    assert.ok(cardLmis.subtitle?.includes("Saudi") && cardLmis.subtitle?.includes("Kuwait"), "Card 1 must differentiate Saudi vs Kuwait");
    assert.ok(cardLmis.description.includes("COC") && cardLmis.description.includes("Police Ashara"), "Card 1 must cover both Saudi COC and Kuwait Police Ashara");

    const cardMofa = followUpSec.steps.find((st) => st.id === "pres-followup-card-mofa");
    assert.ok(cardMofa, "Follow-Up must include Card 2 Te'shir / MOFA step");
    assert.equal(cardMofa.targetSelector, '[data-tour="followup-card-mofa"]');
    assert.ok(cardMofa.subtitle?.includes("Saudi") && cardMofa.subtitle?.includes("Kuwait"), "Card 2 must differentiate Saudi vs Kuwait");
    assert.ok(cardMofa.description.includes("Injaz") && cardMofa.description.includes("Telesign"), "Card 2 must cover both Saudi Injaz and Kuwait Telesign");

    const cardEmbassy = followUpSec.steps.find((st) => st.id === "pres-followup-card-embassy");
    assert.ok(cardEmbassy, "Follow-Up must include Card 3 Embassy step");
    assert.equal(cardEmbassy.targetSelector, '[data-tour="followup-card-embassy"]');
    assert.ok(cardEmbassy.subtitle?.includes("Saudi") && cardEmbassy.subtitle?.includes("Kuwait"), "Card 3 must differentiate Saudi vs Kuwait");
    assert.ok(cardEmbassy.description.includes("Wakala") && cardEmbassy.description.includes("eVisa"), "Card 3 must cover Saudi Wakala and Kuwait eVisa");

    const cardDeparture = followUpSec.steps.find((st) => st.id === "pres-followup-card-departure");
    assert.ok(cardDeparture, "Follow-Up must include Card 4 Ticketing / Departure step");
    assert.equal(cardDeparture.targetSelector, '[data-tour="followup-card-departure"]');
    assert.ok(cardDeparture.description.includes("Medical 2") && cardDeparture.description.includes("ETB"), "Card 4 must cover Medical 2 gate and ETB currency");
  });

  await t.test("3. Step validity, non-empty selectors & uniqueness", () => {
    const allStepIds = new Set<string>();

    for (const section of PRESENTATION_SECTIONS) {
      assert.ok(section.title.trim().length > 0, `Section ${section.id} has empty title`);
      assert.ok(section.description.trim().length > 0, `Section ${section.id} has empty description`);
      assert.ok(section.steps.length > 0, `Section ${section.id} must have at least one step`);

      for (const step of section.steps) {
        assert.ok(!allStepIds.has(step.id), `Step ID '${step.id}' is duplicated`);
        allStepIds.add(step.id);

        assert.ok(step.title.trim().length > 0, `Step ${step.id} has empty title`);
        assert.ok(step.route.startsWith("/"), `Step ${step.id} route must start with '/'`);
        assert.ok(step.targetSelector.trim().length > 0, `Step ${step.id} has empty targetSelector`);
        // Selector must be valid CSS format
        assert.doesNotThrow(() => {
          assert.match(step.targetSelector, /^(\[|#|\.)[a-zA-Z0-9_-]+/);
        }, `Step ${step.id} targetSelector '${step.targetSelector}' is not a valid CSS selector pattern`);
      }
    }
  });

  await t.test("4. Onboarding tour steps integrity", () => {
    assert.ok(ONBOARDING_STEPS.length >= 8, "Onboarding must have at least 8 steps");
    const onboardIds = new Set<string>();

    for (const step of ONBOARDING_STEPS) {
      assert.ok(!onboardIds.has(step.id), `Onboarding step ID '${step.id}' is duplicated`);
      onboardIds.add(step.id);
      assert.ok(step.title.trim().length > 0, `Onboarding step ${step.id} has empty title`);
      assert.ok(step.route.startsWith("/"), `Onboarding step ${step.id} route must start with '/'`);
      assert.ok(step.targetSelector.trim().length > 0, `Onboarding step ${step.id} targetSelector is empty`);
    }

    // Verify key tabs are in onboarding
    const targets = ONBOARDING_STEPS.map((s) => s.targetSelector);
    assert.ok(targets.some((t) => t.includes("follow_up")), "Onboarding must cover follow-up tab");
    assert.ok(targets.some((t) => t.includes("ban_requests")), "Onboarding must cover country ban requests tab");

    // Obsolete clearance routes must never be present
    assert.ok(
      !ONBOARDING_STEPS.some((s) => s.route.includes("tab=lms")),
      "Obsolete clearance tab route '/applicants?tab=lms' must be purged from onboarding"
    );
    assert.ok(
      !ONBOARDING_STEPS.some((s) => s.id === "onboard-clearance-tabs"),
      "Obsolete 'onboard-clearance-tabs' step must be purged"
    );
  });

  await t.test("5. Dynamic calculation helpers", () => {
    const total = getTotalTourSteps(PRESENTATION_SECTIONS);
    const manualSum = PRESENTATION_SECTIONS.reduce((acc, s) => acc + s.steps.length, 0);
    assert.equal(total, manualSum);
    assert.ok(total >= 25, `Expected at least 25 total tour steps across modules, got ${total}`);
  });

  await t.test("6. Keyboard shortcuts integrity", () => {
    assert.ok(SHORTCUTS_LIST.length >= 10, "Should have complete set of shortcuts");
    for (const s of SHORTCUTS_LIST) {
      assert.ok(s.key.length > 0);
      assert.ok(s.label.length > 0);
      assert.ok(s.description.length > 0);
    }
  });
});
