import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import {
  classifyNotificationPriority,
  sortLiveAlertsByPriority,
  formatFlightReminderDisplay,
  resolveNotificationTarget,
  sanitizeNotificationText,
  selectLiveAlertsToToast,
  markAlertKeysDelivered,
  hasAlertKeyBeenSeen,
  resetSessionToastDeduplication,
} from "../src/lib/notifications/presentation";
import {
  clearPushSyncCache,
  syncOrRecoverPushSubscription,
  unregisterDevicePushSubscription,
  urlBase64ToUint8Array,
} from "../src/lib/notifications/pushSubscription";
import { selectNewLmisReportTransitionsFromChecks, resetLmisWatcherSession } from "../src/lib/notifications/lmisStatusNotifications";
import { updateReminderSettingsV2, getReminderSettingsV2 } from "../src/lib/api/v2/settings";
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

  test("service worker routes foreground focused pushes to in-app toast and background pushes to OS notification cleanly", async () => {
    const swCode = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
    const listeners: Record<string, (e: any) => void> = {};
    const shownNotifications: Array<{ title: string; options: any }> = [];
    const postedToClients: Array<{ clientUrl: string; message: any }> = [];
    const focusedCalls: string[] = [];
    const navigatedCalls: string[] = [];
    const openedWindows: string[] = [];
    let mockClients: any[] = [];

    const sandbox: any = {
      URL,
      Date,
      Math,
      self: {
        location: { origin: "https://travel-agency-workflow-c9cp.vercel.app" },
        skipWaiting: () => Promise.resolve(),
        addEventListener: (name: string, fn: (e: any) => void) => {
          listeners[name] = fn;
        },
        registration: {
          showNotification: async (title: string, options: any) => {
            shownNotifications.push({ title, options });
          },
        },
        clients: {
          claim: () => Promise.resolve(),
          matchAll: async () => mockClients,
          openWindow: async (url: string) => {
            openedWindows.push(url);
            return null;
          },
        },
      },
    };
    vm.runInNewContext(swCode, sandbox);

    const runWaitUntil = async (fn: () => void) => {
      const promises: Promise<any>[] = [];
      fn();
      await Promise.all(promises);
    };

    const dispatchPush = async (rawData: { json?: () => any; text?: () => string }) => {
      const pending: Promise<any>[] = [];
      listeners.push({
        data: rawData,
        waitUntil: (p: Promise<any>) => pending.push(p),
      });
      await Promise.all(pending);
    };

    // 1. Focused visible agency client -> foreground toast only (NO showNotification)
    mockClients = [
      {
        url: "https://travel-agency-workflow-c9cp.vercel.app/applicants",
        visibilityState: "visible",
        focused: true,
        postMessage: (message: any) => postedToClients.push({ clientUrl: "/applicants", message }),
      },
    ];
    await dispatchPush({
      json: () => ({
        title: "FLIGHT TODAY — Hana",
        body: "Hana (EP112233) departs today.",
        url: "/workspaces?tab=departure",
        tag: "flight_0d:PLM-9:2026-12-17",
      }),
    });
    assert.equal(shownNotifications.length, 0);
    assert.equal(postedToClients.length, 1);
    assert.equal(postedToClients[0].message.type, "PUSH_FOREGROUND_ALERT");
    assert.equal(postedToClients[0].message.alert.url, "/workspaces?tab=departure");

    // 2. Background / unfocused client -> OS desktop notification + background dedup sync, blocks evil external URL
    postedToClients.length = 0;
    mockClients = [
      {
        url: "https://travel-agency-workflow-c9cp.vercel.app/dashboard",
        visibilityState: "hidden",
        focused: false,
        postMessage: (message: any) => postedToClients.push({ clientUrl: "/dashboard", message }),
        navigate: async (url: string) => {
          navigatedCalls.push(url);
          return {
            focus: async () => {
              focusedCalls.push(url);
            },
          };
        },
        focus: async () => {
          focusedCalls.push("/dashboard");
        },
      },
    ];
    await dispatchPush({
      json: () => ({
        title: "FLIGHT IN 2 DAYS — Sara",
        body: "Sara departs soon",
        url: "https://evil.example.com/steal",
        type: "flight_2d",
        alert_key: "flight_2d:PLM-10:2026-12-19",
      }),
    });
    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].options.tag, "flight_2d:PLM-10:2026-12-19");
    assert.equal(shownNotifications[0].options.data.url, "/workspaces?tab=departure");
    assert.equal(postedToClients.some((p) => p.message.type === "PUSH_BACKGROUND_DELIVERED"), true);

    // 3. Malformed payload does not crash and gets unique non-colliding tag
    await dispatchPush({
      json: () => {
        throw new Error("bad json");
      },
      text: () => "Plain fallback message",
    });
    assert.equal(shownNotifications.length, 2);
    assert.equal(shownNotifications[1].options.body, "Plain fallback message");
    assert.ok(shownNotifications[1].options.tag.startsWith("push:"));

    // 4. notificationclick navigates existing agency tab and focuses it without spawning duplicate window
    const clickPending: Promise<any>[] = [];
    listeners.notificationclick({
      notification: {
        data: shownNotifications[0].options.data,
        close: () => {},
      },
      waitUntil: (p: Promise<any>) => clickPending.push(p),
    });
    await Promise.all(clickPending);
    assert.deepEqual(navigatedCalls, ["https://travel-agency-workflow-c9cp.vercel.app/workspaces?tab=departure"]);
    assert.deepEqual(focusedCalls, ["https://travel-agency-workflow-c9cp.vercel.app/workspaces?tab=departure"]);
    assert.equal(openedWindows.length, 0);

    await runWaitUntil(() => {});
  });

  test("push subscription sync/recovery respects default/denied states without nagging and updates stale VAPID keys", async () => {
    clearPushSyncCache();
    const g = globalThis as any;
    const origWindowDesc = Object.getOwnPropertyDescriptor(g, "window");
    const origNavigatorDesc = Object.getOwnPropertyDescriptor(g, "navigator");
    const origNotificationDesc = Object.getOwnPropertyDescriptor(g, "Notification");
    const origFetch = globalThis.fetch;

    // Generate two distinct valid P-256 uncompressed test keys (65 bytes starting with 0x04)
    const oldBytes = new Uint8Array(65);
    oldBytes[0] = 0x04;
    oldBytes[1] = 1;
    const newBytes = new Uint8Array(65);
    newBytes[0] = 0x04;
    newBytes[1] = 2;
    const toBase64Url = (arr: Uint8Array) =>
      Buffer.from(arr).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const newVapidB64 = toBase64Url(newBytes);

    let promptCount = 0;
    let unsubCount = 0;
    let subCalls = 0;
    const subscribeApiCalls: any[] = [];
    let currentPermission: NotificationPermission = "default";
    const storageMap = new Map<string, string>();
    let currentSubscription: any = null;

    const fakeReg = {
      active: {},
      pushManager: {
        getSubscription: async () => currentSubscription,
        subscribe: async ({ applicationServerKey }: any) => {
          subCalls += 1;
          currentSubscription = {
            endpoint: `https://fcm.googleapis.com/fcm/send/new-sub-${subCalls}`,
            options: { applicationServerKey },
            getKey: (k: string) => (k === "p256dh" ? new Uint8Array([1, 2]).buffer : new Uint8Array([3, 4]).buffer),
            unsubscribe: async () => {
              unsubCount += 1;
              currentSubscription = null;
            },
          };
          return currentSubscription;
        },
      },
    };

    try {
      const mockNotification = {
        get permission() {
          return currentPermission;
        },
        requestPermission: async () => {
          promptCount += 1;
          return currentPermission;
        },
      };
      Object.defineProperty(g, "Notification", { value: mockNotification, configurable: true, writable: true });
      Object.defineProperty(g, "window", {
        value: {
          location: { origin: "https://travel-agency-workflow-c9cp.vercel.app" },
          atob: (s: string) => Buffer.from(s, "base64").toString("binary"),
          btoa: (s: string) => Buffer.from(s, "binary").toString("base64"),
          localStorage: {
            getItem: (k: string) => storageMap.get(k) ?? null,
            setItem: (k: string, v: string) => storageMap.set(k, v),
            removeItem: (k: string) => storageMap.delete(k),
          },
          PushManager: function PushManager() {},
          Notification: mockNotification,
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(g, "navigator", {
        value: {
          onLine: true,
          serviceWorker: {
            register: async () => fakeReg,
            getRegistration: async () => fakeReg,
            ready: Promise.resolve(fakeReg),
          },
        },
        configurable: true,
        writable: true,
      });

      globalThis.fetch = (async (url: any, init?: any) => {
        const u = String(url);
        const jsonHeaders = { "content-type": "application/json" };
        if (u.includes("csrf")) {
          return new Response(JSON.stringify({ csrf_token: "csrf-test" }), { status: 200, headers: jsonHeaders });
        }
        if (u.startsWith("/v1/")) {
          return new Response(JSON.stringify({ error: "Not Found" }), { status: 404, headers: jsonHeaders });
        }
        if (u.includes("get_vapid_public_key")) {
          return new Response(JSON.stringify({ message: { vapid_public_key: newVapidB64 } }), {
            status: 200,
            headers: jsonHeaders,
          });
        }
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
        if (u.includes("subscribe_to_push") || parsedBody.op === "subscribe_to_push") {
          subscribeApiCalls.push(parsedBody);
          return new Response(JSON.stringify({ message: { status: "ok" } }), { status: 200, headers: jsonHeaders });
        }
        if (u.includes("unsubscribe_from_push") || parsedBody.op === "unsubscribe_from_push") {
          return new Response(JSON.stringify({ message: { status: "ok" } }), { status: 200, headers: jsonHeaders });
        }
        return new Response("{}", { status: 200, headers: jsonHeaders });
      }) as typeof fetch;

      // Mount with permission="default" -> must NOT call requestPermission
      const defaultRes = await syncOrRecoverPushSubscription({ userKey: "staff@example.com", userInitiated: false });
      assert.equal(defaultRes.status, "default");
      assert.equal(defaultRes.isPushEnabled, false);
      assert.equal(promptCount, 0);

      // Permission="denied" -> returns browser unblock instructions without prompting
      currentPermission = "denied";
      const deniedRes = await syncOrRecoverPushSubscription({ userKey: "staff@example.com", userInitiated: true });
      assert.equal(deniedRes.status, "denied");
      assert.match(deniedRes.message || "", /lock icon|Allow/i);
      assert.equal(promptCount, 0);

      // Permission="granted" with stale VAPID key -> recovers & subscribes seamlessly
      currentPermission = "granted";
      currentSubscription = {
        endpoint: "https://fcm.googleapis.com/fcm/send/old-sub",
        options: { applicationServerKey: oldBytes.buffer },
        getKey: () => new Uint8Array([9]).buffer,
        unsubscribe: async () => {
          unsubCount += 1;
          currentSubscription = null;
        },
      };
      const recovered = await syncOrRecoverPushSubscription({
        userKey: "staff@example.com",
        userInitiated: false,
        serverSubscribed: false,
      });
      assert.equal(recovered.status, "active");
      assert.equal(recovered.isPushEnabled, true);
      assert.equal(recovered.recovered, true);
      assert.equal(unsubCount, 1);
      assert.equal(subCalls, 1);
      assert.equal(subscribeApiCalls.length, 1);

      // Matching key bytes verify equality helper
      assert.equal(urlBase64ToUint8Array(newVapidB64).byteLength, 65);

      // Background delivery dedup prevents re-toasting on tab return / 30s poll
      markAlertKeysDelivered("staff@example.com", ["flight_0d:PLM-9:2026-12-17"]);
      assert.equal(hasAlertKeyBeenSeen("staff@example.com", "flight_0d:PLM-9:2026-12-17"), true);

      // Opt-out removes device subscription cleanly and keeps opt-out state
      await unregisterDevicePushSubscription("staff@example.com");
      const optedOut = await syncOrRecoverPushSubscription({ userKey: "staff@example.com", userInitiated: false });
      assert.equal(optedOut.status, "opted_out");
      assert.equal(optedOut.isPushEnabled, false);
    } finally {
      if (origWindowDesc) Object.defineProperty(g, "window", origWindowDesc);
      else delete g.window;
      if (origNavigatorDesc) Object.defineProperty(g, "navigator", origNavigatorDesc);
      else delete g.navigator;
      if (origNotificationDesc) Object.defineProperty(g, "Notification", origNotificationDesc);
      else delete g.Notification;
      globalThis.fetch = origFetch;
      clearPushSyncCache();
    }
  });

  test("Mode B list_lmis_checks watcher emits toast for lmis_report Issued transition only after baseline", () => {
    resetLmisWatcherSession("lmis@agency.com");
    const baseline = selectNewLmisReportTransitionsFromChecks(
      [
        {
          clearance_step: "CS-OLD",
          step_type: "LMIS Clearance",
          step_status: "Issued",
          lmis_check_status: "checked",
          lmis_checked_on: "2026-12-15",
          lmis_checked_via: "lmis_report",
          applicant: "APP-0001",
          full_name: "OLD CANDIDATE",
          passport_number: "EP0001",
        },
        {
          clearance_step: "CS-TARGET",
          step_type: "LMIS Clearance",
          step_status: "Pending",
          lmis_check_status: "checked",
          lmis_checked_on: "2026-12-16",
          lmis_checked_via: "lmis_report",
          applicant: "APP-0002",
          full_name: "HAREGEWOYIN KEFELEGH ASFAWU",
          passport_number: "EP7184837",
        },
      ],
      "lmis@agency.com"
    );
    assert.equal(baseline.length, 0);

    const updated = selectNewLmisReportTransitionsFromChecks(
      [
        {
          clearance_step: "CS-OLD",
          step_type: "LMIS Clearance",
          step_status: "Issued",
          lmis_check_status: "checked",
          lmis_checked_on: "2026-12-15",
          lmis_checked_via: "lmis_report",
          applicant: "APP-0001",
          full_name: "OLD CANDIDATE",
          passport_number: "EP0001",
        },
        {
          clearance_step: "CS-TARGET",
          step_type: "LMIS Clearance",
          step_status: "Issued",
          lmis_check_status: "checked",
          lmis_checked_on: "2026-12-17",
          lmis_checked_via: "lmis_report",
          applicant: "APP-0002",
          full_name: "HAREGEWOYIN KEFELEGH ASFAWU",
          passport_number: "EP7184837",
        },
        {
          clearance_step: "CS-CONTRACTS",
          step_type: "LMIS Clearance",
          step_status: "Issued",
          lmis_check_status: "checked",
          lmis_checked_on: "2026-12-17",
          lmis_checked_via: "lmis_contracts",
          applicant: "APP-0003",
          full_name: "CONTRACTS ROW",
          passport_number: "EP0003",
        },
      ],
      "lmis@agency.com"
    );
    assert.equal(updated.length, 1);
    assert.equal(updated[0].applicantId, "APP-0002");
    assert.equal(updated[0].sourceLabel, "LMIS Status Report");
    assert.equal(updated[0].previousStatus, "Pending");
    assert.equal(updated[0].newStatus, "Issued");
  });

  test("partial update_reminder_settings sends only enabled:1 and preserves existing days and roles", async () => {
    const origFetch = globalThis.fetch;
    const posted: any[] = [];
    const persisted = [
      {
        key: "flight",
        label: "Flight Reminder",
        counts: "before",
        enabled: 1,
        days: [3, 2, 1, 0],
        roles: ["Ticketer", "Manager"],
        default_enabled: 1,
        default_days: [3, 2, 1, 0],
        default_roles: ["Ticketer"],
      },
      {
        key: "passport_expiry",
        label: "Passport Expiry",
        counts: "before",
        enabled: 0,
        days: [120, 60, 30],
        roles: ["Document Controller"],
        default_enabled: 0,
        default_days: [180, 90, 60, 30],
        default_roles: ["Manager"],
      },
    ];

    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      const jsonHeaders = { "content-type": "application/json" };
      if (u.includes("csrf")) {
        return new Response(JSON.stringify({ csrf_token: "csrf-test" }), { status: 200, headers: jsonHeaders });
      }
      if (u.startsWith("/v1/")) {
        return new Response(JSON.stringify({ error: "Not Found" }), { status: 404, headers: jsonHeaders });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      if (u.includes("op=update_reminder_settings") || body.op === "update_reminder_settings") {
        posted.push(body);
        for (const [k, patch] of Object.entries(body.reminders || {}) as any) {
          const item = persisted.find((r) => r.key === k);
          if (item && patch.enabled !== undefined) item.enabled = patch.enabled;
        }
      }
      return new Response(JSON.stringify({ message: { reminders: persisted, roles: [], max_days: 3650 } }), {
        status: 200,
        headers: jsonHeaders,
      });
    }) as typeof fetch;

    try {
      await updateReminderSettingsV2({ passport_expiry: { enabled: 1 } });
      const readBack = await getReminderSettingsV2();
      assert.deepEqual(posted[0].reminders, { passport_expiry: { enabled: 1 } });
      assert.equal(readBack.reminders[1].enabled, 1);
      assert.deepEqual(readBack.reminders[1].days, [120, 60, 30]);
      assert.deepEqual(readBack.reminders[1].roles, ["Document Controller"]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
