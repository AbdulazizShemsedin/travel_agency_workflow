"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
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
  ShieldAlert,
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
import type { WorkspaceApplicantRow } from "@/types/workspace";
import {
  parseLmisContractsInput,
  previewMatchLmisContractsRows,
  type LmisPreMatchStatus,
} from "@/lib/lmis/contractsImport";
import {
  importLmisContractsV2,
  isUnsupportedBackendBulkImportError,
  listLmisImportBatchesV2,
  type V2LmisImportBatchRecord,
  type V2LmisImportResponse,
} from "@/lib/api/v2/lmisImport";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";

interface LmisBulkImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: "import" | "history";
  workspaceRows: WorkspaceApplicantRow[];
  onImportCompleted?: () => void;
}

function getPreviewBadge(status: LmisPreMatchStatus | string) {
  switch (status) {
    case "ready_to_issue":
    case "issued":
      return (
        <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 text-[10px] font-semibold">
          {status === "issued" ? "Issued" : "Ready to Issue"}
        </Badge>
      );
    case "already_issued":
      return (
        <Badge variant="outline" className="border-sky-300 text-sky-800 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30 text-[10px] font-semibold">
          Already Issued
        </Badge>
      );
    case "unmatched":
      return (
        <Badge variant="outline" className="border-amber-300 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
          Unmatched
        </Badge>
      );
    case "ambiguous":
      return (
        <Badge variant="outline" className="border-orange-300 text-orange-800 dark:text-orange-300 text-[10px] font-semibold">
          Ambiguous
        </Badge>
      );
    case "duplicate":
      return (
        <Badge variant="outline" className="border-purple-300 text-purple-800 dark:text-purple-300 text-[10px] font-semibold">
          Duplicate
        </Badge>
      );
    case "conflict":
    case "invalid":
    case "error":
      return (
        <Badge variant="outline" className="border-rose-300 text-rose-800 dark:text-rose-300 text-[10px] font-semibold">
          {status === "conflict" ? "Conflict" : status === "error" ? "Error" : "Invalid"}
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className="text-[10px]">
          {status}
        </Badge>
      );
  }
}

export function LmisBulkImportModal({
  open,
  onOpenChange,
  initialTab = "import",
  workspaceRows,
  onImportCompleted,
}: LmisBulkImportModalProps) {
  const queryClient = useQueryClient();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = React.useState<"import" | "history">(initialTab);
  const [rawInput, setRawInput] = React.useState("");
  const [uploadedFilename, setUploadedFilename] = React.useState<string | null>(null);
  const [confirmChecked, setConfirmChecked] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [importResult, setImportResult] = React.useState<V2LmisImportResponse | null>(null);
  const [backendLimitationError, setBackendLimitationError] = React.useState<string | null>(null);
  const [expandedBatchId, setExpandedBatchId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  const parsedInput = React.useMemo(() => parseLmisContractsInput(rawInput), [rawInput]);

  const previewMatch = React.useMemo(() => {
    if (parsedInput.rows.length === 0) {
      return {
        results: [],
        summary: {
          total: 0,
          ready_to_issue: 0,
          already_issued: 0,
          unmatched: 0,
          ambiguous: 0,
          duplicate: 0,
          conflict: 0,
          invalid: 0,
        },
      };
    }
    return previewMatchLmisContractsRows(parsedInput.rows, workspaceRows);
  }, [parsedInput.rows, workspaceRows]);

  const historyQuery = useQuery<V2LmisImportBatchRecord[], any>({
    queryKey: ["v2_lmis_import_batches"],
    queryFn: () => listLmisImportBatchesV2(30),
    enabled: open && activeTab === "history",
    retry: false,
  });

  const handlePasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        toast.info("Paste the copied records directly into the input box below.");
        return;
      }
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        toast.error("Clipboard is empty. Copy records from the Travel Agency extension first.");
        return;
      }
      setRawInput(clipText);
      setUploadedFilename(null);
      setImportResult(null);
      setBackendLimitationError(null);
      setConfirmChecked(false);
    } catch {
      toast.info("Clipboard permission blocked. Press Ctrl+V inside the text box below.");
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setRawInput(content);
      setUploadedFilename(file.name);
      setImportResult(null);
      setBackendLimitationError(null);
      setConfirmChecked(false);
    } catch {
      toast.error("Unable to read the selected file.");
    } finally {
      e.target.value = "";
    }
  };

  const handleClear = () => {
    setRawInput("");
    setUploadedFilename(null);
    setConfirmChecked(false);
    setImportResult(null);
    setBackendLimitationError(null);
  };

  const handleConfirmImport = async () => {
    if (parsedInput.rows.length === 0 || !confirmChecked) return;
    setIsSubmitting(true);
    setBackendLimitationError(null);
    try {
      const res = await importLmisContractsV2({
        records: parsedInput.rows,
        format: parsedInput.format,
        source_host: parsedInput.sourceHost,
        source_url: parsedInput.sourceUrl,
      });
      setImportResult(res);
      toast.success("LMIS Contracts import completed", {
        description: `${res.summary.updated_to_issued} updated to Issued, ${res.summary.already_issued} already Issued, ${res.summary.requires_investigation} requiring investigation.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_clearance_steps_queue"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_clearance_grid"] }),
        queryClient.invalidateQueries({ queryKey: ["applicants"] }),
        queryClient.invalidateQueries({ queryKey: ["v2_lmis_import_batches"] }),
      ]);
      onImportCompleted?.();
    } catch (err: any) {
      if (isUnsupportedBackendBulkImportError(err)) {
        setBackendLimitationError(
          "The bulk LMIS import service (import_lmis_contracts) is not yet available on the backend server. Your parsed preview above is ready, and no applicant statuses were modified individually."
        );
      } else {
        toast.error(formatCleanErrorMessage(err));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const investigationCount =
    previewMatch.summary.unmatched +
    previewMatch.summary.ambiguous +
    previewMatch.summary.duplicate +
    previewMatch.summary.conflict +
    previewMatch.summary.invalid;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[90vh] flex flex-col p-0 overflow-hidden bg-white dark:bg-[#131318] border border-slate-200 dark:border-[#26262f]">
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
                  Bulk-process records extracted from the Ethiopian LMIS Contracts table. Existing Issued cases, duplicates, and conflicts are handled safely without manual status changes.
                </DialogDescription>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-3">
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
              Bulk Import &amp; Preview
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
                  <strong>How this works:</strong> Membership in the LMIS <strong>Contracts</strong> table indicates the applicant&apos;s LMIS clearance is <strong>Issued</strong>. <strong>Return Status</strong> is recorded for reference only and never determines LMIS status. Rows are matched primarily by <strong>Passport No</strong> before assigning Labor ID and updating LMIS to Issued.
                </div>
              </div>

              {/* Clipboard / File Handoff Input */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-zinc-200">
                    1. Transfer Extracted LMIS Contracts Records
                    {uploadedFilename ? ` (${uploadedFilename})` : ""}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handlePasteFromClipboard}
                      className="h-7 px-2.5 text-[11px] font-semibold gap-1.5"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5 text-emerald-700" />
                      Paste from Clipboard
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,.csv,.tsv,.txt"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-7 px-2.5 text-[11px] font-semibold gap-1.5"
                    >
                      <Upload className="h-3.5 w-3.5 text-slate-600" />
                      Upload JSON / CSV
                    </Button>
                    {rawInput && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleClear}
                        className="h-7 px-2 text-[11px] text-slate-500"
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </div>

                <textarea
                  value={rawInput}
                  onChange={(e) => {
                    setRawInput(e.target.value);
                    setImportResult(null);
                    setBackendLimitationError(null);
                    setConfirmChecked(false);
                  }}
                  rows={4}
                  placeholder='Paste JSON copied from the Travel Agency browser extension (or CSV/TSV with Labor Name, Labor ID, Job Position, Passport No, Return Status)...'
                  className="w-full rounded-xl border border-slate-200 dark:border-[#2a2a35] bg-slate-50/50 dark:bg-[#101015] p-3 font-mono text-[11px] text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                />

                {rawInput.trim() && parsedInput.parseErrors.length > 0 && (
                  <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300 text-[11px] flex items-start gap-2">
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>{parsedInput.parseErrors.join(" ")}</div>
                  </div>
                )}
              </div>

              {/* Backend Limitation Notice (Honest Error Reporting) */}
              {backendLimitationError && (
                <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-xs">
                    <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
                    Backend Bulk Import Endpoint Required
                  </div>
                  <p className="text-[11px] leading-relaxed">{backendLimitationError}</p>
                </div>
              )}

              {/* Server Import Result Summary (once executed) */}
              {importResult && (
                <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/25 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      Import Completed
                      {importResult.batch_id ? ` • Batch ${importResult.batch_id}` : ""}
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10.5px] font-semibold">
                      <Badge className="bg-emerald-700 text-white">
                        Updated to Issued: {importResult.summary.updated_to_issued}
                      </Badge>
                      <Badge variant="outline" className="border-sky-400 text-sky-800 dark:text-sky-300">
                        Already Issued: {importResult.summary.already_issued}
                      </Badge>
                      <Badge variant="outline" className="border-amber-400 text-amber-800 dark:text-amber-300">
                        Requires Investigation: {importResult.summary.requires_investigation}
                      </Badge>
                    </div>
                  </div>

                  {Array.isArray(importResult.rows) && importResult.rows.length > 0 && (
                    <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/50 overflow-hidden bg-white dark:bg-[#101014]">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="bg-slate-50 dark:bg-[#181820] border-b border-slate-200 dark:border-zinc-800 text-[10px] uppercase text-slate-500">
                          <tr>
                            <th className="py-2 px-2.5">#</th>
                            <th className="py-2 px-2.5">Passport No</th>
                            <th className="py-2 px-2.5">Labor Name</th>
                            <th className="py-2 px-2.5">Labor ID</th>
                            <th className="py-2 px-2.5">Applicant</th>
                            <th className="py-2 px-2.5">Outcome</th>
                            <th className="py-2 px-2.5">Result Note</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                          {importResult.rows.map((r, i) => (
                            <tr key={`${r.line}-${r.passport_no}-${i}`}>
                              <td className="py-1.5 px-2.5 font-mono text-slate-400">{r.line}</td>
                              <td className="py-1.5 px-2.5 font-mono font-semibold">{r.passport_no}</td>
                              <td className="py-1.5 px-2.5">{r.full_name || r.labor_name}</td>
                              <td className="py-1.5 px-2.5 font-mono">{r.new_labor_id || r.labor_id}</td>
                              <td className="py-1.5 px-2.5 font-mono text-slate-500">{r.applicant || "—"}</td>
                              <td className="py-1.5 px-2.5">{getPreviewBadge(r.outcome)}</td>
                              <td className="py-1.5 px-2.5 text-slate-600 dark:text-zinc-300">{r.message || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Pre-Match Preview & Verification Table */}
              {parsedInput.rows.length > 0 && !importResult && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-zinc-200">
                      2. Preview &amp; Applicant Matching ({previewMatch.summary.total} record{previewMatch.summary.total === 1 ? "" : "s"})
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px]">
                        Ready to Issue: {previewMatch.summary.ready_to_issue}
                      </Badge>
                      <Badge variant="outline" className="border-sky-300 text-sky-800 text-[10px]">
                        Already Issued: {previewMatch.summary.already_issued}
                      </Badge>
                      {previewMatch.summary.duplicate > 0 && (
                        <Badge variant="outline" className="border-purple-300 text-purple-800 text-[10px]">
                          Duplicates: {previewMatch.summary.duplicate}
                        </Badge>
                      )}
                      {previewMatch.summary.conflict > 0 && (
                        <Badge variant="outline" className="border-rose-300 text-rose-800 text-[10px]">
                          Conflicts: {previewMatch.summary.conflict}
                        </Badge>
                      )}
                      {investigationCount > 0 && (
                        <Badge variant="outline" className="border-amber-300 text-amber-800 text-[10px]">
                          Needs Review: {investigationCount}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-[#26262f] overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-[#191921] border-b border-slate-200 dark:border-zinc-800 text-[10px] uppercase text-slate-500 z-10">
                        <tr>
                          <th className="py-2 px-2.5">#</th>
                          <th className="py-2 px-2.5">Passport No</th>
                          <th className="py-2 px-2.5">Labor Name (LMIS)</th>
                          <th className="py-2 px-2.5">Labor ID</th>
                          <th className="py-2 px-2.5">Job Position</th>
                          <th className="py-2 px-2.5">Return Status</th>
                          <th className="py-2 px-2.5">System Applicant</th>
                          <th className="py-2 px-2.5">Preview Result</th>
                          <th className="py-2 px-2.5">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                        {previewMatch.results.map((item, idx) => (
                          <tr
                            key={`${item.row.line}-${item.row.passport_no}-${idx}`}
                            className={cn(
                              item.status === "conflict" || item.status === "invalid"
                                ? "bg-rose-50/40 dark:bg-rose-950/15"
                                : item.status === "already_issued"
                                ? "bg-sky-50/30 dark:bg-sky-950/10"
                                : ""
                            )}
                          >
                            <td className="py-1.5 px-2.5 font-mono text-slate-400">{item.row.line}</td>
                            <td className="py-1.5 px-2.5 font-mono font-semibold">{item.row.passport_no || "—"}</td>
                            <td className="py-1.5 px-2.5 font-medium">{item.row.labor_name || "—"}</td>
                            <td className="py-1.5 px-2.5 font-mono">{item.row.labor_id || "—"}</td>
                            <td className="py-1.5 px-2.5">{item.row.job_position || "—"}</td>
                            <td className="py-1.5 px-2.5 text-slate-500">{item.row.return_status || "—"}</td>
                            <td className="py-1.5 px-2.5">
                              {item.matchedApplicantName ? (
                                <div>
                                  <span className="font-semibold text-slate-800 dark:text-zinc-200 block">
                                    {item.matchedApplicantName}
                                  </span>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {item.matchedApplicantId}
                                    {item.matchedPlacementId ? ` • ${item.matchedPlacementId}` : ""}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 whitespace-nowrap">
                              {getPreviewBadge(item.status)}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-600 dark:text-zinc-300 max-w-xs">
                              {item.reason}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Explicit Confirmation Checkbox */}
                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-[#26262f] bg-slate-50/70 dark:bg-[#17171f] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={confirmChecked}
                      onChange={(e) => setConfirmChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span className="text-[11px] text-slate-700 dark:text-zinc-300 leading-relaxed">
                      <strong>3. Confirm Import:</strong> I confirm these {previewMatch.summary.total} record(s) were extracted from the Ethiopian LMIS <strong>Contracts</strong> table and authorize updating eligible matched applicants to LMIS status <strong>Issued</strong>.
                    </span>
                  </label>
                </div>
              )}
            </>
          ) : (
            /* IMPORT HISTORY TAB */
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Audit log of previous bulk LMIS Contracts imports recorded by the backend.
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
                    {isUnsupportedBackendBulkImportError(historyQuery.error) ? (
                      <>
                        <strong>Import History Endpoint Pending Backend Support:</strong>{" "}
                        The backend audit log endpoint (<code className="font-mono">list_lmis_import_batches</code>) is not yet available on the server.
                      </>
                    ) : (
                      formatCleanErrorMessage(historyQuery.error)
                    )}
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
                        <th className="py-2 px-3 text-right">Received</th>
                        <th className="py-2 px-3 text-right">Updated (Issued)</th>
                        <th className="py-2 px-3 text-right">Already Issued</th>
                        <th className="py-2 px-3 text-right">Investigation</th>
                        <th className="py-2 px-3">Result</th>
                        <th className="py-2 px-3 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                      {historyQuery.data.map((batch) => {
                        const isExpanded = expandedBatchId === batch.batch_id;
                        return (
                          <React.Fragment key={batch.batch_id}>
                            <tr className="hover:bg-slate-50/70 dark:hover:bg-[#181822]">
                              <td className="py-2 px-3 font-mono">{batch.imported_at}</td>
                              <td className="py-2 px-3">{batch.imported_by_name || batch.imported_by}</td>
                              <td className="py-2 px-3 text-right font-mono">{batch.summary.total_received}</td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                {batch.summary.updated_to_issued}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-sky-700 dark:text-sky-400">
                                {batch.summary.already_issued}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                                {batch.summary.requires_investigation}
                              </td>
                              <td className="py-2 px-3">
                                <Badge variant="outline" className="text-[10px]">
                                  {batch.result_status}
                                </Badge>
                              </td>
                              <td className="py-2 px-3 text-right">
                                {Array.isArray(batch.rows) && batch.rows.length > 0 ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      setExpandedBatchId(isExpanded ? null : batch.batch_id)
                                    }
                                    className="h-6 px-2 text-[10px]"
                                  >
                                    {isExpanded ? (
                                      <>
                                        Hide <ChevronUp className="h-3 w-3 ml-1" />
                                      </>
                                    ) : (
                                      <>
                                        Rows <ChevronDown className="h-3 w-3 ml-1" />
                                      </>
                                    )}
                                  </Button>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                            {isExpanded && Array.isArray(batch.rows) && (
                              <tr>
                                <td colSpan={8} className="bg-slate-50/80 dark:bg-[#101015] p-3">
                                  <div className="space-y-1">
                                    {batch.rows.map((r, idx) => (
                                      <div
                                        key={`${batch.batch_id}-${idx}`}
                                        className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] py-1 border-b border-slate-200/60 dark:border-zinc-800/60 last:border-b-0"
                                      >
                                        <span className="font-mono">
                                          #{r.line} {r.passport_no} • {r.labor_name} (ID: {r.labor_id})
                                        </span>
                                        <span className="flex items-center gap-2">
                                          {getPreviewBadge(r.outcome)}
                                          <span className="text-slate-500">{r.message || ""}</span>
                                        </span>
                                      </div>
                                    ))}
                                  </div>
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
          {activeTab === "import" && !importResult && (
            <Button
              type="button"
              size="sm"
              disabled={isSubmitting || parsedInput.rows.length === 0 || !confirmChecked}
              onClick={handleConfirmImport}
              className="h-8 px-4 text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  Importing...
                </>
              ) : (
                `Confirm Import (${parsedInput.rows.length} row${parsedInput.rows.length === 1 ? "" : "s"})`
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
