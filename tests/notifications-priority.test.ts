import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  classifyNotificationPriority,
  sortLiveAlertsByPriority,
  formatFlightReminderDisplay,
  resolveNotificationTarget,
  sanitizeNotificationText,
  selectLiveAlertsToToast,
  resetSessionToastDeduplication,
} from "../src/lib/notifications/presentation";
import { V2LiveAlertItem } from "../src/lib/api/v2/notifications";

describe("Notification priority, flight reminders, routing & toast deduplication", () => {
  beforeEach(() => {
    resetSessionToastDeduplication();
  });

  test("ranks flight today/tomorrow highest (rank 1), above flight 2-3 days (rank 2) and visa/medical expiry (rank 3)", () => {
    const flightToday = classifyNotificationPriority({
      type: "flight_today",
      title: "FLIGHT TODAY — Candidate A",
      days_until_flight: 0,
    });
    const flightTomorrow = classifyNotificationPriority({
      type: "flight_tomorrow",
      title: "FLIGHT TOMORROW — Candidate B",
      days_until_flight: 1,
    });
    const flightIn2Days = classifyNotificationPriority({
      type: "flight_2d",
      title: "FLIGHT IN 2 DAYS — Candidate C",
      days_until_flight: 2,
    });
    const flightIn3Days = classifyNotificationPriority({
      type: "flight_3d",
      title: "FLIGHT IN 3 DAYS — Candidate D",
      days_until_flight: 3,
    });
    const visaWarning = classifyNotificationPriority({
      type: "visa_deadline_warning",
      title: "Visa expiring in 3 days",
    });
    const medicalWarning = classifyNotificationPriority({
      type: "medical_expiry_warning",
      title: "Medical expiry warning",
    });
    const injazReminder = classifyNotificationPriority({
      type: "taeshir_injaz_reminder",
      title: "Injaz payment pending",
    });
    const infoUpdate = classifyNotificationPriority({
      type: "status_update",
      severity: "info",
      title: "Placement status updated",
    });

    assert.equal(flightToday.rank, 1);
    assert.equal(flightTomorrow.rank, 1);
    assert.equal(flightToday.shouldToast, true);
    assert.equal(flightIn2Days.rank, 2);
    assert.equal(flightIn3Days.rank, 2);
    assert.equal(flightIn3Days.shouldToast, true);
    assert.equal(visaWarning.rank, 3);
    assert.equal(medicalWarning.rank, 3);
    assert.equal(injazReminder.rank, 4);
    assert.equal(infoUpdate.rank, 6);
    assert.equal(infoUpdate.shouldToast, false);

    assert.ok(flightIn3Days.rank < medicalWarning.rank);
    assert.ok(flightToday.rank < flightIn2Days.rank);
  });

  test("sortLiveAlertsByPriority orders Flight today/tomorrow -> Flight 2-3d -> Visa/Medical -> Deadlines -> Info", () => {
    const alerts: Partial<V2LiveAlertItem>[] = [
      { alert_key: "info-1", type: "status_update", severity: "info", title: "Note", created_at: "2026-12-09 10:00:00" },
      { alert_key: "med-1", type: "medical_expiry", title: "Medical expiring soon", created_at: "2026-12-09 11:00:00" },
      { alert_key: "flight-3", type: "flight_3d", days_until_flight: 3, title: "FLIGHT IN 3 DAYS — Hana", created_at: "2026-12-09 08:00:00" },
      { alert_key: "flight-0", type: "flight_today", days_until_flight: 0, title: "FLIGHT TODAY — Meron", created_at: "2026-12-09 07:00:00" },
      { alert_key: "wakala-1", type: "wakala_reminder", title: "Wakala pending", created_at: "2026-12-09 09:00:00" },
    ];

    const sorted = sortLiveAlertsByPriority(alerts as V2LiveAlertItem[]);
    assert.deepEqual(
      sorted.map((a) => a.alert_key),
      ["flight-0", "flight-3", "med-1", "wakala-1", "info-1"]
    );
  });

  test("formatFlightReminderDisplay formats 3d/2d/1d/today cleanly without internal record IDs", () => {
    const day3 = formatFlightReminderDisplay({
      applicantName: "Selamawit Tadesse (APP-0042)",
      passportNumber: "EP1234567",
      flightDate: "2026-12-20",
      flightTime: "23:45",
      daysUntilFlight: 3,
    });
    assert.equal(day3.title, "FLIGHT IN 3 DAYS — Selamawit Tadesse");
    assert.match(day3.body, /Selamawit Tadesse \(EP1234567\) departs on 2026-12-20 at 23:45/);
    assert.doesNotMatch(day3.title + day3.body, /APP-0042/);

    const todayNoTime = formatFlightReminderDisplay({
      applicantName: "Tigist Bekele",
      passportNumber: "EP9988776",
      flightDate: "2026-12-09",
      flightTime: null,
      daysUntilFlight: 0,
    });
    assert.equal(todayNoTime.title, "FLIGHT TODAY — Tigist Bekele");
    assert.match(todayNoTime.body, /2026-12-09/);
  });

  test("resolveNotificationTarget routes flight, visa, medical alerts safely and blocks external URL injection", () => {
    const flightStaff = resolveNotificationTarget({
      type: "flight_tomorrow",
      title: "FLIGHT TOMORROW — Tigist",
    });
    assert.equal(flightStaff.href, "/workspaces?tab=departure");
    assert.equal(flightStaff.category, "flight");

    const flightNotification = resolveNotificationTarget({
      type: "flight_1d",
      title: "FLIGHT TOMORROW — Tigist",
    });
    assert.equal(flightNotification.href, "/workspaces?tab=departure");

    const visaAlert = resolveNotificationTarget({
      type: "visa_deadline_warning",
      title: "Visa deadline in 7 days",
    });
    assert.equal(visaAlert.href, "/workspaces?tab=embassy");
    assert.equal(visaAlert.category, "visa");

    const xssAlert = resolveNotificationTarget({
      type: "general",
      url: "https://evil.example.com/phish",
    });
    assert.equal(xssAlert.href, "/workspaces");
  });

  test("selectLiveAlertsToToast deduplicates across repeated 30s polls and respects urgent/high threshold", () => {
    const feed: V2LiveAlertItem[] = [
      {
        name: "ALT-1",
        alert_key: "flight-today-plm-1",
        type: "flight_today",
        title: "FLIGHT TODAY — Amina",
        body: "Passport EP123",
        read: false,
      },
      {
        name: "ALT-2",
        alert_key: "visa-1",
        type: "visa_deadline_warning",
        title: "Visa expiring in 3 days",
        read: false,
      },
      {
        name: "ALT-3",
        alert_key: "med-1",
        type: "medical_expiry",
        title: "Medical expires in 2 days",
        read: false,
      },
      {
        name: "ALT-4",
        alert_key: "info-only",
        type: "general",
        severity: "info",
        title: "Profile viewed",
        read: false,
      },
    ];

    const firstPoll = selectLiveAlertsToToast(feed, "admin@example.com", 2);
    assert.equal(firstPoll.toShow.length, 2);
    assert.equal(firstPoll.toShow[0].alert_key, "flight-today-plm-1");
    assert.equal(firstPoll.overflowCount, 1); // info-only excluded, med-1 overflows

    // Second 30s poll returns same alerts -> zero duplicate toasts
    const secondPoll = selectLiveAlertsToToast(feed, "admin@example.com", 2);
    assert.equal(secondPoll.toShow.length, 0);
    assert.equal(secondPoll.overflowCount, 0);

    // Different signed-in user gets their own toast tracking
    const otherUserPoll = selectLiveAlertsToToast(feed, "ticketer@example.com", 2);
    assert.equal(otherUserPoll.toShow.length, 2);
  });

  test("sanitizeNotificationText strips internal Frappe record IDs", () => {
    assert.equal(
      sanitizeNotificationText("Clearance step CS-0045 for applicant APP-0012 (PLM-0008)"),
      "Clearance step for applicant"
    );
  });

  test("/workspaces links from reminders and push open the workspaces on /applicants", async () => {
    const { default: nextConfig } = await import("../next.config");
    const redirects = await nextConfig.redirects?.();
    assert.deepEqual(redirects, [{ source: "/workspaces", destination: "/applicants", permanent: false }]);
  });
});
