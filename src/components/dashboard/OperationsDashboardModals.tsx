"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SimpleSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatLocalIsoDate, getCalendarDaysRemaining } from "@/lib/api/v2/medical";
import { advancePlacementV2, recordRescheduleV2 } from "@/lib/api/v2/placements";
import { listLmisCardV2 } from "@/lib/api/v2/lmisImport";
import { checkRescheduleGate } from "@/lib/workflow/prerequisites";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { cn } from "@/lib/utils";
import type { AuthUser } from "@/lib/api/auth";
import {
  formatDdMmYyyy,
  formatLastCheckedTimestamp,
  mapLmisCardRowToIssued,
  type DepartureDashboardData,
  type DepartureMissedItem,
  type DepartureTodayItem,
  type DepartureUpcomingItem,
  type ExpiryDashboardRow,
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
  | "lmis_issued"
  | "lmis_pending"
  | "lmis_other"
  | "lmis_unchecked";

const MODAL_PAGE_SIZE = 25;

function usePaginatedSearch<T>(items: T[], getSearchText: (item: T) => string, resetKey: string) {
  const [searchState, setSearchState] = React.useState<{ key: string; value: string }>({
    key: resetKey,
    value: "",
  });
  const search = searchState.key === resetKey ? searchState.value : "";

  const [pageState, setPageState] = React.useState<{ key: string; value: number }>({
    key: `${resetKey}:${search}`,
    value: 1,
  });
  const pageKey = `${resetKey}:${search}`;
  const page = pageState.key === pageKey ? pageState.value : 1;

  const setSearch = React.useCallback(
    (nextValue: string) => {
      setSearchState({ key: resetKey, value: nextValue });
    },
    [resetKey]
  );

  const setPage = React.useCallback(
    (nextPage: number) => {
      setPageState({ key: pageKey, value: nextPage });
    },
    [pageKey]
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => getSearchText(item).toLowerCase().includes(q));
  }, [getSearchText, items, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / MODAL_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = React.useMemo(() => {
    const start = (safePage - 1) * MODAL_PAGE_SIZE;
    return filtered.slice(start, start + MODAL_PAGE_SIZE);
  }, [filtered, safePage]);

  return { search, setSearch, page: safePage, setPage, totalPages, filtered, paged };
}

function ModalSearchAndPager(props: {
  search: string;
  onSearchChange: (val: string) => void;
  page: number;
  totalPages: number;
  onPageChange: (p: number) => void;
  placeholder?: string;
  extraControls?: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[240px]">
          <Input
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
            placeholder={props.placeholder || "Search by applicant name..."}
            className="h-11 px-4 text-base placeholder:text-sm sm:placeholder:text-base border-slate-200 dark:border-zinc-700 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/70 dark:focus-visible:ring-zinc-700 focus-visible:border-slate-400 dark:focus-visible:border-zinc-500"
          />
        </div>
        {props.extraControls}
      </div>
      {props.totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm text-slate-500 dark:text-zinc-400">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={props.page <= 1}
            onClick={() => props.onPageChange(props.page - 1)}
            className="h-9 px-3.5 text-sm cursor-pointer"
          >
            Prev
          </Button>
          <span className="font-mono px-2">
            {props.page} / {props.totalPages}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={props.page >= props.totalPages}
            onClick={() => props.onPageChange(props.page + 1)}
            className="h-9 px-3.5 text-sm cursor-pointer"
          >
            Next
          </Button>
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
      className="font-semibold text-slate-900 dark:text-zinc-100 hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline transition-colors"
    >
      {name}
    </Link>
  );
}

function ExpiryDaysLeftCell({ row }: { row: ExpiryDashboardRow }) {
  const daysText = row.statusLabel;

  return (
    <span
      className={cn(
        "font-semibold",
        row.urgency === "expired"
          ? "text-rose-600 dark:text-rose-400"
          : row.urgency === "expiring_soon"
          ? "text-amber-700 dark:text-amber-400"
          : "text-slate-600 dark:text-zinc-400 font-medium"
      )}
    >
      {daysText}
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
  const dialogContentRef = React.useRef<HTMLDivElement | null>(null);
  const rescheduleContentRef = React.useRef<HTMLDivElement | null>(null);

  // Departure -> Soon to fly Today filter toggle (auto-resets per modal)
  const [todayFilterState, setTodayFilterState] = React.useState<{
    modal: DashboardModalKind;
    active: boolean;
  }>({ modal: activeModal, active: false });
  const todayFilterActive =
    activeModal === "soon_to_fly" && todayFilterState.modal === activeModal && todayFilterState.active;

  // Expiry modal sub-filter (All / Expired only / Next 7 days)
  const [expiryFilterState, setExpiryFilterState] = React.useState<{
    modal: DashboardModalKind;
    value: "all" | "expired" | "soon7d";
  }>({ modal: activeModal, value: "all" });
  const expiryFilter = expiryFilterState.modal === activeModal ? expiryFilterState.value : "all";
  const setExpiryFilter = (value: "all" | "expired" | "soon7d") => {
    setExpiryFilterState({ modal: activeModal, value });
  };

  // LMIS Issued scope toggle (last 7 days vs "View all" issued_scope: "all")
  const [issuedScopeState, setIssuedScopeState] = React.useState<{
    modal: DashboardModalKind;
    all: boolean;
  }>({ modal: activeModal, all: false });
  const issuedScopeAll =
    activeModal === "lmis_issued" && issuedScopeState.modal === activeModal && issuedScopeState.all;

  const allIssuedQuery = useQuery({
    queryKey: ["dashboard_lmis_issued_all"],
    queryFn: () => listLmisCardV2({ view: "issued", issued_scope: "all", start: 0, length: 500 }),
    enabled: activeModal === "lmis_issued" && issuedScopeAll,
    staleTime: 60_000,
  });

  const allIssuedRows = React.useMemo(
    () => (allIssuedQuery.data?.rows || []).map(mapLmisCardRowToIssued),
    [allIssuedQuery.data]
  );
  const displayedIssuedRows = issuedScopeAll ? allIssuedRows : lmis.issued;

  // Mark departed mutation on Missed rows
  const [markingPlacement, setMarkingPlacement] = React.useState<string | null>(null);
  const markDepartedMutation = useMutation({
    mutationFn: async (item: DepartureMissedItem) => {
      setMarkingPlacement(item.placementName);
      return advancePlacementV2(item.placementName, "Departed");
    },
    onSuccess: async (_data, item) => {
      setMarkingPlacement(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["placements"] }),
        queryClient.invalidateQueries({ queryKey: ["placement"] }),
        queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_sent_notifications"] }),
      ]);
      await onRescheduleSuccess();
      toast.success("Marked Departed", {
        description: `${item.applicantName} moved to Departed.`,
      });
    },
    onError: (err: unknown) => {
      setMarkingPlacement(null);
      toast.error(formatCleanErrorMessage(err) || "Could not mark departure as Departed.");
    },
  });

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
      if (!rescheduleTarget) throw new Error("Please select an applicant first.");
      const gate = checkRescheduleGate({
        placement: {
          status: rescheduleTarget.placementStatus,
          ticket_number: rescheduleTarget.ticketNumber,
          flight_date: rescheduleTarget.flightDate,
        },
        authUser,
      });
      if (!gate.allowed) {
        throw new Error(gate.reason || "You do not have permission to reschedule this flight.");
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
        throw new Error("Please enter a valid ticket cost for an internal reschedule.");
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
    onError: (err: unknown) => {
      const msg =
        formatCleanErrorMessage(err) ||
        (err instanceof Error ? err.message : "") ||
        "Could not reschedule departure.";
      setRescheduleError(msg);
    },
  });

  // Paginated searches per modal
  const upcomingItems: Array<DepartureUpcomingItem | DepartureTodayItem> = todayFilterActive
    ? departure.todayFlights
    : departure.soonToFly;
  const soonPager = usePaginatedSearch(
    upcomingItems,
    (i) => i.applicantName,
    `${activeModal}:${todayFilterActive}`
  );
  const missedPager = usePaginatedSearch(
    departure.missed,
    (i) => i.applicantName,
    String(activeModal)
  );
  const filterExpiryList = React.useCallback(
    (rows: ExpiryDashboardRow[]) => {
      if (expiryFilter === "expired") {
        return rows.filter((r) => r.urgency === "expired");
      }
      if (expiryFilter === "soon7d") {
        return rows.filter((r) => r.daysRemaining !== null && r.daysRemaining >= 0 && r.daysRemaining <= 7);
      }
      return rows;
    },
    [expiryFilter]
  );

  const filteredPassport = React.useMemo(
    () => filterExpiryList(passportExpiry),
    [filterExpiryList, passportExpiry]
  );
  const passportPager = usePaginatedSearch(
    filteredPassport,
    (i) => `${i.applicantName} ${i.passportNumber || ""} ${i.applicantId || ""}`,
    `${activeModal}:${expiryFilter}`
  );
  const filteredMedical = React.useMemo(
    () => filterExpiryList(medicalExpiry),
    [filterExpiryList, medicalExpiry]
  );
  const medicalPager = usePaginatedSearch(
    filteredMedical,
    (i) => `${i.applicantName} ${i.passportNumber || ""} ${i.applicantId || ""}`,
    `${activeModal}:${expiryFilter}`
  );
  const recentPager = usePaginatedSearch(
    musaned.recentlyImported.rows,
    (i) => `${i.applicantName} ${i.agencyName} ${i.employerSponsor || ""}`,
    String(activeModal)
  );
  const notImportedPager = usePaginatedSearch(
    musaned.notImported.rows,
    (i) => `${i.applicantName} ${i.passportNumber || ""}`,
    String(activeModal)
  );
  const lmisIssuedPager = usePaginatedSearch(
    displayedIssuedRows,
    (i) => `${i.applicantName} ${i.passportNumber || ""} ${i.laborId || ""} ${i.stepType || ""}`,
    `${activeModal}:${issuedScopeAll}`
  );
  const lmisPendingPager = usePaginatedSearch(
    lmis.pending,
    (i) => `${i.applicantName} ${i.passportNumber || ""} ${i.stepType || ""}`,
    String(activeModal)
  );
  const lmisOtherPager = usePaginatedSearch(
    lmis.otherChecked,
    (i) => `${i.applicantName} ${i.actualStatus}`,
    String(activeModal)
  );
  const lmisUncheckedPager = usePaginatedSearch(
    lmis.unchecked,
    (i) => `${i.applicantName} ${i.passportNumber || ""} ${i.stepType || ""}`,
    String(activeModal)
  );

  const isMainModalOpen = Boolean(activeModal);

  return (
    <>
      <Dialog open={isMainModalOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          ref={dialogContentRef}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            dialogContentRef.current?.focus();
          }}
          className="w-[min(1100px,94vw)] max-w-[1100px] sm:max-w-[1100px] min-h-[540px] sm:min-h-[600px] max-h-[86vh] p-6 sm:p-8 flex flex-col gap-5 outline-none dark:bg-[#121216] dark:border-[#26262f]"
        >
          {/* 1. SOON TO FLY */}
          {activeModal === "soon_to_fly" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  Soon to fly
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={soonPager.search}
                onSearchChange={soonPager.setSearch}
                page={soonPager.page}
                totalPages={soonPager.totalPages}
                onPageChange={soonPager.setPage}
                extraControls={
                  <Button
                    type="button"
                    size="sm"
                    variant={todayFilterActive ? "default" : "outline"}
                    onClick={() =>
                      setTodayFilterState({
                        modal: activeModal,
                        active: !todayFilterActive,
                      })
                    }
                    className={cn(
                      "h-10 px-4 text-sm font-semibold cursor-pointer transition-colors duration-150",
                      todayFilterActive && "bg-sky-700 hover:bg-sky-800 text-white"
                    )}
                  >
                    Today
                  </Button>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {soonPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    {todayFilterActive
                      ? "No applicants are scheduled to depart today."
                      : "No departures scheduled within the next 7 days."}
                  </div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">
                          {todayFilterActive ? "Departure status" : "Days left"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {soonPager.paged.map((row) => {
                        const daysLeft = "daysLeft" in row ? row.daysLeft : 0;
                        const daysLeftLabel = "daysLeftLabel" in row ? row.daysLeftLabel : "Today";
                        return (
                          <tr key={row.placementName} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                            <td className="py-3.5 px-4">
                              <div className="flex flex-wrap items-center gap-2">
                                <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                                {row.isRescheduled && (
                                  <span className="text-sm font-medium text-sky-700 dark:text-sky-400">
                                    (Rescheduled)
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {todayFilterActive ? (
                                <span
                                  className={cn(
                                    "font-semibold",
                                    row.departureStatus === "Departed"
                                      ? "text-emerald-700 dark:text-emerald-400"
                                      : "text-amber-700 dark:text-amber-400"
                                  )}
                                >
                                  {row.departureStatus}
                                </span>
                              ) : (
                                <span
                                  className={cn(
                                    "font-semibold",
                                    daysLeft === 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : daysLeft <= 2
                                      ? "text-amber-700 dark:text-amber-400"
                                      : "text-sky-700 dark:text-sky-400"
                                  )}
                                >
                                  {daysLeftLabel}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 2. MISSED DEPARTURES */}
          {activeModal === "missed_departures" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-rose-700 dark:text-rose-400">
                  Missed departures
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={missedPager.search}
                onSearchChange={missedPager.setSearch}
                page={missedPager.page}
                totalPages={missedPager.totalPages}
                onPageChange={missedPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {missedPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    No missed departures found.
                  </div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Missed since</th>
                        {canReschedule && <th className="py-3.5 px-4 font-semibold text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {missedPager.paged.map((row) => (
                        <tr key={row.placementName} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td
                            className="py-3.5 px-4 font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap"
                            title={`Scheduled flight date: ${row.missedFullDate}`}
                          >
                            {row.missedSinceLabel}
                          </td>
                          {canReschedule && (
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={
                                    markDepartedMutation.isPending &&
                                    markingPlacement === row.placementName
                                  }
                                  onClick={() => markDepartedMutation.mutate(row)}
                                  className="h-9 px-3.5 text-sm font-semibold border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 cursor-pointer"
                                >
                                  {markDepartedMutation.isPending &&
                                  markingPlacement === row.placementName
                                    ? "Saving..."
                                    : "Mark departed"}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openRescheduleDialog(row)}
                                  className="h-9 px-3.5 text-sm font-semibold border-sky-300 text-sky-800 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-300 cursor-pointer"
                                >
                                  Reschedule
                                </Button>
                              </div>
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
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  Passport expiry
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={passportPager.search}
                onSearchChange={passportPager.setSearch}
                page={passportPager.page}
                totalPages={passportPager.totalPages}
                onPageChange={passportPager.setPage}
                placeholder="Search by applicant name or passport number..."
                extraControls={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(["all", "expired", "soon7d"] as const).map((k) => (
                      <Button
                        key={k}
                        type="button"
                        size="sm"
                        variant={expiryFilter === k ? "default" : "outline"}
                        onClick={() => setExpiryFilter(k)}
                        className={cn(
                          "h-10 px-4 text-sm font-semibold cursor-pointer transition-colors duration-150",
                          expiryFilter === k &&
                            "bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-slate-900 dark:hover:bg-zinc-200"
                        )}
                      >
                        {k === "all"
                          ? "All"
                          : k === "expired"
                          ? "Expired only"
                          : "Next 7 days"}
                      </Button>
                    ))}
                  </div>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {passportPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    No matching passport expiry records.
                  </div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Passport</th>
                        <th className="py-3.5 px-4 font-semibold">Days left</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {passportPager.paged.map((row) => (
                        <tr key={row.applicantId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-3.5 px-4 font-mono whitespace-nowrap">
                            {row.passportNumber || "—"}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <ExpiryDaysLeftCell row={row} />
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
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  Medical expiry
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={medicalPager.search}
                onSearchChange={medicalPager.setSearch}
                page={medicalPager.page}
                totalPages={medicalPager.totalPages}
                onPageChange={medicalPager.setPage}
                placeholder="Search by applicant name or passport number..."
                extraControls={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(["all", "expired", "soon7d"] as const).map((k) => (
                      <Button
                        key={k}
                        type="button"
                        size="sm"
                        variant={expiryFilter === k ? "default" : "outline"}
                        onClick={() => setExpiryFilter(k)}
                        className={cn(
                          "h-10 px-4 text-sm font-semibold cursor-pointer transition-colors duration-150",
                          expiryFilter === k &&
                            "bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-slate-900 dark:hover:bg-zinc-200"
                        )}
                      >
                        {k === "all"
                          ? "All"
                          : k === "expired"
                          ? "Expired only"
                          : "Next 7 days"}
                      </Button>
                    ))}
                  </div>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {medicalPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    No matching medical expiry records.
                  </div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Passport</th>
                        <th className="py-3.5 px-4 font-semibold">Days left</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {medicalPager.paged.map((row) => (
                        <tr key={row.applicantId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-3.5 px-4 font-mono whitespace-nowrap">
                            {row.passportNumber || "—"}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <ExpiryDaysLeftCell row={row} />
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
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-teal-800 dark:text-teal-300">
                  Recently imported
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={recentPager.search}
                onSearchChange={recentPager.setSearch}
                page={recentPager.page}
                totalPages={recentPager.totalPages}
                onPageChange={recentPager.setPage}
                placeholder="Search by applicant, agency, or employee name..."
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {recentPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    No applicants have been imported from Musaned in the last 7 days.
                  </div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Agency name</th>
                        <th className="py-3.5 px-4 font-semibold">Employee name</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {recentPager.paged.map((row) => (
                        <tr key={row.placementName || row.applicantId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 dark:text-zinc-300">
                            {row.agencyName}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-zinc-400">
                            {row.employerSponsor || <span className="text-slate-400">Not supplied</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 6. MUSANED: NOT IMPORTED (backend view: "problem") */}
          {activeModal === "musaned_not_imported" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-amber-800 dark:text-amber-300">
                  Not imported
                </DialogTitle>
              </DialogHeader>

              {musaned.notImported.availability !== "ready" ? (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-5 text-base text-amber-900 dark:text-amber-200 space-y-1.5">
                  <p className="font-semibold">Unavailable</p>
                  <p>{musaned.notImported.unavailableReason}</p>
                </div>
              ) : (
                <>
                  <ModalSearchAndPager
                    search={notImportedPager.search}
                    onSearchChange={notImportedPager.setSearch}
                    page={notImportedPager.page}
                    totalPages={notImportedPager.totalPages}
                    onPageChange={notImportedPager.setPage}
                    placeholder="Search by applicant name or passport number..."
                  />
                  <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                    {notImportedPager.paged.length === 0 ? (
                      <div className="p-12 text-center text-base text-slate-500">
                        No overdue unimported applicants.
                      </div>
                    ) : (
                      <table className="w-full text-base">
                        <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                          <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                            <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                            <th className="py-3.5 px-4 font-semibold">Days since CV generated</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                          {notImportedPager.paged.map((row) => (
                            <tr key={row.applicantId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                              <td className="py-3.5 px-4">
                                <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                              </td>
                              <td className="py-3.5 px-4 font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                                {row.daysSinceCvGenerated} {row.daysSinceCvGenerated === 1 ? "day" : "days"}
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

          {/* 7. LMIS ISSUED */}
          {activeModal === "lmis_issued" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                  {issuedScopeAll ? "LMIS Issued — All" : "LMIS Issued (Last 7 days)"}
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisIssuedPager.search}
                onSearchChange={lmisIssuedPager.setSearch}
                page={lmisIssuedPager.page}
                totalPages={lmisIssuedPager.totalPages}
                onPageChange={lmisIssuedPager.setPage}
                placeholder="Search by applicant name, passport, or Labor ID..."
                extraControls={
                  <Button
                    type="button"
                    size="sm"
                    variant={issuedScopeAll ? "default" : "outline"}
                    onClick={() =>
                      setIssuedScopeState({
                        modal: activeModal,
                        all: !issuedScopeAll,
                      })
                    }
                    className={cn(
                      "h-10 px-4 text-sm font-semibold cursor-pointer transition-colors duration-150",
                      issuedScopeAll && "bg-emerald-700 hover:bg-emerald-800 text-white"
                    )}
                  >
                    {issuedScopeAll
                      ? "Last 7 days"
                      : typeof lmis.issuedAllCount === "number" &&
                          lmis.issuedAllCount > lmis.issued.length
                        ? `View all (${lmis.issuedAllCount})`
                        : "View all"}
                  </Button>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {issuedScopeAll && allIssuedQuery.isLoading ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    Loading all issued LMIS records...
                  </div>
                ) : issuedScopeAll && allIssuedQuery.isError ? (
                  <div className="p-12 text-center text-base text-rose-600 dark:text-rose-400">
                    {formatCleanErrorMessage(allIssuedQuery.error) || "Could not load all issued LMIS records."}
                  </div>
                ) : lmisIssuedPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">
                    {issuedScopeAll
                      ? "No Issued LMIS records right now."
                      : "No LMIS records issued in the last 7 days."}
                  </div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Issue date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {lmisIssuedPager.paged.map((row) => (
                        <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-3.5 px-4 font-mono font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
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

          {/* 8. LMIS PENDING */}
          {activeModal === "lmis_pending" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-amber-700 dark:text-amber-400">
                  LMIS Pending
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisPendingPager.search}
                onSearchChange={lmisPendingPager.setSearch}
                page={lmisPendingPager.page}
                totalPages={lmisPendingPager.totalPages}
                onPageChange={lmisPendingPager.setPage}
                placeholder="Search by applicant name, passport, or step type..."
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {lmisPendingPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">No Pending checked LMIS records.</div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Last checked on</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {lmisPendingPager.paged.map((row) => (
                        <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-3.5 px-4 text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {row.lastChecked ? formatLastCheckedTimestamp(row.lastChecked) : "Not recorded"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* 9. LMIS OTHER STATUSES / NEEDS ATTENTION */}
          {activeModal === "lmis_other" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-rose-700 dark:text-rose-400">
                  LMIS Needs attention
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisOtherPager.search}
                onSearchChange={lmisOtherPager.setSearch}
                page={lmisOtherPager.page}
                totalPages={lmisOtherPager.totalPages}
                onPageChange={lmisOtherPager.setPage}
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                <table className="w-full text-base">
                  <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                    <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                      <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                      <th className="py-3.5 px-4 font-semibold">LMIS status</th>
                      <th className="py-3.5 px-4 font-semibold">Last checked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                    {lmisOtherPager.paged.map((row) => (
                      <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                        <td className="py-3.5 px-4">
                          <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-rose-700 dark:text-rose-400">
                          {row.actualStatus}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                          {row.lastChecked ? formatLastCheckedTimestamp(row.lastChecked) : "Not recorded"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* 10. LMIS UNCHECKED */}
          {activeModal === "lmis_unchecked" && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="text-xl sm:text-2xl font-bold text-amber-800 dark:text-amber-300">
                  LMIS Unchecked
                </DialogTitle>
              </DialogHeader>

              <ModalSearchAndPager
                search={lmisUncheckedPager.search}
                onSearchChange={lmisUncheckedPager.setSearch}
                page={lmisUncheckedPager.page}
                totalPages={lmisUncheckedPager.totalPages}
                onPageChange={lmisUncheckedPager.setPage}
                placeholder="Search by applicant name, passport, or step type..."
              />

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                {lmisUncheckedPager.paged.length === 0 ? (
                  <div className="p-12 text-center text-base text-slate-500">All applicants in this stage have been checked.</div>
                ) : (
                  <table className="w-full text-base">
                    <thead className="bg-slate-50 dark:bg-[#17171d] border-b border-slate-200 dark:border-zinc-800 sticky top-0">
                      <tr className="text-left text-sm text-slate-600 dark:text-zinc-400">
                        <th className="py-3.5 px-4 font-semibold">Applicant name</th>
                        <th className="py-3.5 px-4 font-semibold">Unchecked Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {lmisUncheckedPager.paged.map((row) => (
                        <tr key={row.clearanceStep} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50">
                          <td className="py-3.5 px-4">
                            <ApplicantProfileLink id={row.applicantId} name={row.applicantName} />
                          </td>
                          <td className="py-3.5 px-4 font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {row.uncheckedDuration
                              ? row.uncheckedDuration
                              : row.daysUnchecked === null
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
        <DialogContent
          ref={rescheduleContentRef}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            rescheduleContentRef.current?.focus();
          }}
          className="w-[min(560px,94vw)] max-w-[560px] sm:max-w-[560px] p-6 sm:p-7 gap-4 outline-none dark:bg-[#121216] dark:border-[#26262f]"
        >
          <DialogHeader className="pr-8">
            <DialogTitle className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              Reschedule departure
            </DialogTitle>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              rescheduleMutation.mutate();
            }}
            className="space-y-4 text-sm sm:text-base"
          >
            {rescheduleError && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 p-3 text-rose-800 dark:text-rose-200">
                {rescheduleError}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="reschedule-flight-date" className="text-sm font-semibold">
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
                className="h-11 text-base border-slate-200 dark:border-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/70 dark:focus-visible:ring-zinc-700 focus-visible:border-slate-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <Label className="text-sm font-semibold">
                  Reason category <span className="text-rose-500">*</span>
                </Label>
                <SimpleSelect
                  value={missedCause}
                  onValueChange={(val) => setMissedCause(val === "Internal" ? "Internal" : "Airport")}
                  options={[
                    { value: "Airport", label: "Airport / Airline (No cost)" },
                    { value: "Internal", label: "Internal (Requires fee)" },
                  ]}
                  triggerClassName="h-11 text-base"
                />
              </div>

              {missedCause === "Internal" && (
                <div className="space-y-1.5">
                  <Label htmlFor="reschedule-cost" className="text-sm font-semibold">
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
                    className="h-11 text-base border-slate-200 dark:border-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/70 dark:focus-visible:ring-zinc-700 focus-visible:border-slate-400"
                  />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reschedule-missed-reason" className="text-sm font-semibold">
                Missed Reason <span className="text-rose-500">*</span>
              </Label>
              <Textarea
                id="reschedule-missed-reason"
                required
                rows={3}
                value={missedReason}
                onChange={(e) => setMissedReason(e.target.value)}
                placeholder="Explain why the flight was missed..."
                disabled={rescheduleMutation.isPending}
                className="text-base border-slate-200 dark:border-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/70 dark:focus-visible:ring-zinc-700 focus-visible:border-slate-400"
              />
            </div>

            <DialogFooter className="pt-3 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={rescheduleMutation.isPending}
                onClick={() => setRescheduleTarget(null)}
                className="h-10 px-4 text-sm cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={rescheduleMutation.isPending}
                className="h-10 px-4 text-sm bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer"
              >
                {rescheduleMutation.isPending ? "Rescheduling..." : "Confirm reschedule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
