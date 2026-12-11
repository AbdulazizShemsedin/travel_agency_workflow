import { getCurrentUserV2, loginV2, logoutV2 } from "./v2/auth";
import { ApiV2Error } from "@/lib/api/v2/client";
import { getCachedOrFetchCsrfToken, clearCsrfToken } from "./v2/client";

export interface AuthUser {
  email: string;
  full_name?: string;
  roles: string[];
  read_only_roles?: string[];
  enabled?: boolean;
  is_internal_staff?: boolean;
}

export async function loginUser(
  email: string,
  pwd: string
): Promise<{ success: boolean; message: string; full_name?: string; home_page?: string }> {
  const data = await loginV2(email, pwd);
  await getCachedOrFetchCsrfToken();
  return {
    success: true,
    message: data?.message || "Logged In",
    full_name: data?.full_name,
    home_page: data?.home_page,
  };
}

export async function logoutUser(): Promise<void> {
  try {
    await logoutV2();
  } catch (err) {
    console.warn("[Auth] Logout request notice:", err);
  } finally {
    clearCsrfToken();
  }
}

export async function getLoggedUser(): Promise<string | null> {
  try {
    const user = await getCurrentUserV2();
    return user?.user || null;
  } catch {
    return null;
  }
}

export async function fetchCurrentUserContext(options?: {
  throwOnUnexpectedError?: boolean;
}): Promise<AuthUser | null> {
  try {
    const user = await getCurrentUserV2();
    if (!user || !user.user || user.user === "Guest") {
      return null;
    }

    const rawRoles = Array.isArray(user.roles) ? user.roles : [];
    return {
      email: user.user,
      full_name: user.full_name || user.user,
      roles: rawRoles,
      read_only_roles: Array.isArray(user.read_only_roles) ? user.read_only_roles : [],
      is_internal_staff: true,
      enabled: true,
    };
  } catch (err) {
    // Suppress noisy warnings for expected unauthenticated (401) responses.
    // Only log unexpected errors.
    if (!(err instanceof ApiV2Error && err.statusCode === 401)) {
      console.warn("[Auth] fetchCurrentUserContext error:", err);
      if (options?.throwOnUnexpectedError) {
        throw err;
      }
    }
    return null;
  }

}
