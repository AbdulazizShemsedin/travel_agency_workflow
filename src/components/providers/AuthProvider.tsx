"use client";

import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { loginUser, logoutUser, getLoggedUser, fetchCurrentUserContext, AuthUser } from "@/lib/api/auth";
import { ApiV2Error } from "@/lib/api/v2/client";
import { hasRole, hasAnyRole, hasAllRoles, can, PermissionAction, ROUTE_PERMISSION_MAP, isPureForeignAgency } from "@/lib/auth/permissions";
import { isDemoMode } from "@/lib/config/env";
import { DEMO_USERS, DemoUserProfile } from "@/lib/demo/users";
import { AgencyContextResponse } from "@/types/applicant";
import { toast } from "sonner";

interface AuthContextType {
  user: string | null;
  authUser: AuthUser | null;
  roles: string[];
  read_only_roles: string[];
  agencyContext: AgencyContextResponse | null;
  isLoading: boolean;
  login: (email: string, pass: string) => Promise<AuthUser | null>;
  logout: () => Promise<void>;
  refreshContext: () => Promise<void>;
  hasRole: (role: string) => boolean;
  hasAnyRole: (roles: string[]) => boolean;
  hasAllRoles: (roles: string[]) => boolean;
  can: (action: PermissionAction) => boolean;
  isReadOnly: (role?: string) => boolean;
  demoUserKey?: string;
  switchDemoUser?: (userKey: string) => void;
}

const AuthContext = React.createContext<AuthContextType>({
  user: null,
  authUser: null,
  roles: [],
  read_only_roles: [],
  agencyContext: null,
  isLoading: true,
  login: async () => null,
  logout: async () => {},
  refreshContext: async () => {},
  hasRole: () => false,
  hasAnyRole: () => false,
  hasAllRoles: () => false,
  can: () => false,
  isReadOnly: () => false,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = React.useState<string | null>(null);
  const [authUser, setAuthUser] = React.useState<AuthUser | null>(null);
  const [agencyContext, setAgencyContext] = React.useState<AgencyContextResponse | null>(null);
  const [isLoading, setIsLoading] = React.useState<boolean>(true);
  const [demoUserKey, setDemoUserKey] = React.useState<string>("admin");
  const router = useRouter();
  const pathname = usePathname();

  const switchDemoUser = React.useCallback((key: string) => {
    const profile = DEMO_USERS[key] || DEMO_USERS.admin;
    setDemoUserKey(key);
    setUser(profile.email);
    setAuthUser({
      email: profile.email,
      full_name: profile.full_name,
      roles: profile.roles,
      is_internal_staff: !profile.roles.includes("Foreign Agency"),
      contractor: profile.roles.includes("Foreign Agency") ? "CON-001" : undefined,
    });
    if (profile.roles.includes("Foreign Agency")) {
      setAgencyContext({
        user: profile.email,
        full_name: profile.full_name,
        roles: profile.roles,
        is_internal_staff: false,
        contractor: {
          name: "CON-001",
          company_name: profile.full_name,
          country: profile.email.includes("kuwait") ? "Kuwait" : "Saudi Arabia",
        },
      });
    } else {
      setAgencyContext(null);
    }
  }, []);

  const loadUserContext = React.useCallback(async () => {
    try {
      const fullContext = await fetchCurrentUserContext();
      if (fullContext && fullContext.email && fullContext.email !== "Guest") {
        setUser(fullContext.email);
        setAuthUser(fullContext);
        if (fullContext.contractor) {
          setAgencyContext({
            user: fullContext.email,
            full_name: fullContext.full_name || fullContext.email,
            roles: fullContext.roles,
            is_internal_staff: fullContext.is_internal_staff ?? false,
            contractor: fullContext.contractor,
          });
        } else {
          setAgencyContext(null);
        }
      } else if (isDemoMode()) {
        switchDemoUser("admin");
      } else {
        setUser(null);
        setAuthUser(null);
        setAgencyContext(null);
      }
      return fullContext;
    } catch {
      if (isDemoMode()) {
        switchDemoUser("admin");
      } else {
        setUser(null);
        setAuthUser(null);
        setAgencyContext(null);
      }
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [switchDemoUser]);

  React.useEffect(() => {
    loadUserContext();
  }, [loadUserContext]);

  const isForeignAgencySession = (u: AuthUser | null | undefined): boolean => {
    if (!u) return false;
    return isPureForeignAgency(u) || (u.is_internal_staff === false && Boolean(u.contractor));
  };

  const login = async (email: string, pass: string) => {
    setIsLoading(true);
    try {
      // Clear any previous session's cached queries before authenticating a different account
      queryClient.clear();
      await loginUser(email, pass);
      // Retry fetching user context up to 3 times
      let userContext: AuthUser | null = null;
      for (let i = 0; i < 3; i++) {
        userContext = await fetchCurrentUserContext({ throwOnUnexpectedError: true });
        if (userContext) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!userContext) {
        throw new ApiV2Error(
          "Sign-in was acknowledged, but your session could not be verified. Please ensure cookies are enabled and try again.",
          401,
          "SessionError"
        );
      }
      setUser(userContext.email);
      setAuthUser(userContext);
      if (userContext.contractor) {
        setAgencyContext({
          user: userContext.email,
          full_name: userContext.full_name || userContext.email,
          roles: userContext.roles,
          is_internal_staff: userContext.is_internal_staff ?? false,
          contractor: userContext.contractor,
        });
      } else {
        setAgencyContext(null);
      }
      // Redirect based on authoritative role and portal context
      if (isForeignAgencySession(userContext)) {
        router.replace("/agent");
      } else {
        router.replace("/dashboard");
      }
      return userContext;
    } finally {
      setIsLoading(false);
    }
  };
  React.useEffect(() => {
    if (!isLoading) {
      if (!authUser && pathname !== "/login" && !pathname.startsWith("/login")) {
        router.push("/login");
      } else if (authUser && (pathname === "/login" || pathname?.startsWith("/login"))) {
        if (isForeignAgencySession(authUser)) {
          router.replace("/agent");
        } else {
          router.replace("/dashboard");
        }
      }
    }
  }, [isLoading, authUser, pathname, router]);

  // RBAC Route Guard: block access to pages the user's role doesn't permit
  React.useEffect(() => {
    if (isLoading || !authUser || !pathname) return;
    // Skip login, agent portal, and settings routes (always accessible)
    if (pathname === "/login" || pathname.startsWith("/login") || pathname.startsWith("/agent") || pathname === "/settings") return;

    // Find the matching route permission
    // Check exact match first, then prefix match for dynamic routes like /applicants/[id]
    let requiredAction: PermissionAction | undefined = ROUTE_PERMISSION_MAP[pathname];
    if (!requiredAction) {
      // Find the longest matching route prefix
      const matchedRoute = Object.keys(ROUTE_PERMISSION_MAP)
        .filter((route) => pathname.startsWith(route))
        .sort((a, b) => b.length - a.length)[0];
      if (matchedRoute) {
        requiredAction = ROUTE_PERMISSION_MAP[matchedRoute];
      }
    }

    // If a required action was found and the user doesn't have permission, redirect
    if (requiredAction && !can(authUser, requiredAction)) {
      toast.error("Access Denied", {
        description: "You do not have permission to access this section. Contact your administrator if you believe this is an error.",
        duration: 5000,
      });
      const fallback = isPureForeignAgency(authUser) ? "/agent" : "/dashboard";
      router.replace(fallback);
    }
  }, [isLoading, authUser, pathname, router]);



  const logout = async () => {
    setIsLoading(true);
    try {
      await logoutUser();
      setUser(null);
      setAuthUser(null);
      setAgencyContext(null);
      queryClient.clear();
      router.push("/login");
    } finally {
      setIsLoading(false);
    }
  };

  const refreshContext = async () => {
    await loadUserContext();
  };

  const userHasRole = React.useCallback((role: string) => hasRole(authUser, role), [authUser]);
  const userHasAnyRole = React.useCallback((r: string[]) => hasAnyRole(authUser, r), [authUser]);
  const userHasAllRoles = React.useCallback((r: string[]) => hasAllRoles(authUser, r), [authUser]);
  const userCan = React.useCallback((action: PermissionAction) => can(authUser, action), [authUser]);
  const userIsReadOnly = React.useCallback(
    (role?: string) => {
      if (!authUser) return false;
      const emailLower = (authUser.email || "").toLowerCase().trim();
      if (emailLower === "administrator") return false;
      const normRoles = (authUser.roles || []).map((r) => (typeof r === "string" ? r : "").toLowerCase().trim());
      // Admin, Administrator, System Manager hold universal administrative write capabilities
      if (normRoles.some((r) => r === "admin" || r === "system manager" || r === "administrator")) {
        return false;
      }

      const readOnlySet = new Set(
        (authUser.read_only_roles || []).map((r) => r.toLowerCase().trim())
      );
      (authUser.roles || []).forEach((r) => {
        const s = String(r).toLowerCase().trim();
        if (s.endsWith(" (view)")) {
          readOnlySet.add(s.replace(" (view)", "").trim());
        }
      });

      if (role) {
        const target = role.toLowerCase().trim().replace(" (view)", "");
        if (target === "admin" || target === "manager" || target === "system manager" || target === "administrator") {
          return false;
        }
        return readOnlySet.has(target);
      }

      // If no specific role was queried, return true ONLY if all assigned business roles are read-only
      const businessRoles = normRoles.filter(
        (r) => r !== "admin" && r !== "system manager" && r !== "administrator"
      );
      if (businessRoles.length === 0) return false;
      return businessRoles.every((r) => {
        const base = r.replace(" (view)", "").trim();
        return readOnlySet.has(base) || r.endsWith(" (view)");
      });
    },
    [authUser]
  );

  // Prevent protected pages from mounting and triggering unauthenticated API cascades during initialization
  if (isLoading && pathname !== "/login" && !pathname?.startsWith("/login")) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090d16]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
          <p className="text-xs text-slate-500 dark:text-zinc-400 font-medium">Initializing session...</p>
        </div>
      </div>
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        authUser,
        roles: authUser?.roles || EMPTY_ROLES,
        read_only_roles: authUser?.read_only_roles || EMPTY_ROLES,
        agencyContext,
        isLoading,
        login,
        logout,
        refreshContext,
        hasRole: userHasRole,
        hasAnyRole: userHasAnyRole,
        hasAllRoles: userHasAllRoles,
        can: userCan,
        isReadOnly: userIsReadOnly,
        demoUserKey,
        switchDemoUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

const EMPTY_ROLES: string[] = [];

export function useAuth() {

  return React.useContext(AuthContext);
}
