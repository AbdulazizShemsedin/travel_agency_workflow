"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { dispatchLmisStatusToasts } from "@/components/notifications/LmisImportNotificationWatcher";
import {
  buildLmisStatusToastPayloads,
  extractLmisStatusChangesFromReport,
} from "@/lib/notifications/lmisStatusNotifications";
import {
  FileCheck2,
  ClipboardPaste,
  Upload,
  CheckCircle2,
  AlertTriangle,
  History,
  Loader2,
  RefreshCw,
  Info,
  XCircle,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  newLmisBatchId,
  parseLmisContractsInput,
  type ParsedLmisContractsInput,
} from "@/lib/lmis/contractsImport";
import {
  getLmisImportV2,
  importLmisContractsV2,
  importLmisReportV2,
  listLmisImportsV2,
  type LmisImportHistoryResult,
  type LmisImportResult,
  type V2LmisImport,
  type V2LmisImportRow,
  type V2LmisImportSummary,
  type V2LmisReportImport,
} from "@/lib/api/v2/lmisImport";
import { Textarea } from "@/components/ui/textarea";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";

interface LmisBulkImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: "import" | "history";
  initialExpandedImport?: string | null;
  initialPackageText?: string | null;
  onInitialPackageConsumed?: () => void;
  onImportCompleted?: () => void;
}

const RESULTS: ReadonlyArray<{ key: LmisImportHistoryResult; label: string; className: string }> = [
  {
    key: "issued",
    label: "Issued",
    className: "border-emerald-300 dark:border-emerald-800 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300",
  },
  {
    key: "checked",
    label: "Checked",
    className: "border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300",
  },
  {
    key: "changed",
    label: "Updated",
    className: "border-emerald-300 dark:border-emerald-800 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300",
  },
  {
    key: "updated",
    label: "Updated",
    className: "border-emerald-300 dark:border-emerald-800 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300",
  },
  {
    key: "labor_id_replaced",
    label: "Updated — Labor ID replaced",
    className: "border-emerald-300 dark:border-emerald-800 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300",
  },
  {
    key: "already_changed",
    label: "Already Issued",
    className: "border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300",
  },
  {
    key: "already_issued",
    label: "Already Issued",
    className: "border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300",
  },
  {
    key: "not_found",
    label: "Not found",
    className: "border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300",
  },
  {
    key: "ambiguous",
    label: "Ambiguous",
    className: "border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
  },
  {
    key: "needs_attention",
    label: "Needs review",
    className: "border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
  },
  {
    key: "needs_review",
    label: "Needs review",
    className: "border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
  },
  {
    key: "labor_id_conflict",
    label: "Labor ID conflict",
    className: "border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300",
  },
  {
    key: "no_issued_evidence",
    label: "No Issued evidence",
    className: "border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
  },
  {
    key: "invalid",
    label: "Invalid",
    className: "border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300",
  },
  {
    key: "failed",
    label: "Failed",
    className: "border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300",
  },
];

function ResultCounts({ summary }: { summary: V2LmisImportSummary }) {
  const nonZero = RESULTS.filter((r) => (summary[r.key] ?? 0) > 0);
  const shown =
    nonZero.length > 0
      ? nonZero
      : RESULTS.filter((r) => ["changed", "already_changed", "not_found", "needs_attention"].includes(r.key));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((r) => (
        <Badge key={r.key} variant="outline" className={cn("text-[10px] font-semibold", r.className)}>
          {r.label}: {summary[r.key] ?? 0}
        </Badge>
      ))}
    </div>
  );
}

/** The rows grouped with action-needed outcomes first. */
function ResultRows({ rows }: { rows: V2LmisImportRow[] }) {
  const order: LmisImportHistoryResult[] = [
    "needs_attention",
    "needs_review",
    "ambiguous",
    "labor_id_conflict",
    "no_issued_evidence",
    "issued_in_lmis",
    "invalid",
    "failed",
    "not_found",
    "issued",
    "changed",
    "updated",
    "labor_id_replaced",
    "checked",
    "already_changed",
    "already_issued",
  ];
  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#26262f] overflow-auto max-h-72 bg-white dark:bg-[#101014]">
      <table className="w-full text-left border-collapse text-[11px]">
        <thead className="sticky top-0 bg-slate-50 dark:bg-[#191921] border-b border-slate-200 dark:border-zinc-800 text-[10px] uppercase text-slate-500 z-10">
          <tr>
            <th className="py-2 px-2.5">#</th>
            <th className="py-2 px-2.5">Passport No</th>
            <th className="py-2 px-2.5">Labor Name (LMIS)</th>
            <th className="py-2 px-2.5">Labor ID</th>
            <th className="py-2 px-2.5">Job Position</th>
            <th className="py-2 px-2.5">Our Applicant</th>
            <th className="py-2 px-2.5">Details</th>
          </tr>
        </thead>
        {order.map((key) => {
          const group = rows.filter((r) => r.result === key);
          const meta = RESULTS.find((r) => r.key === key);
          if (!group.length || !meta) return null;
          return (
            <tbody key={key} className="divide-y divide-slate-100 dark:divide-zinc-800">
              <tr className="bg-slate-50/70 dark:bg-[#16161d]">
                <th colSpan={7} scope="rowgroup" className="py-1.5 px-2.5">
                  <Badge variant="outline" className={cn("text-[10px] font-semibold", meta.className)}>
                    {meta.label} ({group.length})
                  </Badge>
                </th>
              </tr>
              {group.map((r) => {
                const prevLaborId = (r.previous_labor_id || r.old_labor_id || "").trim();
                const hasLaborIdReplacement = Boolean(
                  (r.labor_id_replaced || (prevLaborId && r.labor_id && prevLaborId !== r.labor_id)) &&
                    prevLaborId &&
                    r.labor_id
                );
                return (
                <tr key={r.line}>
                  <td className="py-1.5 px-2.5 font-mono text-slate-400">{r.line}</td>
                  <td className="py-1.5 px-2.5 font-mono font-semibold">{r.passport_number || "—"}</td>
                  <td className="py-1.5 px-2.5">{r.labor_name || "—"}</td>
                  <td className="py-1.5 px-2.5 font-mono">
                    {hasLaborIdReplacement ? `${prevLaborId} → ${r.labor_id}` : r.labor_id || "—"}
                  </td>
                  <td className="py-1.5 px-2.5">{r.job_position || "—"}</td>
                  <td className="py-1.5 px-2.5">
                    {r.applicant ? (
                      <>
                        <span className="font-semibold text-slate-800 dark:text-zinc-200 block">{r.full_name}</span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {r.applicant}
                          {r.placement ? ` • ${r.placement}` : ""}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-1.5 px-2.5 max-w-xs text-slate-600 dark:text-zinc-300">
                    {hasLaborIdReplacement && (
                      <span className="block font-medium text-emerald-700 dark:text-emerald-300">
                        Labor ID corrected: {prevLaborId} → {r.labor_id}
                      </span>
                    )}
                    {r.labor_id_conflict && r.result !== "labor_id_conflict" && (
                      <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-semibold text-[10px]">
                        Labor ID conflict
                      </span>
                    )}
                    {r.result === "changed" && r.already_issued && !r.issued_now && (
                      <span className="block text-sky-700 dark:text-sky-300 text-[10.5px]">
                        Already Issued (step status unchanged)
                      </span>
                    )}
                    {r.reason ||
                      (r.result === "already_changed" || r.result === "already_issued"
                        ? "This applicant is already marked as Issued. No update was necessary."
                        : r.result === "not_found"
                        ? "No matching applicant was found. Please verify the applicant information."
                        : r.result === "ambiguous"
                        ? "Multiple possible matches were found. This record requires review."
                        : r.result === "labor_id_conflict"
                        ? "Extracted Labor ID belongs to a different applicant; nothing was transferred."
                        : r.previous_status
                          ? `LMIS: ${r.previous_status} → Issued`
                          : "—")}
                    {r.warnings.map((w) => (
                      <span key={w} className="block text-amber-700 dark:text-amber-400">
                        {w}
                      </span>
                    ))}
                  </td>
                </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function HistoryRows({ name }: { name: string }) {
  const query = useQuery({
    queryKey: ["v2_lmis_import", name],
    queryFn: () => getLmisImportV2(name),
    staleTime: Infinity, // a saved import never changes
  });
  if (query.isError) return <p className="text-rose-700 dark:text-rose-300">{formatCleanErrorMessage(query.error)}</p>;
  if (!query.data) return <Loader2 className="h-4 w-4 animate-spin text-slate-500" />;
  return <ResultRows rows={query.data.rows} />;
}

export function LmisBulkImportModal({
  open,
  onOpenChange,
  initialTab = "import",
  initialExpandedImport = null,
  initialPackageText = null,
  onInitialPackageConsumed,
  onImportCompleted,
}: LmisBulkImportModalProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = React.useState<"import" | "report" | "history">(
    initialExpandedImport ? "history" : initialTab
  );
  const [pasted, setPasted] = React.useState<ParsedLmisContractsInput | null>(null);
  const [pasteError, setPasteError] = React.useState<string | null>(null);
  // Kept strictly in component memory until user confirms or cancels so confirmation replays the identical batch.
  const [batchId, setBatchId] = React.useState("");
  const [preview, setPreview] = React.useState<V2LmisImport | null>(null);
  const [importResult, setImportResult] = React.useState<V2LmisImport | null>(null);
  const [reportText, setReportText] = React.useState("");
  const [reportPreview, setReportPreview] = React.useState<V2LmisReportImport | null>(null);
  const [reportResult, setReportResult] = React.useState<V2LmisReportImport | null>(null);
  const [reportError, setReportError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"preview" | "import" | null>(null);
  const [expandedImport, setExpandedImport] = React.useState<string | null>(initialExpandedImport);

  React.useEffect(() => {
    if (open) {
      setActiveTab(initialExpandedImport ? "history" : initialTab);
      if (initialExpandedImport) {
        setExpandedImport(initialExpandedImport);
      }
    }
  }, [open, initialTab, initialExpandedImport]);

  const historyQuery = useQuery({
    queryKey: ["v2_lmis_imports"],
    queryFn: listLmisImportsV2,
    enabled: open && activeTab === "history",
    retry: false,
  });

  // After fixing what needed attention: the same records as a new batch, or the server repeats the first result.
  const checkAgain = () => {
    const id = newLmisBatchId();
    setBatchId(id);
    setPreview(null);
    setImportResult(null);
    void run(true, pasted, id);
  };

  const run = async (dryRun: boolean, input = pasted, id = batchId) => {
    if (!input || busy) return;
    setBusy(dryRun ? "preview" : "import");
    try {
      const res = await importLmisContractsV2({
        batchId: id,
        extractedAt: input.extractedAt,
        sourceMode: input.sourceMode,
        records: input.rows,
        dryRun,
      });
      // A batch that was already imported answers with its first result, for a dry run too.
      if (dryRun && !res.replayed) {
        setPreview(res);
        return;
      }
      setImportResult(res);
      if (res.replayed) {
        toast.info("This batch was already imported. Nothing was changed.");
      }
      await Promise.all(
        [
          "operational_workspace_v2",
          "v2_clearance_steps_queue",
          "v2_clearance_queue",
          "v2_clearance_grid",
          "applicants",
          "applicant",
          "placements",
          "placement",
          "clearance_steps_for_applicant",
          "placement_clearance_steps",
          "applicants-placement-join",
          "v2_lmis_imports",
          "v2_lmis_checks",
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
      );
      onImportCompleted?.();
    } catch (err) {
      toast.error(formatCleanErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const loadPasted = React.useCallback(
    (text: string) => {
      if (busy) return;
      const input = parseLmisContractsInput(text);
      setPreview(null);
      setImportResult(null);
      if (input.rows.length === 0 || input.parseErrors.length > 0) {
        setPasted(null);
        setPasteError(
          input.parseErrors.length > 0
            ? input.parseErrors.join(" ")
            : "No LMIS records found. Use the extension on the LMIS Contracts table or Applicant Detail page, then paste or transfer here."
        );
        return;
      }
      const id = input.batchId || newLmisBatchId();
      setPasted(input);
      setBatchId(id);
      setPasteError(null);
      void run(true, input, id);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy]
  );

  React.useEffect(() => {
    if (!open || !initialPackageText) return;
    setActiveTab("import");
    loadPasted(initialPackageText);
    onInitialPackageConsumed?.();
  }, [open, initialPackageText, loadPasted, onInitialPackageConsumed]);

  const handlePasteFromClipboard = async () => {
    try {
      loadPasted(await navigator.clipboard.readText());
    } catch {
      setPasteError("The browser blocked the clipboard. Press Ctrl+V on your keyboard instead.");
    }
  };

  const runReport = async (dryRun: boolean) => {
    const cleanReport = reportText.trim();
    if (!cleanReport || busy) return;
    setReportError(null);
    setBusy(dryRun ? "preview" : "import");
    try {
      const res = await importLmisReportV2({ report: cleanReport, dryRun });
      if (dryRun) {
        setReportPreview(res);
        setReportResult(null);
      } else {
        setReportResult(res);
        const reportTransitions = extractLmisStatusChangesFromReport(res, `report-${Date.now()}`);
        if (reportTransitions.length > 0) {
          dispatchLmisStatusToasts(
            buildLmisStatusToastPayloads(reportTransitions),
            (href) => router.push(href)
          );
        }
        await Promise.all(
          [
            "operational_workspace_v2",
            "v2_clearance_steps_queue",
            "v2_clearance_queue",
            "v2_clearance_grid",
            "applicants",
            "applicant",
            "placements",
            "placement",
            "clearance_steps_for_applicant",
            "placement_clearance_steps",
            "applicants-placement-join",
            "v2_lmis_checks",
          ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
        );
        onImportCompleted?.();
      }
    } catch (err) {
      const msg = formatCleanErrorMessage(err);
      setReportError(msg);
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onPaste={(e) => {
          if (activeTab === "import") loadPasted(e.clipboardData.getData("text"));
        }}
        className="max-w-5xl max-h-[90vh] flex flex-col p-0 overflow-hidden bg-white dark:bg-[#131318] border border-slate-200 dark:border-[#26262f]">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-slate-100 dark:border-[#22222b] shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                <FileCheck2 className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-slate-900 dark:text-white">
                  Import Issued Records from LMIS
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Bulk-process records extracted from the Ethiopian LMIS Contracts table. Preview first, then confirm.
                </DialogDescription>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-3 flex-wrap">
            <button
              type="button"
              onClick={() => setActiveTab("import")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer",
                activeTab === "import"
                  ? "bg-emerald-800 text-white shadow-xs"
                  : "bg-slate-100 dark:bg-[#1d1d26] text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-[#252530]"
              )}
            >
              <Upload className="h-3.5 w-3.5" />
              Contracts Import (Issued)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("report")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer",
                activeTab === "report"
                  ? "bg-emerald-800 text-white shadow-xs"
                  : "bg-slate-100 dark:bg-[#1d1d26] text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-[#252530]"
              )}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Status Report Import
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer",
                activeTab === "history"
                  ? "bg-emerald-800 text-white shadow-xs"
                  : "bg-slate-100 dark:bg-[#1d1d26] text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-[#252530]"
              )}
            >
              <History className="h-3.5 w-3.5" />
              Import History
            </button>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4 text-xs">
          {activeTab === "import" ? (
            <>
              {/* Process Explanation */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#26262f] flex items-start gap-2.5">
                <Info className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-[11px] text-slate-600 dark:text-zinc-300 leading-relaxed">
                  <strong>How this works:</strong> Membership in the LMIS <strong>Contracts</strong> table indicates the applicant&apos;s Ethiopian LMIS clearance is <strong>Issued</strong>. Rows are matched by <strong>Passport No</strong>. Ethiopian LMIS is authoritative for matched applicants (updating new or changed Labor IDs and mapped LMIS fields), while cross-applicant Labor ID conflicts are blocked for review.
                </div>
              </div>

              {/* Source Metadata Banner (Mode A / Mode B + Evidence held in memory for confirmation) */}
              {pasted && (
                <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 space-y-1 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                      <span>
                        Source:{" "}
                        {pasted.sourceMode === "applicant_detail"
                          ? "LMIS Applicant Detail"
                          : "LMIS Contracts Table"}
                      </span>
                    </div>
                    {batchId && <span className="font-mono text-[10px] text-slate-500">Batch: {batchId}</span>}
                  </div>
                  {pasted.sourceEvidence?.issued_date && (
                    <p className="text-emerald-800 dark:text-emerald-300">
                      Issued milestone confirmed on {pasted.sourceEvidence.issued_date}.
                    </p>
                  )}
                  {pasted.sourceEvidence?.needs_additional_verification && (
                    <p className="text-amber-800 dark:text-amber-300 font-semibold">
                      Some applicant identification information is missing. Additional verification is required before matching.
                    </p>
                  )}
                </div>
              )}

              {/* The one action: paste what the extension copied, which opens the preview */}
              <div className="flex flex-col items-center gap-2 text-center">
                <Button
                  type="button"
                  onClick={handlePasteFromClipboard}
                  disabled={Boolean(busy)}
                  className={cn(
                    "h-12 px-8 text-sm font-bold gap-2 bg-emerald-800 hover:bg-emerald-900 text-white shadow-lg",
                    !pasted && "ring-4 ring-emerald-300/70 dark:ring-emerald-700/60 animate-pulse"
                  )}
                >
                  {busy === "preview" ? <Loader2 className="h-5 w-5 animate-spin" /> : <ClipboardPaste className="h-5 w-5" />}
                  {busy === "preview"
                    ? "Checking records..."
                    : pasted
                    ? "Paste again"
                    : "Paste copied LMIS records"}
                </Button>
                {!pasted && (
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    First copy the table on the LMIS website with the extension, then click this button.
                  </p>
                )}
              </div>

              {pasteError && (
                <div role="alert" className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300 text-[11px] flex items-start gap-2">
                  <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>{pasteError}</div>
                </div>
              )}

              {importResult ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                      {importResult.complete ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                      )}
                      {importResult.replayed
                        ? `Already imported on ${importResult.imported_on.slice(0, 16)}. Nothing was changed now.`
                        : "Import completed"}
                    </div>
                    <ResultCounts summary={importResult.summary} />
                  </div>
                  {importResult.message && (
                    <p className="text-[11px] text-slate-600 dark:text-zinc-300">{importResult.message}</p>
                  )}
                  <ResultRows rows={importResult.rows} />
                </div>
              ) : preview ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-zinc-200">
                      Preview ({preview.summary.total} record{preview.summary.total === 1 ? "" : "s"}) — nothing is saved yet
                    </span>
                    <ResultCounts summary={preview.summary} />
                  </div>
                  {preview.message && (
                    <p className="text-[11px] text-slate-600 dark:text-zinc-300">{preview.message}</p>
                  )}
                  <ResultRows rows={preview.rows} />
                </div>
              ) : null}
            </>
          ) : activeTab === "report" ? (
            /* GENERAL LMIS STATUS REPORT IMPORT (`import_lmis_report`) */
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-900/50 flex items-start gap-2.5">
                <Info className="h-4 w-4 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
                <div className="text-[11px] text-slate-700 dark:text-zinc-300 leading-relaxed">
                  <strong>Status Report Import:</strong> Marks checked records and records <strong>Issued</strong> updates when <code>status</code> is Issued with a Labor ID (non-Issued statuses only update check status without overwriting LMIS status).
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-zinc-300">
                    Copied LMIS Report Page (Text or JSON)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(busy)}
                      onClick={async () => {
                        try {
                          const txt = await navigator.clipboard.readText();
                          setReportText(txt);
                          setReportPreview(null);
                          setReportResult(null);
                        } catch {
                          setReportError("Clipboard access blocked; paste directly into the box.");
                        }
                      }}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      <ClipboardPaste className="h-3 w-3 mr-1" />
                      Paste Clipboard
                    </Button>
                  </div>
                </div>
                <Textarea
                  rows={5}
                  value={reportText}
                  onChange={(e) => {
                    setReportText(e.target.value);
                    setReportPreview(null);
                    setReportResult(null);
                  }}
                  placeholder="Paste full copied LMIS status report text or JSON rows here..."
                  className="text-xs font-mono"
                />
              </div>

              {reportError && (
                <div role="alert" className="p-2.5 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-800 text-[11px] flex items-start gap-2">
                  <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{reportError}</span>
                </div>
              )}

              {(reportResult || reportPreview) && (() => {
                const activeRep = reportResult || reportPreview!;
                return (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200">
                        {reportResult
                          ? "Status report applied"
                          : `Dry-Run Preview (${activeRep.summary.rows} row${activeRep.summary.rows === 1 ? "" : "s"}, format: ${activeRep.format})`}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant="outline" className="text-[10px]">
                          Checked: {activeRep.summary.checked ?? 0}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="text-[10px] border-emerald-300 text-emerald-800 dark:text-emerald-300"
                        >
                          Issued: {activeRep.summary.issued ?? 0}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          Not found: {activeRep.summary.not_found ?? 0}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] border-amber-300 text-amber-800">
                          Issued (no Labor ID): {activeRep.summary.issued_in_lmis ?? 0}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] border-rose-300 text-rose-800">
                          Needs attention: {activeRep.summary.needs_attention ?? 0}
                        </Badge>
                      </div>
                    </div>

                    {(activeRep.summary.issued_in_lmis ?? 0) > 0 && (
                      <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50/80 text-amber-900 text-[11px]">
                        One or more rows show Issued in LMIS without a Labor ID (<code>issued_in_lmis</code>). Include a valid Labor ID or open the LMIS Contracts table via <strong>Contracts Import (Issued)</strong>.
                      </div>
                    )}

                    {activeRep.unmapped_columns.length > 0 && (
                      <div className="p-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#16161c] text-[10.5px] text-slate-600 dark:text-zinc-400">
                        <strong>Ignored columns:</strong> {activeRep.unmapped_columns.join(", ")}
                      </div>
                    )}

                    <div className="rounded-xl border border-slate-200 dark:border-[#26262f] overflow-auto max-h-64 bg-white dark:bg-[#101014]">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-[#191921] border-b border-slate-200 dark:border-zinc-800 text-[10px] uppercase text-slate-500">
                          <tr>
                            <th className="py-2 px-2">#</th>
                            <th className="py-2 px-2">Passport / Applicant</th>
                            <th className="py-2 px-2">Read from LMIS</th>
                            <th className="py-2 px-2">Mapped Status</th>
                            <th className="py-2 px-2">Check</th>
                            <th className="py-2 px-2">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                          {activeRep.rows.map((rr) => (
                            <tr key={`${rr.line}-${rr.passport_number}`} className="align-top">
                              <td className="py-1.5 px-2 font-mono text-slate-400">{rr.line}</td>
                              <td className="py-1.5 px-2">
                                <div className="font-mono font-semibold">{rr.passport_number || "—"}</div>
                                <div className="text-[10px] text-slate-600 dark:text-zinc-300">
                                  {rr.full_name || rr.name || "—"}
                                </div>
                              </td>
                              <td className="py-1.5 px-2 max-w-[180px]">
                                <div className="font-medium text-slate-800 dark:text-zinc-200">
                                  {rr.report_status || "—"}
                                </div>
                                {rr.report_reason && (
                                  <div className="text-[10px] text-slate-500">{rr.report_reason}</div>
                                )}
                                {rr.source_text && (
                                  <div className="text-[10px] font-mono text-slate-400 truncate" title={rr.source_text}>
                                    {rr.source_text}
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2">
                                <span className="font-semibold">{rr.lmis_status || "—"}</span>
                                {rr.previous_lmis_status && (
                                  <span className="block text-[10px] text-slate-400">
                                    prev: {rr.previous_lmis_status}
                                  </span>
                                )}
                                {rr.lmis_issue_date && (
                                  <span className="block text-[10px] font-mono text-emerald-700 dark:text-emerald-300">
                                    issued: {rr.lmis_issue_date}
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-2">
                                <Badge variant="outline" className="text-[10px]">
                                  {rr.lmis_check_status === "checked" ? "Checked" : "Unchecked"}
                                </Badge>
                                {rr.was_checked && (
                                  <div className="text-[10px] text-slate-500 mt-0.5">Marked checked</div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 max-w-xs space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1">
                                  <Badge variant="outline" className="text-[10px]">{rr.result}</Badge>
                                  {rr.labor_id_conflict && (
                                    <Badge variant="outline" className="text-[10px] border-rose-300 text-rose-700 dark:text-rose-300">
                                      Labor ID conflict
                                    </Badge>
                                  )}
                                </div>
                                {rr.labor_id_replaced &&
                                  rr.previous_labor_id &&
                                  rr.labor_id &&
                                  rr.previous_labor_id !== rr.labor_id && (
                                    <div className="text-[10px] text-emerald-700 dark:text-emerald-300">
                                      Labor ID corrected: {rr.previous_labor_id} → {rr.labor_id}
                                    </div>
                                  )}
                                {rr.reason && <div className="text-[10px] text-slate-600 dark:text-zinc-300">{rr.reason}</div>}
                                {(rr.warnings || []).map((w) => (
                                  <div key={w} className="text-[10px] text-amber-700">{w}</div>
                                ))}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            /* IMPORT HISTORY TAB */
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Previous LMIS Contracts imports, newest first.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => historyQuery.refetch()}
                  disabled={historyQuery.isFetching}
                  className="h-7 px-2.5 text-[11px] gap-1.5"
                >
                  <RefreshCw className={cn("h-3 w-3", historyQuery.isFetching && "animate-spin")} />
                  Refresh
                </Button>
              </div>

              {historyQuery.isLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading import history...</span>
                </div>
              ) : historyQuery.isError ? (
                <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/25 text-amber-900 dark:text-amber-200 text-[11px] flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    {formatCleanErrorMessage(historyQuery.error)}
                  </div>
                </div>
              ) : !historyQuery.data || historyQuery.data.length === 0 ? (
                <div className="py-10 text-center text-slate-500 border border-dashed border-slate-200 dark:border-zinc-800 rounded-xl">
                  No bulk LMIS import batches have been recorded yet.
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-[#26262f] overflow-hidden">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="bg-slate-50 dark:bg-[#191921] border-b border-slate-200 dark:border-zinc-800 text-[10px] uppercase text-slate-500">
                      <tr>
                        <th className="py-2 px-3">Import Date</th>
                        <th className="py-2 px-3">Staff Member</th>
                        <th className="py-2 px-3 text-right">Records</th>
                        <th className="py-2 px-3">Result</th>
                        <th className="py-2 px-3 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                      {historyQuery.data.map((item) => {
                        const isExpanded = expandedImport === item.name;
                        return (
                          <React.Fragment key={item.name}>
                            <tr className="hover:bg-slate-50/70 dark:hover:bg-[#181822]">
                              <td className="py-2 px-3 font-mono">{String(item.imported_on).slice(0, 16)}</td>
                              <td className="py-2 px-3">{item.imported_by}</td>
                              <td className="py-2 px-3 text-right font-mono">{item.total}</td>
                              <td className="py-2 px-3">
                                <ResultCounts summary={item.summary} />
                              </td>
                              <td className="py-2 px-3 text-right">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-expanded={isExpanded}
                                  onClick={() => setExpandedImport(isExpanded ? null : item.name)}
                                  className="h-6 px-2 text-[10px]"
                                >
                                  {isExpanded ? "Hide" : "Rows"}
                                  {isExpanded ? <ChevronUp className="h-3 w-3 ml-1" /> : <ChevronDown className="h-3 w-3 ml-1" />}
                                </Button>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr>
                                <td colSpan={5} className="bg-slate-50/80 dark:bg-[#101015] p-3">
                                  <HistoryRows name={item.name} />
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="px-6 py-3.5 border-t border-slate-100 dark:border-[#22222b] bg-slate-50/50 dark:bg-[#111116] shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-8 px-3 text-xs"
          >
            Close
          </Button>
          {activeTab === "import" && importResult && (importResult.replayed || !importResult.complete) && (
            <Button type="button" variant="outline" size="sm" onClick={checkAgain} className="h-8 px-3 text-xs">
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Check again
            </Button>
          )}
          {activeTab === "import" && !importResult && pasted && (
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => run(!preview)}
              className="h-8 px-4 text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              {busy === "preview"
                ? "Checking..."
                : busy === "import"
                  ? "Importing..."
                  : preview
                    ? `Confirm Import (${(preview.summary.changed ?? 0) + (preview.summary.updated ?? 0) + (preview.summary.labor_id_replaced ?? 0)} to update)`
                    : "Preview again"}
            </Button>
          )}
          {activeTab === "report" && !reportResult && reportText.trim() && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(busy)}
                onClick={() => runReport(true)}
                className="h-8 px-3 text-xs"
              >
                {busy === "preview" && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                Preview Report
              </Button>
              {reportPreview && (
                <Button
                  type="button"
                  size="sm"
                  disabled={Boolean(busy)}
                  onClick={() => runReport(false)}
                  className="h-8 px-4 text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 text-white"
                >
                  {busy === "import" && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                  Confirm Report Import ({(reportPreview.summary.checked ?? 0) + (reportPreview.summary.issued ?? 0)} to apply)
                </Button>
              )}
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
