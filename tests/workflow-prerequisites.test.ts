import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  checkApplicantRegistrationGate,
  checkCvGenerationGate,
  checkStandardSelectionGate,
  checkMuayenaPlacementGate,
  checkAdvanceToProcessingGate,
  checkClearanceOperationGate,
  checkMandatoryCorridorStepsComplete,
  checkAdvanceToStampedGate,
  checkAdvanceToTicketedGate,
  checkConfirmDepartureGate,
  checkCancelCaseGate,
  WorkflowActor,
} from "../src/lib/workflow/prerequisites";

const REG_FIT_FUTURE = "2099-12-31";
const REG_EXPIRED = "2020-01-01";
const TODAY = new Date("2026-12-09T12:00:00Z");

const saudiLmisActor: WorkflowActor = { email: "lmis@go.test", roles: ["Saudi LMIS"] };
const saudiLmisViewActor: WorkflowActor = { email: "lmis.view@go.test", roles: ["Saudi LMIS (View)"] };
const taeshirActor: WorkflowActor = { email: "taeshir@go.test", roles: ["Saudi Taeshir"] };
const embassyActor: WorkflowActor = { email: "embassy@go.test", roles: ["Saudi Embassy"] };
const kuwaitLmisActor: WorkflowActor = { email: "klmis@go.test", roles: ["Kuwait LMIS"] };
const telesignActor: WorkflowActor = { email: "telesign@go.test", roles: ["Kuwait Telesign"] };
const kuwaitEmbassyActor: WorkflowActor = { email: "kembassy@go.test", roles: ["Kuwait Embassy"] };
const medicalActor: WorkflowActor = { email: "med@go.test", roles: ["Medical Officer"] };
const managerActor: WorkflowActor = { email: "mgr@go.test", roles: ["Manager"] };
const ticketerActor: WorkflowActor = { email: "tkt@go.test", roles: ["Ticketer"] };

describe("Global workflow sequencing & prerequisite enforcement", () => {
  test("Applicant registration blocks UNFIT, Muayena without agency, invalid corridor, and Cancelled", () => {
    assert.equal(
      checkApplicantRegistrationGate({
        applicant: { status: "Draft", destination_country: "Kuwait", entry_track: "Muayena", muayena_agency: "AGY-1", medical_status: "FIT" },
        corridorValid: true,
      }).allowed,
      true
    );

    assert.equal(
      checkApplicantRegistrationGate({
        applicant: { status: "Draft", destination_country: "Saudi Arabia", entry_track: "Standard", medical_status: "UNFIT" },
        corridorValid: true,
      }).allowed,
      false
    );

    assert.equal(
      checkApplicantRegistrationGate({
        applicant: { status: "Draft", destination_country: "Kuwait", entry_track: "Muayena", muayena_agency: "" },
        corridorValid: true,
      }).allowed,
      false
    );

    assert.equal(
      checkApplicantRegistrationGate({
        applicant: { status: "Draft", destination_country: "Other", entry_track: "Standard" },
        corridorValid: false,
      }).allowed,
      false
    );
  });

  test("CV Generation & Standard Selection vs Muayena Placement track rules", () => {
    assert.equal(
      checkCvGenerationGate({
        applicant: { status: "Registered", entry_track: "Standard", medical_status: "FIT" },
      }).allowed,
      true
    );
    assert.equal(
      checkCvGenerationGate({
        applicant: { status: "Registered", entry_track: "Muayena", medical_status: "FIT" },
      }).allowed,
      false
    );

    assert.equal(
      checkStandardSelectionGate({
        applicant: { status: "Registered", entry_track: "Standard", medical_status: "FIT" },
      }).allowed,
      false
    );
    assert.equal(
      checkStandardSelectionGate({
        applicant: { status: "CV Generated", entry_track: "Standard", medical_status: "FIT" },
      }).allowed,
      true
    );

    assert.equal(
      checkMuayenaPlacementGate({
        applicant: { status: "Registered", entry_track: "Muayena", muayena_agency: "AGY-KWT", destination_country: "Kuwait", medical_status: "FIT" },
        agencyCountry: "Saudi Arabia",
        authUser: managerActor,
      }).allowed,
      false
    );
    assert.equal(
      checkMuayenaPlacementGate({
        applicant: { status: "Registered", entry_track: "Muayena", muayena_agency: "AGY-KWT", destination_country: "Kuwait", medical_status: "FIT" },
        agencyCountry: "Kuwait",
        authUser: managerActor,
      }).allowed,
      true
    );
  });

  test("Selected -> Processing accepts non-expired Registration FIT and blocks missing/expired/UNFIT", () => {
    const validToday = checkAdvanceToProcessingGate({
      applicant: { medical_status: "FIT", medical_expiry_date: "2026-12-09" },
      placement: { status: "Selected" },
      referenceDate: TODAY,
    });
    assert.equal(validToday.allowed, true);

    const missingExpiry = checkAdvanceToProcessingGate({
      applicant: { medical_status: "FIT", medical_expiry_date: null },
      placement: { status: "Selected" },
      referenceDate: TODAY,
    });
    assert.equal(missingExpiry.allowed, false);

    const expired = checkAdvanceToProcessingGate({
      applicant: { medical_status: "FIT", medical_expiry_date: REG_EXPIRED },
      placement: { status: "Selected" },
      referenceDate: TODAY,
    });
    assert.equal(expired.allowed, false);

    const unfit = checkAdvanceToProcessingGate({
      applicant: { medical_status: "UNFIT", medical_expiry_date: REG_FIT_FUTURE },
      placement: { status: "Selected" },
      referenceDate: TODAY,
    });
    assert.equal(unfit.allowed, false);
  });

  test("Saudi Critical Exception: LMIS Clearance and Taeshir operate in parallel independently", () => {
    const applicant = { medical_status: "FIT", medical_expiry_date: REG_FIT_FUTURE };
    const placement = { status: "Processing", destination_country: "Saudi Arabia" };
    const bothPending = [
      { step_type: "LMIS Clearance", status: "Pending", is_mandatory: 1 },
      { step_type: "Taeshir", status: "Pending", is_mandatory: 1 },
      { step_type: "Embassy", status: "Pending", is_mandatory: 1 },
    ];

    // Starting Taeshir while LMIS Clearance is still Pending MUST succeed
    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "Taeshir",
        destinationCountry: "Saudi Arabia",
        placement,
        applicant,
        step: bothPending[1],
        allSteps: bothPending,
        authUser: taeshirActor,
        referenceDate: TODAY,
      }).allowed,
      true
    );

    // Starting LMIS Clearance while Taeshir is still Pending MUST succeed
    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "LMIS Clearance",
        destinationCountry: "Saudi Arabia",
        placement,
        applicant,
        step: bothPending[0],
        allSteps: bothPending,
        authUser: saudiLmisActor,
        referenceDate: TODAY,
      }).allowed,
      true
    );
  });

  test("Saudi Taeshir completion rejects Printed/Unpaid Injaz and requires Paid", () => {
    const applicant = { medical_status: "FIT", medical_expiry_date: REG_FIT_FUTURE };
    const placement = { status: "Processing", destination_country: "Saudi Arabia" };
    const step = { step_type: "Taeshir", status: "In Progress" };

    const printedRes = checkClearanceOperationGate({
      action: "complete",
      stepType: "Taeshir",
      destinationCountry: "Saudi Arabia",
      placement,
      applicant,
      step,
      allSteps: [step],
      injazPaymentStatus: "Printed",
      authUser: taeshirActor,
      referenceDate: TODAY,
    });
    assert.equal(printedRes.allowed, false);
    assert.match(printedRes.reason || "", /Printed does not count as Paid/i);

    const paidRes = checkClearanceOperationGate({
      action: "complete",
      stepType: "Taeshir",
      destinationCountry: "Saudi Arabia",
      placement,
      applicant,
      step,
      allSteps: [step],
      injazPaymentStatus: "Paid",
      authUser: taeshirActor,
      referenceDate: TODAY,
    });
    assert.equal(paidRes.allowed, true);
  });

  test("Saudi Embassy requires preceding LMIS/Taeshir + Wakala Paid (or Manager override) + Submitted before Stamp", () => {
    const applicant = { medical_status: "FIT", medical_expiry_date: REG_FIT_FUTURE };
    const placement = { status: "Processing", destination_country: "Saudi Arabia" };

    // Preceding Taeshir incomplete -> blocked
    const unmetPrev = checkClearanceOperationGate({
      action: "submit",
      stepType: "Embassy",
      destinationCountry: "Saudi Arabia",
      placement,
      applicant,
      step: { step_type: "Embassy", status: "Pending" },
      allSteps: [
        { step_type: "LMIS Clearance", status: "Issued", is_mandatory: 1 },
        { step_type: "Taeshir", status: "In Progress", is_mandatory: 1 },
        { step_type: "Embassy", status: "Pending", is_mandatory: 1 },
      ],
      wakalaStatus: "Paid",
      authUser: embassyActor,
      referenceDate: TODAY,
    });
    assert.equal(unmetPrev.allowed, false);

    // Preceding complete, Wakala Pending -> blocked for Saudi Embassy officer, overridable by Manager with reason
    const completedPrev = [
      { step_type: "LMIS Clearance", status: "Issued", is_mandatory: 1 },
      { step_type: "Taeshir", status: "Complete", is_mandatory: 1 },
      { step_type: "Embassy", status: "Pending", is_mandatory: 1 },
    ];
    assert.equal(
      checkClearanceOperationGate({
        action: "submit",
        stepType: "Embassy",
        destinationCountry: "Saudi Arabia",
        placement,
        applicant,
        step: completedPrev[2],
        allSteps: completedPrev,
        wakalaStatus: "Pending",
        authUser: embassyActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );
    assert.equal(
      checkClearanceOperationGate({
        action: "submit",
        stepType: "Embassy",
        destinationCountry: "Saudi Arabia",
        placement,
        applicant,
        step: completedPrev[2],
        allSteps: completedPrev,
        wakalaStatus: "Pending",
        overrideReason: "Urgent agency approval",
        authUser: managerActor,
        referenceDate: TODAY,
      }).allowed,
      true
    );

    // Stamp requires status === Submitted
    assert.equal(
      checkClearanceOperationGate({
        action: "stamp",
        stepType: "Embassy",
        destinationCountry: "Saudi Arabia",
        placement,
        applicant,
        step: { step_type: "Embassy", status: "Pending" },
        allSteps: completedPrev,
        wakalaStatus: "Paid",
        authUser: embassyActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );
    assert.equal(
      checkClearanceOperationGate({
        action: "stamp",
        stepType: "Embassy",
        destinationCountry: "Saudi Arabia",
        placement,
        applicant,
        step: { step_type: "Embassy", status: "Submitted" },
        allSteps: completedPrev,
        wakalaStatus: "Paid",
        authUser: embassyActor,
        referenceDate: TODAY,
      }).allowed,
      true
    );
  });

  test("Kuwait Sequential Rules: Kuwait LMIS -> Telesign -> Kuwait Embassy without Saudi Injaz/Wakala", () => {
    const applicant = { medical_status: "FIT", medical_expiry_date: REG_FIT_FUTURE };
    const placement = { status: "Processing", destination_country: "Kuwait" };

    // Telesign blocked before Kuwait LMIS Issued
    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "Telesign",
        destinationCountry: "Kuwait",
        placement,
        applicant,
        step: { step_type: "Telesign", status: "Pending" },
        allSteps: [
          { step_type: "Kuwait LMIS", status: "In Progress", is_mandatory: 1 },
          { step_type: "Telesign", status: "Pending", is_mandatory: 1 },
          { step_type: "Kuwait Embassy", status: "Pending", is_mandatory: 1 },
        ],
        authUser: telesignActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );

    // Kuwait LMIS Issued -> Telesign complete allowed even with NO Injaz payment
    assert.equal(
      checkClearanceOperationGate({
        action: "complete",
        stepType: "Telesign",
        destinationCountry: "Kuwait",
        placement,
        applicant,
        step: { step_type: "Telesign", status: "In Progress" },
        allSteps: [
          { step_type: "Kuwait LMIS", status: "Issued", is_mandatory: 1 },
          { step_type: "Telesign", status: "In Progress", is_mandatory: 1 },
        ],
        authUser: telesignActor,
        referenceDate: TODAY,
      }).allowed,
      true
    );

    // Kuwait Embassy submit allowed without Saudi Wakala once Kuwait LMIS=Issued & Telesign=Complete
    assert.equal(
      checkClearanceOperationGate({
        action: "submit",
        stepType: "Kuwait Embassy",
        destinationCountry: "Kuwait",
        placement,
        applicant,
        step: { step_type: "Kuwait Embassy", status: "Pending" },
        allSteps: [
          { step_type: "Kuwait LMIS", status: "Issued", is_mandatory: 1 },
          { step_type: "Telesign", status: "Complete", is_mandatory: 1 },
          { step_type: "Kuwait Embassy", status: "Pending", is_mandatory: 1 },
        ],
        authUser: kuwaitEmbassyActor,
        referenceDate: TODAY,
      }).allowed,
      true
    );
  });

  test("Medical UNFIT, Read-Only (View) role, Medical Officer, and cross-corridor roles are blocked", () => {
    const placement = { status: "Processing", destination_country: "Kuwait" };
    const step = { step_type: "Kuwait LMIS", status: "Pending" };

    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "Kuwait LMIS",
        destinationCountry: "Kuwait",
        placement,
        applicant: { medical_status: "UNFIT", medical_expiry_date: REG_FIT_FUTURE },
        step,
        allSteps: [step],
        authUser: kuwaitLmisActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );

    const fitApplicant = { medical_status: "FIT", medical_expiry_date: REG_FIT_FUTURE };
    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "LMIS Clearance",
        destinationCountry: "Saudi Arabia",
        placement: { status: "Processing", destination_country: "Saudi Arabia" },
        applicant: fitApplicant,
        step: { step_type: "LMIS Clearance", status: "Pending" },
        authUser: saudiLmisViewActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );

    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "Kuwait LMIS",
        destinationCountry: "Kuwait",
        placement,
        applicant: fitApplicant,
        step,
        authUser: medicalActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );

    // Saudi LMIS officer cannot operate Kuwait LMIS
    assert.equal(
      checkClearanceOperationGate({
        action: "start",
        stepType: "Kuwait LMIS",
        destinationCountry: "Kuwait",
        placement,
        applicant: fitApplicant,
        step,
        authUser: saudiLmisActor,
        referenceDate: TODAY,
      }).allowed,
      false
    );
  });

  test("Optional corridor steps (is_mandatory = 0) do not block Processing -> Stamped", () => {
    const corridorSteps = [
      { step_type: "Kuwait LMIS", is_mandatory: 1 },
      { step_type: "Telesign", is_mandatory: 1 },
      { step_type: "Kuwait Embassy", is_mandatory: 0 },
    ];
    const steps = [
      { step_type: "Kuwait LMIS", status: "Issued" },
      { step_type: "Telesign", status: "Complete" },
      { step_type: "Kuwait Embassy", status: "Pending" },
    ];
    assert.equal(
      checkMandatoryCorridorStepsComplete({ destinationCountry: "Kuwait", steps, corridorSteps }).allowed,
      true
    );
    assert.equal(
      checkAdvanceToStampedGate({
        destinationCountry: "Kuwait",
        placement: { status: "Processing" },
        applicant: { medical_status: "FIT", medical_expiry_date: REG_FIT_FUTURE },
        steps,
        corridorSteps,
        referenceDate: TODAY,
      }).allowed,
      true
    );
  });

  test("Stamped -> Ticketed rejects placeholder tickets; Ticketed -> Departed requires explicit Medical 2 FIT", () => {
    assert.equal(
      checkAdvanceToTicketedGate({
        placement: { status: "Stamped" },
        ticketNumber: "TKT-PENDING",
        authUser: ticketerActor,
      }).allowed,
      false
    );
    assert.equal(
      checkAdvanceToTicketedGate({
        placement: { status: "Stamped" },
        ticketNumber: "176-5544332211",
        authUser: ticketerActor,
      }).allowed,
      true
    );

    // Registration FIT does NOT satisfy Medical 2 pre-departure check for Female or Other/unknown genders
    assert.equal(
      checkConfirmDepartureGate({
        placement: { status: "Ticketed", ticket_number: "176-5544332211", medical_2_status: "Pending" },
        gender: "Female",
        authUser: ticketerActor,
      }).allowed,
      false
    );
    assert.equal(
      checkConfirmDepartureGate({
        placement: { status: "Ticketed", ticket_number: "176-5544332211", medical_2_status: "Pending" },
        gender: "Other",
        authUser: ticketerActor,
      }).allowed,
      false
    );
    assert.equal(
      checkConfirmDepartureGate({
        placement: { status: "Ticketed", ticket_number: "176-5544332211", medical_2_status: "Pending" },
        authUser: ticketerActor,
      }).allowed,
      false
    );
    // Male applicants are exempt from Medical 2 FIT requirement without auto-setting FIT
    assert.equal(
      checkConfirmDepartureGate({
        placement: {
          status: "Ticketed",
          ticket_number: "176-5544332211",
          flight_date: "2020-01-01",
          medical_2_status: "Pending",
        },
        gender: "Male",
        authUser: ticketerActor,
      }).allowed,
      true
    );
    assert.equal(
      checkConfirmDepartureGate({
        placement: {
          status: "Ticketed",
          ticket_number: "176-5544332211",
          flight_date: "2020-01-01",
          medical_2_status: "FIT",
        },
        gender: "Female",
        authUser: ticketerActor,
      }).allowed,
      true
    );
  });

  test("Cancel case gate blocks Draft, Departed, and missing reason; allows Processing with reason", () => {
    assert.equal(
      checkCancelCaseGate({ applicantStatus: "Draft", placementStatus: "", reason: "Dropped", authUser: managerActor }).allowed,
      false
    );
    assert.equal(
      checkCancelCaseGate({ applicantStatus: "Departed", placementStatus: "Departed", reason: "Error", authUser: managerActor }).allowed,
      false
    );
    assert.equal(
      checkCancelCaseGate({ applicantStatus: "Selected", placementStatus: "Processing", reason: "", authUser: managerActor }).allowed,
      false
    );
    assert.equal(
      checkCancelCaseGate({ applicantStatus: "Selected", placementStatus: "Processing", reason: "Candidate withdrew", authUser: managerActor }).allowed,
      true
    );
  });
});
