import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { fetchOperationalWorkspaceDataV2 } from "../src/lib/api/v2/operational";
import { advancePlacementV2, advancePlacementToDepartedV2 } from "../src/lib/api/v2/placements";

function jsonResponse(body: any, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get: (h: string) =>
        h.toLowerCase() === "content-type"
          ? status >= 400
            ? "application/problem+json"
            : "application/json"
          : null,
    } as any,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe("Follow-up Details Departure Card Status Persistence", () => {
  test("1. Card 4 Departure Status dropdown persists to backend and never fakes completion via local state", () => {
    const src = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/components/operational/workspaces/ApplicantFollowUpWorkspace.tsx"
      ),
      "utf8"
    );

    const depFinishedBlock = src.match(
      /const isDepartureConfirmedFinished =[\s\S]*?const isPlacementDeparted =[\s\S]*?;/
    );
    assert.ok(depFinishedBlock, "isDepartureConfirmedFinished block must exist");
    assert.equal(
      depFinishedBlock[0].includes("currentRow.departureStatus ==="),
      false,
      "isDepartureConfirmedFinished / isPlacementDeparted must depend on confirmed placement status, not unsaved local departureStatus"
    );

    const depFieldMatch = src.match(
      /\{\/\* Field 5: Departure Status \*\/\}[\s\S]*?\{\/\* Field 6: Ticket Remark/
    );
    assert.ok(depFieldMatch, "Field 5 Departure Status block must exist");
    assert.ok(
      depFieldMatch[0].includes("persistDepartureOutcome("),
      "Departure Status onChange must persist via persistDepartureOutcome"
    );
    assert.ok(
      depFieldMatch[0].includes("refreshAll()"),
      "Departure Status onChange must await/call refreshAll after persisting"
    );
    assert.equal(
      src.includes("await persistDepartureOutcome(selectedFlightOutcome);"),
      true,
      "Confirm & Finish Stage dialog must reuse persistDepartureOutcome"
    );
  });

  test("2. advancePlacementV2('Departed') + fetchOperationalWorkspaceDataV2('follow_up') persists Departed across reload", async () => {
    const originalFetch = globalThis.fetch;
    let backendPlacementStatus = "Ticketed";
    let backendMedical2 = "FIT";
    let backendDepartedOn: string | null = null;
    let backendFlightOutcome: string | null = null;

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/csrf-token")) {
        return jsonResponse({ csrf_token: "test_csrf" });
      }
      if (urlStr === "/v1/placements/PLM-00501/advance") {
        const body = JSON.parse(String(init?.body || "{}"));
        if (body.new_status === "Departed") {
          backendPlacementStatus = "Departed";
          backendDepartedOn = "2026-12-01 10:30:00";
        }
        return jsonResponse({
          name: "PLM-00501",
          applicant: "APP-00501",
          contractor: "Al-Noor Agency",
          destination_country: "Saudi Arabia",
          status: backendPlacementStatus,
          medical_2_status: backendMedical2,
          ticket_number: "ET-88991",
          flight_date: "2026-12-02",
          departed_on: backendDepartedOn,
        });
      }
      if (urlStr === "/v1/applicants/APP-00501") {
        return jsonResponse({
          name: "APP-00501",
          full_name: "MEKIYA ADEM",
          passport_number: "EP998877",
          status: "CV Generated",
          applicant_state: "CV Generated",
          destination_country: "Saudi Arabia",
          active_placement: "PLM-00501",
        });
      }
      if (urlStr.startsWith("/v1/placements?")) {
        return jsonResponse({
          items: [
            {
              name: "PLM-00501",
              applicant: "APP-00501",
              contractor: "Al-Noor Agency",
              destination_country: "Saudi Arabia",
              status: backendPlacementStatus,
              medical_2_status: backendMedical2,
              ticket_number: "ET-88991",
              flight_date: "2026-12-02",
              departed_on: backendDepartedOn,
              flight_outcome: backendFlightOutcome,
            },
          ],
          total: 1,
        });
      }
      if (urlStr.startsWith("/v1/clearance-steps")) {
        return jsonResponse({ items: [] });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    }) as any;

    try {
      const beforeRows = await fetchOperationalWorkspaceDataV2("follow_up", "All", "APP-00501");
      assert.equal(beforeRows.length, 1);
      assert.equal(beforeRows[0].departureStatus, "Ticketed");
      assert.equal(beforeRows[0].placementStatus, "Ticketed");

      const advRes = await advancePlacementV2("PLM-00501", "Departed");
      assert.equal(advRes.status, "Departed");

      const afterRows = await fetchOperationalWorkspaceDataV2("follow_up", "All", "APP-00501");
      assert.equal(afterRows.length, 1);
      assert.equal(afterRows[0].departureStatus, "Departed");
      assert.equal(afterRows[0].placementStatus, "Departed");
      assert.equal(afterRows[0].stageStatus, "Departed");
      assert.equal(afterRows[0].plc?.status, "Departed");
      assert.equal(afterRows[0].isDeparted, true);

      // Verify Local return & International return survive reload too
      backendPlacementStatus = "Ticketed";
      backendFlightOutcome = "Local return";
      const localReturnRows = await fetchOperationalWorkspaceDataV2("follow_up", "All", "APP-00501");
      assert.equal(localReturnRows[0].departureStatus, "Local return");

      backendPlacementStatus = "Departed";
      backendFlightOutcome = "International return";
      const intlReturnRows = await fetchOperationalWorkspaceDataV2("follow_up", "All", "APP-00501");
      assert.equal(intlReturnRows[0].departureStatus, "International return");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("3. operational.ts falls back to getPlacementV2(active_placement) and prefers newest non-cancelled placement", async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (url: any) => {
      const urlStr = String(url);
      if (urlStr === "/v1/applicants/APP-00502") {
        return jsonResponse({
          name: "APP-00502",
          full_name: "ASTER BEKELE",
          passport_number: "EP112233",
          status: "CV Generated",
          destination_country: "Kuwait",
          active_placement: "PLM-00502",
        });
      }
      if (urlStr.startsWith("/v1/placements?")) {
        return jsonResponse({ items: [], total: 0 });
      }
      if (urlStr === "/v1/placements/PLM-00502") {
        return jsonResponse({
          name: "PLM-00502",
          applicant: "APP-00502",
          contractor: "Kuwait Care",
          destination_country: "Kuwait",
          status: "Departed",
          medical_2_status: "FIT",
          ticket_number: "ET-55501",
          flight_date: "2026-12-03",
          departed_on: "2026-12-01 11:00:00",
        });
      }
      if (urlStr.startsWith("/v1/clearance-steps")) {
        return jsonResponse({ items: [] });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    }) as any;

    try {
      const rows = await fetchOperationalWorkspaceDataV2("follow_up", "All", "APP-00502");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].placementStatus, "Departed");
      assert.equal(rows[0].departureStatus, "Departed");
      assert.equal(rows[0].isDeparted, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("4. advancePlacementToDepartedV2 transitions Stamped -> Ticketed -> Departed even when local state is stale or placeholder", async () => {
    const originalFetch = globalThis.fetch;
    const callLog: string[] = [];
    let backendStatus = "Stamped";
    let backendMed2 = "Pending";
    let backendTicket = "";
    let backendFlightDate = "";

    globalThis.fetch = (async (url: any, init?: RequestInit) => {
      const urlStr = String(url);
      const method = String(init?.method || "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (method === "GET" && urlStr === "/v1/placements/PLM-00001") {
        callLog.push("GET placement");
        return jsonResponse({
          name: "PLM-00001",
          applicant: "APP-00001",
          status: backendStatus,
          ticket_number: backendTicket,
          flight_date: backendFlightDate,
          medical_2_status: backendMed2,
        });
      }

      if (method === "PUT" && urlStr === "/v1/placements/PLM-00001/ticket") {
        callLog.push(`PUT ticket:${body.ticket_number}`);
        backendTicket = String(body.ticket_number || "");
        backendFlightDate = String(body.flight_date || "");
        return jsonResponse({
          name: "PLM-00001",
          status: backendStatus,
          ticket_number: backendTicket,
          flight_date: backendFlightDate,
        });
      }

      if (method === "PUT" && urlStr === "/v1/placements/PLM-00001/predeparture-medical") {
        callLog.push(`PUT med2:${body.status}`);
        backendMed2 = String(body.status || "");
        return jsonResponse({
          name: "PLM-00001",
          status: backendStatus,
          medical_2_status: backendMed2,
        });
      }

      if (method === "POST" && urlStr === "/v1/placements/PLM-00001/advance") {
        const target = String(body.new_status || "");
        callLog.push(`POST advance:${backendStatus}->${target}`);
        if (backendStatus === "Stamped" && target === "Departed") {
          return jsonResponse(
            { detail: "Cannot move Placement PLM-00001 from 'Stamped' to 'Departed'." },
            417
          );
        }
        if (target === "Ticketed") {
          assert.equal(backendStatus, "Stamped");
          assert.ok(backendTicket && backendTicket !== "—");
          assert.ok(backendFlightDate);
          backendStatus = "Ticketed";
          return jsonResponse({
            name: "PLM-00001",
            status: "Ticketed",
            ticket_number: backendTicket,
            flight_date: backendFlightDate,
          });
        }
        if (target === "Departed") {
          assert.equal(backendStatus, "Ticketed");
          assert.equal(backendMed2, "FIT");
          backendStatus = "Departed";
          return jsonResponse({
            name: "PLM-00001",
            status: "Departed",
            medical_2_status: backendMed2,
            ticket_number: backendTicket,
            flight_date: backendFlightDate,
          });
        }
      }

      throw new Error(`Unexpected request: ${method} ${urlStr}`);
    }) as any;

    try {
      const result = await advancePlacementToDepartedV2({
        placementName: "PLM-00001",
        currentStatus: "Ticketed",
        ticketNumber: "—",
        flightDate: "—",
        medical2Status: "Pending",
        ensureMedical2Fit: true,
        allowFallbackTicketNumber: true,
      });

      assert.equal(result.status, "Departed");
      assert.equal(backendStatus, "Departed");
      assert.equal(backendTicket, "TKT-PENDING");
      assert.deepEqual(callLog, [
        "GET placement",
        "PUT ticket:TKT-PENDING",
        "POST advance:Stamped->Ticketed",
        "PUT med2:FIT",
        "POST advance:Ticketed->Departed",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("5. advancePlacementToDepartedV2 blocks UNFIT and propagates Ticketed errors instead of sending Stamped -> Departed", async () => {
    const originalFetch = globalThis.fetch;
    let advanceTargets: string[] = [];

    globalThis.fetch = (async (url: any, init?: RequestInit) => {
      const urlStr = String(url);
      const method = String(init?.method || "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (method === "GET" && urlStr === "/v1/placements/PLM-00002") {
        return jsonResponse({
          name: "PLM-00002",
          status: "Stamped",
          ticket_number: "ET-200",
          flight_date: "2026-12-10",
          medical_2_status: "Pending",
        });
      }
      if (method === "POST" && urlStr === "/v1/placements/PLM-00002/advance") {
        advanceTargets.push(String(body.new_status));
        return jsonResponse({ detail: "Ticket gate failed at Ticketed transition" }, 417);
      }
      if (method === "GET" && urlStr === "/v1/placements/PLM-00003") {
        return jsonResponse({
          name: "PLM-00003",
          status: "Ticketed",
          medical_2_status: "UNFIT",
        });
      }
      throw new Error(`Unexpected request: ${method} ${urlStr}`);
    }) as any;

    try {
      await assert.rejects(
        () =>
          advancePlacementToDepartedV2({
            placementName: "PLM-00002",
            allowFallbackTicketNumber: true,
          }),
        /Ticket gate failed at Ticketed transition/
      );
      assert.deepEqual(advanceTargets, ["Ticketed"]);

      await assert.rejects(
        () =>
          advancePlacementToDepartedV2({
            placementName: "PLM-00003",
            ensureMedical2Fit: true,
          }),
        /Medical 2 result is UNFIT/
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("6. FollowUpWorkspace, DepartureWorkspace, and ApplicantFollowUpWorkspace delegate Departed transitions to advancePlacementToDepartedV2", () => {
    const followUpSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/FollowUpWorkspace.tsx"),
      "utf8"
    );
    const departureSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/DepartureWorkspace.tsx"),
      "utf8"
    );
    const detailSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/workspaces/ApplicantFollowUpWorkspace.tsx"),
      "utf8"
    );

    assert.equal(followUpSrc.includes("row.rawPlacement"), false);
    assert.equal(followUpSrc.includes("row.stage ||"), false);
    assert.ok(followUpSrc.includes("advancePlacementToDepartedV2({"));
    assert.ok(departureSrc.includes("advancePlacementToDepartedV2({"));
    assert.equal(departureSrc.includes('advancePlacementV2(placementName, "Departed")'), false);
    assert.ok(detailSrc.includes("advancePlacementToDepartedV2({"));
    assert.equal(detailSrc.includes('advancePlacementV2(placementName, "Departed")'), false);
  });
});
