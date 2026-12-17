"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileWarning,
  Info,
  Loader2,
  Plane,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SimpleSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatLocalIsoDate, getCalendarDaysRemaining } from "@/lib/api/v2/medical";
import { recordRescheduleV2 } from "@/lib/api/v2/placements";
import { checkRescheduleGate } from "@/lib/workflow/prerequisites";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { cn } from "@/lib/utils";
import type { AuthUser } from "@/lib/api/auth";
import {
  formatDdMmYyyy,
  type DepartureDashboardData,
  type DepartureMissedItem,
  type ExpiryDashboardRow,
  type ExpiryUrgency,
  type LmisDashboardData,
  type MusanedDashboardData,
} from "@/lib/dashboard/operationsDashboard";

export type DashboardModalKind =
  | null
  | "soon_to_fly"
  | "missed_departures"
  | "passport_expiry"
  | "medical_expiry"
  | "musaned_recent"
  | "musaned_not_imported"
  | "musaned_attention"
  | "lmis_issued"
  | "lmis_pending"
  | "lmis_other"
  | "lmis_unchecked";

const MODAL_PAGE_SIZE = 25;

function usePaginatedSearch<T>(items: T[], getSearchText: (item: T) => string, resetKey: string) {
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);

  React.useEffect(() => {
    setSearch("");
    setPage(1);
  }, [resetKey]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => getSearchText(item).toLowerCase().includes(q));
  }, [getSearchText, items, search]);

  React.useEffect(() => {
    setPage(1);
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / MODAL_PAGE_SIZE));
  const paged = React.useMemo(() => {
    const start = (page - 1) * MODAL_PAGE_SIZE;
    return filtered.slice(start, start + MODAL_PAGE_SIZE);
  }, [filtered, page]);

  return { search, setSearch, page, setPage, totalPages, filtered, paged };
}

function ModalSearchAndPager(props: {
  search: string;
  onSearchChange: (val: string) => void;
  totalFiltered: number;
  page: number;
  totalPages: number;
  onPageChange: (p: number) => void;
  extraControls?: React.ReactNode;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
            placeholder="Filter by applicant name..."
            className="h-8 pl-8 text-xs"
          />
        </div>
        {props.extraControls}
      </div>
      {props.totalPages > 1 && (
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>
            Showing {(props.page - 1) * MODAL_PAGE_SIZE + 1}–
            {Math.min(props.totalFiltered, props.page * MODAL_PAGE_SIZE)} of {props.totalFiltered}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={props.page <= 1}
              onClick={() => props.onPageChange(props.page - 1)}
              className="h-6 px-2 text-[11px]"
            >
              Prev
            </Button>
            <span className="font-mono px-1">
              {props.page}/{props.totalPages}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={props.page >= props.totalPages}
              onClick={() => props.onPageChange(props.page + 1)}
              className="h-6 px-2 text-[11px]"
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function ApplicantProfileLink({ id, name }: { id: string; name: string }) {
  if (!id) return <span className="font-semibold text-slate-900 dark:text-zinc-100">{name}</span>;
  return (
    <Link
      href={`/applicants/${encodeURIComponent(id)}`}
      className="font-semibold text-slate-900 dark:text-zinc-100 hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline inline-flex items-center gap-1"
    >
      <span>{name}</span>
      <ExternalLink className="h-3 w-3 opacity-50 shrink-0" />
    </Link>
  );
}

function ExpiryStatusDisplay({ row }: { row: ExpiryDashboardRow }) {
  if (row.urgency === "expired") {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>{row.statusLabel}</span>
      </span>
    );
  }
  if (row.urgency === "expiring_soon") {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        <span>{row.statusLabel}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-zinc-400">
      <Info className="h-3.5 w-3.5 shrink-0" />
      <span>{row.statusLabel}</span>
    </span>
  );
}

export function OperationsDashboardModals(props: {
  activeModal: DashboardModalKind;
  onClose: () => void;
  departure: DepartureDashboardData;
  passportExpiry: ExpiryDashboardRow[];
  medicalExpiry: ExpiryDashboardRow[];
  musaned: MusanedDashboardData;
  lmis: LmisDashboardData;
  canReschedule: boolean;
  authUser: AuthUser | null;
  onRescheduleSuccess: () => Promise<void> | void;
}) {
  const {
    activeModal,
    onClose,
    departure,
    passportExpiry,
    medicalExpiry,
    musaned,
    lmis,
    canReschedule,
    authUser,
    onRescheduleSuccess,
  } = props;

  const queryClient = useQueryClient();

  // Departure -> Soon to fly Today filter toggle
  const [todayFilterActive, setTodayFilterActive] = React.useState(false);
  React.useEffect(() => {
    if (activeModal !== "soon_to_fly") setTodayFilterActive(false);
  }, [activeModal]);

  // Expiry modal sub-filter (All Urgent / Expired / Within 7d / Pending)
  const [expiryFilter, setExpiryFilter] = React.useState<"all" | ExpiryUrgency>("all");
  React.useEffect(() => {
    setExpiryFilter("all");
  }, [activeModal]);

  // Reschedule sub-modal state
  const [rescheduleTarget, setRescheduleTarget] = React.useState<DepartureMissedItem | null>(null);
  const [newFlightDate, setNewFlightDate] = React.useState("");
  const [missedCause, setMissedCause] = React.useState<"Airport" | "Internal">("Airport");
  const [rescheduleCost, setRescheduleCost] = React.useState("");
  const [missedReason, setMissedReason] = React.useState("");
  const [rescheduleError, setRescheduleError] = React.useState<string | null>(null);

  const todayIso = formatLocalIsoDate();

  const openRescheduleDialog = (item: DepartureMissedItem) => {
    setRescheduleTarget(item);
    setNewFlightDate(todayIso);
    setMissedCause("Airport");
    setRescheduleCost("");
    setMissedReason("");
    setRescheduleError(null);
  };

  const rescheduleMutation = useMutation({
    mutationFn: async () => {
      if (!rescheduleTarget) throw new Error("No placement selected.");
      const gate = checkRescheduleGate({
        placement: {
          status: rescheduleTarget.placementStatus,
          ticket_number: rescheduleTarget.ticketNumber,
          flight_date: rescheduleTarget.flightDate,
        },
        authUser,
      });
      if (!gate.allowed) {
        throw new Error(gate.reason || "You are not authorized to reschedule this departure.");
      }
      if (!newFlightDate.trim()) {
        throw new Error("Please select a valid new flight date.");
      }
      const daysUntilNew = getCalendarDaysRemaining(newFlightDate.trim());
      if (daysUntilNew === null || daysUntilNew < 0) {
        throw new Error("New flight date cannot be in the past.");
      }
      if (!missedReason.trim()) {
        throw new Error("Please enter the missed reason before submitting.");
      }
      const parsedCost =
        missedCause === "Internal" && rescheduleCost.trim() ? parseFloat(rescheduleCost) : undefined;
      if (missedCause === "Internal" && (!parsedCost || parsedCost <= 0)) {
        throw new Error("Internal reschedule requires a valid ticket cost (ETB).");
      }

      return recordRescheduleV2(
        rescheduleTarget.placementName,
        newFlightDate.trim(),
        missedCause,
        parsedCost
      );
    },
    onSuccess: async () => {
      const targetName = rescheduleTarget?.applicantName || "Applicant";
      setRescheduleTarget(null);
      setRescheduleError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["placements"] }),
        queryClient.invalidateQueries({ queryKey: ["placement"] }),
        queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_sent_notifications"] }),
      ]);
      await onRescheduleSuccess();
      toast.success("Departure rescheduled", {
        description: `${targetName} moved to Soon to fly (${newFlightDate.trim()}).`,
      });
    },
    onError: (err: any) => {
      const msg = formatCleanErrorMessage(err) || err?.message || "Failed to reschedule departure.";
      setRescheduleError(msg);
    },
  });

  // Paginated searches per modal
  const upcomingItems = todayFilterActive ? departure.todayFlights : departure.soonToFly;
  const soonPager = usePaginatedSearch(
    upcomingItems as Array<{ applicantName: string; applicantId: string }>,
    (i) => i.applicantName,
    `${activeModal}:${todayFilterActive}`
  );
  const missedPager = usePaginatedSearch(
    departure.missed,
    (i) => i.applicantName,
    String(activeModal)
  );
  const filteredPassport = React.useMemo(
    () => (expiryFilter === "all" ? passportExpiry : passportExpiry.filter((r) => r.urgency === expiryFilter)),
    [expiryFilter, passportExpiry]
  );
  const passportPager = usePaginatedSearch(
    filteredPassport,
    (i) => `${i.applicantName} ${i.passportNumber || ""}`,
    `${activeModal}:${expiryFilter}`
  );
  const filteredMedical = React.useMemo(
    () => (expiryFilter === "all" ? medicalExpiry : medicalExpiry.filter((r) => r.urgency === expiryFilter)),
    [expiryFilter, medicalExpiry]
  );
  const medicalPager = usePaginatedSearch(
    filteredMedical,
    (i) => i.applicantName,
    `${activeModal}:${expiryFilter}`
  );
  const recentPager = usePaginatedSearch(
    musaned.recentlyImported.rows,
    (i) => `${i.applicantName} ${i.agencyName} ${i.employerSponsor || ""}`,
    String(activeModal)
  );
  const notImportedPager = usePaginatedSearch(
    musaned.notImported.rows,
    (i) => i.applicantName,
    String(activeModal)
  );
  const lmisIssuedPager = usePaginatedSearch(lmis.issued, (i) => i.applicantName, String(activeModal));
  const lmisPendingPager = usePaginatedSearch(lmis.pending, (i) => i.applicantName, String(activeModal));
  const lmisOtherPager = usePaginatedSearch(
    lmis.otherChecked,
    (i) => `${i.applicantName} ${i.actualStatus}`,
    String(activeModal)
  );
  const lmisUncheckedPager = usePaginatedSearch(lmis.unchecked, (i) => i.applicantName, String(activeModal));

  const isMainModalOpen = Boolean(activeModal);

  return (
    <>
      <Dialog open={isMainModalOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col dark:bg-[#121216] dark:border-[#26262f]">
          {/* 1. SOON TO FLY */}
          {activeModal === "soon_to_fly" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <Plane className="h-4 w-4 text-sky-600" />
                  <span>Soon to fly</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {todayFilterActive
                    ? "Applicants scheduled to depart today with current backend departure status."
                    : "Ticketed applicants scheduled to depart within today through the next 7 calendar days."}
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={soonPager.search}
                onSearchChange={soonPager.setSearch}
                totalFiltered={soonPager.filtered.length}
                page={soonPager.page}
                totalPages={soonPager.totalPages}
                onPageChange={soonPager.setPage}
                extraControls={
                  <Button
                    type="button"
                    size="sm"
                    variant={todayFilterActive ? "default" : "outline"}
                    onClick={() => setTodayFilterActive((prev) => !prev)}
                    className={cn(
                      "h-8 text-xs font-semibold gap-1.5",
                      todayFilterActive && "bg-sky-700 hover:bg-sky-800 text-white"
                    )}
                  >
                    <Calendar className="h-3.5 w-3.5" />
                    <span>Today</span>
                    {todayFilterActive && <Badge className="ml-1 bg-white/20 text-white text-[10px] px-1">On</Badge>}
                  </Button>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {soonPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    {todayFilterActive
                      ? "No applicants are scheduled to depart today."
                      : "No Ticketed applicants have departures within the next 7 days."}
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">
                          {todayFilterActive ? "Departure status" : "Days left"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {soonPager.paged.map((row: any) => (
                        <tr key={row.placementName} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                              {row.isRescheduled && (
                                <Badge className="text-[10px] bg-violet-100 text-violet-800 border-violet-300 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800">
                                  Rescheduled
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {todayFilterActive ? (
                              <Badge
                                variant="outline"
                                className={cn(
                                  "text-[11px] font-semibold",
                                  row.departureStatus === "Departed"
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300"
                                    : "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300"
                                )}
                              >
                                {row.departureStatus === "Departed" ? (
                                  <CheckCircle2 className="h-3 w-3 mr-1" />
                                ) : (
                                  <Clock className="h-3 w-3 mr-1" />
                                )}
                                {row.departureStatus}
                              </Badge>
                            ) : (
                              <span
                                className={cn(
                                  "font-semibold",
                                  row.daysLeft === 0
                                    ? "text-rose-600 dark:text-rose-400"
                                    : row.daysLeft <= 2
                                    ? "text-amber-700 dark:text-amber-400"
                                    : "text-sky-700 dark:text-sky-400"
                                )}
                              >
                                {row.daysLeftLabel}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 2. MISSED DEPARTURES */}
          {activeModal === "missed_departures" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-rose-700 dark:text-rose-400">
                  <AlertTriangle className="h-4 w-4" />
                  <span>Missed departures</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Ticketed applicants whose scheduled flight date has passed and who have not yet departed.
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={missedPager.search}
                onSearchChange={missedPager.setSearch}
                totalFiltered={missedPager.filtered.length}
                page={missedPager.page}
                totalPages={missedPager.totalPages}
                onPageChange={missedPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {missedPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No missed departures found.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Missed since</th>
                        {canReschedule && <th className="py-2.5 px-3 font-semibold text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {missedPager.paged.map((row) => (
                        <tr key={row.placementName} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td
                            className="py-2.5 px-3 font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap"
                            title={`Scheduled flight date: ${row.missedFullDate}`}
                          >
                            {row.missedSinceLabel}
                          </td>
                          {canReschedule && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openRescheduleDialog(row)}
                                className="h-7 px-2.5 text-[11px] font-semibold border-violet-300 text-violet-800 hover:bg-violet-50 dark:border-violet-800 dark:text-violet-300"
                              >
                                <RefreshCw className="h-3 w-3 mr-1" />
                                Reschedule
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 3. PASSPORT EXPIRY */}
          {activeModal === "passport_expiry" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <ShieldAlert className="h-4 w-4 text-rose-600" />
                  <span>Passport expiry</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Active applicants with expired passports, expiring within 7 days, or pending/unknown expiry dates.
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={passportPager.search}
                onSearchChange={passportPager.setSearch}
                totalFiltered={passportPager.filtered.length}
                page={passportPager.page}
                totalPages={passportPager.totalPages}
                onPageChange={passportPager.setPage}
                extraControls={
                  <div className="flex items-center gap-1">
                    {(["all", "expired", "expiring_soon", "pending"] as const).map((k) => (
                      <Button
                        key={k}
                        type="button"
                        size="sm"
                        variant={expiryFilter === k ? "default" : "outline"}
                        onClick={() => setExpiryFilter(k)}
                        className="h-7 px-2 text-[11px]"
                      >
                        {k === "all" ? "All" : k === "expired" ? "Expired" : k === "expiring_soon" ? "≤7d" : "Pending"}
                      </Button>
                    ))}
                  </div>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {passportPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No matching passport expiry records.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Passport number</th>
                        <th className="py-2.5 px-3 font-semibold">Expiry</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {passportPager.paged.map((row) => (
                        <tr
                          key={row.applicantId}
                          className={cn(
                            "hover:bg-slate-50/70 dark:hover:bg-zinc-900/50",
                            row.urgency === "expired" && "text-rose-600 dark:text-rose-400"
                          )}
                        >
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            {row.passportNumber || "—"}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <ExpiryStatusDisplay row={row} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 4. MEDICAL EXPIRY */}
          {activeModal === "medical_expiry" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <AlertCircle className="h-4 w-4 text-amber-600" />
                  <span>Medical expiry</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Active applicants with expired medical results, expiring within 7 days, or pending/unknown expiry dates.
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={medicalPager.search}
                onSearchChange={medicalPager.setSearch}
                totalFiltered={medicalPager.filtered.length}
                page={medicalPager.page}
                totalPages={medicalPager.totalPages}
                onPageChange={medicalPager.setPage}
                extraControls={
                  <div className="flex items-center gap-1">
                    {(["all", "expired", "expiring_soon", "pending"] as const).map((k) => (
                      <Button
                        key={k}
                        type="button"
                        size="sm"
                        variant={expiryFilter === k ? "default" : "outline"}
                        onClick={() => setExpiryFilter(k)}
                        className="h-7 px-2 text-[11px]"
                      >
                        {k === "all" ? "All" : k === "expired" ? "Expired" : k === "expiring_soon" ? "≤7d" : "Pending"}
                      </Button>
                    ))}
                  </div>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {medicalPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No matching medical expiry records.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Expiry</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {medicalPager.paged.map((row) => (
                        <tr
                          key={row.applicantId}
                          className={cn(
                            "hover:bg-slate-50/70 dark:hover:bg-zinc-900/50",
                            row.urgency === "expired" && "text-rose-600 dark:text-rose-400"
                          )}
                        >
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <ExpiryStatusDisplay row={row} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 5. MUSANED: RECENTLY IMPORTED */}
          {activeModal === "musaned_recent" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-teal-800 dark:text-teal-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Recently imported</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {musaned.recentlyImported.sourceNote}
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={recentPager.search}
                onSearchChange={recentPager.setSearch}
                totalFiltered={recentPager.filtered.length}
                page={recentPager.page}
                totalPages={recentPager.totalPages}
                onPageChange={recentPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {recentPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No placements have a Musaned document/report import timestamp in the last 30 days.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Agency</th>
                        <th className="py-2.5 px-3 font-semibold">Employer/Sponsor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {recentPager.paged.map((row) => (
                        <tr key={row.placementName} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-zinc-300">{row.agencyName}</td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-zinc-400">
                            {row.employerSponsor || <span className="italic text-slate-400">Not supplied</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 6. MUSANED: NOT IMPORTED */}
          {activeModal === "musaned_not_imported" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-amber-800 dark:text-amber-300">
                  <FileWarning className="h-4 w-4" />
                  <span>Not imported</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Eligible candidates without an imported Musaned document whose CV generation date is 30 or more calendar days ago.
                </DialogDescription>
              </DialogHeader>

              {musaned.notImported.availability !== "ready" ? (
                <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                  <p className="font-bold">Authoritative CV generation date unavailable</p>
                  <p>{musaned.notImported.unavailableReason}</p>
                </div>
              ) : (
                <>
                  <ModalSearchAndPager
                    search={notImportedPager.search}
                    onSearchChange={notImportedPager.setSearch}
                    totalFiltered={notImportedPager.filtered.length}
                    page={notImportedPager.page}
                    totalPages={notImportedPager.totalPages}
                    onPageChange={notImportedPager.setPage}
                  />
                  <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                    {notImportedPager.paged.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No applicants have waited 30+ days since CV generation without a Musaned import.
                      </div>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                          <tr className="text-left text-slate-600 dark:text-zinc-400">
                            <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                            <th className="py-2.5 px-3 font-semibold">Days since CV generated</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                          {notImportedPager.paged.map((row) => (
                            <tr key={row.applicantId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                              <td className="py-2.5 px-3">
                                <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                                {row.daysSinceCvGenerated} days
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {/* 7. MUSANED: NEEDS ATTENTION */}
          {activeModal === "musaned_attention" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-rose-700 dark:text-rose-400">
                  <AlertTriangle className="h-4 w-4" />
                  <span>Needs attention</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Actionable Musaned issues (missing documents on Musaned-imported records or rejected/failed Musaned request states).
                </DialogDescription>
              </DialogHeader>
              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                    <tr className="text-left text-slate-600 dark:text-zinc-400">
                      <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                      <th className="py-2.5 px-3 font-semibold">Issue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                    {musaned.needsAttention.map((row) => (
                      <tr key={`${row.applicantId}:${row.reason}`}>
                        <td className="py-2.5 px-3">
                          <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                        </td>
                        <td className="py-2.5 px-3 text-rose-700 dark:text-rose-300">{row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* 8. LMIS ISSUED */}
          {activeModal === "lmis_issued" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>LMIS Issued</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Processing-stage applicants checked via the LMIS extension with Issued status.
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisIssuedPager.search}
                onSearchChange={lmisIssuedPager.setSearch}
                totalFiltered={lmisIssuedPager.filtered.length}
                page={lmisIssuedPager.page}
                totalPages={lmisIssuedPager.totalPages}
                onPageChange={lmisIssuedPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {lmisIssuedPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">No Issued Processing LMIS records.</div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Issue date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {lmisIssuedPager.paged.map((row) => (
                        <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-2.5 px-3 font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {row.issueDate ? formatDdMmYyyy(row.issueDate) : "Not recorded"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 9. LMIS PENDING */}
          {activeModal === "lmis_pending" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-amber-700 dark:text-amber-400">
                  <Clock className="h-4 w-4" />
                  <span>LMIS Pending</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Processing-stage applicants checked via LMIS extension whose status is Pending.
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisPendingPager.search}
                onSearchChange={lmisPendingPager.setSearch}
                totalFiltered={lmisPendingPager.filtered.length}
                page={lmisPendingPager.page}
                totalPages={lmisPendingPager.totalPages}
                onPageChange={lmisPendingPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {lmisPendingPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">No Pending checked LMIS records.</div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Last checked</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {lmisPendingPager.paged.map((row) => (
                        <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                            {row.lastChecked || "Not recorded"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 10. LMIS OTHER STATUSES / NEEDS ATTENTION */}
          {activeModal === "lmis_other" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-rose-700 dark:text-rose-400">
                  <AlertTriangle className="h-4 w-4" />
                  <span>LMIS Needs attention</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Checked LMIS steps with another reported backend status (for example Rejected or MOLS/Payment states).
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisOtherPager.search}
                onSearchChange={lmisOtherPager.setSearch}
                totalFiltered={lmisOtherPager.filtered.length}
                page={lmisOtherPager.page}
                totalPages={lmisOtherPager.totalPages}
                onPageChange={lmisOtherPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                    <tr className="text-left text-slate-600 dark:text-zinc-400">
                      <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                      <th className="py-2.5 px-3 font-semibold">Actual LMIS status</th>
                      <th className="py-2.5 px-3 font-semibold">Last checked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                    {lmisOtherPager.paged.map((row) => (
                      <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                        <td className="py-2.5 px-3">
                          <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                        </td>
                        <td className="py-2.5 px-3">
                          <Badge variant="outline" className="text-[11px] border-rose-300 text-rose-700">
                            {row.actualStatus}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                          {row.lastChecked || "Not recorded"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* 11. LMIS UNCHECKED */}
          {activeModal === "lmis_unchecked" && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-amber-800 dark:text-amber-300">
                  <Clock className="h-4 w-4" />
                  <span>LMIS Unchecked</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Processing-stage applicants whose LMIS status has not yet been checked using the LMIS extension.
                </DialogDescription>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisUncheckedPager.search}
                onSearchChange={lmisUncheckedPager.setSearch}
                totalFiltered={lmisUncheckedPager.filtered.length}
                page={lmisUncheckedPager.page}
                totalPages={lmisUncheckedPager.totalPages}
                onPageChange={lmisUncheckedPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 mt-1">
                {lmisUncheckedPager.paged.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">All Processing LMIS steps are checked.</div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-slate-600 dark:text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">Applicant name</th>
                        <th className="py-2.5 px-3 font-semibold">Days unchecked</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {lmisUncheckedPager.paged.map((row) => (
                        <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-2.5 px-3">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {row.daysUnchecked === null
                              ? "Unknown"
                              : `${row.daysUnchecked} ${row.daysUnchecked === 1 ? "day" : "days"}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* RESCHEDULE DEPARTURE MODAL */}
      <Dialog
        open={Boolean(rescheduleTarget)}
        onOpenChange={(open) => {
          if (!open && !rescheduleMutation.isPending) {
            setRescheduleTarget(null);
            setRescheduleError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md dark:bg-[#121216] dark:border-[#26262f]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <RefreshCw className="h-4 w-4 text-violet-600" />
              <span>Reschedule departure</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {rescheduleTarget
                ? `Rebook missed flight for ${rescheduleTarget.applicantName} (previous flight: ${rescheduleTarget.missedFullDate}).`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              rescheduleMutation.mutate();
            }}
            className="space-y-3.5 text-xs"
          >
            {rescheduleError && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 p-2.5 text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{rescheduleError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="reschedule-flight-date" className="text-xs font-semibold">
                Flight date <span className="text-rose-500">*</span>
              </Label>
              <Input
                id="reschedule-flight-date"
                type="date"
                min={todayIso}
                required
                value={newFlightDate}
                onChange={(e) => setNewFlightDate(e.target.value)}
                disabled={rescheduleMutation.isPending}
                className="h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Missed cause (backend) <span className="text-rose-500">*</span>
                </Label>
                <SimpleSelect
                  value={missedCause}
                  onValueChange={(val) => setMissedCause(val === "Internal" ? "Internal" : "Airport")}
                  options={[
                    { value: "Airport", label: "Airport / Airline (No cost)" },
                    { value: "Internal", label: "Internal (Requires ETB cost)" },
                  ]}
                  triggerClassName="h-9 text-xs"
                />
              </div>

              {missedCause === "Internal" && (
                <div className="space-y-1.5">
                  <Label htmlFor="reschedule-cost" className="text-xs font-semibold">
                    Reschedule Cost (ETB) <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="reschedule-cost"
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={rescheduleCost}
                    onChange={(e) => setRescheduleCost(e.target.value)}
                    placeholder="e.g. 5000"
                    disabled={rescheduleMutation.isPending}
                    className="h-9 text-xs"
                  />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reschedule-missed-reason" className="text-xs font-semibold">
                Missed Reason <span className="text-rose-500">*</span>
              </Label>
              <Textarea
                id="reschedule-missed-reason"
                required
                rows={3}
                value={missedReason}
                onChange={(e) => setMissedReason(e.target.value)}
                placeholder="Explain why the scheduled flight was missed..."
                disabled={rescheduleMutation.isPending}
                className="text-xs"
              />
              <p className="text-[10.5px] text-slate-400">
                Note: The backend currently persists reschedule cause ({missedCause}); dedicated missed-reason storage is specified in the Backend Handoff.
              </p>
            </div>

            <DialogFooter className="pt-2 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={rescheduleMutation.isPending}
                onClick={() => setRescheduleTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={rescheduleMutation.isPending}
                className="bg-violet-700 hover:bg-violet-800 text-white font-semibold"
              >
                {rescheduleMutation.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                    Rescheduling...
                  </>
                ) : (
                  "Confirm reschedule"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
