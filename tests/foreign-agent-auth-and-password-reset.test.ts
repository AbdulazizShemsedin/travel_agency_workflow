import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { resetEmployeePasswordV2 } from "../src/lib/api/v2/employees";
import { createContractorV2, updateContractorV2 } from "../src/lib/api/v2/contractors";
import { loginV2, logoutV2 } from "../src/lib/api/v2/auth";
import { fetchCurrentUserContext } from "../src/lib/api/auth";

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

describe("Staff Password Reset, Internal Contractor CRUD & Authentication Integration", () => {
  test("1. resetEmployeePasswordV2 preserves exact password characters without trimming and hits /v1/employees/{name}/reset-password", async () => {
    const originalFetch = globalThis.fetch;
    const captured: Array<{ url: string; method: string; body: any }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/csrf-token")) {
        return jsonResponse({ csrf_token: "test_csrf" });
      }
      const method = String(init?.method || "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      captured.push({ url: urlStr, method, body });
      if (urlStr === "/v1/employees/agency%40albaraka.sa/reset-password" && method === "POST") {
        return jsonResponse({ status: "ok" });
      }
      return jsonResponse({ detail: "Not found" }, 404);
    }) as typeof fetch;

    try {
      const exactPwd = "  Kx7#mP9@qR2$  ";
      await resetEmployeePasswordV2("  Agency@AlBaraka.SA  ", exactPwd);

      assert.equal(captured.length, 1);
      assert.equal(captured[0].url, "/v1/employees/agency%40albaraka.sa/reset-password");
      assert.equal(captured[0].method, "POST");
      assert.strictEqual(captured[0].body.new_password, exactPwd);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("2. createContractorV2 and updateContractorV2 support optional contact_person, whatsapp, and email without login user", async () => {
    const originalFetch = globalThis.fetch;
    const captured: Array<{ url: string; method: string; body: any }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("csrf")) {
        return jsonResponse({ csrf_token: "test_csrf" });
      }
      if (urlStr.startsWith("/v1/")) {
        return new Response(JSON.stringify({ error: "Not Found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      const method = String(init?.method || "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      captured.push({ url: urlStr, method, body });
      if (urlStr.includes("agency_tracking.api.contractor.write")) {
        return jsonResponse({ name: "CON-001", contractor_name: body.contractor_name }, 200);
      }
      return jsonResponse({ detail: "Not found" }, 404);
    }) as typeof fetch;

    try {
      await createContractorV2({
        contractor_name: "Al-Baraka Agency",
        country: "Saudi Arabia",
        contact_person: "Faisal",
        whatsapp: "+966501112233",
      });
      await updateContractorV2("CON-001", {
        contractor_name: "Al-Baraka Agency",
        country: "Saudi Arabia",
        email: "contact@albaraka.sa",
        whatsapp: "+966509998877",
      });

      const createReq = captured.find((r) => r.body?.op === "create_contractor");
      assert.strictEqual(createReq?.body.contractor_name, "Al-Baraka Agency");
      assert.strictEqual(createReq?.body.contact_person, "Faisal");
      assert.strictEqual(createReq?.body.whatsapp, "+966501112233");
      assert.strictEqual("user_email" in (createReq?.body || {}), false);

      const updateReq = captured.find((r) => r.body?.op === "update_contractor");
      assert.strictEqual(updateReq?.body.email, "contact@albaraka.sa");
      assert.strictEqual(updateReq?.body.whatsapp, "+966509998877");
      assert.strictEqual("user_email" in (updateReq?.body || {}), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("3. loginV2 preserves exact password, retrieves staff context via /v1/me, and surfaces clear 401 login error", async () => {
    const originalFetch = globalThis.fetch;
    let activeUser: string | null = null;
    const capturedLogins: any[] = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      const method = String(init?.method || "GET").toUpperCase();

      if ((urlStr === "/v1/login" || urlStr.endsWith("/login")) && method === "POST") {
        const body = JSON.parse(String(init?.body || "{}"));
        capturedLogins.push(body);
        if (body.usr === "staff@agency.et" && body.pwd === "Exact#Pass 123") {
          activeUser = body.usr;
          return jsonResponse({ message: "Logged In", full_name: "Staff User" });
        }
        return jsonResponse(
          { status: 401, title: "Unauthorized", detail: "Unauthorized", kind: "AuthenticationError" },
          401
        );
      }

      if (urlStr.includes("csrf")) {
        return jsonResponse({ csrf_token: activeUser ? "auth_csrf" : "" });
      }

      if (urlStr === "/v1/me" || urlStr.includes("get_current_user")) {
        if (!activeUser) {
          return {
            ok: true,
            status: 204,
            statusText: "No Content",
            headers: { get: () => "application/json" } as any,
            json: async () => {
              throw new Error("no body");
            },
            text: async () => "",
          } as unknown as Response;
        }
        return jsonResponse({
          user: activeUser,
          full_name: "Staff User",
          roles: ["Registrar"],
          read_only_roles: [],
          is_internal_staff: true,
        });
      }

      if ((urlStr === "/v1/logout" || urlStr.endsWith("/logout")) && method === "POST") {
        activeUser = null;
        return jsonResponse({ message: "Logged out" });
      }

      return jsonResponse({ detail: "Not found" }, 404);
    }) as typeof fetch;

    try {
      // Invalid attempt should surface credential error, NOT "Your session has expired"
      await assert.rejects(
        () => loginV2("staff@agency.et", "WrongPassword"),
        (err: any) =>
          err?.statusCode === 401 &&
          !/session has expired/i.test(err?.message || "") &&
          /invalid/i.test(err?.message || "")
      );

      // Valid attempt preserves exact password (including space)
      const res = await loginV2("staff@agency.et", "Exact#Pass 123");
      const loginStatus = typeof res === "string" ? res : res?.message;
      assert.strictEqual(loginStatus, "Logged In");
      assert.strictEqual(capturedLogins[1].pwd, "Exact#Pass 123");

      const ctx = await fetchCurrentUserContext({ throwOnUnexpectedError: true });
      assert.strictEqual(ctx?.email, "staff@agency.et");
      assert.strictEqual(ctx?.is_internal_staff, true);
      assert.deepStrictEqual(ctx?.roles, ["Registrar"]);

      await logoutV2();
      const postLogoutCtx = await fetchCurrentUserContext();
      assert.strictEqual(postLogoutCtx, null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("4. AuthProvider, LoginPage, ContractorsPage, and /v1 proxy conform to internal-only session safety rules", () => {
    const authProviderSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/providers/AuthProvider.tsx"),
      "utf8"
    );
    const loginPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/login/page.tsx"),
      "utf8"
    );
    const contractorsPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/contractors/page.tsx"),
      "utf8"
    );
    const v1ProxySrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/v1/[...path]/route.ts"),
      "utf8"
    );

    // AuthProvider must never fake an internal_staff session when /v1/me returns null after login
    assert.equal(
      authProviderSrc.includes("Fallback minimal info assuming login succeeded"),
      false
    );
    assert.ok(authProviderSrc.includes("queryClient.clear()"));
    assert.equal(authProviderSrc.includes('router.replace("/agent")'), false);

    // LoginPage guards double submit and normalizes email without modifying password
    assert.ok(loginPageSrc.includes("if (isSubmitting || lockoutSeconds > 0) return;"));
    assert.ok(loginPageSrc.includes("trimmedIdentifier.toLowerCase()"));
    assert.equal(loginPageSrc.includes("password.trim()"), false);

    // ContractorsPage has no portal user credential/login creation logic
    assert.equal(contractorsPageSrc.includes("user: variables.values.email"), false);
    assert.equal(contractorsPageSrc.includes("resetEmployeePasswordV2"), false);

    // /v1 proxy rewrites SameSite=None on plain HTTP and clears cookies on /v1/logout
    assert.ok(v1ProxySrc.includes("SameSite=Lax"));
    assert.ok(v1ProxySrc.includes('path[0] === "logout"'));
  });
});
