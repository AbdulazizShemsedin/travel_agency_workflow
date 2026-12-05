/**
 * V2 Authentication & Session API
 * 
 * Endpoints:
 * - POST /api/method/login
 * - POST /api/method/logout
 * - POST /api/method/agency_tracking.api.auth.read?op=get_current_user
 * - POST /api/method/agency_tracking.api.auth.read?op=get_csrf_token
 */

import { requestV2, setCachedCsrfToken, clearCsrfToken, getCachedOrFetchCsrfToken } from "./client";
import { V2AuthUser } from "@/lib/auth/v2Roles";

export interface V2LoginResponse {
  message: string;
  home_page?: string;
  full_name?: string;
}

export interface V2CurrentUserResponse {
  user: string;
  full_name: string;
  roles: string[];
  read_only_roles?: string[];
  contractor?: string | null;
  is_internal_staff?: boolean;
}

/**
 * Standard Frappe session-cookie login.
 */
export async function loginV2(usr: string, pwd: string): Promise<V2LoginResponse> {
  let result: V2LoginResponse;
  try {
    result = await requestV2<V2LoginResponse>("/api/method/login", {
      method: "POST",
      body: { usr, pwd },
    });
  } catch (err: any) {
    const isTimestampMismatch =
      err?.statusCode === 417 ||
      err?.status === 417 ||
      String(err?.message || "").includes("Document has been modified") ||
      err?.excType === "TimestampMismatchError";

    if (isTimestampMismatch) {
      console.warn("[V2 Auth] TimestampMismatchError on login. Retrying once after 600ms...");
      await new Promise((resolve) => setTimeout(resolve, 600));
      result = await requestV2<V2LoginResponse>("/api/method/login", {
        method: "POST",
        body: { usr, pwd },
      });
    } else {
      throw err;
    }
  }

  // Automatically purge guest CSRF token and fetch fresh session token upon successful login
  try {
    clearCsrfToken();
    const csrfToken = await getCachedOrFetchCsrfToken(true);
    if (csrfToken) {
      setCachedCsrfToken(csrfToken);
    }
  } catch (e) {
    console.warn("[V2 Auth] Post-login CSRF token resolution warning:", e);
  }

  return result;
}

/**
 * Standard Frappe session logout.
 */
export async function logoutV2(): Promise<void> {
  try {
    await requestV2("/api/method/logout", {
      method: "POST",
    });
  } catch (err: any) {
    // If the server session is already expired or rejected with 400/401, local session is purged regardless
    console.warn("[V2 Auth] Logout notice (session cleared):", err?.message || err);
  } finally {
    clearCsrfToken();
  }
}

/**
 * Resolves current session user.
 * Note: allow_guest=True on backend -- returns null for Guest.
 */
export async function getCurrentUserV2(): Promise<V2AuthUser | null> {
  const data = await requestV2<V2CurrentUserResponse | null>(
    "/api/method/agency_tracking.api.auth.read?op=get_current_user",
    { method: "GET" }
  );

  if (!data || !data.user || data.user === "Guest") {
    return null;
  }

  const rawRoles = Array.isArray(data.roles) ? data.roles : [];
  const normalizedRoles = rawRoles
    .map((r: any) => {
      if (typeof r === "string") return r.trim();
      if (r && typeof r === "object") {
        if (typeof r.role === "string") return r.role.trim();
        if (typeof r.name === "string") return r.name.trim();
      }
      return "";
    })
    .filter(Boolean);

  return {
    user: data.user,
    full_name: data.full_name || data.user,
    roles: normalizedRoles,
    read_only_roles: Array.isArray(data.read_only_roles) ? data.read_only_roles : [],
    contractor: data.contractor || null,
    is_internal_staff: typeof data.is_internal_staff === "boolean" ? data.is_internal_staff : undefined,
  };
}

export interface V2AssignableRole {
  role: string;
  can_be_read_only: boolean;
}

/**
 * Returns assignable app-specific roles with access mode capabilities.
 * Authoritative Backend Endpoint: auth_api.get_assignable_roles(with_access=1)
 */
export async function getAssignableRolesWithAccessV2(): Promise<V2AssignableRole[]> {
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.auth.read?op=get_assignable_roles",
    {
      method: "POST",
      body: { with_access: 1 },
    }
  );
  const payload = (result && "message" in result && (result as any).message) ? (result as any).message : result;
  if (Array.isArray(payload)) {
    return payload.map((item: any) => {
      if (typeof item === "string") {
        return {
          role: item,
          can_be_read_only: !["Manager", "Admin", "Administrator", "System Manager"].includes(item),
        };
      }
      return {
        role: item.role || item.name || String(item),
        can_be_read_only: Boolean(item.can_be_read_only),
      };
    });
  }
  return [];
}

/**
 * Returns assignable app-specific roles for role-assignment pickers.
 * Authoritative Backend Endpoint: auth_api.get_assignable_roles
 * Roles: Manager, Admin, Finance Manager, System Manager
 */
export async function getAssignableRolesV2(): Promise<string[]> {
  const result = await requestV2<string[] | { message: string[] }>(
    "/api/method/agency_tracking.api.auth.read?op=get_assignable_roles",
    { method: "POST" }
  );

  if (Array.isArray(result)) return result;
  if (result && Array.isArray((result as any).message)) return (result as any).message;
  return [];
}

/**
 * Explicitly fetches CSRF token (deduplicated and cached).
 */
export async function getCsrfTokenV2(): Promise<string | null> {
  return getCachedOrFetchCsrfToken();
}
