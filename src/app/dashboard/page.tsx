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
  ChevronRight,
  Clock,
  FileSpreadsheet,
  Info,
  Loader2,
  Plane,
  PlusCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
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

const ROW_INTERACTION_CLASSES =
  "w-full h-full text-left flex items-center justify-between gap-3 px-5 py-4 cursor-pointer select-none transition-colors duration-150 ease-[cubic-bezier(0.2,0.8,0.2,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-400 dark:focus-visible:ring-zinc-600 active:bg-slate-100/80 dark:active:bg-zinc-800/70";

const CARD_SURFACE_CLASSES =
  "dashboard-motion-card min-h-[330px] sm:min-h-[345px] h-full border-slate-200/90 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs rounded-xl overflow-hidden flex flex-col transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)] hover:-translate-y-1 hover:shadow-md hover:border-slate-300 dark:hover:border-zinc-700";

function CardStatusNotice(props: {
  availability: DashboardAvailability | "loading";
  errorMessage?: string;
  truncatedNote?: string;
  onRetry?: () => void;
}) {
  if (props.availability === "loading") {
    return (
      <div className="flex items-center gap-2 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/40 px-5 py-2 text-[13px] text-slate-600 dark:text-zinc-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" />
        <span>Loading latest records...</span>
      </div>
    );
  }

  if (props.availability === "error") {
    return (
      <div className="flex items-center justify-between gap-2 border-b border-rose-200/80 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 px-5 py-2 text-[13px] text-rose-800 dark:text-rose-200">
        <span className="flex items-center gap-1.5 min-w-0">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{props.errorMessage || "Could not load records right now."}</span>
        </span>
        {props.onRetry && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.onRetry}
            className="h-6 px-2 text-xs text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/50 shrink-0"
          >
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (props.availability === "unavailable") {
    return (
      <div className="flex items-center gap-2 border-b border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/40 px-5 py-2 text-[13px] text-slate-600 dark:text-zinc-300">
        <Info className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span>{props.errorMessage || "This information is currently unavailable."}</span>
      </div>
    );
  }

  if (props.truncatedNote) {
    return (
      <div className="flex items-center gap-1.5 border-b border-amber-200/70 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 px-5 py-1.5 text-xs text-amber-800 dark:text-amber-300">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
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
  tone?: "default" | "sky" | "amber" | "red" | "emerald" | "teal";
  unavailableReason?: string;
}) {
  if (props.loading) {
    return (
      <span className="inline-flex h-7 min-w-11 items-center justify-center rounded-md bg-slate-100 dark:bg-zinc-800 px-2.5 text-[13px] text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      </span>
    );
  }
  if (props.availability === "error") {
    return (
      <Badge variant="outline" className="border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-300 text-xs font-semibold">
        Error
      </Badge>
    );
  }
  if (props.availability === "unavailable") {
    return (
      <Badge
        variant="outline"
        title={props.unavailableReason || "Data currently unavailable"}
        className="border-slate-300 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 text-xs font-semibold gap-1 px-2.5 py-0.5"
      >
        <Info className="h-3.5 w-3.5 text-slate-500" />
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
    teal: "bg-teal-50 text-teal-900 border-teal-200 dark:bg-teal-950/50 dark:text-teal-200 dark:border-teal-800",
  }[props.tone || "default"];

  return (
    <span
      className={cn(
        "inline-flex min-w-11 items-center justify-center rounded-md border px-2.5 py-0.5 font-mono text-[15px] font-bold tabular-nums transition-colors duration-150",
        toneClasses
      )}
    >
      {props.count.toLocaleString()}
    </span>
  );
}

export default function DashboardPage() {
  const { authUser, can } = useAuth();
  const canRegisterApplicant = can("registerApplicant");
  const canReschedule = can("manageTicketing") || can("createTicket");

  const [activeModal, setActiveModal] = React.useState<DashboardModalKind>(null);

  // Coordinated horizontal Checked -> Issued | Pending state
  const [lmisCheckedHovered, setLmisCheckedHovered] = React.useState(false);
  const [lmisCheckedPinned, setLmisCheckedPinned] = React.useState(false);
  const lmisHoverCloseTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lmisCheckedBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const isLmisCheckedExpanded = lmisCheckedHovered || lmisCheckedPinned;

  const openLmisCheckedHover = React.useCallback(() => {
    if (lmisHoverCloseTimerRef.current) {
      clearTimeout(lmisHoverCloseTimerRef.current);
      lmisHoverCloseTimerRef.current = null;
    }
    setLmisCheckedHovered(true);
  }, []);

  const scheduleCloseLmisCheckedHover = React.useCallback(() => {
    if (lmisHoverCloseTimerRef.current) {
      clearTimeout(lmisHoverCloseTimerRef.current);
    }
    lmisHoverCloseTimerRef.current = setTimeout(() => {
      setLmisCheckedHovered(false);
      lmisHoverCloseTimerRef.current = null;
    }, 140);
  }, []);

  React.useEffect(() => {
    return () => {
      if (lmisHoverCloseTimerRef.current) {
        clearTimeout(lmisHoverCloseTimerRef.current);
      }
    };
  }, []);

  const {
    data: snapshot,
    isLoading,
    isFetching,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: ["operations_dashboard_snapshot"],
    queryFn: fetchOperationsDashboardSnapshotV2,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30000,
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
      exactTooltip: "Import timestamp unavailable",
      hasTime: false,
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
      unavailableReason: "CV creation dates are not available yet.",
    },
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

  const departureSoonTotal = departure.soonCount ?? departure.soonToFly.length;
  const departureMissedTotal = departure.missedCount ?? departure.missed.length;
  const musanedRecentCount = musaned.recentCount ?? musaned.recentlyImported.rows.length;
  const musanedProblemCount = musaned.problemCount ?? musaned.notImported.rows.length;
  const lmisIssuedCount = lmis.issuedCount ?? lmis.issued.length;
  const lmisPendingCount = lmis.pendingCount ?? lmis.pending.length;

  const passportExpiredCount = React.useMemo(
    () =>
      expiry.passportSummary
        ? expiry.passportSummary.expired
        : expiry.passport.filter((row) => row.urgency === "expired").length,
    [expiry.passport, expiry.passportSummary]
  );
  const passportExpiringSoonCount = React.useMemo(
    () =>
      expiry.passportSummary
        ? expiry.passportSummary.soon
        : expiry.passport.filter((row) => row.urgency === "expiring_soon").length,
    [expiry.passport, expiry.passportSummary]
  );
  const passportTotalCount = expiry.passportSummary
    ? passportExpiredCount + passportExpiringSoonCount
    : expiry.passport.length;

  const medicalExpiredCount = React.useMemo(
    () =>
      expiry.medicalSummary
        ? expiry.medicalSummary.expired
        : expiry.medical.filter((row) => row.urgency === "expired").length,
    [expiry.medical, expiry.medicalSummary]
  );
  const medicalExpiringSoonCount = React.useMemo(
    () =>
      expiry.medicalSummary
        ? expiry.medicalSummary.soon
        : expiry.medical.filter((row) => row.urgency === "expiring_soon").length,
    [expiry.medical, expiry.medicalSummary]
  );
  const medicalTotalCount = expiry.medicalSummary
    ? medicalExpiredCount + medicalExpiringSoonCount
    : expiry.medical.length;

  return (
    <div className="w-[min(1360px,calc(100%-24px))] sm:w-[min(1360px,calc(100%-48px))] mx-auto pt-4 sm:pt-6 pb-8 flex flex-col gap-6">
      {/* Header aligned cleanly with centered 2x2 grid */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-[#222227] pb-3.5">
        <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
          Dashboard
        </h1>

        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-9 gap-1.5 text-[13px] cursor-pointer"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
            Refresh
          </Button>

          {canRegisterApplicant && (
            <Link href="/applicants/new">
              <Button
                size="sm"
                className="bg-emerald-900 hover:bg-emerald-950 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white font-medium text-[13px] shadow-xs h-9 px-3.5 rounded-lg cursor-pointer"
              >
                <PlusCircle className="mr-1.5 h-4 w-4" />
                Add Applicant
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* Centered 2x2 Grid: 1. Departure, 2. Expiry, 3. Musaned, 4. LMIS */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* 1. DEPARTURE CARD (Blue) */}
        <Card className={CARD_SURFACE_CLASSES}>
          <div className="min-h-[68px] flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-sky-50/70 dark:bg-sky-950/20 px-5 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300">
                <Plane className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                  Departure
                </h2>
                <p className="text-[13px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                  Upcoming 7-day flights and missed departures
                </p>
              </div>
            </div>
            <Link
              href="/applicants?tab=follow_up&stage=Ticketed"
              aria-label="See all Ticketed departures in Follow-up"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px] font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100/70 dark:hover:bg-sky-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 transition-colors shrink-0"
            >
              <span>See all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <CardStatusNotice
            availability={isLoading ? "loading" : departure.availability}
            errorMessage={departure.errorMessage}
            truncatedNote={departure.truncatedNote}
            onRetry={() => refetch()}
          />

          <div className="flex-1 grid grid-rows-2 divide-y divide-slate-100 dark:divide-zinc-800/80">
            {/* Row: Soon to fly */}
            <button
              type="button"
              onClick={() => setActiveModal("soon_to_fly")}
              aria-label="Open Soon to fly departures list"
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-sky-50/50 dark:hover:bg-sky-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-sky-900 dark:group-hover:text-sky-200">
                Soon to fly
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={departure.availability}
                  count={departureSoonTotal}
                  tone={departureSoonTotal > 0 ? "sky" : "default"}
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-sky-600 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>

            {/* Row: Missed */}
            <button
              type="button"
              onClick={() => setActiveModal("missed_departures")}
              aria-label="Open Missed departures list"
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-rose-50/40 dark:hover:bg-rose-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-rose-900 dark:group-hover:text-rose-200">
                Missed
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={departure.availability}
                  count={departureMissedTotal}
                  tone={departureMissedTotal > 0 ? "red" : "default"}
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-rose-600 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>
          </div>
        </Card>

        {/* 2. EXPIRY CARD (Amber category identity; Medical row stripped of icon & badges) */}
        <Card className={CARD_SURFACE_CLASSES}>
          <div className="min-h-[68px] flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-amber-50/70 dark:bg-amber-950/20 px-5 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300">
                <ShieldAlert className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                  Expiry
                </h2>
                <p className="text-[13px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                  Passport and Medical expiry tracking
                </p>
              </div>
            </div>
            <Link
              href="/notifications?tab=attention&expiry=all"
              aria-label="See all Passport and Medical expiry alerts"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 transition-colors shrink-0"
            >
              <span>See all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <CardStatusNotice
            availability={isLoading ? "loading" : expiry.availability}
            errorMessage={expiry.errorMessage}
            truncatedNote={expiry.truncatedNote}
            onRetry={() => refetch()}
          />

          <div className="flex-1 grid grid-rows-2 divide-y divide-slate-100 dark:divide-zinc-800/80">
            {/* Row: Passport Expiry */}
            <button
              type="button"
              onClick={() => setActiveModal("passport_expiry")}
              aria-label="Open Passport expiry details"
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-amber-50/40 dark:hover:bg-amber-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                Passport
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={expiry.availability}
                  count={passportTotalCount}
                  tone={
                    passportExpiredCount > 0
                      ? "red"
                      : passportExpiringSoonCount > 0
                        ? "amber"
                        : "default"
                  }
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-amber-600 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>

            {/* Row: Medical Expiry (Clean: Medical label + primary count + chevron only) */}
            <button
              type="button"
              onClick={() => setActiveModal("medical_expiry")}
              aria-label="Open Medical expiry details"
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-amber-50/40 dark:hover:bg-amber-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                Medical
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={expiry.availability}
                  count={medicalTotalCount}
                  tone={
                    medicalExpiredCount > 0
                      ? "red"
                      : medicalExpiringSoonCount > 0
                        ? "amber"
                        : "default"
                  }
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-amber-600 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>
          </div>
        </Card>

        {/* 3. MUSANED CARD (Teal/Cyan; 3 equal rows — Needs Attention removed) */}
        <Card className={CARD_SURFACE_CLASSES}>
          <div className="min-h-[68px] flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-teal-50/70 dark:bg-teal-950/20 px-5 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-100 text-teal-700 dark:bg-teal-900/60 dark:text-teal-300">
                <FileSpreadsheet className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                  Musaned
                </h2>
                <p className="text-[13px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                  Contract imports, recent selections, and overdue CVs
                </p>
              </div>
            </div>
            <Link
              href="/applicants?tab=follow_up&musaned=pending_lmis"
              aria-label="See all Musaned follow-up cases"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px] font-semibold text-teal-800 dark:text-teal-300 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors shrink-0"
            >
              <span>See all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <CardStatusNotice
            availability={isLoading ? "loading" : musaned.availability}
            errorMessage={musaned.errorMessage}
            truncatedNote={musaned.truncatedNote}
            onRetry={() => refetch()}
          />

          <div className="flex-1 grid grid-rows-3 divide-y divide-slate-100 dark:divide-zinc-800/80">
            {/* Row 1: Last imported (from last_import metadata) */}
            <div
              className="flex items-center justify-between gap-3 px-5 py-3.5"
              title={musaned.lastImported.exactTooltip}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                Last imported
              </span>
              <div className="shrink-0">
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                ) : musaned.lastImported.availability === "ready" ? (
                  <span
                    aria-label={`Last imported: ${musaned.lastImported.label} (${musaned.lastImported.exactTooltip})`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 px-2.5 py-1 text-[13px] font-bold text-teal-900 dark:text-teal-200"
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                    {musaned.lastImported.label}
                  </span>
                ) : (
                  <Badge variant="outline" className="text-xs font-semibold">
                    {musaned.lastImported.label}
                  </Badge>
                )}
              </div>
            </div>

            {/* Row 2: Recently imported (last 7d) */}
            <button
              type="button"
              onClick={() => setActiveModal("musaned_recent")}
              aria-label="Open Recently imported Musaned applicants"
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-teal-50/50 dark:hover:bg-teal-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-teal-900 dark:group-hover:text-teal-200">
                Recently imported
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={musaned.recentlyImported.availability}
                  count={musanedRecentCount}
                  tone={musanedRecentCount > 0 ? "teal" : "default"}
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-teal-600 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>

            {/* Row 3: Not imported (backend problem view >= problem_after_days since CV generated) */}
            <button
              type="button"
              onClick={() => setActiveModal("musaned_not_imported")}
              aria-label="Open Not imported overdue CV applicants"
              title={
                musaned.notImported.availability === "unavailable"
                  ? musaned.notImported.unavailableReason
                  : undefined
              }
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-amber-50/40 dark:hover:bg-amber-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-amber-900 dark:group-hover:text-amber-200">
                Not imported
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={musaned.notImported.availability}
                  count={musanedProblemCount}
                  tone={musanedProblemCount > 0 ? "amber" : "default"}
                  unavailableReason={musaned.notImported.unavailableReason}
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-amber-600 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>
          </div>
        </Card>

        {/* 4. LMIS CARD (Green; Checked row transforms HORIZONTALLY into Issued | Pending) */}
        <Card className={CARD_SURFACE_CLASSES}>
          <div className="min-h-[68px] flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#222227] bg-emerald-50/70 dark:bg-emerald-950/20 px-5 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                <ShieldCheck className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                  LMIS
                </h2>
                <p className="text-[13px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                  LMIS checks and status breakdown
                </p>
              </div>
            </div>
            <Link
              href="/applicants?tab=follow_up&stage=Processing"
              aria-label="See all Processing LMIS steps in Follow-up"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors shrink-0"
            >
              <span>See all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <CardStatusNotice
            availability={isLoading ? "loading" : lmis.availability}
            errorMessage={lmis.errorMessage}
            truncatedNote={lmis.truncatedNote}
            onRetry={() => refetch()}
          />

          <div className="flex-1 grid grid-rows-2 divide-y divide-slate-100 dark:divide-zinc-800/80">
            {/* Row 1: Checked -> horizontal transformation into Issued | Pending (+ Needs attention if >0) */}
            <div
              className="relative overflow-hidden h-full"
              onMouseEnter={openLmisCheckedHover}
              onMouseLeave={scheduleCloseLmisCheckedHover}
              onKeyDown={(e) => {
                if (e.key === "Escape" && isLmisCheckedExpanded) {
                  e.stopPropagation();
                  setLmisCheckedPinned(false);
                  setLmisCheckedHovered(false);
                  lmisCheckedBtnRef.current?.focus();
                }
              }}
            >
              {/* Default Checked layer (slides left/fades out on expand) */}
              <button
                ref={lmisCheckedBtnRef}
                type="button"
                aria-expanded={isLmisCheckedExpanded}
                aria-label="Checked LMIS records. Hover or click to view Issued and Pending."
                onClick={() => setLmisCheckedPinned((prev) => !prev)}
                tabIndex={isLmisCheckedExpanded ? -1 : 0}
                className={cn(
                  ROW_INTERACTION_CLASSES,
                  "dashboard-lmis-layer hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 group transition-all duration-[250ms] ease-[cubic-bezier(0.2,0.8,0.2,1)]",
                  isLmisCheckedExpanded
                    ? "opacity-0 -translate-x-4 pointer-events-none"
                    : "opacity-100 translate-x-0"
                )}
              >
                <span className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                  Checked
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <CountPill
                    loading={isLoading}
                    availability={lmis.availability}
                    count={lmis.checkedTotal}
                    tone={lmis.checkedTotal > 0 ? "emerald" : "default"}
                  />
                  <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-emerald-600 transition-transform duration-150 group-hover:translate-x-0.5" />
                </div>
              </button>

              {/* Horizontal Subcategories layer (slides/fades in within exact same row height) */}
              <div
                aria-hidden={!isLmisCheckedExpanded}
                className={cn(
                  "dashboard-lmis-layer absolute inset-0 grid divide-x divide-slate-200/80 dark:divide-zinc-800 bg-slate-50/60 dark:bg-zinc-900/40 transition-all duration-[250ms] ease-[cubic-bezier(0.2,0.8,0.2,1)]",
                  lmis.otherChecked.length > 0 ? "grid-cols-3" : "grid-cols-2",
                  isLmisCheckedExpanded
                    ? "opacity-100 translate-x-0 pointer-events-auto"
                    : "opacity-0 translate-x-4 pointer-events-none"
                )}
              >
                <button
                  type="button"
                  tabIndex={isLmisCheckedExpanded ? 0 : -1}
                  onClick={() => {
                    setLmisCheckedPinned(false);
                    setActiveModal("lmis_issued");
                  }}
                  aria-label={`Open LMIS Issued applicants (${lmisIssuedCount})`}
                  className="h-full w-full flex items-center justify-between gap-2 px-4 sm:px-5 cursor-pointer hover:bg-emerald-50/80 dark:hover:bg-emerald-950/35 active:bg-emerald-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 transition-colors duration-150 group"
                >
                  <span className="flex items-center gap-1.5 text-[15px] font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>Issued</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <CountPill
                      loading={isLoading}
                      availability={lmis.availability}
                      count={lmisIssuedCount}
                      tone="emerald"
                    />
                    <ChevronRight className="h-4 w-4 text-emerald-600/70 group-hover:translate-x-0.5 transition-transform duration-150" />
                  </div>
                </button>

                <button
                  type="button"
                  tabIndex={isLmisCheckedExpanded ? 0 : -1}
                  onClick={() => {
                    setLmisCheckedPinned(false);
                    setActiveModal("lmis_pending");
                  }}
                  aria-label={`Open LMIS Pending applicants (${lmisPendingCount})`}
                  className="h-full w-full flex items-center justify-between gap-2 px-4 sm:px-5 cursor-pointer hover:bg-amber-50/80 dark:hover:bg-amber-950/35 active:bg-amber-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500 transition-colors duration-150 group"
                >
                  <span className="flex items-center gap-1.5 text-[15px] font-semibold text-amber-900 dark:text-amber-200 truncate">
                    <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Pending</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <CountPill
                      loading={isLoading}
                      availability={lmis.availability}
                      count={lmisPendingCount}
                      tone="amber"
                    />
                    <ChevronRight className="h-4 w-4 text-amber-600/70 group-hover:translate-x-0.5 transition-transform duration-150" />
                  </div>
                </button>

                {lmis.otherChecked.length > 0 && (
                  <button
                    type="button"
                    tabIndex={isLmisCheckedExpanded ? 0 : -1}
                    onClick={() => {
                      setLmisCheckedPinned(false);
                      setActiveModal("lmis_other");
                    }}
                    aria-label={`Open LMIS Needs attention applicants (${lmis.otherChecked.length})`}
                    className="h-full w-full flex items-center justify-between gap-2 px-3 sm:px-4 cursor-pointer hover:bg-rose-50/80 dark:hover:bg-rose-950/35 active:bg-rose-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-500 transition-colors duration-150 group"
                  >
                    <span className="flex items-center gap-1.5 text-[14px] font-semibold text-rose-800 dark:text-rose-200 truncate">
                      <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                      <span className="truncate">Review</span>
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
            </div>

            {/* Row 2: Unchecked */}
            <button
              type="button"
              onClick={() => setActiveModal("lmis_unchecked")}
              aria-label="Open Unchecked LMIS applicants"
              className={cn(ROW_INTERACTION_CLASSES, "hover:bg-amber-50/40 dark:hover:bg-amber-950/20 group")}
            >
              <span className="text-base font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-amber-900 dark:group-hover:text-amber-200">
                Unchecked
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <CountPill
                  loading={isLoading}
                  availability={lmis.availability}
                  count={lmis.uncheckedTotal}
                  tone={lmis.uncheckedTotal > 0 ? "amber" : "default"}
                />
                <ChevronRight className="h-4.5 w-4.5 text-slate-400 group-hover:text-amber-600 transition-transform duration-150 group-hover:translate-x-0.5" />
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
