import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { syncSelectionQueryCaches } from "../src/lib/api/v2/portal";
import {
  resolvePlacementDocumentReadiness,
  advancePlacementToProcessingWithMedicalSyncV2,
} from "../src/lib/api/v2/placements";
import { resolveEffectiveMedical } from "../src/lib/api/v2/medical";

type JsonObject = Record<string, unknown>;

function createMockResponse(bodyData: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get: (header: string) => {
        if (header.toLowerCase() === "content-type") return "application/json";
        return null;
      },
    } as Headers,
    text: async () => JSON.stringify(bodyData),
    json: async () => bodyData,
    redirected: false,
    type: "basic",
    url: "https://mock.local",
    clone: () => createMockResponse(bodyData, status),
    body: null,
    bodyUsed: false,
    arrayBuffer: async () => new ArrayBuffer(0),
    blob: async () => new Blob([]),
    formData: async () => new FormData(),
    bytes: async () => new Uint8Array([]),
  } as Response;
}

function parseMockBody(body: BodyInit | null | undefined): JsonObject | undefined {
  if (typeof body === "string") {
    return JSON.parse(body) as JsonObject;
  }
  return undefined;
}

describe("Reactive Selection Refresh, Kuwait eVisa Processing Gate, and Save Redirect", () => {
  test("1. syncSelectionQueryCaches updates mounted applicants-placement-join and applicants caches immediately and invalidates active queries", async () => {
    const store = new Map<string, unknown>();
    store.set(JSON.stringify(["applicants-placement-join"]), [
      { name: "PLM-OLD", applicant: "APP-OTHER", status: "Processing" },
    ]);
    store.set(JSON.stringify(["applicants"]), [
      { name: "APP-001", status: "CV Generated", active_placement: null },
      { name: "APP-OTHER", status: "CV Generated", active_placement: "PLM-OLD" },
    ]);

    const invalidatedKeys: Array<{ key: unknown[]; refetchType?: string }> = [];

    const mockQueryClient = {
      setQueryData: <T,>(
        queryKey: unknown[],
        updater: (oldData: T | undefined) => T | undefined
      ) => {
        const k = JSON.stringify(queryKey);
        const updated = updater(store.get(k) as T | undefined);
        if (updated !== undefined) store.set(k, updated);
        return updated;
      },
      invalidateQueries: (filters: {
        queryKey: unknown[];
        refetchType?: "active" | "inactive" | "all" | "none";
      }) => {
        invalidatedKeys.push({
          key: filters.queryKey,
          refetchType: filters.refetchType,
        });
      },
    };

    await syncSelectionQueryCaches(mockQueryClient, {
      applicantName: "APP-001",
      contractorName: "Al-Bader Manpower",
      destinationCountry: "Kuwait",
      placementResponse: {
        name: "PLM-0099",
        applicant: "APP-001",
        contractor: "Al-Bader Manpower",
        destination_country: "Kuwait",
        status: "Selected",
      },
    });

    const updatedPlacements = store.get(
      JSON.stringify(["applicants-placement-join"])
    ) as JsonObject[];
    assert.equal(updatedPlacements.length, 2);
    assert.equal(updatedPlacements[0].name, "PLM-0099");
    assert.equal(updatedPlacements[0].status, "Selected");
    assert.equal(updatedPlacements[0].applicant, "APP-001");

    const updatedApplicants = store.get(
      JSON.stringify(["applicants"])
    ) as JsonObject[];
    assert.equal(updatedApplicants[0].active_placement, "PLM-0099");
    assert.equal(updatedApplicants[0].contractor_name, "Al-Bader Manpower");

    const keyStrings = invalidatedKeys.map((entry) => JSON.stringify(entry.key));
    assert.ok(
      keyStrings.includes(JSON.stringify(["applicants-placement-join"])),
      "Must invalidate applicants-placement-join so ApplicantTable stage badge updates without refresh"
    );
    assert.ok(
      keyStrings.includes(JSON.stringify(["applicants"])),
      "Must invalidate applicants"
    );
    assert.ok(
      keyStrings.includes(JSON.stringify(["placements"])),
      "Must invalidate placements"
    );
    assert.ok(
      invalidatedKeys.every((entry) => entry.refetchType === "active"),
      "Invalidation must refetch active mounted queries immediately"
    );
  });

  test("2. syncSelectionQueryCaches does not fabricate partial array cache when applicants-placement-join is unmounted (undefined)", async () => {
    const store = new Map<string, unknown>();
    const invalidated: string[] = [];

    const mockQueryClient = {
      setQueryData: <T,>(
        queryKey: unknown[],
        updater: (oldData: T | undefined) => T | undefined
      ) => {
        const k = JSON.stringify(queryKey);
        const updated = updater(store.get(k) as T | undefined);
        if (updated !== undefined) store.set(k, updated);
        return updated;
      },
      invalidateQueries: (filters: { queryKey: unknown[] }) => {
        invalidated.push(JSON.stringify(filters.queryKey));
      },
    };

    await syncSelectionQueryCaches(mockQueryClient, {
      applicantName: "APP-001",
      placementResponse: {
        name: "PLM-0100",
        applicant: "APP-001",
        status: "Selected",
      },
    });

    assert.equal(
      store.has(JSON.stringify(["applicants-placement-join"])),
      false,
      "Must leave unmounted cache undefined so full list loads cleanly on mount"
    );
    assert.ok(invalidated.includes(JSON.stringify(["applicants-placement-join"])));
  });

  test("3. resolvePlacementDocumentReadiness unlocks Advance to Processing for Kuwait eVisa without requiring Saudi contract fields", () => {
    const kuwaitApplicantWithRegVisaOnly = {
      name: "APP-KW-1",
      destination_country: "Kuwait",
      visa_number: "KW-REG-111",
    };
    const kuwaitPlacementEmpty = {
      name: "PLM-KW-1",
      destination_country: "Kuwait",
      status: "Selected",
    };

    const notReady = resolvePlacementDocumentReadiness(
      kuwaitApplicantWithRegVisaOnly,
      kuwaitPlacementEmpty
    );
    assert.equal(notReady.isKuwait, true);
    assert.equal(notReady.hasContract, false);
    assert.equal(notReady.hasKuwaitVisa, false);
    assert.equal(notReady.hasRequiredDocument, false);

    const kuwaitPlacementWithEvisa = {
      name: "PLM-KW-1",
      destination_country: "Kuwait",
      status: "Selected",
      visa_file: "file_kw_evisa_001",
      visa_number: "KW-EVISA-9988",
      visa_issue_date: "2026-11-15",
      visa_expiry_date: "2027-02-15",
    };

    const readyFromEvisa = resolvePlacementDocumentReadiness(
      kuwaitApplicantWithRegVisaOnly,
      kuwaitPlacementWithEvisa
    );
    assert.equal(readyFromEvisa.isKuwait, true);
    assert.equal(readyFromEvisa.hasKuwaitVisa, true);
    assert.equal(readyFromEvisa.hasRequiredDocument, true);

    const kuwaitPlacementFieldsOnly = {
      name: "PLM-KW-2",
      destination_country: "Kuwait",
      status: "Selected",
      visa_reference_number: "REF-KW-2026",
    };
    const readyFromRef = resolvePlacementDocumentReadiness(
      { name: "APP-KW-2", destination_country: "Kuwait" },
      kuwaitPlacementFieldsOnly
    );
    assert.equal(readyFromRef.hasKuwaitVisa, true);
    assert.equal(readyFromRef.hasRequiredDocument, true);

    const saudiWithoutContract = resolvePlacementDocumentReadiness(
      { name: "APP-SA-1", destination_country: "Saudi Arabia" },
      { name: "PLM-SA-1", destination_country: "Saudi Arabia", visa_number: "SA-V-1" }
    );
    assert.equal(saudiWithoutContract.isKuwait, false);
    assert.equal(saudiWithoutContract.hasKuwaitVisa, false);
    assert.equal(saudiWithoutContract.hasContract, false);
    assert.equal(saudiWithoutContract.hasRequiredDocument, false);
  });

  test("4. advancePlacementToProcessingWithMedicalSyncV2 succeeds directly when backend accepts registration FIT", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method?: string; body?: JsonObject }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.includes("get_csrf_token") || urlStr.includes("csrf-token")) {
        return createMockResponse({ message: "mock-csrf" });
      }
      const parsedBody = parseMockBody(init?.body);
      calls.push({ url: urlStr, method: init?.method, body: parsedBody });
      return createMockResponse({
        name: "PLM-KW-1",
        status: "Processing",
      });
    }) as typeof fetch;

    try {
      const res = await advancePlacementToProcessingWithMedicalSyncV2({
        placementName: "PLM-KW-1",
        applicant: {
          name: "APP-KW-1",
          medical_status: "FIT",
          medical_issue_date: "2026-10-01",
          medical_expiry_date: "2027-04-01",
        },
        placement: {
          name: "PLM-KW-1",
          medical_selected_status: "Pending",
        },
      });

      assert.equal(res.status, "Processing");
      assert.equal(calls.length, 1, "Should make only 1 call when advance succeeds directly");
      assert.ok(
        calls[0].url.includes("/advance") || calls[0].url.includes("placement.write")
      );
      assert.equal(calls[0].body?.new_status, "Processing");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("5. advancePlacementToProcessingWithMedicalSyncV2 syncs unexpired registration FIT via record_selected_medical_result if backend rejects Selected Pending medical", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method?: string; body?: JsonObject }> = [];
    let advanceAttempts = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.includes("get_csrf_token") || urlStr.includes("csrf-token")) {
        return createMockResponse({ message: "mock-csrf" });
      }
      const parsedBody = parseMockBody(init?.body);
      calls.push({ url: urlStr, method: init?.method, body: parsedBody });

      if (urlStr.includes("/advance") || parsedBody?.op === "advance_placement") {
        advanceAttempts += 1;
        if (advanceAttempts === 1) {
          return createMockResponse(
            {
              detail:
                "'Selected' -> 'Processing' is blocked: medical (Selected stage) status is 'Pending', must be FIT. Record it via placement_api.record_selected_medical_result.",
            },
            417
          );
        }
        return createMockResponse({ name: "PLM-KW-2", status: "Processing" });
      }

      if (
        urlStr.includes("/selected-medical") ||
        parsedBody?.op === "record_selected_medical_result"
      ) {
        return createMockResponse({
          name: "PLM-KW-2",
          medical_selected_status: "FIT",
        });
      }

      return createMockResponse({});
    }) as typeof fetch;

    try {
      const applicant = {
        name: "APP-KW-2",
        medical_status: "FIT",
        medical_issue_date: "2026-10-01",
        medical_expiry_date: "2027-05-01",
      };
      const placement = {
        name: "PLM-KW-2",
        medical_selected_status: "Pending",
      };

      assert.equal(resolveEffectiveMedical(applicant, placement).status, "FIT");

      const res = await advancePlacementToProcessingWithMedicalSyncV2({
        placementName: "PLM-KW-2",
        applicant,
        placement,
      });

      assert.equal(res.status, "Processing");
      assert.equal(calls.length, 3);
      assert.ok(
        calls[1].url.includes("/selected-medical") ||
          calls[1].body?.op === "record_selected_medical_result"
      );
      assert.equal(calls[1].body?.status, "FIT");
      assert.equal(calls[1].body?.examination_date, "2026-10-01");
      assert.equal(calls[1].body?.expiry_date, "2027-05-01");
      assert.equal(calls[2].body?.new_status, "Processing");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("6. advancePlacementToProcessingWithMedicalSyncV2 does NOT sync expired registration FIT or UNFIT medical", async () => {
    const originalFetch = globalThis.fetch;
    let medicalCallCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.includes("get_csrf_token") || urlStr.includes("csrf-token")) {
        return createMockResponse({ message: "mock-csrf" });
      }
      const parsedBody = parseMockBody(init?.body);

      if (
        urlStr.includes("/selected-medical") ||
        parsedBody?.op === "record_selected_medical_result"
      ) {
        medicalCallCount += 1;
        return createMockResponse({});
      }

      return createMockResponse(
        {
          detail:
            "'Selected' -> 'Processing' is blocked: medical (Selected stage) status is 'Pending', must be FIT.",
        },
        417
      );
    }) as typeof fetch;

    try {
      const expiredApplicant = {
        name: "APP-EXP",
        medical_status: "FIT",
        medical_issue_date: "2020-01-01",
        medical_expiry_date: "2020-06-01",
      };
      const placement = {
        name: "PLM-EXP",
        medical_selected_status: "Pending",
      };

      assert.equal(
        resolveEffectiveMedical(expiredApplicant, placement).status,
        "FIT (expired)"
      );

      await assert.rejects(
        () =>
          advancePlacementToProcessingWithMedicalSyncV2({
            placementName: "PLM-EXP",
            applicant: expiredApplicant,
            placement,
          }),
        /blocked: medical/
      );
      assert.equal(medicalCallCount, 0, "Must never auto-sync an expired FIT");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("7. UI components wire reactive selection sync, non-redundant medical prompt, eVisa processing readiness, and /applicants redirect", () => {
    const root = process.cwd();
    const selectModalSrc = fs.readFileSync(
      path.join(root, "src/components/applicant/SelectForAgencyModal.tsx"),
      "utf8"
    );
    const agentPageSrc = fs.readFileSync(
      path.join(root, "src/app/agent/page.tsx"),
      "utf8"
    );
    const applicantTableSrc = fs.readFileSync(
      path.join(root, "src/components/applicant/ApplicantTable.tsx"),
      "utf8"
    );
    const contractorDocSrc = fs.readFileSync(
      path.join(root, "src/app/applicants/[id]/contractor-doc/page.tsx"),
      "utf8"
    );

    assert.ok(
      selectModalSrc.includes("syncSelectionQueryCaches("),
      "SelectForAgencyModal must sync all selection caches including applicants-placement-join"
    );
    assert.ok(
      agentPageSrc.includes("syncSelectionQueryCaches("),
      "Admin discovery page (/agent) must sync selection caches including applicants-placement-join"
    );
    assert.ok(
      applicantTableSrc.includes("refetchPlacementsJoin"),
      "ApplicantTable SelectForAgencyModal onSuccess must refetch applicants-placement-join"
    );
    assert.ok(
      applicantTableSrc.includes("resolvePlacementDocumentReadiness("),
      "ApplicantTable must check Kuwait eVisa and contract readiness cleanly"
    );
    assert.ok(
      applicantTableSrc.includes("!isMedicalFit && medicalStatus !== \"UNFIT\""),
      "ApplicantTable must not re-prompt for Medical when registration medical FIT is valid"
    );
    assert.ok(
      applicantTableSrc.includes("hasRequiredPlacementDoc && isMedicalFit && !isStaffReadOnly"),
      "ApplicantTable Advance to Processing action must unlock when Kuwait eVisa or contract + valid FIT medical exist"
    );

    const saveVisaStart = contractorDocSrc.indexOf("const handleSaveInlineVisaFields");
    const uploadVisaStart = contractorDocSrc.indexOf("const handleUploadVisa");
    assert.ok(saveVisaStart > 0 && uploadVisaStart > saveVisaStart);
    const saveVisaBlock = contractorDocSrc.slice(saveVisaStart, uploadVisaStart);

    assert.ok(
      saveVisaBlock.includes('queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] })'),
      "Kuwait eVisa save must invalidate applicants-placement-join before redirecting"
    );
    assert.ok(
      saveVisaBlock.includes('queryClient.invalidateQueries({ queryKey: ["applicants"] })'),
      "Kuwait eVisa save must invalidate applicants before redirecting"
    );
    assert.ok(
      saveVisaBlock.includes('router.push("/applicants")'),
      "Kuwait eVisa save must redirect to /applicants applicant list page"
    );
  });
});
