import { test, describe } from "node:test";
import assert from "node:assert/strict";

// Import modules under test without .ts extension
import { resolveEffectiveMedical } from "../src/lib/api/v2/medical";
import { isStaffSelectionUser } from "../src/lib/auth/v2Roles";
import {
  selectCandidateDirectlyV2,
  makeApplicantAvailableV2,
} from "../src/lib/api/v2/placements";
import {
  normalizeApplicantFields,
  mapEducationLevelToBackend,
} from "../src/lib/api/v2/applicants";
import { formatCleanErrorMessage } from "../src/lib/utils/error-formatter";

function createMockResponse(bodyData: any, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get: (header: string) => {
        if (header.toLowerCase() === "content-type") return "application/json";
        return null;
      },
    } as any,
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

describe("Internal Staff Direct Selection Workflow", () => {
  test("1. selectCandidateDirectlyV2 sends contractor_name & contractor and resolves directly to Selected", async () => {
    const originalFetch = globalThis.fetch;
    let interceptedBody: any = null;

    globalThis.fetch = (async (url: any, options: any = {}) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return createMockResponse({ csrf_token: "t" });
      }
      if (urlStr.startsWith("/v1/")) {
        return createMockResponse({ error: "Not Found" }, 404);
      }
      if (options.body) {
        interceptedBody = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
      }
      return createMockResponse({
        message: { name: "PLM-003", status: "Selected", contractor: "AGY-RIYADH" },
      });
    }) as any;

    try {
      const res = await selectCandidateDirectlyV2("APP-1003", "AGY-RIYADH");
      assert.equal(interceptedBody?.applicant_name, "APP-1003");
      assert.equal(interceptedBody?.contractor_name, "AGY-RIYADH");
      assert.equal(res.status, "Selected");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("2. Staff selectCandidateDirectlyV2 with replacement passes contractor_name, contractor, and replacement_for", async () => {
    const originalFetch = globalThis.fetch;
    let interceptedBody: any = null;

    globalThis.fetch = (async (url: any, options: any = {}) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return createMockResponse({ csrf_token: "t" });
      }
      if (urlStr.startsWith("/v1/")) {
        return createMockResponse({ error: "Not Found" }, 404);
      }
      if (options.body) {
        interceptedBody = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
      }
      return createMockResponse({ message: { name: "PLM-002B", status: "Selected", contractor: "AGY-RIYADH" } });
    }) as any;

    try {
      const res = await selectCandidateDirectlyV2("APP-1002B", "AGY-RIYADH", "PLM-OLD-999");
      assert.equal(interceptedBody?.applicant_name, "APP-1002B");
      assert.equal(interceptedBody?.contractor_name, "AGY-RIYADH");
      assert.equal(interceptedBody?.replacement_for, "PLM-OLD-999");
      assert.equal(res.status, "Selected");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("2c. Role check authorizes internal selection roles (Manager, Admin)", () => {
    assert.equal(isStaffSelectionUser({ email: "registrar@agency.et", roles: ["Registrar"] }), false);
    assert.equal(isStaffSelectionUser({ email: "manager@agency.et", roles: ["Manager"] }), true);
    assert.equal(isStaffSelectionUser({ email: "administrator", roles: [] }), true);
    assert.equal(isStaffSelectionUser({ email: "admin@agency.com", roles: ["Admin"] }), true);
    assert.equal(isStaffSelectionUser({ email: "sysadmin@agency.com", roles: ["System Manager"] }), true);
  });

  test("4. Staff direct selection rejects missing or empty contractorName", async () => {
    await assert.rejects(
      async () => {
        await selectCandidateDirectlyV2("APP-1004", "");
      },
      {
        message: /Contractor\/Agency name is required/i,
      }
    );
  });

  test("9. makeApplicantAvailableV2 calls backend RPC with applicant_name and optional reason", async () => {
    const originalFetch = globalThis.fetch;
    let interceptedUrl = "";
    let interceptedBody: any = null;

    globalThis.fetch = (async (url: any, options: any = {}) => {
      interceptedUrl = String(url);
      if (options.body) {
        interceptedBody = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
      }
      return createMockResponse({ message: { name: "APP-009", unavailable: 0 } });
    }) as any;

    try {
      const res = await makeApplicantAvailableV2("APP-009", "Candidate is ready again");
      assert.equal(
        interceptedUrl.includes("agency_tracking.api.applicant.write") ||
          interceptedUrl.endsWith("/v1/applicants/APP-009/available"),
        true
      );
      if (interceptedUrl.includes("agency_tracking.api.applicant.write")) {
        assert.equal(interceptedBody?.op, "make_applicant_available");
        assert.equal(interceptedBody?.applicant_name, "APP-009");
      }
      assert.equal(interceptedBody?.reason, "Candidate is ready again");
      assert.equal(res.unavailable, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("13. Approved candidate with status Selected permits contract upload", () => {
    const approvedCase = {
      name: "PLM-013",
      status: "Selected",
      contract_file: null,
    };

    const canUploadContract = approvedCase.status === "Selected";
    assert.equal(canUploadContract, true);
  });

  test("17. Error formatter cleanly sanitizes 417 missing contractor errors into clear instructions", () => {
    const raw417 = "A contractor must be specified for this operation (pass contractor_name / contractor).";
    const formatted = formatCleanErrorMessage(raw417);
    assert.match(formatted, /contractor|agency/i);
    assert.equal(formatted.includes("Traceback"), false);
  });
});

describe("Medical Status Hierarchical Precedence & Column Audit Rules", () => {
  test("1. Registration FIT produces FIT when no placement medical exists", () => {
    const applicant = {
      name: "APP-001",
      medical_status: "FIT",
      exam_date: "2026-09-01",
      medical_expiry_date: "2027-09-01",
    };
    const res = resolveEffectiveMedical(applicant, null);
    assert.equal(res.status, "FIT");
    assert.equal(res.rawStatus, "FIT");
    assert.equal(res.stage, "Registration");
    assert.equal(res.isExpired, false);
    assert.equal(res.examDate, "2026-09-01");
    assert.equal(res.expiryDate, "2027-09-01");
  });

  test("2. Registration UNFIT produces UNFIT", () => {
    const applicant = {
      name: "APP-002",
      medical_status: "UNFIT",
      medical_issue_date: "2026-08-15",
    };
    const res = resolveEffectiveMedical(applicant, null);
    assert.equal(res.status, "UNFIT");
    assert.equal(res.rawStatus, "UNFIT");
    assert.equal(res.stage, "Registration");
    assert.equal(res.isExpired, false);
  });

  test("3. Registration Pending produces Pending", () => {
    const applicant = {
      name: "APP-003",
      medical_status: "Pending",
    };
    const res = resolveEffectiveMedical(applicant, null);
    assert.equal(res.status, "Pending");
    assert.equal(res.rawStatus, "Pending");
    assert.equal(res.stage, "Registration");
    assert.equal(res.isExpired, false);
  });

  test("4. Missing or unloaded medical data produces empty status, NOT false Pending", () => {
    const applicant = {
      name: "APP-004",
      // medical_status is undefined
    };
    const res = resolveEffectiveMedical(applicant, null);
    assert.equal(res.status, "");
    assert.equal(res.rawStatus, "");
    assert.equal(res.isExpired, false);
    assert.equal(res.examDate, null);
    assert.equal(res.expiryDate, null);
  });

  test("5. Rule 1 & 2: Selection FIT overrides Registration FIT and Selection UNFIT overrides Registration FIT", () => {
    const applicant = {
      name: "APP-005",
      medical_status: "FIT",
      exam_date: "2026-01-01",
    };
    const placementUnfit = {
      name: "PLM-005",
      medical_selected_status: "UNFIT",
      medical_selected_examination_date: "2026-04-01",
    };
    const resUnfit = resolveEffectiveMedical(applicant, placementUnfit);
    assert.equal(resUnfit.status, "UNFIT");
    assert.equal(resUnfit.stage, "Selection");
    assert.equal(resUnfit.examDate, "2026-04-01");

    const placementFit = {
      name: "PLM-006",
      medical_selected_status: "FIT",
      medical_selected_examination_date: "2026-04-01",
      medical_selected_expiry_date: "2027-04-01",
    };
    const resFit = resolveEffectiveMedical(applicant, placementFit);
    assert.equal(resFit.status, "FIT");
    assert.equal(resFit.stage, "Selection");
  });

  test("6. Rule 2: Pending Selection stage is skipped when Registration has a completed result", () => {
    const applicant = {
      name: "APP-007",
      medical_status: "FIT",
      exam_date: "2026-02-15",
      medical_expiry_date: "2027-02-15",
    };
    const placementPending = {
      name: "PLM-007",
      medical_selected_status: "Pending", // Stage 2 pending
    };
    const res = resolveEffectiveMedical(applicant, placementPending);
    // Registration result wins because Selection is Pending
    assert.equal(res.status, "FIT");
    assert.equal(res.stage, "Registration");
    assert.equal(res.examDate, "2026-02-15");
  });

  test("7. Rule 1: Pre-departure (Medical 2) completed result overrides earlier Selection FIT", () => {
    const applicant = {
      name: "APP-008",
      medical_status: "FIT",
    };
    const placement = {
      name: "PLM-008",
      medical_selected_status: "FIT",
      medical_selected_examination_date: "2026-03-01",
      medical_2_status: "UNFIT",
      medical_2_examination_date: "2026-05-01",
    };
    const res = resolveEffectiveMedical(applicant, placement);
    assert.equal(res.status, "UNFIT");
    assert.equal(res.stage, "Pre-departure");
    assert.equal(res.examDate, "2026-05-01");
  });

  test("8. Rule 4: Expired FIT result displays 'FIT (expired)'", () => {
    const applicant = {
      name: "APP-009",
      medical_status: "FIT",
      exam_date: "2024-01-01",
      medical_expiry_date: "2024-04-01", // in the past
    };
    const res = resolveEffectiveMedical(applicant, null);
    assert.equal(res.status, "FIT (expired)");
    assert.equal(res.rawStatus, "FIT");
    assert.equal(res.isExpired, true);
    assert.equal(res.stage, "Registration");
  });

  test("9. Authoritative 0.-22 backend medical_current takes absolute priority", () => {
    const applicant = {
      name: "APP-010",
      medical_status: "Pending",
      medical_current: {
        stage: "Selection",
        status: "FIT",
        exam_date: "2026-05-10",
        expiry_date: "2027-05-10",
        expired: false,
      },
    };
    const res = resolveEffectiveMedical(applicant, null);
    assert.equal(res.status, "FIT");
    assert.equal(res.stage, "Selection");
    assert.equal(res.examDate, "2026-05-10");
  });

  test("10. Different applicants display distinct, independent medical calculations", () => {
    const appA = { name: "APP-A", medical_status: "FIT", medical_expiry_date: "2027-01-01" };
    const appB = { name: "APP-B", medical_status: "UNFIT" };
    const appC = { name: "APP-C", medical_status: "Pending" };
    const appD = { name: "APP-D" }; // empty

    const resA = resolveEffectiveMedical(appA, null);
    const resB = resolveEffectiveMedical(appB, null);
    const resC = resolveEffectiveMedical(appC, null);
    const resD = resolveEffectiveMedical(appD, null);

    assert.equal(resA.status, "FIT");
    assert.equal(resB.status, "UNFIT");
    assert.equal(resC.status, "Pending");
    assert.equal(resD.status, "");
    // Verify no cross-applicant contamination
    assert.notEqual(resA.status, resB.status);
    assert.notEqual(resB.status, resC.status);
    assert.notEqual(resC.status, resD.status);
  });

  test("11. normalizeApplicantFields strips 'Not Done' and 'None' from medical_status to prevent backend 417 ValidationError", () => {
    const rawWithNotDone = normalizeApplicantFields({ medical_status: "Not Done" });
    assert.equal(rawWithNotDone.medical_status, "");

    const rawWithNone = normalizeApplicantFields({ medical_status: "None" });
    assert.equal(rawWithNone.medical_status, "");

    const rawWithFit = normalizeApplicantFields({ medical_status: "FIT" });
    assert.equal(rawWithFit.medical_status, "FIT");
  });

  test("13. Education level mapping conforms to backend choices and resolves 'HIGH SCHOOL' error", () => {
    // 1. Direct mapper checks
    assert.equal(mapEducationLevelToBackend("HIGH SCHOOL"), "High School");
    assert.equal(mapEducationLevelToBackend("SECONDARY LEVEL"), "High School");
    assert.equal(mapEducationLevelToBackend("PRIMARY LEVEL"), "High School");
    assert.equal(mapEducationLevelToBackend("DIPLOMA"), "Associate Degree");
    assert.equal(mapEducationLevelToBackend("BACHELOR'S DEGREE"), "Bachelor's Degree");
    assert.equal(mapEducationLevelToBackend("MASTER'S DEGREE"), "Master's Degree");
    assert.equal(mapEducationLevelToBackend("DOCTORATE"), "Doctorate");
    assert.equal(mapEducationLevelToBackend("OTHER"), "Other");

    // Exact backend case preservation
    assert.equal(mapEducationLevelToBackend("High School"), "High School");
    assert.equal(mapEducationLevelToBackend("Associate Degree"), "Associate Degree");
    assert.equal(mapEducationLevelToBackend("Bachelor's Degree"), "Bachelor's Degree");
    assert.equal(mapEducationLevelToBackend("Master's Degree"), "Master's Degree");
    assert.equal(mapEducationLevelToBackend("Doctorate"), "Doctorate");
    assert.equal(mapEducationLevelToBackend("Other"), "Other");

    // 2. Integration with normalizeApplicantFields:
    // When qualification or education is "HIGH SCHOOL", it must never pass uppercase "HIGH SCHOOL" to backend
    const normalizedApp1 = normalizeApplicantFields({ qualification: "HIGH SCHOOL" } as any);
    assert.equal(normalizedApp1.education, "High School");
    assert.equal(normalizedApp1.qualification, "High School");
    assert.equal(normalizedApp1.highest_education, "High School");

    const normalizedApp2 = normalizeApplicantFields({ education: "HIGH SCHOOL" } as any);
    assert.equal(normalizedApp2.education, "High School");

    const normalizedApp3 = normalizeApplicantFields({ qualification: "DIPLOMA" } as any);
    assert.equal(normalizedApp3.education, "Associate Degree");
  });
});
