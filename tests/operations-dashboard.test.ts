import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDepartureDashboardData,
  buildExpiryDashboardData,
  buildLmisDashboardData,
  buildMusanedDashboardData,
  formatDdMmYyyy,
  formatMissedSince,
  formatRelativeDaysLeft,
} from "../src/lib/dashboard/operationsDashboard";
import { checkRescheduleGate } from "../src/lib/workflow/prerequisites";
import { can, isMonitorOnlyAdmin } from "../src/lib/auth/permissions";
import { validateReminderDays } from "../src/lib/api/v2/settings";
import type { AuthUser } from "../src/lib/api/auth";
import type { V2ApplicantDetails } from "../src/lib/api/v2/applicants";
import type { V2PlacementRecord } from "../src/lib/api/v2/placements";
import type { V2LmisCheckRow } from "../src/lib/api/v2/lmisImport";

function makeAuthUser(roles: string[], email = "staff@example.com"): AuthUser {
  return {
    email,
    full_name: email,
    roles,
    read_only_roles: [],
  };
}

function makeApplicant(overrides: Partial<V2ApplicantDetails> & { name: string }): V2ApplicantDetails {
  return {
    full_name: overrides.full_name || overrides.name,
    gender: overrides.gender || "Female",
    nationality: overrides.nationality || "Ethiopian",
    passport_no: overrides.passport_no || "EP1000001",
    destination_country: overrides.destination_country || "Saudi Arabia",
    status: overrides.status || "Registered",
    ...overrides,
  };
}

function makePlacement(overrides: Partial<V2PlacementRecord> & { name: string; applicant: string }): V2PlacementRecord {
  return {
    contractor: overrides.contractor || "CTR-001",
    status: overrides.status || "Selected",
    ...overrides,
  };
}

describe("Operations Dashboard Overhaul — Core Logic & RBAC", () => {
  const refDate = new Date(2026, 11, 17, 12, 0, 0); // 2026-12-17 local calendar day

  describe("1. Departure Card Logic & Reschedule Gate", () => {
    test("formats Soon to fly relative labels (Today, Tomorrow, After tomorrow, 3..7 days left)", () => {
      assert.equal(formatRelativeDaysLeft(0), "Today");
      assert.equal(formatRelativeDaysLeft(1), "Tomorrow");
      assert.equal(formatRelativeDaysLeft(2), "After tomorrow");
      assert.equal(formatRelativeDaysLeft(3), "3 days left");
      assert.equal(formatRelativeDaysLeft(7), "7 days left");
    });

    test("formats Missed date (1-7 days ago relative vs dd/mm/yyyy beyond 7 days)", () => {
      assert.equal(formatMissedSince("2026-12-16", 1).label, "1 day ago");
      assert.equal(formatMissedSince("2026-12-12", 5).label, "5 days ago");
      assert.equal(formatMissedSince("2026-12-01", 16).label, "01/12/2026");
      assert.equal(formatDdMmYyyy("2026-12-01"), "01/12/2026");
    });

    test("separates Soon to fly, Today filter with Departed/Not departed, Rescheduled badge, and Missed", () => {
      const applicantsById = new Map<string, V2ApplicantDetails>([
        ["APP-1", makeApplicant({ name: "APP-1", full_name: "Amina Ali" })],
        ["APP-2", makeApplicant({ name: "APP-2", full_name: "Bekele Tadesse" })],
        ["APP-3", makeApplicant({ name: "APP-3", full_name: "Chaltu Gemechu" })],
        ["APP-4", makeApplicant({ name: "APP-4", full_name: "Dawit Mekonnen" })],
        ["APP-5", makeApplicant({ name: "APP-5", full_name: "Eleni Tesfaye" })],
        ["APP-6", makeApplicant({ name: "APP-6", full_name: "Farah Hassan" })],
      ]);

      const placements: V2PlacementRecord[] = [
        makePlacement({
          name: "PLM-1",
          applicant: "APP-1",
          status: "Ticketed",
          flight_date: "2026-12-17",
          is_rescheduled: 1,
          ticket_number: "TK-101",
        }),
        makePlacement({
          name: "PLM-2",
          applicant: "APP-2",
          status: "Departed",
          flight_date: "2026-12-17",
          ticket_number: "TK-102",
        }),
        makePlacement({
          name: "PLM-3",
          applicant: "APP-3",
          status: "Ticketed",
          flight_date: "2026-12-19",
          ticket_number: "TK-103",
        }),
        makePlacement({
          name: "PLM-4",
          applicant: "APP-4",
          status: "Ticketed",
          flight_date: "2026-12-15",
          ticket_number: "TK-104",
        }),
        makePlacement({
          name: "PLM-5",
          applicant: "APP-5",
          status: "Ticketed",
          flight_date: "2026-12-01",
          ticket_number: "TK-105",
        }),
        makePlacement({
          name: "PLM-6",
          applicant: "APP-6",
          status: "Ticketed",
          flight_date: "2026-12-28", // >7 days out
          ticket_number: "TK-106",
        }),
      ];

      const result = buildDepartureDashboardData({
        placements,
        applicantsById,
        referenceDate: refDate,
      });

      assert.equal(result.availability, "ready");
      // Soon to fly: APP-1 (Today, Ticketed, Rescheduled) + APP-3 (After tomorrow, Ticketed). Departed/outside 7d excluded.
      assert.equal(result.soonToFly.length, 2);
      assert.equal(result.soonToFly[0].applicantName, "Amina Ali");
      assert.equal(result.soonToFly[0].daysLeftLabel, "Today");
      assert.equal(result.soonToFly[0].isRescheduled, true);
      assert.equal(result.soonToFly[1].applicantName, "Chaltu Gemechu");
      assert.equal(result.soonToFly[1].daysLeftLabel, "After tomorrow");

      // Today filter: includes both APP-1 (Not departed) and APP-2 (Departed)
      assert.equal(result.todayFlights.length, 2);
      assert.deepEqual(
        result.todayFlights.map((t) => [t.applicantName, t.departureStatus]),
        [
          ["Amina Ali", "Not departed"],
          ["Bekele Tadesse", "Departed"],
        ]
      );

      // Missed: APP-4 (2 days ago) & APP-5 (01/12/2026)
      assert.equal(result.missed.length, 2);
      assert.equal(result.missed[0].missedSinceLabel, "2 days ago");
      assert.equal(result.missed[1].missedSinceLabel, "01/12/2026");
    });

    test("reschedule gate blocks monitor-only Admin, allows Ticketer/Manager on active Ticketed placement", () => {
      const ticketedPlc = makePlacement({
        name: "PLM-10",
        applicant: "APP-10",
        status: "Ticketed",
        ticket_number: "TK-777",
        flight_date: "2026-12-10",
      });

      const adminRes = checkRescheduleGate({
        placement: ticketedPlc,
        authUser: makeAuthUser(["Admin"], "owner@agency.com"),
      });
      assert.equal(adminRes.allowed, false);

      const registrarRes = checkRescheduleGate({
        placement: ticketedPlc,
        authUser: makeAuthUser(["Registrar"]),
      });
      assert.equal(registrarRes.allowed, false);

      const ticketerRes = checkRescheduleGate({
        placement: ticketedPlc,
        authUser: makeAuthUser(["Ticketer"]),
      });
      assert.equal(ticketerRes.allowed, true);

      const managerRes = checkRescheduleGate({
        placement: ticketedPlc,
        authUser: makeAuthUser(["Manager"]),
      });
      assert.equal(managerRes.allowed, true);

      const departedRes = checkRescheduleGate({
        placement: { ...ticketedPlc, status: "Departed" },
        authUser: makeAuthUser(["Ticketer"]),
      });
      assert.equal(departedRes.allowed, false);
    });
  });

  describe("2. Expiry Card Logic (Passport & Medical Only — Zero Visa Expiry)", () => {
    test("separates Passport & Medical, marks expired vs <=7d vs missing/pending honestly, and excludes Visa", () => {
      const applicants: V2ApplicantDetails[] = [
        makeApplicant({
          name: "APP-EXP-1",
          full_name: "Expired Passport Holder",
          passport_no: "EP111",
          passport_expiry: "2026-12-10",
          medical_status: "FIT",
          medical_expiry_date: "2027-06-01",
        }),
        makeApplicant({
          name: "APP-EXP-2",
          full_name: "Soon Medical Holder",
          passport_no: "EP222",
          passport_expiry: "2028-01-01",
          medical_status: "FIT",
          medical_expiry_date: "2026-12-20", // +3 days -> expiring_soon
        }),
        makeApplicant({
          name: "APP-EXP-3",
          full_name: "Pending Medical Applicant",
          passport_no: "EP333",
          passport_expiry: "", // missing -> pending
          medical_status: "Pending",
          medical_expiry_date: undefined, // pending -> NOT expired
        }),
      ];

      const placementsByApplicant = new Map<string, V2PlacementRecord>([
        ["APP-EXP-1", makePlacement({ name: "PLM-E1", applicant: "APP-EXP-1", status: "Processing", visa_expiry_date: "2026-12-01" } as any)],
      ]);

      const result = buildExpiryDashboardData({
        applicants,
        placementsByApplicant,
        referenceDate: refDate,
      });

      assert.equal(result.availability, "ready");
      assert.equal((result as any).visa, undefined);

      assert.equal(result.passport.length, 2);
      assert.equal(result.passport[0].applicantName, "Expired Passport Holder");
      assert.equal(result.passport[0].urgency, "expired");
      assert.equal(result.passport[1].applicantName, "Pending Medical Applicant");
      assert.equal(result.passport[1].urgency, "pending");

      assert.equal(result.medical.length, 2);
      assert.equal(result.medical[0].applicantName, "Soon Medical Holder");
      assert.equal(result.medical[0].urgency, "expiring_soon");
      assert.equal(result.medical[1].applicantName, "Pending Medical Applicant");
      assert.equal(result.medical[1].urgency, "pending");
      assert.notEqual(result.medical[1].statusLabel, "Expired");
    });
  });

  describe("3. Musaned Card Logic", () => {
    test("returns Not imported as Unavailable when cv_generated_on is missing (never fakes 0)", () => {
      const app1 = makeApplicant({
        name: "APP-M1",
        full_name: "Meron Girma",
        status: "CV Generated",
        creation: "2026-01-01 09:00:00", // Must NOT be misused as CV generation date
      });
      const plc1 = makePlacement({
        name: "PLM-M1",
        applicant: "APP-M2",
        applicant_name: "Nadia Mohammed",
        contractor_name: "Riyadh Horizon Recruitment",
        employer_name: "Al-Mansoor Household",
        musaned_imported_on: "2026-12-10",
        status: "Selected",
      });

      const result = buildMusanedDashboardData({
        applicants: [app1],
        placements: [plc1],
        applicantsById: new Map([["APP-M1", app1]]),
        referenceDate: refDate,
      });

      assert.equal(result.lastImported.availability, "ready");
      assert.equal(result.lastImported.label, "7 days ago");
      assert.equal(result.lastImported.dateStr, "2026-12-10");
      assert.equal(result.recentlyImported.rows.length, 1);
      assert.equal(result.recentlyImported.rows[0].agencyName, "Riyadh Horizon Recruitment");
      assert.equal(result.recentlyImported.rows[0].employerSponsor, "Al-Mansoor Household");
      assert.equal(result.notImported.availability, "unavailable");
    });

    test("computes overdue Not imported (>=30d) cleanly when authoritative cv_generated_on is present", () => {
      const overdueApp = makeApplicant({
        name: "APP-OV1",
        full_name: "Sara Lemma",
        status: "CV Generated",
        cv_generated_on: "2026-11-10 10:00:00", // 37 days before 2026-12-17
      } as any);

      const recentApp = makeApplicant({
        name: "APP-RC1",
        full_name: "Tigist Alemu",
        status: "CV Generated",
        cv_generated_on: "2026-12-01 10:00:00", // 16 days before 2026-12-17
      } as any);

      const result = buildMusanedDashboardData({
        applicants: [overdueApp, recentApp],
        placements: [],
        applicantsById: new Map([
          ["APP-OV1", overdueApp],
          ["APP-RC1", recentApp],
        ]),
        referenceDate: refDate,
      });

      assert.equal(result.notImported.availability, "ready");
      assert.equal(result.notImported.rows.length, 1);
      assert.equal(result.notImported.rows[0].applicantName, "Sara Lemma");
      assert.equal(result.notImported.rows[0].daysSinceCvGenerated, 37);
    });
  });

  describe("4. LMIS Card Logic (Processing Stage Only)", () => {
    test("separates Checked (Issued, Pending, Needs attention) vs Unchecked strictly in Processing", () => {
      const checkRows: V2LmisCheckRow[] = [
        {
          applicant: "APP-L1",
          full_name: "Lensa Bekele",
          passport_number: "EL101",
          placement: "PLM-L1",
          placement_status: "Processing",
          clearance_step: "STEP-1",
          step_type: "LMIS Clearance",
          step_status: "Completed",
          lmis_check_status: "checked",
          lmis_status: "Issued",
          lmis_issue_date: "2026-12-14",
        },
        {
          applicant: "APP-L2",
          full_name: "Hanna Desta",
          passport_number: "EL102",
          placement: "PLM-L2",
          placement_status: "Processing",
          clearance_step: "STEP-2",
          step_type: "LMIS Clearance",
          step_status: "Pending",
          lmis_check_status: "checked",
          lmis_status: "Pending",
          lmis_checked_on: "2026-12-15",
        },
        {
          applicant: "APP-L3",
          full_name: "Mekdes Ayele",
          passport_number: "EL103",
          placement: "PLM-L3",
          placement_status: "Processing",
          clearance_step: "STEP-3",
          step_type: "LMIS Clearance",
          step_status: "Rejected",
          lmis_check_status: "checked",
          lmis_status: "Rejected", // Must NOT be counted under Pending
          lmis_checked_on: "2026-12-16",
        },
        {
          applicant: "APP-L4",
          full_name: "Selamawit Kassa",
          passport_number: "EL104",
          placement: "PLM-L4",
          placement_status: "Processing",
          clearance_step: "STEP-4",
          step_type: "LMIS Clearance",
          step_status: "Pending",
          lmis_check_status: "unchecked",
          date_started: "2026-12-11", // 6 days before 2026-12-17
        },
        {
          applicant: "APP-L5",
          full_name: "Already Ticketed Applicant",
          passport_number: "EL105",
          placement: "PLM-L5",
          placement_status: "Ticketed", // Outside Processing stage -> excluded
          clearance_step: "STEP-5",
          step_type: "LMIS Clearance",
          step_status: "Completed",
          lmis_check_status: "checked",
          lmis_status: "Issued",
        },
      ];

      const result = buildLmisDashboardData({ checkRows, referenceDate: refDate });

      assert.equal(result.availability, "ready");
      assert.equal(result.checkedTotal, 3);
      assert.equal(result.uncheckedTotal, 1);
      assert.equal(result.issued.length, 1);
      assert.equal(result.issued[0].issueDate, "2026-12-14");
      assert.equal(result.pending.length, 1);
      assert.equal(result.pending[0].lastChecked, "2026-12-15");
      assert.equal(result.otherChecked.length, 1);
      assert.equal(result.otherChecked[0].actualStatus, "Rejected");
      assert.equal(result.unchecked.length, 1);
      assert.equal(result.unchecked[0].daysUnchecked, 6);
    });
  });

  describe("5. Admin / Owner Monitor-Only Role & Reminder Day Validation", () => {
    test("Admin is monitor-only for operational workflow tasks while retaining management/config access", () => {
      const adminUser = makeAuthUser(["Admin"], "owner@example.com");
      const registrarUser = makeAuthUser(["Registrar"]);
      const lmisUser = makeAuthUser(["Saudi LMIS"]);

      assert.equal(isMonitorOnlyAdmin(adminUser), true);
      assert.equal(isMonitorOnlyAdmin(registrarUser), false);

      // Admin keeps monitoring & management access
      assert.equal(can(adminUser, "viewDashboard"), true);
      assert.equal(can(adminUser, "viewApplicants"), true);
      assert.equal(can(adminUser, "viewReports"), true);
      assert.equal(can(adminUser, "viewAdminReports"), true);
      assert.equal(can(adminUser, "manageUsers"), true);
      assert.equal(can(adminUser, "manageContractors"), true);
      assert.equal(can(adminUser, "manageFinance"), true);
      assert.equal(can(adminUser, "manageComplaints"), true);
      assert.equal(can(adminUser, "manageCommunication"), true);

      // Admin is blocked from operational workflow task execution
      assert.equal(can(adminUser, "registerApplicant"), false);
      assert.equal(can(adminUser, "generateCv"), false);
      assert.equal(can(adminUser, "manageClearances"), false);
      assert.equal(can(adminUser, "manageMedical"), false);
      assert.equal(can(adminUser, "manageTicketing"), false);
      assert.equal(can(adminUser, "editLms"), false);
      assert.equal(can(adminUser, "createDeparture"), false);

      // Operational staff retain their assigned workflow permissions
      assert.equal(can(registrarUser, "registerApplicant"), true);
      assert.equal(can(lmisUser, "editLms"), true);
    });

    test("validateReminderDays enforces valid positive/zero whole-number intervals", () => {
      assert.equal(validateReminderDays([7, 3, 1, 0], "before"), null);
      assert.equal(validateReminderDays([30, 15], "after"), null);
      assert.notEqual(validateReminderDays([0], "after"), null);
      assert.notEqual(validateReminderDays([-2], "before"), null);
      assert.notEqual(validateReminderDays([3.5], "before"), null);
    });
  });
});
