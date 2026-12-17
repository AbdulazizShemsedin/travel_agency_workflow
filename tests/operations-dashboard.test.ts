import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDepartureDashboardData,
  buildDepartureFromWatchV2,
  buildExpiryDashboardData,
  buildExpiryFromWatchV2,
  buildLmisDashboardData,
  buildLmisFromCardV2,
  buildMusanedDashboardData,
  buildMusanedFromCardV2,
  formatDaysLeftLabel,
  formatDdMmYyyy,
  formatLastCheckedTimestamp,
  formatMissedSince,
  formatMusanedLastImported,
  formatRelativeDaysLeft,
  formatTimestampInAddisAbaba,
} from "../src/lib/dashboard/operationsDashboard";
import { checkRescheduleGate } from "../src/lib/workflow/prerequisites";
import { isEmbassyStageReachedForWakalaReminder } from "../src/lib/api/v2/notifications";
import { can } from "../src/lib/auth/permissions";
import { validateReminderDays } from "../src/lib/api/v2/settings";
import type { AuthUser } from "../src/lib/api/auth";
import type { V2ApplicantDetails, V2ExpiryWatchResponse, V2MusanedCardResponse } from "../src/lib/api/v2/applicants";
import type { V2DepartureWatchResponse, V2PlacementRecord } from "../src/lib/api/v2/placements";
import type { V2LmisCardResponse, V2LmisCheckRow } from "../src/lib/api/v2/lmisImport";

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

    test("reschedule gate allows Admin, Ticketer, and Manager on active Ticketed placement, and blocks Registrar/Departed", () => {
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
      assert.equal(adminRes.allowed, true);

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
      assert.equal(result.passport[0].passportNumber, "EP111");
      assert.equal(result.passport[0].urgency, "expired");
      assert.equal(result.passport[1].applicantName, "Pending Medical Applicant");
      assert.equal(result.passport[1].urgency, "pending");
      assert.equal(result.passport[1].statusLabel, "Missing passport expiry date");

      assert.equal(result.medical.length, 2);
      assert.equal(result.medical[0].applicantName, "Soon Medical Holder");
      assert.equal(result.medical[0].passportNumber, "EP222");
      assert.equal(result.medical[0].urgency, "expiring_soon");
      assert.equal(result.medical[0].statusLabel, "Expires in 3 days");
      assert.equal(result.medical[1].applicantName, "Pending Medical Applicant");
      assert.equal(result.medical[1].urgency, "pending");
      assert.equal(result.medical[1].statusLabel, "Pending medical result");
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
      // Date-only server string is never treated as a full timestamp; displays exact dd/mm/yyyy
      assert.equal(result.lastImported.label, "10/12/2026");
      assert.equal(result.lastImported.dateStr, "2026-12-10");
      assert.equal(result.lastImported.hasTime, false);
      assert.equal(result.recentlyImported.rows.length, 1);
      assert.equal(result.recentlyImported.rows[0].agencyName, "Riyadh Horizon Recruitment");
      assert.equal(result.recentlyImported.rows[0].employerSponsor, "Al-Mansoor Household");
      assert.equal(result.notImported.availability, "unavailable");
      assert.equal((result as any).needsAttention, undefined);
    });

    test("formats Last imported elapsed time & Africa/Addis_Ababa timezone across midnight accurately (8 cases)", () => {
      // Case 1: Import 2 minutes ago on the same day (14:00 UTC = 17:00 EAT, ref = 14:02 UTC = 17:02 EAT)
      const sameDayRef = new Date("2026-12-17T14:02:00Z");
      const case1 = formatMusanedLastImported("2026-12-17T14:00:00Z", sameDayRef);
      assert.equal(case1.label, "2 minutes ago");
      assert.equal(case1.exactTooltip, "17/12/2026, 17:00 (Africa/Addis_Ababa)");

      // Case 2: Import 2 minutes ago across midnight in Africa/Addis_Ababa (UTC+3)
      // Import 23:59 EAT (20:59 UTC Dec 17) viewed at 00:01 EAT Dec 18 (21:01 UTC Dec 17)
      const afterMidnightRef = new Date("2026-12-17T21:01:00Z");
      const case2 = formatMusanedLastImported("2026-12-17T20:59:00Z", afterMidnightRef);
      assert.equal(case2.label, "2 minutes ago");
      assert.equal(case2.exactTooltip, "17/12/2026, 23:59 (Africa/Addis_Ababa)");

      // Case 3: Import 3 hours ago across midnight (22:00 EAT Dec 17 -> 01:00 EAT Dec 18)
      const threeHoursLater = new Date("2026-12-17T22:00:00Z");
      const case3 = formatMusanedLastImported("2026-12-17T19:00:00Z", threeHoursLater);
      assert.equal(case3.label, "3 hours ago");

      // Case 4: Import 25 hours ago
      const twentyFiveHoursLater = new Date("2026-12-18T11:00:00Z");
      const case4 = formatMusanedLastImported("2026-12-17T10:00:00Z", twentyFiveHoursLater);
      assert.equal(case4.label, "1 day ago");

      // Case 5: Import exactly 24 hours ago
      const exactly24hLater = new Date("2026-12-18T10:00:00Z");
      const case5 = formatMusanedLastImported("2026-12-17T10:00:00Z", exactly24hLater);
      assert.equal(case5.label, "1 day ago");

      // Case 6: Invalid / missing timestamp
      assert.equal(formatMusanedLastImported("", refDate).label, "Never imported");
      assert.equal(formatMusanedLastImported(null, refDate).label, "Never imported");
      assert.equal(formatMusanedLastImported("not-a-valid-date", refDate).label, "Unavailable");

      // Case 7: UTC timestamp conversion to Africa/Addis_Ababa (+3 hours, crossing midnight cleanly)
      assert.equal(formatTimestampInAddisAbaba("2026-12-17T21:05:00Z", true), "18/12/2026, 00:05");

      // Case 8: Fresh build picks newer timestamp regardless of array ordering
      const appM = makeApplicant({ name: "APP-M3", full_name: "Lula Ali" });
      const olderPlc = makePlacement({
        name: "PLM-OLD",
        applicant: "APP-M3",
        musaned_imported_on: "2026-12-17T18:00:00Z",
      });
      const newerPlc = makePlacement({
        name: "PLM-NEW",
        applicant: "APP-M3",
        musaned_imported_on: "2026-12-17T20:59:30Z",
      });
      const freshBuild = buildMusanedDashboardData({
        applicants: [appM],
        placements: [newerPlc, olderPlc],
        applicantsById: new Map([["APP-M3", appM]]),
        referenceDate: new Date("2026-12-17T21:00:00Z"), // 30s after newerPlc -> Just now
      });
      assert.equal(freshBuild.lastImported.label, "Just now");
      assert.equal(freshBuild.lastImported.exactTooltip, "17/12/2026, 23:59 (Africa/Addis_Ababa)");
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

  describe("5. Admin Privileges Restored & Reminder Day Validation", () => {
    test("Admin retains universal permissions alongside staff workflow permissions", () => {
      const adminUser = makeAuthUser(["Admin"], "owner@example.com");
      const registrarUser = makeAuthUser(["Registrar"]);
      const lmisUser = makeAuthUser(["Saudi LMIS"]);

      // Admin keeps monitoring, management, and operational workflow privileges
      assert.equal(can(adminUser, "viewDashboard"), true);
      assert.equal(can(adminUser, "viewApplicants"), true);
      assert.equal(can(adminUser, "viewReports"), true);
      assert.equal(can(adminUser, "viewAdminReports"), true);
      assert.equal(can(adminUser, "manageUsers"), true);
      assert.equal(can(adminUser, "manageContractors"), true);
      assert.equal(can(adminUser, "manageFinance"), true);
      assert.equal(can(adminUser, "manageComplaints"), true);
      assert.equal(can(adminUser, "manageCommunication"), true);
      assert.equal(can(adminUser, "registerApplicant"), true);
      assert.equal(can(adminUser, "generateCv"), true);
      assert.equal(can(adminUser, "manageClearances"), true);
      assert.equal(can(adminUser, "manageMedical"), true);
      assert.equal(can(adminUser, "manageTicketing"), true);
      assert.equal(can(adminUser, "editLms"), true);
      assert.equal(can(adminUser, "createDeparture"), true);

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

  describe("6. Server Watch Endpoint Builders (list_departures & list_expiry_watch)", () => {
    test("buildDepartureFromWatchV2 honors server summary counts, days_to_flight, is_rescheduled, and merges Today Departed placements", () => {
      const soonRes: V2DepartureWatchResponse = {
        view: "soon",
        from: "2026-12-17",
        to: "2026-12-24",
        summary: { soon: 12, missed: 4 },
        start: 0,
        length: 500,
        rows: [
          {
            placement: "PLM-S1",
            placement_status: "Ticketed",
            flight_date: "2026-12-17",
            ticket_number: "ET-1001",
            is_rescheduled: 0,
            applicant: "APP-S1",
            full_name: "Abeba Today",
            days_to_flight: 0,
          },
          {
            placement: "PLM-S2",
            placement_status: "Ticketed",
            flight_date: "2026-12-20",
            ticket_number: "ET-1002",
            is_rescheduled: 1,
            applicant: "APP-S2",
            full_name: "Tigist Three",
            days_to_flight: 3,
          },
        ],
      };

      const missedRes: V2DepartureWatchResponse = {
        view: "missed",
        from: "2026-12-17",
        summary: { soon: 12, missed: 4 },
        start: 0,
        length: 500,
        rows: [
          {
            placement: "PLM-M1",
            placement_status: "Ticketed",
            flight_date: "2026-12-15",
            ticket_number: "ET-2001",
            is_rescheduled: 1,
            applicant: "APP-M1",
            full_name: "Kidan Missed",
            days_to_flight: -2,
          },
        ],
      };

      const placements: V2PlacementRecord[] = [
        {
          name: "PLM-D1",
          applicant: "APP-D1",
          applicant_name: "Aster Departed Today",
          status: "Departed",
          flight_date: "2026-12-17",
          is_rescheduled: 0,
        } as V2PlacementRecord,
        {
          name: "PLM-S1",
          applicant: "APP-S1",
          applicant_name: "Abeba Today",
          status: "Departed",
          flight_date: "2026-12-17",
        } as V2PlacementRecord,
      ];

      const result = buildDepartureFromWatchV2({
        soonRes,
        missedRes,
        placements,
        referenceDate: new Date(2026, 11, 17, 10, 0, 0),
      });

      assert.equal(result.availability, "ready");
      assert.equal(result.soonCount, 12);
      assert.equal(result.missedCount, 4);
      assert.ok(result.truncatedNote);
      assert.equal(result.soonToFly.length, 2);
      assert.equal(result.soonToFly[0].daysLeftLabel, "Today");
      assert.equal(result.soonToFly[1].daysLeft, 3);
      assert.equal(result.soonToFly[1].isRescheduled, true);

      assert.equal(result.missed.length, 1);
      assert.equal(result.missed[0].daysAgo, 2);
      assert.equal(result.missed[0].isRescheduled, true);
      assert.equal(result.missed[0].ticketNumber, "ET-2001");

      // Should merge Departed today (PLM-D1) without duplicating PLM-S1 already in soonRes
      assert.equal(result.todayFlights.length, 2);
      assert.equal(result.todayFlights[0].placementName, "PLM-D1");
      assert.equal(result.todayFlights[0].departureStatus, "Departed");
      assert.equal(result.todayFlights[1].placementName, "PLM-S1");
      assert.equal(result.todayFlights[1].departureStatus, "Not departed");
    });

    test("buildExpiryFromWatchV2 maps summary counts, shortForFlight, flightDate, and expired vs soon", () => {
      assert.equal(formatDaysLeftLabel(-1), "Expired 1 day ago");
      assert.equal(formatDaysLeftLabel(-5), "Expired 5 days ago");
      assert.equal(formatDaysLeftLabel(0), "Expires today");
      assert.equal(formatDaysLeftLabel(1), "Expires tomorrow");
      assert.equal(formatDaysLeftLabel(6), "Expires in 6 days");

      const passportRes: V2ExpiryWatchResponse = {
        kind: "passport",
        filter: "all",
        today: "2026-12-17",
        summary: {
          passport: { expired: 2, soon: 5, window_days: 180 },
          medical: { expired: 1, soon: 3, window_days: 7 },
        },
        start: 0,
        length: 500,
        rows: [
          {
            applicant: "APP-P1",
            full_name: "Rahel Passport",
            passport_number: "EP551100",
            expiry_date: "2027-02-01",
            days_left: 46,
            urgency: "soon",
            short_for_flight: true,
            flight_date: "2026-12-21",
            placement: "PLM-P1",
          },
          {
            applicant: "APP-P2",
            full_name: "Blen Expired",
            passport_number: "EP551101",
            expiry_date: "2026-12-10",
            days_left: -7,
            urgency: "expired",
            short_for_flight: false,
            flight_date: null,
            placement: null,
          },
        ],
      };

      const medicalRes: V2ExpiryWatchResponse = {
        kind: "medical",
        filter: "all",
        today: "2026-12-17",
        summary: {
          passport: { expired: 2, soon: 5, window_days: 180 },
          medical: { expired: 1, soon: 3, window_days: 7 },
        },
        start: 0,
        length: 500,
        rows: [
          {
            applicant: "APP-M1",
            full_name: "Hawi Medical",
            passport_number: "EM991100",
            expiry_date: "2026-12-19",
            days_left: 2,
            urgency: "soon",
            short_for_flight: 1,
            flight_date: "2026-12-20",
            placement: "PLM-M1",
          },
        ],
      };

      const result = buildExpiryFromWatchV2({ passportRes, medicalRes });
      assert.equal(result.availability, "ready");
      assert.deepEqual(result.passportSummary, { expired: 2, soon: 5, windowDays: 180 });
      assert.deepEqual(result.medicalSummary, { expired: 1, soon: 3, windowDays: 7 });
      assert.equal(result.passport.length, 2);
      assert.equal(result.passport[0].shortForFlight, true);
      assert.equal(result.passport[0].flightDate, "2026-12-21");
      assert.equal(result.passport[0].urgency, "expiring_soon");
      assert.equal(result.passport[1].urgency, "expired");
      assert.equal(result.passport[1].statusLabel, "Expired 7 days ago");
      assert.equal(result.medical.length, 1);
      assert.equal(result.medical[0].shortForFlight, true);
      assert.equal(result.medical[0].placementName, "PLM-M1");
    });

    test("formatLastCheckedTimestamp renders date-only without time or timezone hour shift", () => {
      assert.equal(
        formatLastCheckedTimestamp("2026-12-18 02:45:08.790592", "Africa/Addis_Ababa"),
        "18/12/2026"
      );
      assert.equal(
        formatLastCheckedTimestamp("2026-12-17 22:50:00.123456", "Africa/Addis_Ababa"),
        "17/12/2026"
      );
      assert.equal(
        formatLastCheckedTimestamp("2026-12-17T21:30:00Z", "Africa/Addis_Ababa"),
        "18/12/2026"
      );
      assert.equal(formatLastCheckedTimestamp("2026-12-17", "Africa/Addis_Ababa"), "17/12/2026");
      assert.equal(formatLastCheckedTimestamp(null), "Not recorded");
    });

    test("buildLmisFromCardV2 maps list_lmis_card summary counts and all 3 view tables", () => {
      const issuedRes: V2LmisCardResponse = {
        view: "issued",
        issued_scope: "recent",
        summary: {
          issued: 2,
          issued_all: 8,
          pending: 1,
          unchecked: 5,
          checked: 3,
          issued_since: "2026-12-10",
        },
        start: 0,
        length: 500,
        rows: [
          {
            clearance_step: "STEP-I1",
            step_type: "LMIS Clearance",
            step_status: "Issued",
            lmis_issue_date: "2026-12-15",
            applicant: "APP-I1",
            full_name: "Marta Tesfaye",
            passport_number: "EP770011",
            labor_id: "EF14009900",
          },
        ],
      };

      const pendingRes: V2LmisCardResponse = {
        ...issuedRes,
        view: "pending",
        rows: [
          {
            clearance_step: "STEP-P1",
            step_type: "Kuwait LMIS",
            step_status: "Pending",
            last_checked_on: "2026-12-17 10:50:08.790592",
            applicant: "APP-P1",
            full_name: "Begonet Paulos",
            passport_number: "EP770022",
            days_waiting: 4,
          },
        ],
      };

      const uncheckedRes: V2LmisCardResponse = {
        ...issuedRes,
        view: "unchecked",
        rows: [
          {
            clearance_step: "STEP-U1",
            step_type: "LMIS Clearance",
            step_status: "Pending",
            musaned_imported_on: "2026-12-12 08:30:00",
            date_started: "2026-12-12",
            applicant: "APP-U1",
            full_name: "Amina Kedir",
            passport_number: "EP770033",
            unchecked_duration: "5 h 12 min",
            unchecked_minutes: 312,
            unchecked_since: "2026-12-17 05:30:00",
          },
          {
            clearance_step: "STEP-U2",
            step_type: "Kuwait LMIS",
            step_status: "Pending",
            musaned_imported_on: "2026-12-08 08:30:00",
            date_started: "2026-12-08",
            applicant: "APP-U2",
            full_name: "Tsion Getachew",
            passport_number: "EPDEMO10",
            unchecked_duration: "9 days",
            unchecked_minutes: 12960,
            unchecked_since: "2026-12-08 08:30:00",
          },
        ],
      };

      const result = buildLmisFromCardV2({ issuedRes, pendingRes, uncheckedRes });
      assert.equal(result.availability, "ready");
      assert.equal(result.checkedTotal, 3);
      assert.equal(result.uncheckedTotal, 5);
      assert.equal(result.issuedCount, 2);
      assert.equal(result.issuedAllCount, 8);
      assert.equal(result.pendingCount, 1);
      assert.equal(result.issuedSince, "2026-12-10");

      assert.equal(result.issued[0].laborId, "EF14009900");
      assert.equal(result.issued[0].passportNumber, "EP770011");
      assert.equal(result.issued[0].stepType, "LMIS Clearance");

      assert.equal(result.pending[0].lastChecked, "2026-12-17 10:50:08.790592");
      assert.equal(result.pending[0].daysWaiting, 4);
      assert.equal(result.pending[0].stepType, "Kuwait LMIS");

      assert.equal(result.unchecked[0].musanedImportedOn, "2026-12-12 08:30:00");
      assert.equal(result.unchecked[0].uncheckedDuration, "5 h 12 min");
      assert.equal(result.unchecked[0].uncheckedMinutes, 312);
      assert.equal(result.unchecked[0].stepType, "LMIS Clearance");
      assert.equal(result.unchecked[1].uncheckedDuration, "9 days");
      assert.equal(result.unchecked[1].daysUnchecked, 9);
    });

    test("isEmbassyStageReachedForWakalaReminder blocks Wakala reminders until LMIS & Taeshir finish", () => {
      const embassyPending = { step_type: "Embassy", status: "Pending" };

      assert.equal(
        isEmbassyStageReachedForWakalaReminder(embassyPending, [
          { step_type: "LMIS Clearance", status: "Pending" },
          { step_type: "Taeshir", status: "Pending" },
          embassyPending,
        ]),
        false
      );

      assert.equal(
        isEmbassyStageReachedForWakalaReminder(embassyPending, [
          { step_type: "LMIS Clearance", status: "Issued" },
          { step_type: "Taeshir", status: "Pending" },
          embassyPending,
        ]),
        false
      );

      assert.equal(
        isEmbassyStageReachedForWakalaReminder(embassyPending, [
          { step_type: "LMIS Clearance", status: "Issued" },
          { step_type: "Taeshir", status: "Completed" },
          embassyPending,
        ]),
        true
      );
    });

    test("buildMusanedFromCardV2 maps list_musaned_card recent, problem (Not imported), and last_import metadata", () => {
      const recentRes: V2MusanedCardResponse = {
        view: "recent",
        summary: {
          recent: 3,
          new: 2,
          updated: 1,
          recent_since: "2026-12-11",
          problem: 4,
          problem_after_days: 30,
          last_import: {
            last_imported_on: "2026-12-07",
            report_time: "16:18",
            date_source: "file_name",
            file_name: "employment_requests_report_2026-12-07-1618.xlsx",
          },
        },
        start: 0,
        length: 500,
        rows: [
          {
            placement: "PLM-M1",
            placement_status: "Selected",
            musaned_imported_on: "2026-12-15 09:00:00",
            musaned_contract_number: "MC-9001",
            applicant: "APP-M1",
            full_name: "Sadia Hassan",
            passport_number: "EP880011",
            entry_track: "Muayena",
            kind: "new",
          },
        ],
      };

      const problemRes: V2MusanedCardResponse = {
        ...recentRes,
        view: "problem",
        rows: [
          {
            applicant: "APP-P9",
            full_name: "Fozia Bekele",
            passport_number: "EP880099",
            cv_generated_on: "2026-11-10",
            days_since_cv: 37,
            placement: null,
            placement_status: null,
          },
        ],
      };

      const placements: V2PlacementRecord[] = [
        makePlacement({
          name: "PLM-M1",
          applicant: "APP-M1",
          contractor: "Riyadh Agency",
          contractor_name: "Riyadh Agency",
          employer_name: "Mohammed Al-Harbi",
        }),
      ];

      const result = buildMusanedFromCardV2({ recentRes, problemRes, placements });
      assert.equal(result.availability, "ready");
      assert.equal(result.lastImported.label, "07/12/2026, 4:18 PM");
      assert.equal(result.recentCount, 3);
      assert.equal(result.newCount, 2);
      assert.equal(result.updatedCount, 1);
      assert.equal(result.problemCount, 4);
      assert.equal(result.problemAfterDays, 30);

      assert.equal(result.recentlyImported.rows[0].kind, "new");
      assert.equal(result.recentlyImported.rows[0].musanedContractNumber, "MC-9001");
      assert.equal(result.recentlyImported.rows[0].passportNumber, "EP880011");
      assert.equal(result.recentlyImported.rows[0].agencyName, "Riyadh Agency");
      assert.equal(result.recentlyImported.rows[0].employerSponsor, "Mohammed Al-Harbi");

      assert.equal(result.notImported.availability, "ready");
      assert.equal(result.notImported.rows[0].cvGeneratedOn, "2026-11-10");
      assert.equal(result.notImported.rows[0].daysSinceCvGenerated, 37);
      assert.equal(result.notImported.rows[0].passportNumber, "EP880099");

      // Pre-import state (last_import: null) renders "Never imported"
      const neverResult = buildMusanedFromCardV2({
        recentRes: {
          ...recentRes,
          summary: { ...recentRes.summary, recent: 0, new: 0, updated: 0, problem: 0, last_import: null },
          rows: [],
        },
        problemRes: {
          ...problemRes,
          summary: { ...problemRes.summary, recent: 0, new: 0, updated: 0, problem: 0, last_import: null },
          rows: [],
        },
      });
      assert.equal(neverResult.lastImported.label, "Never imported");
    });
  });
});
