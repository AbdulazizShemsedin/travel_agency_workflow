"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Search,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
} from "lucide-react";
import {
  listLmisChecksV2,
  type V2LmisCheckRow,
} from "@/lib/api/v2/lmisImport";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import {
  formatReadOnlyLaborId,
  resolveApplicantsLmisStatus,
} from "@/lib/lmis/contractsImport";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { SimpleSelect } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 50;

export function LmisChecksWorkspace({
  corridorFilter = "All",
}: {
  corridorFilter?: string;
}) {
  const router = useRouter();
  const [checkTab, setCheckTab] = React.useState<"unchecked" | "checked" | "all">("all");
  const [issuedFilter, setIssuedFilter] = React.useState<"0" | "1" | "all">("all");
  const [stepTypeFilter, setStepTypeFilter] = React.useState<"" | "LMIS Clearance" | "Kuwait LMIS">(
    () =>
      corridorFilter === "Kuwait"
        ? "Kuwait LMIS"
        : corridorFilter === "Saudi Arabia"
        ? "LMIS Clearance"
        : ""
  );
  const [includeDeparted, setIncludeDeparted] = React.useState(false);

  React.useEffect(() => {
    setStepTypeFilter(
      corridorFilter === "Kuwait"
        ? "Kuwait LMIS"
        : corridorFilter === "Saudi Arabia"
        ? "LMIS Clearance"
        : ""
    );
  }, [corridorFilter]);
  const [searchInput, setSearchInput] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [pageIndex, setPageIndex] = React.useState(0);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPageIndex(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  React.useEffect(() => {
    setPageIndex(0);
  }, [checkTab, issuedFilter, stepTypeFilter, includeDeparted]);

  const query = useQuery({
    queryKey: [
      "v2_lmis_checks",
      checkTab,
      issuedFilter,
      stepTypeFilter,
      debouncedSearch,
      includeDeparted,
      pageIndex,
    ],
    queryFn: () =>
      listLmisChecksV2({
        check_status: checkTab,
        issued: issuedFilter,
        step_type: stepTypeFilter,
        search: debouncedSearch,
        include_departed: includeDeparted ? 1 : 0,
        start: pageIndex * PAGE_SIZE,
        length: PAGE_SIZE,
      }),
    retry: false,
  });

  const summary = query.data?.summary || { total: 0, checked: 0, unchecked: 0 };
  const rows = query.data?.rows || [];
  const hasPrev = pageIndex > 0;
  const hasNext = rows.length === PAGE_SIZE;

  const formatReasons = (raw?: string | string[] | null) => {
    if (!raw) return "";
    return Array.isArray(raw) ? raw.join(", ") : String(raw);
  };

  return (
    <div className="space-y-4">
      {/* Header & Summary Tabs */}
      <div className="rounded-xl border border-slate-200 dark:border-[#24242c] bg-white dark:bg-[#121216] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
              <FileCheck2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                LMIS Check Tracking
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Tracks whether LMIS status has been synchronized from the portal (&ldquo;Checked&rdquo; is not &ldquo;Issued&rdquo;). Unchecked &amp; oldest open steps appear first.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className="h-8 px-2.5 text-xs gap-1.5"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
            Refresh
          </Button>
        </div>

        {/* Checked / Unchecked / All Tabs driven by summary counts */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#1b1b22] border border-slate-200 dark:border-zinc-800">
            {[
              { id: "unchecked" as const, label: "Unchecked", count: summary.unchecked ?? summary.not_checked ?? 0 },
              { id: "checked" as const, label: "Checked", count: summary.checked },
              { id: "all" as const, label: "All", count: summary.total },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setCheckTab(t.id)}
                className={cn(
                  "px-3 py-1.5 rounded-md text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer",
                  checkTab === t.id
                    ? "bg-white dark:bg-[#121216] text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900"
                )}
              >
                <span>{t.label}</span>
                <span className="font-mono text-[10.5px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                  {t.count}
                </span>
              </button>
            ))}
          </div>

          {/* Server-Side Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Name, passport, Labor ID..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <div className="min-w-[125px]">
              <SimpleSelect
                value={issuedFilter}
                onValueChange={(v) => setIssuedFilter(v as "0" | "1" | "all")}
                options={[
                  { value: "0", label: "Not Issued Only" },
                  { value: "1", label: "Issued Only" },
                  { value: "all", label: "All Issued States" },
                ]}
                triggerClassName="h-8 px-2.5 text-xs bg-white dark:bg-[#1a1a20]"
                aria-label="Filter by Issued state"
              />
            </div>

            <div className="min-w-[135px]">
              <SimpleSelect
                value={stepTypeFilter}
                onValueChange={(v) =>
                  setStepTypeFilter(v as "" | "LMIS Clearance" | "Kuwait LMIS")
                }
                options={[
                  { value: "", label: "All Corridors" },
                  { value: "LMIS Clearance", label: "Saudi (LMIS Clearance)" },
                  { value: "Kuwait LMIS", label: "Kuwait (Kuwait LMIS)" },
                ]}
                triggerClassName="h-8 px-2.5 text-xs bg-white dark:bg-[#1a1a20]"
                aria-label="Filter by LMIS step type"
              />
            </div>

            <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-300 cursor-pointer select-none px-2">
              <input
                type="checkbox"
                checked={includeDeparted}
                onChange={(e) => setIncludeDeparted(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-700"
              />
              <span>Include Departed</span>
            </label>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-[#24242c] bg-white dark:bg-[#121216] overflow-hidden">
        {query.isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading LMIS check queue...</span>
          </div>
        ) : query.isError ? (
          <div className="p-4 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{formatCleanErrorMessage(query.error)}</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-2.5">
            <div>No LMIS steps match the current filter.</div>
            {(checkTab !== "all" || issuedFilter !== "all" || stepTypeFilter !== "" || !includeDeparted || Boolean(debouncedSearch)) && (
              <div className="flex items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCheckTab("all");
                    setIssuedFilter("all");
                    setStepTypeFilter("");
                    setIncludeDeparted(true);
                    setSearchInput("");
                    setDebouncedSearch("");
                  }}
                  className="h-7 px-2.5 text-[11px]"
                >
                  Show all LMIS steps (including Departed)
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-slate-50 dark:bg-[#191921] border-b border-slate-200 dark:border-zinc-800 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Applicant &amp; Passport</th>
                  <th className="py-2.5 px-3">Labor ID</th>
                  <th className="py-2.5 px-3">Step / Placement</th>
                  <th className="py-2.5 px-3">Check Status</th>
                  <th className="py-2.5 px-3">LMIS Status</th>
                  <th className="py-2.5 px-3">LMIS Issue Date</th>
                  <th className="py-2.5 px-3 text-right">Days Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {rows.map((r: V2LmisCheckRow) => {
                  const isChecked = String(r.lmis_check_status).toLowerCase() === "checked";
                  const resolvedStatus = resolveApplicantsLmisStatus({
                    lmis_status: r.lmis_status,
                    step_status: r.step_status,
                  });
                  const isIssued = resolvedStatus.toUpperCase() === "ISSUED";
                  const isRejected = resolvedStatus.toUpperCase() === "REJECTED";
                  const lmisLabel = resolvedStatus === "—" ? "Unavailable" : resolvedStatus;
                  const reasons = formatReasons(r.lmis_rejection_reasons);
                  return (
                    <tr
                      key={r.clearance_step}
                      onClick={() =>
                        r.applicant &&
                        router.push(`/applicants/${encodeURIComponent(r.applicant)}/follow-up`)
                      }
                      className="hover:bg-slate-50/70 dark:hover:bg-[#181822] cursor-pointer align-top"
                    >
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white uppercase">
                          {r.full_name || r.applicant || "—"}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {r.passport_number || "No passport"} • {r.destination_country || "—"}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 dark:text-zinc-300">
                        {formatReadOnlyLaborId(r.labor_id)}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-800 dark:text-zinc-200">
                          {r.step_type}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {r.clearance_step}
                          {r.placement ? ` • ${r.placement} (${r.placement_status || "—"})` : ""}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] font-semibold gap-1",
                            isChecked
                              ? "border-sky-300 text-sky-800 bg-sky-50 dark:bg-sky-950/30 dark:text-sky-300"
                              : "border-amber-300 text-amber-800 bg-amber-50 dark:bg-amber-950/30 dark:text-amber-300"
                          )}
                        >
                          {isChecked ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <Clock className="h-3 w-3" />
                          )}
                          {isChecked ? "Checked" : "Unchecked"}
                        </Badge>
                        {r.lmis_checked_on && (
                          <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                            {String(r.lmis_checked_on).slice(0, 16)}
                            {r.lmis_checked_via ? ` • ${r.lmis_checked_via}` : ""}
                          </div>
                        )}
                        {r.lmis_checked_by && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                            by {r.lmis_checked_by}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 max-w-xs">
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] font-semibold",
                            isIssued
                              ? "border-emerald-300 bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                              : isRejected
                              ? "border-rose-300 bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
                              : resolvedStatus === "—"
                              ? "border-slate-200 text-slate-500 dark:border-zinc-700 dark:text-zinc-400"
                              : "border-blue-300 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                          )}
                        >
                          {lmisLabel}
                        </Badge>
                        {reasons && (
                          <div className="text-[10px] text-rose-700 dark:text-rose-300 mt-0.5">
                            Reasons: {reasons}
                          </div>
                        )}
                        {r.lmis_other_status && (
                          <div className="text-[10px] text-slate-600 dark:text-zinc-400 mt-0.5">
                            Note: {r.lmis_other_status}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 dark:text-zinc-300">
                        {r.lmis_issue_date ? String(r.lmis_issue_date).split(" ")[0] : ""}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-slate-800 dark:text-zinc-200">
                        {typeof r.days_open === "number" ? `${r.days_open}d` : "—"}
                        {r.date_started && (
                          <div className="text-[10px] font-normal text-slate-400">
                            {String(r.date_started).split(" ")[0]}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between text-xs text-slate-500">
          <span>
            Showing {pageIndex * PAGE_SIZE + (rows.length > 0 ? 1 : 0)}–{pageIndex * PAGE_SIZE + rows.length}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasPrev}
              onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
              className="h-7 px-2 text-xs"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasNext}
              onClick={() => setPageIndex((p) => p + 1)}
              className="h-7 px-2 text-xs"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
