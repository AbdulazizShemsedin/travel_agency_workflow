import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { selectMusanedMatches, isSelectedByMusaned } from "../src/lib/musaned/auto-select";

const applicants: Record<string, Record<string, unknown>> = {
  "APP-1": { name: "APP-1", status: "CV Generated", destination_country: "Saudi Arabia" },
  "APP-2": { name: "APP-2", status: "Registered", destination_country: "Saudi Arabia" },
  "APP-3": { name: "APP-3", status: "CV Generated", destination_country: "Kuwait" },
  "APP-4": { name: "APP-4", status: "CV Generated", destination_country: "Saudi Arabia", active_placement: "PLM-4" },
};

describe("Selection from a Musaned import", () => {
  test("selects only matched CV Generated Saudi applicants without a case, using the agency's record id", async () => {
    const originalFetch = globalThis.fetch;
    const selected: Record<string, unknown>[] = [];
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const address = String(url);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const op = String(body.op || "");
      let message: unknown = {};
      if (address.startsWith("/v1/")) return new Response("not found", { status: 404 });
      if (op === "list_contractors") message = [{ name: "CON-7", company_name: "Al Noor" }];
      else if (op === "select_candidate") selected.push(body);
      else if (op === "get_applicant") {
        const id = body.applicant_name;
        message = applicants[id as string];
      }
      return new Response(JSON.stringify({ message }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const row = (applicant: string, extra: Record<string, unknown> = {}) => ({
      status: "matched", applicant, agency: { name: "al noor", state: "existing" }, ...extra,
    });
    try {
      const outcomes = await selectMusanedMatches([
        row("APP-1"), row("APP-1"), row("APP-2"), row("APP-3"), row("APP-4"),
        row("APP-5", { status: "not_found" }),
      ]);
      assert.deepEqual(outcomes.map((o) => [o.applicant, o.status]), [["APP-1", "selected"], ["APP-2", "skipped"]]);
      assert.equal(selected.length, 1);
      assert.equal(selected[0].applicant_name, "APP-1");
      assert.equal(selected[0].contractor_name, "CON-7");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("manual selection remains only for corridors without Musaned", () => {
    assert.equal(isSelectedByMusaned("Saudi Arabia"), true);
    assert.equal(isSelectedByMusaned(""), true);
    assert.equal(isSelectedByMusaned("Kuwait"), false);
  });
});
