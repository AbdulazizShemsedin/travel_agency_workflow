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

describe("Foreign Agent Password Reset & Authentication Integration", () => {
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

  test("2. createContractorV2 normalizes user_email and updateContractorV2 does not send dropped user_email", async () => {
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
      if (urlStr === "/v1/contractors" && method === "POST") {
        return jsonResponse({ name: "CON-001", contractor_name: body.contractor_name }, 201);
      }
      if (urlStr === "/v1/contractors/CON-001" && method === "PATCH") {
        return jsonResponse({ name: "CON-001", email: body.email });
      }
      return jsonResponse({ detail: "Not found" }, 404);
    }) as typeof fetch;

    try {
      await createContractorV2({
        contractor_name: "Al-Baraka Agency",
        country: "Saudi Arabia",
        user_email: "  Portal@AlBaraka.SA ",
      });
      await updateContractorV2("CON-001", {
        contractor_name: "Al-Baraka Agency",
        country: "Saudi Arabia",
        email: "contact@albaraka.sa",
      });

      const createReq = captured.find((r) => r.url === "/v1/contractors");
      assert.strictEqual(createReq?.body.user_email, "portal@albaraka.sa");

      const updateReq = captured.find((r) => r.url === "/v1/contractors/CON-001");
      assert.strictEqual(updateReq?.body.email, "contact@albaraka.sa");
      assert.strictEqual("user_email" in (updateReq?.body || {}), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("3. loginV2 preserves exact password, retrieves Foreign Agency context via /v1/me, and surfaces clear 401 login error", async () => {
    const originalFetch = globalThis.fetch;
    let activeUser: string | null = null;
    const capturedLogins: any[] = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      const method = String(init?.method || "GET").toUpperCase();

      if (urlStr === "/v1/login" && method === "POST") {
        const body = JSON.parse(String(init?.body || "{}"));
        capturedLogins.push(body);
        if (body.usr === "agency@albaraka.sa" && body.pwd === "Exact#Pass 123") {
          activeUser = body.usr;
          return jsonResponse({ message: "Logged In", full_name: "Al-Baraka Agency" });
        }
        return jsonResponse(
          { status: 401, title: "Unauthorized", detail: "Unauthorized", kind: "AuthenticationError" },
          401
        );
      }

      if (urlStr === "/v1/csrf-token") {
        return jsonResponse({ csrf_token: activeUser ? "auth_csrf" : "" });
      }

      if (urlStr === "/v1/me") {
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
          full_name: "Al-Baraka Agency",
          roles: ["Foreign Agency"],
          read_only_roles: [],
          contractor: "CON-001",
          is_internal_staff: false,
        });
      }

      if (urlStr === "/v1/logout" && method === "POST") {
        activeUser = null;
        return jsonResponse({ message: "Logged out" });
      }

      return jsonResponse({ detail: "Not found" }, 404);
    }) as typeof fetch;

    try {
      // Invalid attempt should surface credential error, NOT "Your session has expired"
      await assert.rejects(
        () => loginV2("agency@albaraka.sa", "WrongPassword"),
        (err: any) =>
          err?.statusCode === 401 &&
          !/session has expired/i.test(err?.message || "") &&
          /invalid/i.test(err?.message || "")
      );

      // Valid attempt preserves exact password (including space)
      const res = await loginV2("agency@albaraka.sa", "Exact#Pass 123");
      assert.strictEqual(res.message, "Logged In");
      assert.strictEqual(capturedLogins[1].pwd, "Exact#Pass 123");

      const ctx = await fetchCurrentUserContext({ throwOnUnexpectedError: true });
      assert.strictEqual(ctx?.email, "agency@albaraka.sa");
      assert.strictEqual(ctx?.is_internal_staff, false);
      assert.deepStrictEqual(ctx?.roles, ["Foreign Agency"]);
      assert.deepStrictEqual(ctx?.contractor, { name: "CON-001", contractor_name: "CON-001" });

      await logoutV2();
      const postLogoutCtx = await fetchCurrentUserContext();
      assert.strictEqual(postLogoutCtx, null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("4. AuthProvider, LoginPage, ContractorsPage, and /v1 proxy conform to one-time password & Foreign Agent session safety rules", () => {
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
    assert.ok(authProviderSrc.includes("isForeignAgencySession("));
    assert.ok(authProviderSrc.includes('router.replace("/agent")'));

    // LoginPage guards double submit and normalizes email without modifying password
    assert.ok(loginPageSrc.includes("if (isSubmitting || lockoutSeconds > 0) return;"));
    assert.ok(loginPageSrc.includes("trimmedIdentifier.toLowerCase()"));
    assert.equal(loginPageSrc.includes("password.trim()"), false);

    // ContractorsPage enforces saved password before copy, exact password submission, and one-time warning
    assert.ok(
      contractorsPageSrc.includes("It will not be displayed again after you leave or refresh this page.")
    );
    assert.ok(
      contractorsPageSrc.includes("Click Update Password to save the new password on the server before copying credentials.")
    );
    assert.equal(contractorsPageSrc.includes("newPassword: agentNewPassword.trim()"), false);
    assert.equal(contractorsPageSrc.includes("user: variables.values.email"), false);

    // /v1 proxy rewrites SameSite=None on plain HTTP and clears cookies on /v1/logout
    assert.ok(v1ProxySrc.includes("SameSite=Lax"));
    assert.ok(v1ProxySrc.includes('path[0] === "logout"'));
  });
});
