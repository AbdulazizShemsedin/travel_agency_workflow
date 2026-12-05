"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  Building2,
  CreditCard,
  FileCheck2,
  Plane,
  Plus,
  ShieldCheck,
  ShieldAlert,
  FileSpreadsheet,
  ClipboardList,
  ArrowLeft,
  HeartPulse,
  Inbox,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { OperationalStreamType } from "@/types/workspace";
import { fetchOperationalWorkspaceDataV2 } from "@/lib/api/v2/operational";
import { listEmployeeRosterV2 } from "@/lib/api/v2/employees";
import { listSelectionRequestsV2 } from "@/lib/api/v2/placements";
import { FollowUpWorkspace } from "./workspaces/FollowUpWorkspace";
import { CVWorkspace } from "./workspaces/CVWorkspace";
import { MedicalWorkspace } from "./workspaces/MedicalWorkspace";
import { LMISWorkspace } from "./workspaces/LMISWorkspace";
import { InjazWorkspace } from "./workspaces/InjazWorkspace";
import { EmbassyWorkspace } from "./workspaces/EmbassyWorkspace";
import { DepartureWorkspace } from "./workspaces/DepartureWorkspace";
import { CountryBanRequestsWorkspace } from "./workspaces/CountryBanRequestsWorkspace";
import { SelectionRequestsWorkspace } from "./workspaces/SelectionRequestsWorkspace";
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
    { id: "selection_requests", label: "Selection Requests", icon: Inbox, desc: "Pending Agency Selections & Unavailable Pool" },
    { id: "cv", label: "CV", icon: FileSpreadsheet, desc: "Candidate Profiles & Bio" },
    { id: "medical", label: "Medical Clearance", icon: HeartPulse, desc: "FIT / UNFIT Determinations" },
    { id: "lms", label: "LMIS Clearance", icon: FileCheck2, desc: "Ministry & COC" },
    { id: "injaz", label: "Te'shir / Injaz", icon: CreditCard, desc: "Saudi MOFA & Biometrics" },
    { id: "embassy", label: "Embassy & Stamping", icon: Building2, desc: "Embassy, Wakala & Stamping" },
    { id: "departure", label: "Ticket & Departure", icon: Plane, desc: "Flight & Departure" },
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

    // 0. Selection Requests: accessible to registrars, managers, and admins
    if (hasRoleKeyword(["registrar", "manager", "admin", "system manager"])) {
      allowed.push("selection_requests");
    }

    // 0.1 CV Candidate Table: strictly restricted to user with "cv" role or Admin
    if (hasRoleKeyword(["cv"])) {
      allowed.push("cv");
      if (prefTab === "directory") prefTab = "cv";
    }

    // 0.5 Medical Clearance Table: strictly restricted to user with "medical" role or Admin
    if (hasRoleKeyword(["medical", "doctor"])) {
      allowed.push("medical");
      if (prefTab === "directory") prefTab = "medical";
    }

    // 1. LMIS Clearance table: strictly restricted to LMIS roles (Saudi LMIS, Kuwait LMIS) or Admin
    if (hasRoleKeyword(["lms", "lmis"])) {
      allowed.push("lms");
      prefTab = "lms";
    }

    // 2. Te'shir / Injaz table: strictly restricted to Te'shir roles (Saudi Taeshir, Kuwait Telesign) or Admin
    if (hasRoleKeyword(["taeshir", "teshir", "te'shir", "injaz", "telesign"])) {
      allowed.push("injaz");
      if (prefTab === "directory") prefTab = "injaz";
    }

    // 3. Embassy & Stamping table: strictly restricted to Embassy roles (Saudi Embassy, Kuwait Embassy) or Admin
    if (hasRoleKeyword(["embassy"])) {
      allowed.push("embassy");
      if (prefTab === "directory") prefTab = "embassy";
    }

    // 4. Ticket & Departure table: strictly restricted to Ticket role (Ticketer) or Admin
    if (hasRoleKeyword(["ticket", "ticketer"])) {
      allowed.push("departure");
      if (prefTab === "directory") prefTab = "departure";
    }

    // 5. Country Ban Requests: accessible to registrars, complaint managers, and admins
    if (hasRoleKeyword(["registrar", "complaint", "manager", "admin", "system manager"])) {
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
  const tabParam = searchParams?.get("tab");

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

  // Fetch pending selection requests count for badge
  const canAccessSelectionRequests = availableTabs.some((t) => t.id === "selection_requests");
  const { data: rawSelectionRequests = [] } = useQuery({
    queryKey: ["v2_selection_requests_count"],
    queryFn: listSelectionRequestsV2,
    enabled: canAccessSelectionRequests,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const selectionRequests = React.useMemo(() => {
    if (Array.isArray(rawSelectionRequests)) return rawSelectionRequests;
    if (rawSelectionRequests && typeof rawSelectionRequests === "object") {
      if (Array.isArray((rawSelectionRequests as any).data)) return (rawSelectionRequests as any).data;
      if (Array.isArray((rawSelectionRequests as any).message)) return (rawSelectionRequests as any).message;
      if (Array.isArray((rawSelectionRequests as any).rows)) return (rawSelectionRequests as any).rows;
      if (Array.isArray((rawSelectionRequests as any).requests)) return (rawSelectionRequests as any).requests;
    }
    return [];
  }, [rawSelectionRequests]);

  // Fetch live workspace data for active operational stream
  const isOperationalTab = activeTab === "follow_up" || activeTab === "cv" || activeTab === "lms" || activeTab === "injaz" || activeTab === "embassy" || activeTab === "departure";
  const isTabAllowed = availableTabs.some((t) => t.id === activeTab);
  const streamType = (isOperationalTab ? activeTab : "lms") as OperationalStreamType;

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
    if (activeTab === "lms") {
      return {
        title: "LMIS Clearance",
        subtitle: "Labor clearance and COC documents.",
      };
    }
    if (activeTab === "injaz") {
      return {
        title: "Te'shir & Injaz",
        subtitle: "MOFA applications and biometric appointments.",
      };
    }
    if (activeTab === "embassy") {
      return {
        title: "Embassy & Stamping",
        subtitle: "Embassy submissions and visa stamping.",
      };
    }
    if (activeTab === "departure") {
      return {
        title: "Tickets & Departure",
        subtitle: "Flight bookings and departures.",
      };
    }
    if (activeTab === "ban_requests") {
      return {
        title: "Country Ban Requests",
        subtitle: "Review and approve country ban exception requests.",
      };
    }
    if (activeTab === "selection_requests") {
      return {
        title: "Selection Requests",
        subtitle: "Review agency candidate selection requests and manage unavailable pool.",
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
                {tab.id === "selection_requests" && selectionRequests.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white animate-pulse">
                    {selectionRequests.length}
                  </span>
                )}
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

        {activeTab === "selection_requests" && isTabAllowed && (
          <div className="w-full h-full min-h-0 flex flex-col">
            <SelectionRequestsWorkspace onRefreshParent={refetch} />
          </div>
        )}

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

        {activeTab === "lms" && isTabAllowed && (
          <div data-tour="lmis-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <LMISWorkspace
              data={workspaceData}
              isLoading={isLoading || isRefetching}
              onRefresh={refetch}
              employees={employees}
              corridorFilter={corridorFilter}
              onCorridorChange={setCorridorFilter}
            />
          </div>
        )}

        {activeTab === "injaz" && isTabAllowed && (
          <div data-tour="injaz-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <InjazWorkspace
              data={workspaceData}
              isLoading={isLoading || isRefetching}
              onRefresh={refetch}
              employees={employees}
              corridorFilter={corridorFilter}
              onCorridorChange={setCorridorFilter}
            />
          </div>
        )}

        {activeTab === "embassy" && isTabAllowed && (
          <div data-tour="embassy-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <EmbassyWorkspace
              data={workspaceData}
              isLoading={isLoading || isRefetching}
              onRefresh={refetch}
              employees={employees}
              corridorFilter={corridorFilter}
              onCorridorChange={setCorridorFilter}
            />
          </div>
        )}

        {activeTab === "departure" && isTabAllowed && (
          <div data-tour="departure-workspace-table" className="w-full h-full min-h-0 flex flex-col">
            <DepartureWorkspace
              data={workspaceData}
              isLoading={isLoading || isRefetching}
              onRefresh={refetch}
              employees={employees}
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
