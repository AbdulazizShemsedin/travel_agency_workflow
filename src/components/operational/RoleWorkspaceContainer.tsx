"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  Plus,
  ShieldCheck,
  ShieldAlert,
  FileSpreadsheet,
  ClipboardList,
  ArrowLeft,
  HeartPulse,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { OperationalStreamType } from "@/types/workspace";
import { fetchOperationalWorkspaceDataV2 } from "@/lib/api/v2/operational";
import { listEmployeeRosterV2 } from "@/lib/api/v2/employees";
import { FollowUpWorkspace } from "./workspaces/FollowUpWorkspace";
import { LmisChecksWorkspace } from "./workspaces/LmisChecksWorkspace";
import { CVWorkspace } from "./workspaces/CVWorkspace";
import { MedicalWorkspace } from "./workspaces/MedicalWorkspace";
import { CountryBanRequestsWorkspace } from "./workspaces/CountryBanRequestsWorkspace";
import { ApplicantTable } from "@/components/applicant/ApplicantTable";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/providers/AuthProvider";
import { cn } from "@/lib/utils";

export function RoleWorkspaceContainer() {
  const { authUser, roles, can } = useAuth();

  // Determine if user has administrator or manager privileges
  const isAdmin = React.useMemo<boolean>(() => {
    const emailOrName = (authUser?.email || authUser?.full_name || "").toLowerCase().trim();
    if (emailOrName === "administrator") return true;
    // Use the authoritative permission check (covers System Manager, Administrator, Admin, Manager, Agency Admin)
    if (can("manageUsers")) return true;
    if (!Array.isArray(roles)) return false;
    return roles.some((r) => {
      const norm = String(r).trim().toLowerCase();
      return (
        norm === "system manager" ||
        norm === "administrator" ||
        norm === "manager" ||
        norm === "agency admin" ||
        norm === "admin" ||
        norm === "agency admin"
      );
    });
  }, [authUser, roles, can]);


  const canRegister = can("registerApplicant");

  const allTabsConfig = [
    { id: "directory", label: "Applicant List", icon: Users, desc: "All Candidates" },
    { id: "follow_up", label: "Follow-up", icon: ClipboardList, desc: "Milestones & Progress" },
    { id: "lmis_checks", label: "LMIS Checks", icon: ShieldCheck, desc: "Checked / Unchecked Audit" },
    { id: "cv", label: "CV", icon: FileSpreadsheet, desc: "Candidate Profiles & Bio" },
    { id: "medical", label: "Medical Clearance", icon: HeartPulse, desc: "FIT / UNFIT Determinations" },
    { id: "ban_requests", label: "Ban Requests", icon: ShieldAlert, desc: "Exception Approval Queue" },
  ];

  // Determine available tabs and default workspace for current user
  const { availableTabs, defaultTab, defaultCorridor } = React.useMemo(() => {
    if (isAdmin) {
      return {
        availableTabs: allTabsConfig,
        defaultTab: "directory",
        defaultCorridor: "All",
      };
    }

    const r = (roles || []).map((x) => String(x).toLowerCase().trim());
    const hasRoleKeyword = (keywords: string[]) =>
      r.some((roleName) => keywords.some((k) => roleName.includes(k)));

    let prefCorridor = "All";
    if (hasRoleKeyword(["saudi"])) prefCorridor = "Saudi Arabia";
    if (hasRoleKeyword(["kuwait"])) prefCorridor = "Kuwait";

    const allowed: string[] = ["directory", "follow_up"]; // All internal staff can access the Applicant List directory & Follow-up
    let prefTab = "directory";

    const isNotViewRole = (roleName: string) =>
      r.some((rn) => rn.includes(roleName) && !rn.endsWith("(view)")) &&
      !(authUser?.read_only_roles || []).some((ro) => String(ro).toLowerCase().includes(roleName));
    void isNotViewRole;

    // 0.1 CV Candidate Table: restricted to CV, Registrar, Manager, Admin roles
    if (can("generateCv") || hasRoleKeyword(["cv"])) {
      allowed.push("cv");
      if (prefTab === "directory") prefTab = "cv";
    }

    // 0.5 Medical Clearance Table: strictly restricted to medical / manager / admin roles
    if (hasRoleKeyword(["medical", "doctor"])) {
      allowed.push("medical");
      if (prefTab === "directory") prefTab = "medical";
    }

    // 1. LMIS, Te'shir, Embassy and Ticketing roles do their work in Follow-up (+ LMIS Checks for LMIS/Manager/Clearance roles)
    if (can("editLms") || can("manageClearances") || hasRoleKeyword(["lms", "lmis", "clearance", "manager"])) {
      allowed.push("lmis_checks");
    }
    if (hasRoleKeyword(["lms", "lmis"])) {
      prefTab = "follow_up";
    }
    if (
      prefTab === "directory" &&
      hasRoleKeyword(["taeshir", "teshir", "te'shir", "injaz", "telesign", "embassy", "ticket"])
    ) {
      prefTab = "follow_up";
    }

    // 5. Country Ban Requests: accessible to registrars, complaint managers, managers, and admins (not view-only)
    if (isNotViewRole("registrar") || isNotViewRole("complaint") || isNotViewRole("manager")) {
      allowed.push("ban_requests");
    }

    const filteredTabs = allTabsConfig.filter((tab) => allowed.includes(tab.id));
    return {
      availableTabs: filteredTabs,
      defaultTab: prefTab,
      defaultCorridor: prefCorridor,
    };
  }, [isAdmin, roles]);

  const rolesKey = React.useMemo(() => (roles || []).join(","), [roles]);
  const router = useRouter();
  const searchParams = useSearchParams();
  const filterParam = searchParams?.get("status") || searchParams?.get("stage") || searchParams?.get("filter");
  const rawTabParam = searchParams?.get("tab");
  // Old links and saved notifications still name the removed clearance tabs
  const tabParam = ["lmis", "lms", "injaz", "embassy", "departure"].includes(rawTabParam || "")
    ? "follow_up"
    : rawTabParam;

  const [activeTab, setActiveTab] = React.useState<string>(() => {
    if (tabParam && availableTabs.some((t) => t.id === tabParam)) return tabParam;
    if (filterParam) return "directory";
    return defaultTab;
  });
  const [corridorFilter, setCorridorFilter] = React.useState<string>(defaultCorridor);

  // Dynamically accumulate destination corridors discovered from server data
  const [discoveredCorridors, setDiscoveredCorridors] = React.useState<string[]>([
    "All",
    "Saudi Arabia",
    "Kuwait",
  ]);

  // T17: Effect 1 — Follow address changes (?tab= / ?status=) only when query parameters actually change
  React.useEffect(() => {
    if (tabParam && availableTabs.some((t) => t.id === tabParam)) {
      setActiveTab(tabParam);
    } else if (filterParam) {
      setActiveTab("directory");
    }
  }, [tabParam, filterParam, availableTabs]);

  // T17: Effect 2 — Keep user on an authorized tab if current activeTab becomes unavailable
  React.useEffect(() => {
    if (!availableTabs.some((t) => t.id === activeTab)) {
      setActiveTab(defaultTab);
    }
  }, [availableTabs, defaultTab, activeTab]);

  // T17: Tab click pushes clean ?tab=<id> into URL, dropping any ?status= or old filters
  const handleTabClick = (tabId: string) => {
    setActiveTab(tabId);
    router.replace(`?tab=${encodeURIComponent(tabId)}`, { scroll: false });
  };

  // Fetch employees list for drawers
  const { data: employees = [] } = useQuery({
    queryKey: ["employees_v2"],
    queryFn: listEmployeeRosterV2,
  });

  // Fetch live workspace data for active operational stream
  const isOperationalTab = activeTab === "follow_up" || activeTab === "cv";
  const isTabAllowed = availableTabs.some((t) => t.id === activeTab);
  const streamType = (isOperationalTab ? activeTab : "follow_up") as OperationalStreamType;

  const {
    data: workspaceData = [],
    isLoading,
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: ["operational_workspace_v2", streamType, corridorFilter],
    queryFn: () => fetchOperationalWorkspaceDataV2(streamType, corridorFilter),
    enabled: isOperationalTab && isTabAllowed,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30000,
  });

  React.useEffect(() => {
    if (Array.isArray(workspaceData) && workspaceData.length > 0) {
      setDiscoveredCorridors((prev) => {
        const set = new Set(prev);
        for (const row of workspaceData) {
          const c = String(
            (row as any)?.destinationCountry ||
            (row as any)?.country ||
            (row as any)?.destination_country ||
            (row as any)?.applicant?.destination_country ||
            (row as any)?.plc?.destination_country ||
            ""
          ).trim();
          if (c && c !== "—" && c !== "All") {
            set.add(c);
          }
        }
        return Array.from(set);
      });
    }
  }, [workspaceData]);

  // Workspace Titles & Descriptions for header
  const getHeaderInfo = () => {
    if (activeTab === "follow_up") {
      return {
        title: "Follow-up Tracking",
        subtitle: "Candidate lifecycle progress, clearances, and departure milestones.",
      };
    }
    if (activeTab === "cv") {
      return {
        title: "Candidate CV Database",
        subtitle: "Master candidate profiles, biological details, medical verification, and remarks.",
      };
    }
    if (activeTab === "ban_requests") {
      return {
        title: "Country Ban Requests",
        subtitle: "Review and approve country ban exception requests.",
      };
    }
    return {
      title: "Applicants",
      subtitle: "Applicant directory and lifecycle management.",
    };
  };

  const headerInfo = getHeaderInfo();

  return (
    <div className="w-full h-full min-h-0 flex flex-col justify-between gap-2.5">
      {/* ------------------------------------------------------------- */}
      {/* Top Header Bar                                                */}
      {/* ------------------------------------------------------------- */}
      <div className="shrink-0">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 hover:text-emerald-800 dark:hover:text-emerald-400 transition mb-1"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
        </Link>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {headerInfo.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              {headerInfo.subtitle}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {canRegister && (
              <Link href="/applicants/new">
                <Button className="bg-emerald-900 hover:bg-emerald-950 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white shadow-xs font-semibold text-xs h-8.5 px-3">
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  New Applicant
                </Button>
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* Operational Workspace Navigation Tabs                         */}
      {/* ------------------------------------------------------------- */}
      {availableTabs.length > 1 && (
        <div data-tour="applicants-workspace-tabs" className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200 dark:border-[#272730] scrollbar-thin shrink-0">
          {availableTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                data-tour={`applicants-tab-${tab.id}`}
                onClick={() => handleTabClick(tab.id)}
                className={cn(
                  "flex items-center gap-1.5 px-2.5 py-1.5 lg:px-2 lg:py-1 text-xs lg:text-[11px] xl:px-3 xl:text-xs font-semibold rounded-t-lg transition-all border-b-2 whitespace-nowrap",
                  isActive
                    ? "border-emerald-700 dark:border-emerald-500 text-emerald-950 dark:text-emerald-400 bg-emerald-50/50 dark:bg-[#13241d]/50"
                    : "border-transparent text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/50 dark:hover:bg-[#181820]"
                )}
              >
                <Icon className={cn("h-3.5 w-3.5 shrink-0", isActive ? "text-emerald-700 dark:text-emerald-400" : "text-slate-400")} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* Active Operational Workspace Rendering                        */}
      {/* ------------------------------------------------------------- */}
      <div className="flex-1 min-h-0 flex flex-col">
        {activeTab === "directory" && isTabAllowed && <ApplicantTable />}

        {activeTab === "follow_up" && isTabAllowed && (
          <div data-tour="followup-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <FollowUpWorkspace
              data={workspaceData}
              isLoading={isLoading || isRefetching}
              onRefresh={refetch}
              corridorFilter={corridorFilter}
              onCorridorChange={setCorridorFilter}
              employees={employees}
              availableCorridors={discoveredCorridors}
            />
          </div>
        )}

        {activeTab === "lmis_checks" && isTabAllowed && (
          <div className="w-full h-full min-h-0 flex flex-col">
            <LmisChecksWorkspace corridorFilter={corridorFilter} />
          </div>
        )}

        {activeTab === "cv" && isTabAllowed && (
          <div className="w-full h-full min-h-0 flex flex-col">
            <CVWorkspace
              data={workspaceData}
              isLoading={isLoading || isRefetching}
              onRefresh={refetch}
              corridorFilter={corridorFilter}
              onCorridorChange={setCorridorFilter}
              availableCorridors={discoveredCorridors}
            />
          </div>
        )}

        {activeTab === "medical" && isTabAllowed && (
          <div data-tour="medical-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <MedicalWorkspace
              corridorFilter={corridorFilter}
              onCorridorChange={setCorridorFilter}
            />
          </div>
        )}

        {activeTab === "ban_requests" && isTabAllowed && (
          <div data-tour="ban-requests-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <CountryBanRequestsWorkspace onRefresh={refetch} />
          </div>
        )}

        {!isTabAllowed && (
          <div className="p-8 rounded-2xl border border-amber-200 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-300 space-y-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-amber-600" />
              <h3 className="text-sm font-bold">Access Restricted</h3>
            </div>
            <p className="leading-relaxed">
              You do not have permission to view this operational clearance table. Please switch to an authorized workspace or contact an Administrator.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
