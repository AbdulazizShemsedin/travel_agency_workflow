"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  FileSpreadsheet,
  HeartPulse,
  Info,
  Loader2,
  Plane,
  PlusCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { isMonitorOnlyAdmin } from "@/lib/auth/permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  fetchOperationsDashboardSnapshotV2,
  type DashboardAvailability,
} from "@/lib/dashboard/operationsDashboard";
import {
  OperationsDashboardModals,
  type DashboardModalKind,
} from "@/components/dashboard/OperationsDashboardModals";

function CardStatusNotice(props: {
  availability: DashboardAvailability | "loading";
  errorMessage?: string;
  truncatedNote?: string;
  onRetry?: () => void;
}) {
  if (props.availability === "loading") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 px-3 py-2 text-xs text-slate-600 dark:text-zinc-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" />
        <span>Loading live backend records…</span>
      </div>
    );
  }

  if (props.availability === "error") {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
        <span className="flex items-center gap-1.5 min-w-0">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{props.errorMessage || "Failed to load data from backend."}</span>
        </span>
        {props.onRetry && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.onRetry}
            className="h-6 px-2 text-[11px] text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/50 shrink-0"
          >
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (props.availability === "unavailable") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
        <Info className="h-3.5 w-3.5 shrink-0" />
        <span>{props.errorMessage || "Required backend dataset is unavailable."}</span>
      </div>
    );
  }

  if (props.truncatedNote) {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
        <AlertTriangle className="h-3 w-3 shrink-0" />
        <span>{props.truncatedNote}</span>
      </div>
    );
  }

  return null;
}

function CountPill(props: {
  loading: boolean;
  availability: DashboardAvailability;
  count: number;
  tone?: "default" | "sky" | "amber" | "red" | "emerald" | "violet";
  emptyZeroLabel?: string;
}) {
  if (props.loading) {
    return (
      <span className="inline-flex h-6 min-w-10 items-center justify-center rounded-md bg-slate-100 dark:bg-zinc-800 px-2 text-xs text-slate-400">
        <Loader2 className="h-3 w-3 animate-spin" />
      </span>
    );
  }
  if (props.availability === "error") {
    return (
      <Badge variant="outline" className="border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-300 text-[11px] font-semibold">
        Error
      </Badge>
    );
  }
  if (props.availability === "unavailable") {
    return (
      <Badge variant="outline" className="border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-300 text-[11px] font-semibold">
        Unavailable
      </Badge>
    );
  }

  const toneClasses = {
    default: "bg-slate-100 text-slate-900 border-slate-200 dark:bg-zinc-800 dark:text-zinc-100 dark:border-zinc-700",
    sky: "bg-sky-50 text-sky-900 border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800",
    amber: "bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800",
    red: "bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800",
    emerald: "bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800",
    violet: "bg-violet-50 text-violet-900 border-violet-200 dark:bg-violet-950/50 dark:text-violet-200 dark:border-violet-800",
  }[props.tone || "default"];

  return (
    <span
      className={cn(
        "inline-flex min-w-10 items-center justify-center rounded-md border px-2.5 py-0.5 font-mono text-sm font-bold tabular-nums",
        toneClasses
      )}
    >
      {props.count === 0 && props.emptyZeroLabel ? props.emptyZeroLabel : props.count.toLocaleString()}
    </span>
  );
}

export default function DashboardPage() {
  const { authUser, can } = useAuth();
  const monitorOnlyAdmin = isMonitorOnlyAdmin(authUser);
  const canRegisterApplicant = !monitorOnlyAdmin && can("registerApplicant");
  const canReschedule = !monitorOnlyAdmin && (can("manageTicketing") || can("createTicket"));

  const [activeModal, setActiveModal] = React.useState<DashboardModalKind>(null);
  const [lmisCheckedHovered, setLmisCheckedHovered] = React.useState(false);
  const [lmisCheckedPinned, setLmisCheckedPinned] = React.useState(false);
  const isLmisCheckedExpanded = lmisCheckedHovered || lmisCheckedPinned;

  const {
    data: snapshot,
    isLoading,
    isFetching,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: ["operations_dashboard_snapshot"],
    queryFn: fetchOperationsDashboardSnapshotV2,
    staleTime: 30_000,
  });

  const departure = snapshot?.departure ?? {
    availability: queryError ? "error" : "unavailable",
    errorMessage: queryError instanceof Error ? queryError.message : undefined,
    soonToFly: [],
    todayFlights: [],
    missed: [],
  };

  const expiry = snapshot?.expiry ?? {
    availability: queryError ? "error" : "unavailable",
    errorMessage: queryError instanceof Error ? queryError.message : undefined,
    passport: [],
    medical: [],
  };

  const musaned = snapshot?.musaned ?? {
    availability: queryError ? "error" : "unavailable",
    errorMessage: queryError instanceof Error ? queryError.message : undefined,
    lastImported: {
      availability: queryError ? "error" : "unavailable",
      label: "Unavailable",
      dateStr: null,
      sourceNote: "",
    },
    recentlyImported: {
      availability: queryError ? "error" : "unavailable",
      rows: [],
      sourceNote: "",
    },
    notImported: {
      availability: "unavailable",
      rows: [],
      unavailableReason: "Waiting for applicant and CV timestamps.",
    },
    needsAttention: [],
  };

  const lmis = snapshot?.lmis ?? {
    availability: queryError ? "error" : "unavailable",
    errorMessage: queryError instanceof Error ? queryError.message : undefined,
    checkedTotal: 0,
    uncheckedTotal: 0,
    issued: [],
    pending: [],
    otherChecked: [],
    unchecked: [],
  };

  const passportExpiredCount = React.useMemo(
    () => expiry.passport.filter((row) => row.urgency === "expired").length,
    [expiry.passport]
  );
  const passportExpiringSoonCount = React.useMemo(
    () => expiry.passport.filter((row) => row.urgency === "expiring_soon").length,
    [expiry.passport]
  );
  const passportPendingCount = React.useMemo(
    () => expiry.passport.filter((row) => row.urgency === "pending").length,
    [expiry.passport]
  );

  const medicalExpiredCount = React.useMemo(
    () => expiry.medical.filter((row) => row.urgency === "expired").length,
    [expiry.medical]
  );
  const medicalExpiringSoonCount = React.useMemo(
    () => expiry.medical.filter((row) => row.urgency === "expiring_soon").length,
    [expiry.medical]
  );
  const medicalPendingCount = React.useMemo(
    () => expiry.medical.filter((row) => row.urgency === "pending").length,
    [expiry.medical]
  );

  return (
    <div className="w-full min-h-0 flex flex-col gap-4 pb-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-[#222227] pb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              Operations Dashboard
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Live departures, LMIS processing checks, Musaned intake, and Passport / Medical expiries
            </p>
          </div>
          {monitorOnlyAdmin && (
            <Badge
              variant="outline"
              className="border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200 gap-1 text-[11px] font-semibold"
            >
              <Eye className="h-3 w-3" />
              Monitor-Only Admin
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
            Refresh
          </Button>

          {canRegisterApplicant && (
            <Link href="/applicants/new">
              <Button
                size="sm"
                className="bg-emerald-900 hover:bg-emerald-950 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white font-medium text-xs shadow-xs h-8 px-3 rounded-lg"
              >
                <PlusCircle className="mr-1.5 h-3.5 w-3.5" />
                Add Applicant
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* 4 Dedicated Operational Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* 1. DEPARTURE CARD */}
        <Card className="border-slate-200/90 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-sky-50/60 dark:bg-sky-950/20 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300">
                <Plane className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                  Departure
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Upcoming 7-day flights and missed departures
                </p>
              </div>
            </div>
            <Link
              href="/applicants?tab=follow_up&stage=Ticketed"
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-800 dark:text-sky-300 hover:underline shrink-0"
            >
              See all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="p-4 flex flex-col gap-2.5">
            <CardStatusNotice
              availability={isLoading ? "loading" : departure.availability}
              errorMessage={departure.errorMessage}
              truncatedNote={departure.truncatedNote}
              onRetry={() => refetch()}
            />

            {/* Row: Soon to fly */}
            <button
              type="button"
              onClick={() => setActiveModal("soon_to_fly")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-sky-300 dark:hover:border-sky-700 hover:bg-sky-50/50 dark:hover:bg-sky-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-sky-900 dark:group-hover:text-sky-200">
                    Soon to fly
                  </span>
                  {departure.availability === "ready" && departure.todayFlights.length > 0 && (
                    <Badge className="bg-sky-600 hover:bg-sky-600 text-white text-[10px] font-semibold px-1.5 py-0">
                      Today: {departure.todayFlights.length}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Ticketed departures within the next 7 days
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={departure.availability}
                  count={departure.soonToFly.length}
                  tone={departure.soonToFly.length > 0 ? "sky" : "default"}
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-sky-600" />
              </div>
            </button>

            {/* Row: Missed */}
            <button
              type="button"
              onClick={() => setActiveModal("missed_departures")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-rose-300 dark:hover:border-rose-700 hover:bg-rose-50/40 dark:hover:bg-rose-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-rose-900 dark:group-hover:text-rose-200">
                    Missed
                  </span>
                  {departure.availability === "ready" && departure.missed.length > 0 && (
                    <Badge variant="outline" className="border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300 text-[10px] font-semibold">
                      Action needed
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Scheduled flight date passed without departed status
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={departure.availability}
                  count={departure.missed.length}
                  tone={departure.missed.length > 0 ? "red" : "default"}
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-rose-600" />
              </div>
            </button>
          </div>
        </Card>

        {/* 2. LMIS CARD */}
        <Card className="border-slate-200/90 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-emerald-50/60 dark:bg-emerald-950/20 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                  LMIS
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Processing stage verification and LMIS status breakdown
                </p>
              </div>
            </div>
            <Link
              href="/applicants?tab=follow_up&stage=Processing"
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:underline shrink-0"
            >
              See all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="p-4 flex flex-col gap-2.5">
            <CardStatusNotice
              availability={isLoading ? "loading" : lmis.availability}
              errorMessage={lmis.errorMessage}
              truncatedNote={lmis.truncatedNote}
              onRetry={() => refetch()}
            />

            {/* Row: Checked (expandable on hover AND click/tap) */}
            <div
              onMouseEnter={() => setLmisCheckedHovered(true)}
              onMouseLeave={() => setLmisCheckedHovered(false)}
              className="rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 overflow-hidden transition-colors"
            >
              <button
                type="button"
                aria-expanded={isLmisCheckedExpanded}
                onClick={() => setLmisCheckedPinned((prev) => !prev)}
                className="w-full text-left flex items-center justify-between gap-3 px-3.5 py-3 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      Checked
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                      (hover or click for Issued / Pending)
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                    Processing placements verified in LMIS
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <CountPill
                    loading={isLoading}
                    availability={lmis.availability}
                    count={lmis.checkedTotal}
                    tone={lmis.checkedTotal > 0 ? "emerald" : "default"}
                  />
                  {isLmisCheckedExpanded ? (
                    <ChevronDown className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  )}
                </div>
              </button>

              {isLmisCheckedExpanded && (
                <div className="border-t border-slate-200/70 dark:border-zinc-800 bg-white/80 dark:bg-[#141418] px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveModal("lmis_issued")}
                    className="flex items-center justify-between gap-2 rounded-md border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/30 px-3 py-2 text-left transition-colors"
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      Issued
                    </span>
                    <CountPill
                      loading={isLoading}
                      availability={lmis.availability}
                      count={lmis.issued.length}
                      tone="emerald"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveModal("lmis_pending")}
                    className="flex items-center justify-between gap-2 rounded-md border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 hover:bg-amber-100/70 dark:hover:bg-amber-900/30 px-3 py-2 text-left transition-colors"
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                      <Clock className="h-3.5 w-3.5 text-amber-600" />
                      Pending
                    </span>
                    <CountPill
                      loading={isLoading}
                      availability={lmis.availability}
                      count={lmis.pending.length}
                      tone="amber"
                    />
                  </button>

                  {lmis.otherChecked.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveModal("lmis_other")}
                      className="sm:col-span-2 flex items-center justify-between gap-2 rounded-md border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/60 dark:bg-rose-950/20 hover:bg-rose-100/70 px-3 py-2 text-left transition-colors"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                        Needs attention (Rejected / Other status)
                      </span>
                      <CountPill
                        loading={isLoading}
                        availability={lmis.availability}
                        count={lmis.otherChecked.length}
                        tone="red"
                      />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Row: Unchecked */}
            <button
              type="button"
              onClick={() => setActiveModal("lmis_unchecked")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-amber-300 dark:hover:border-amber-700 hover:bg-amber-50/40 dark:hover:bg-amber-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-amber-900 dark:group-hover:text-amber-200">
                  Unchecked
                </span>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Processing placements not yet checked in LMIS
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={lmis.availability}
                  count={lmis.uncheckedTotal}
                  tone={lmis.uncheckedTotal > 0 ? "amber" : "default"}
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-amber-600" />
              </div>
            </button>
          </div>
        </Card>

        {/* 3. MUSANED CARD */}
        <Card className="border-slate-200/90 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-violet-50/60 dark:bg-violet-950/20 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-900/60 dark:text-violet-300">
                <FileSpreadsheet className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                  Musaned
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Latest import, 30-day selected placements, and overdue CV cases
                </p>
              </div>
            </div>
            <Link
              href="/applicants?tab=follow_up&musaned=pending_lmis"
              className="inline-flex items-center gap-1 text-xs font-semibold text-violet-800 dark:text-violet-300 hover:underline shrink-0"
            >
              See all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="p-4 flex flex-col gap-2.5">
            <CardStatusNotice
              availability={isLoading ? "loading" : musaned.availability}
              errorMessage={musaned.errorMessage}
              onRetry={() => refetch()}
            />

            {/* Row: Last imported */}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Last imported
                </span>
                <p className="text-xs text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                  {musaned.lastImported.sourceNote || "Most recent Musaned placement import date"}
                </p>
              </div>
              <div className="shrink-0">
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                ) : musaned.lastImported.availability === "ready" ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 px-2.5 py-1 font-mono text-xs font-bold text-violet-900 dark:text-violet-200">
                    <CalendarClock className="h-3.5 w-3.5" />
                    {musaned.lastImported.label}
                  </span>
                ) : (
                  <Badge variant="outline" className="text-[11px] font-semibold">
                    {musaned.lastImported.label}
                  </Badge>
                )}
              </div>
            </div>

            {/* Row: Recently imported (30d) */}
            <button
              type="button"
              onClick={() => setActiveModal("musaned_recent")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-violet-300 dark:hover:border-violet-700 hover:bg-violet-50/50 dark:hover:bg-violet-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-violet-900 dark:group-hover:text-violet-200">
                  Recently imported
                </span>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Applicants imported via Musaned within the last 30 days
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={musaned.recentlyImported.availability}
                  count={musaned.recentlyImported.rows.length}
                  tone={musaned.recentlyImported.rows.length > 0 ? "violet" : "default"}
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-violet-600" />
              </div>
            </button>

            {/* Row: Not imported (>=30d since CV generated) */}
            <button
              type="button"
              onClick={() => setActiveModal("musaned_not_imported")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-amber-300 dark:hover:border-amber-700 hover:bg-amber-50/40 dark:hover:bg-amber-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-amber-900 dark:group-hover:text-amber-200">
                  Not imported (30+ days since CV generated)
                </span>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                  {musaned.notImported.availability === "unavailable"
                    ? musaned.notImported.unavailableReason || "Authoritative CV generation timestamp unavailable in current API."
                    : "CV generated 30+ days ago with no Musaned placement import"}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={musaned.notImported.availability}
                  count={musaned.notImported.rows.length}
                  tone={musaned.notImported.rows.length > 0 ? "amber" : "default"}
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-amber-600" />
              </div>
            </button>

            {/* Optional Needs attention */}
            {musaned.needsAttention.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveModal("musaned_attention")}
                className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-rose-200/90 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 hover:bg-rose-100/60 px-3.5 py-2.5 transition-colors group"
              >
                <span className="flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                  Needs attention
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <CountPill
                    loading={isLoading}
                    availability="ready"
                    count={musaned.needsAttention.length}
                    tone="red"
                  />
                  <ChevronRight className="h-4 w-4 text-rose-500" />
                </div>
              </button>
            )}
          </div>
        </Card>

        {/* 4. EXPIRY CARD (STRICTLY PASSPORT & MEDICAL ONLY — ZERO VISA EXPIRY) */}
        <Card className="border-slate-200/90 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-rose-50/60 dark:bg-rose-950/20 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                  Expiry
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Passport and Medical expiry tracking only
                </p>
              </div>
            </div>
            <Link
              href="/notifications?tab=attention&expiry=all"
              className="inline-flex items-center gap-1 text-xs font-semibold text-rose-800 dark:text-rose-300 hover:underline shrink-0"
            >
              See all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="p-4 flex flex-col gap-2.5">
            <CardStatusNotice
              availability={isLoading ? "loading" : expiry.availability}
              errorMessage={expiry.errorMessage}
              truncatedNote={expiry.truncatedNote}
              onRetry={() => refetch()}
            />

            {/* Row: Passport Expiry */}
            <button
              type="button"
              onClick={() => setActiveModal("passport_expiry")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-rose-300 dark:hover:border-rose-700 hover:bg-rose-50/40 dark:hover:bg-rose-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    Passport
                  </span>
                  {expiry.availability === "ready" && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {passportExpiredCount > 0 && (
                        <Badge className="bg-rose-600 hover:bg-rose-600 text-white text-[10px] font-semibold px-1.5 py-0">
                          Expired: {passportExpiredCount}
                        </Badge>
                      )}
                      {passportExpiringSoonCount > 0 && (
                        <Badge className="bg-amber-500 hover:bg-amber-500 text-white text-[10px] font-semibold px-1.5 py-0">
                          ≤7d: {passportExpiringSoonCount}
                        </Badge>
                      )}
                      {passportPendingCount > 0 && (
                        <Badge variant="outline" className="text-[10px] text-slate-600 dark:text-zinc-400 px-1.5 py-0">
                          Missing/Unknown: {passportPendingCount}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Expired, within 7 days, or missing passport expiry date
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={expiry.availability}
                  count={expiry.passport.length}
                  tone={
                    passportExpiredCount > 0
                      ? "red"
                      : passportExpiringSoonCount > 0
                        ? "amber"
                        : "default"
                  }
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-rose-600" />
              </div>
            </button>

            {/* Row: Medical Expiry */}
            <button
              type="button"
              onClick={() => setActiveModal("medical_expiry")}
              className="w-full text-left flex items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-rose-300 dark:hover:border-rose-700 hover:bg-rose-50/40 dark:hover:bg-rose-950/20 px-3.5 py-3 transition-colors group"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    <HeartPulse className="h-3.5 w-3.5 text-rose-600" />
                    Medical
                  </span>
                  {expiry.availability === "ready" && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {medicalExpiredCount > 0 && (
                        <Badge className="bg-rose-600 hover:bg-rose-600 text-white text-[10px] font-semibold px-1.5 py-0">
                          Expired: {medicalExpiredCount}
                        </Badge>
                      )}
                      {medicalExpiringSoonCount > 0 && (
                        <Badge className="bg-amber-500 hover:bg-amber-500 text-white text-[10px] font-semibold px-1.5 py-0">
                          ≤7d: {medicalExpiringSoonCount}
                        </Badge>
                      )}
                      {medicalPendingCount > 0 && (
                        <Badge variant="outline" className="text-[10px] text-slate-600 dark:text-zinc-400 px-1.5 py-0">
                          Pending/Unknown: {medicalPendingCount}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Expired, within 7 days, or missing medical expiry date
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={expiry.availability}
                  count={expiry.medical.length}
                  tone={
                    medicalExpiredCount > 0
                      ? "red"
                      : medicalExpiringSoonCount > 0
                        ? "amber"
                        : "default"
                  }
                />
                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-rose-600" />
              </div>
            </button>
          </div>
        </Card>
      </div>

      {/* All Dashboard Detail Modals & Reschedule Modal */}
      <OperationsDashboardModals
        activeModal={activeModal}
        onClose={() => setActiveModal(null)}
        departure={departure}
        passportExpiry={expiry.passport}
        medicalExpiry={expiry.medical}
        musaned={musaned}
        lmis={lmis}
        canReschedule={canReschedule}
        authUser={authUser}
        onRescheduleSuccess={() => {
          void refetch();
        }}
      />
    </div>
  );
}
