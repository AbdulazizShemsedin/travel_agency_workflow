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
import { newLmisBatchId, parseLmisContractsInput } from "@/lib/lmis/contractsImport";
import {
  getLmisImportV2,
  importLmisContractsV2,
  listLmisImportsV2,
  type LmisImportResult,
  type V2LmisImport,
  type V2LmisImportRow,
  type V2LmisImportSummary,
} from "@/lib/api/v2/lmisImport";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";

interface LmisBulkImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: "import" | "history";
  onImportCompleted?: () => void;
}

const RESULTS: ReadonlyArray<{ key: LmisImportResult; label: string; className: string }> = [
  {
    key: "changed",
    label: "Changed",
    className: "border-emerald-300 dark:border-emerald-800 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300",
  },
  {
    key: "already_changed",
    label: "Already changed",
    className: "border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300",
  },
  {
    key: "not_found",
    label: "Not found",
    className: "border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300",
  },
  {
    key: "needs_attention",
    label: "Needs attention",
    className: "border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
  },
];

function ResultCounts({ summary }: { summary: V2LmisImportSummary }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {RESULTS.map((r) => (
        <Badge key={r.key} variant="outline" className={cn("text-[10px] font-semibold", r.className)}>
          {r.label}: {summary[r.key]}
        </Badge>
      ))}
    </div>
  );
}

/** The rows in four groups, the ones that need a person first. */
function ResultRows({ rows }: { rows: V2LmisImportRow[] }) {
  const order: LmisImportResult[] = ["needs_attention", "not_found", "changed", "already_changed"];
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
              {group.map((r) => (
                <tr key={r.line}>
                  <td className="py-1.5 px-2.5 font-mono text-slate-400">{r.line}</td>
                  <td className="py-1.5 px-2.5 font-mono font-semibold">{r.passport_number || "—"}</td>
                  <td className="py-1.5 px-2.5">{r.labor_name || "—"}</td>
                  <td className="py-1.5 px-2.5 font-mono">{r.labor_id || "—"}</td>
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
                    {r.reason ||
                      (r.result === "not_found"
                        ? "No applicant has this passport number."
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
              ))}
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
  onImportCompleted,
}: LmisBulkImportModalProps) {
  const queryClient = useQueryClient();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = React.useState<"import" | "history">(initialTab);
  const [rawInput, setRawInput] = React.useState("");
  const [uploadedFilename, setUploadedFilename] = React.useState<string | null>(null);
  // The copy's own id, kept until the input changes, so a retry after a timeout is the same batch.
  const [batchId, setBatchId] = React.useState("");
  const [preview, setPreview] = React.useState<V2LmisImport | null>(null);
  const [importResult, setImportResult] = React.useState<V2LmisImport | null>(null);
  const [busy, setBusy] = React.useState<"preview" | "import" | null>(null);
  const [expandedImport, setExpandedImport] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  const parsedInput = React.useMemo(() => parseLmisContractsInput(rawInput), [rawInput]);

  const historyQuery = useQuery({
    queryKey: ["v2_lmis_imports"],
    queryFn: listLmisImportsV2,
    enabled: open && activeTab === "history",
    retry: false,
  });

  const loadInput = (text: string, filename: string | null = null) => {
    setRawInput(text);
    setUploadedFilename(filename);
    setBatchId(parseLmisContractsInput(text).batchId || newLmisBatchId());
    setPreview(null);
    setImportResult(null);
  };

  // After fixing what needed attention: the same records as a new batch, or the server repeats the first result.
  const checkAgain = () => {
    setBatchId(newLmisBatchId());
    setPreview(null);
    setImportResult(null);
  };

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
      loadInput(clipText);
    } catch {
      toast.info("Clipboard permission blocked. Press Ctrl+V inside the text box below.");
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      loadInput(await file.text(), file.name);
    } catch {
      toast.error("Unable to read the selected file.");
    } finally {
      e.target.value = "";
    }
  };

  const canSend = parsedInput.rows.length > 0 && parsedInput.parseErrors.length === 0 && !busy;

  const run = async (dryRun: boolean) => {
    if (!canSend) return;
    setBusy(dryRun ? "preview" : "import");
    try {
      const res = await importLmisContractsV2({
        batchId,
        extractedAt: parsedInput.extractedAt,
        records: parsedInput.rows,
        dryRun,
      });
      // A batch that was already imported answers with its first result, for a dry run too.
      if (dryRun && !res.replayed) {
        setPreview(res);
        return;
      }
      setImportResult(res);
      if (res.replayed) {
        toast.info("This copy was already imported. Nothing was changed.");
      } else {
        toast.success("LMIS Contracts import completed", {
          description: res.message || `${res.summary.changed} changed, ${res.summary.already_changed} already changed, ${res.summary.not_found} not found.`,
        });
      }
      await Promise.all(
        ["operational_workspace_v2", "v2_clearance_steps_queue", "v2_clearance_grid", "applicants", "v2_lmis_imports"].map(
          (key) => queryClient.invalidateQueries({ queryKey: [key] })
        )
      );
      onImportCompleted?.();
    } catch (err) {
      toast.error(formatCleanErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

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
                  Bulk-process records extracted from the Ethiopian LMIS Contracts table. Preview first, then confirm.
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
                  <strong>How this works:</strong> Membership in the LMIS <strong>Contracts</strong> table indicates the applicant&apos;s LMIS clearance is <strong>Issued</strong>. Rows are matched by <strong>Passport No</strong>. The Labor ID is saved on the applicant and never overwrites a different one.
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
                      disabled={Boolean(busy)}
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
                      disabled={Boolean(busy)}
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
                        onClick={() => loadInput("")}
                        disabled={Boolean(busy)}
                        className="h-7 px-2 text-[11px] text-slate-500"
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </div>

                <textarea
                  value={rawInput}
                  disabled={Boolean(busy)}
                  aria-label="LMIS Contracts records"
                  onChange={(e) => loadInput(e.target.value)}
                  rows={4}
                  placeholder='Paste JSON copied from the Travel Agency browser extension (or CSV/TSV with Labor Name, Labor ID, Job Position, Passport No)...'
                  className="w-full rounded-xl border border-slate-200 dark:border-[#2a2a35] bg-slate-50/50 dark:bg-[#101015] p-3 font-mono text-[11px] text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                />

                {rawInput.trim() && parsedInput.parseErrors.length > 0 && (
                  <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300 text-[11px] flex items-start gap-2">
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>{parsedInput.parseErrors.join(" ")}</div>
                  </div>
                )}
              </div>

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
                      2. Preview ({preview.summary.total} record{preview.summary.total === 1 ? "" : "s"}) — nothing is saved yet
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
          {activeTab === "import" && !importResult && (
            <Button
              type="button"
              size="sm"
              disabled={!canSend}
              onClick={() => run(!preview)}
              className="h-8 px-4 text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 text-white"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              {busy === "preview"
                ? "Checking..."
                : busy === "import"
                  ? "Importing..."
                  : preview
                    ? `Confirm Import (${preview.summary.changed} to change)`
                    : `Preview (${parsedInput.rows.length} row${parsedInput.rows.length === 1 ? "" : "s"})`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
