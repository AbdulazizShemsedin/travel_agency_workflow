import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  createApplicantV2,
  getApplicantV2,
  updateApplicantV2,
  updateApplicantForCvV2,
} from "../src/lib/api/v2/applicants";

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

describe("Applicant Children Field Serialization & CV Display", () => {
  test("1. CV preview page reads authoritative applicant.children before legacy aliases and preserves 0", () => {
    const cvPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/applicants/[id]/cv/page.tsx"),
      "utf8"
    );

    const childrenRowMatch = cvPageSrc.match(
      /No\. of Children[\s\S]*?<\/tr>/
    );
    assert.ok(childrenRowMatch, "CV page must include a No. of Children table row");
    assert.ok(
      childrenRowMatch[0].includes("applicant.children"),
      "No. of Children cell must read authoritative applicant.children"
    );
    assert.equal(
      childrenRowMatch[0].includes("applicant.children ||"),
      false,
      "No. of Children cell must not use logical OR (||) which hides 0"
    );
  });

  test("2. ApplicantRegistrationForm serializes children as integer in buildPayload()", () => {
    const formSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/applicant/ApplicantRegistrationForm.tsx"),
      "utf8"
    );

    const rawPayloadMatch = formSrc.match(
      /const rawPayload: Record<string, any> = \{[\s\S]*?return normalizeApplicantFields\(stripLockedIdentityFields\(rawPayload, lockedIdentityFields\)\);/
    );
    assert.ok(rawPayloadMatch, "buildPayload rawPayload block must exist");
    assert.ok(
      rawPayloadMatch[0].includes("children:"),
      "buildPayload must explicitly coerce children to an integer before normalization"
    );
  });

  test("3. createApplicantV2, updateApplicantV2, updateApplicantForCvV2, and getApplicantV2 preserve integer children without clobbering partial updates", async () => {
    const originalFetch = globalThis.fetch;
    const capturedRequests: Array<{ url: string; method: string; body: any }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/csrf-token")) {
        return jsonResponse({ csrf_token: "test_csrf" });
      }
      const method = String(init?.method || "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      capturedRequests.push({ url: urlStr, method, body });

      if (urlStr === "/v1/applicants" && method === "POST") {
        return jsonResponse({ name: "APP-00901", ...body }, 201);
      }
      if (urlStr === "/v1/applicants/APP-00901" && method === "PATCH") {
        return jsonResponse({ name: "APP-00901", ...body });
      }
      if (urlStr === "/v1/applicants/APP-00901/cv-sheet" && method === "PATCH") {
        return jsonResponse({ name: "APP-00901", ...body });
      }
      if (urlStr === "/v1/applicants/APP-00901" && method === "GET") {
        return jsonResponse({
          name: "APP-00901",
          full_name: "HALIMA SAID",
          children: "2",
        });
      }
      return jsonResponse({ error: `Unhandled mock endpoint: ${method} ${urlStr}` }, 404);
    }) as typeof fetch;

    try {
      await createApplicantV2({
        full_name: "HALIMA SAID",
        gender: "Female",
        nationality: "Ethiopian",
        entry_track: "Standard",
        children: "2" as any,
      });
      await createApplicantV2({
        full_name: "SALMA NUR",
        gender: "Female",
        nationality: "Ethiopian",
        entry_track: "Standard",
        children: "" as any,
      });
      await updateApplicantV2("APP-00901", {
        phone: "+251911223344",
      });
      await updateApplicantV2("APP-00901", {
        children: "2" as any,
      });
      await updateApplicantForCvV2("APP-00901", {
        children: "2" as any,
      });
      const fetched = await getApplicantV2("APP-00901");

      const postCreateWithTwo = capturedRequests.find(
        (r) => r.url === "/v1/applicants" && r.method === "POST" && r.body.full_name === "HALIMA SAID"
      );
      assert.strictEqual(postCreateWithTwo?.body.children, 2);
      assert.strictEqual(typeof postCreateWithTwo?.body.children, "number");

      const postCreateWithEmpty = capturedRequests.find(
        (r) => r.url === "/v1/applicants" && r.method === "POST" && r.body.full_name === "SALMA NUR"
      );
      assert.strictEqual(postCreateWithEmpty?.body.children, 0);
      assert.strictEqual(typeof postCreateWithEmpty?.body.children, "number");

      const partialUpdateWithoutChildren = capturedRequests.find(
        (r) =>
          r.url === "/v1/applicants/APP-00901" &&
          r.method === "PATCH" &&
          r.body.phone === "+251911223344"
      );
      assert.strictEqual(
        "children" in (partialUpdateWithoutChildren?.body || {}),
        false,
        "Partial updates omitting children must not inject children: 0"
      );

      const patchWithChildren = capturedRequests.find(
        (r) =>
          r.url === "/v1/applicants/APP-00901" &&
          r.method === "PATCH" &&
          "children" in r.body
      );
      assert.strictEqual(patchWithChildren?.body.children, 2);

      const cvSheetPatch = capturedRequests.find(
        (r) => r.url === "/v1/applicants/APP-00901/cv-sheet" && r.method === "PATCH"
      );
      assert.strictEqual(cvSheetPatch?.body.children, 2);
      assert.strictEqual(typeof cvSheetPatch?.body.children, "number");

      assert.strictEqual(fetched.children, 2);
      assert.strictEqual(typeof fetched.children, "number");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
