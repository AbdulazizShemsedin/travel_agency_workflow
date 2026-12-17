"use client";

import * as React from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Building2,
  Users,
  Loader2,
  RefreshCw,
  ArrowRight,
  Info,
  ShieldAlert,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  importMusanedReportV2,
  uploadMultipartFileV2,
  V2MusanedImportResponse,
  V2MusanedImportRow,
} from "@/lib/api/v2/documents";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { selectMusanedMatches, MusanedSelectionOutcome } from "@/lib/musaned/auto-select";
import { musanedConflictKey, overwriteMusanedConflicts, MusanedOverwriteResult } from "@/lib/musaned/overwrite-conflicts";
import { useAuth } from "@/components/providers/AuthProvider";
import { Input } from "@/components/ui/input";

function formatUpdateEntries(record?: Record<string, unknown> | null): [string, string][] {
  if (!record || typeof record !== "object") return [];
  return Object.entries(record)
    .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== "")
    .map(([k, val]) => [k, String(val)]);
}

function getRowStatusBadge(status?: string) {
  const s = String(status || "").toLowerCase().trim();
  if (s === "matched") {
    return (
      <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 text-[10px]">
        matched
      </Badge>
    );
  }
  if (s === "created") {
    return (
      <Badge className="bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-300 dark:border-teal-800 text-[10px]">
        created
      </Badge>
    );
  }
  if (s === "would_create") {
    return (
      <Badge className="bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-300 dark:border-blue-800 text-[10px]">
        would create
      </Badge>
    );
  }
  if (s === "not_found") {
    return (
      <Badge variant="outline" className="border-amber-300 text-amber-800 dark:text-amber-300 text-[10px]">
        not found
      </Badge>
    );
  }
  if (s === "ambiguous") {
    return (
      <Badge variant="outline" className="border-orange-300 text-orange-800 dark:text-orange-300 text-[10px]">
        ambiguous
      </Badge>
    );
  }
  if (s === "duplicate" || s === "invalid") {
    return (
      <Badge variant="outline" className="border-rose-300 text-rose-800 dark:text-rose-300 text-[10px]">
        {s}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-[10px]">
      {status || "unknown"}
    </Badge>
  );
}

function getAgencyStateBadge(state?: string) {
  const s = String(state || "").toLowerCase().trim();
  if (s === "created") {
    return (
      <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 text-[9.5px]">
        created
      </Badge>
    );
  }
  if (s === "would_create") {
    return (
      <Badge className="bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-300 text-[9.5px]">
        will register
      </Badge>
    );
  }
  if (s === "not_registered") {
    return (
      <Badge variant="outline" className="border-amber-300 text-amber-800 dark:text-amber-300 text-[9.5px]">
        not registered (no permission)
      </Badge>
    );
  }
  if (s === "existing") {
    return (
      <Badge variant="outline" className="text-slate-600 dark:text-zinc-300 text-[9.5px]">
        existing
      </Badge>
    );
  }
  return null;
}

export function MusanedExtractorWorkspace() {
  const queryClient = useQueryClient();
  const { hasAnyRole } = useAuth();
  const canAllowGap = hasAnyRole(["Admin", "Manager"]);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const confirmLockRef = React.useRef(false);

  const [step, setStep] = React.useState<"upload" | "review" | "results">("upload");
  const [isPreviewing, setIsPreviewing] = React.useState(false);
  const [isConfirming, setIsConfirming] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const [selectedFileName, setSelectedFileName] = React.useState<string>("");
  const [uploadedFileUrl, setUploadedFileUrl] = React.useState<string>("");
  const [gapAllowed, setGapAllowed] = React.useState(false);
  const [gapReason, setGapReason] = React.useState("");
  const [previewResponse, setPreviewResponse] = React.useState<V2MusanedImportResponse | null>(null);
  const [finalResponse, setFinalResponse] = React.useState<V2MusanedImportResponse | null>(null);
  const [rowStatusFilter, setRowStatusFilter] = React.useState<string>("all");
  const [selections, setSelections] = React.useState<MusanedSelectionOutcome[]>([]);
  const [selectionError, setSelectionError] = React.useState<string | null>(null);
  const [overwrite, setOverwrite] = React.useState<MusanedOverwriteResult | null>(null);
  const [overwriteError, setOverwriteError] = React.useState<string | null>(null);

  const resetWorkflow = React.useCallback(() => {
    confirmLockRef.current = false;
    setStep("upload");
    setErrorMessage(null);
    setSelectedFileName("");
    setUploadedFileUrl("");
    setGapAllowed(false);
    setGapReason("");
    setPreviewResponse(null);
    setFinalResponse(null);
    setRowStatusFilter("all");
    setSelections([]);
    setSelectionError(null);
    setOverwrite(null);
    setOverwriteError(null);
  }, []);

  const runPreviewForUrl = async (fileUrl: string, allowGap = false, reason = "") => {
    setErrorMessage(null);
    setIsPreviewing(true);
    try {
      const dryRunResult = await importMusanedReportV2(fileUrl, {
        dryRun: true,
        allowGap,
        gapReason: reason,
      });
      setUploadedFileUrl(fileUrl);
      setGapAllowed(allowGap);
      setPreviewResponse(dryRunResult);
      setFinalResponse(null);
      setRowStatusFilter("all");
      setStep("review");

      const matched = dryRunResult.summary?.matched ?? 0;
      const wouldCreate = dryRunResult.summary?.would_create ?? 0;
      const total = dryRunResult.summary?.rows ?? dryRunResult.rows?.length ?? 0;
      toast.success("Musaned Report Preview Ready", {
        description: `Scanned ${total} row(s): ${matched} matched${wouldCreate ? `, ${wouldCreate} new to register` : ""}. Review before confirming.`,
      });
    } catch (err: unknown) {
      const msg = formatCleanErrorMessage(err) || "Unable to inspect the uploaded Musaned .xlsx report.";
      setErrorMessage(msg);
      toast.error("Musaned Preview Failed", { description: msg });
    } finally {
      setIsPreviewing(false);
    }
  };

  const processSelectedFile = async (file: File) => {
    const lowerName = file.name.toLowerCase().trim();
    if (lowerName.endsWith(".xls")) {
      const msg = "Old .xls Excel files are not supported. Please save it as .xlsx and upload again.";
      setErrorMessage(msg);
      toast.error("Unsupported Excel Format (.xls)", { description: msg });
      return;
    }
    if (!lowerName.endsWith(".xlsx")) {
      const msg = "Please select a valid Musaned .xlsx workbook.";
      setErrorMessage(msg);
      toast.error("Invalid File Type", { description: msg });
      return;
    }

    setErrorMessage(null);
    setIsPreviewing(true);
    setSelectedFileName(file.name);
    setUploadedFileUrl("");
    setGapAllowed(false);
    setGapReason("");

    try {
      const uploadRes = await uploadMultipartFileV2(file, true);
      const fileUrl = String(uploadRes.file_url || uploadRes.file_id || uploadRes.id || "").trim();
      if (!fileUrl) {
        throw new Error("File upload succeeded but did not return a valid file URL.");
      }

      setUploadedFileUrl(fileUrl);
      const dryRunResult = await importMusanedReportV2(fileUrl, { dryRun: true });
      setPreviewResponse(dryRunResult);
      setFinalResponse(null);
      setRowStatusFilter("all");
      setStep("review");

      const matched = dryRunResult.summary?.matched ?? 0;
      const wouldCreate = dryRunResult.summary?.would_create ?? 0;
      const total = dryRunResult.summary?.rows ?? dryRunResult.rows?.length ?? 0;
      toast.success("Musaned Report Preview Ready", {
        description: `Scanned ${total} row(s): ${matched} matched${wouldCreate ? `, ${wouldCreate} new to register` : ""}. Review before confirming.`,
      });
    } catch (err: unknown) {
      const msg = formatCleanErrorMessage(err) || "Unable to inspect the uploaded Musaned .xlsx report.";
      setErrorMessage(msg);
      toast.error("Musaned Preview Failed", { description: msg });
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleConfirmImport = async (overrideGap?: boolean) => {
    if (!uploadedFileUrl || isConfirming || confirmLockRef.current) return;
    const useAllowGap = Boolean(overrideGap ?? gapAllowed);
    confirmLockRef.current = true;
    setIsConfirming(true);
    setErrorMessage(null);

    try {
      const result = await importMusanedReportV2(uploadedFileUrl, {
        allowGap: useAllowGap,
        gapReason,
      });
      setGapAllowed(useAllowGap);
      let latest = result;

      // The import is saved at this point, so a selection problem is shown beside the results.
      try {
        const outcomes = await selectMusanedMatches(result.rows || []);
        setSelections(outcomes);
        // Applying the report again fills the new cases; it never overwrites existing values.
        if (outcomes.some((o) => o.status === "selected")) {
          latest = await importMusanedReportV2(uploadedFileUrl, {
            allowGap: useAllowGap,
            gapReason,
          });
        }
      } catch (err: unknown) {
        setSelectionError(formatCleanErrorMessage(err));
      }

      // The report wins over what was saved before: replace every conflicting value with the file's.
      try {
        setOverwrite(await overwriteMusanedConflicts(uploadedFileUrl, latest.rows || []));
      } catch (err: unknown) {
        setOverwriteError(formatCleanErrorMessage(err));
      }

      // A case opened by the selection above can raise conflicts the first pass did not have.
      setFinalResponse({
        ...result,
        rows: (result.rows || []).map((row) => ({
          ...row,
          conflicts: latest.rows?.find((r) => r.line === row.line)?.conflicts ?? row.conflicts,
        })),
      });
      setStep("results");

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["applicants"] }),
        queryClient.invalidateQueries({ queryKey: ["applicant"] }),
        queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] }),
        queryClient.invalidateQueries({ queryKey: ["placements"] }),
        queryClient.invalidateQueries({ queryKey: ["applicant-placements"] }),
        queryClient.invalidateQueries({ queryKey: ["contractors"] }),
        queryClient.invalidateQueries({ queryKey: ["contractors_v2_page"] }),
        queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] }),
        queryClient.invalidateQueries({ queryKey: ["operations_dashboard_snapshot"] }),
      ]);

      const matched = result.summary?.matched ?? 0;
      const createdWorkers = result.summary?.created ?? 0;
      const createdAgencies = result.summary?.agencies_created?.length ?? 0;
      toast.success("Musaned Import Applied", {
        description: `${matched} matched row(s)${createdWorkers ? `, ${createdWorkers} registered` : ""}${createdAgencies ? `, ${createdAgencies} agency record(s) created` : ""}.`,
      });
    } catch (err: unknown) {
      const msg = formatCleanErrorMessage(err) || "Failed to apply Musaned import.";
      setErrorMessage(msg);
      toast.error("Musaned Import Failed", { description: msg });
    } finally {
      setIsConfirming(false);
      confirmLockRef.current = false;
    }
  };

  const activeResponse = step === "results" ? finalResponse : previewResponse;
  const rows: V2MusanedImportRow[] = Array.isArray(activeResponse?.rows) ? activeResponse.rows : [];
  const filteredRows = React.useMemo(() => {
    if (rowStatusFilter === "all") return rows;
    return rows.filter((r) => String(r.status || "").toLowerCase().trim() === rowStatusFilter);
  }, [rows, rowStatusFilter]);

  const summary = activeResponse?.summary || {};
  const unmappedColumns = Array.isArray(activeResponse?.unmapped_columns)
    ? activeResponse.unmapped_columns.filter(Boolean)
    : [];
  const agenciesCreated = Array.isArray(summary.agencies_created) ? summary.agencies_created : [];
  const agenciesNotRegistered = Array.isArray(summary.agencies_not_registered)
    ? summary.agencies_not_registered
    : [];

  return (
    <Card className="border-slate-200/80 dark:border-[#222228] bg-white dark:bg-[#121216] shadow-xs">
      <CardContent className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-[#202028] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Bulk Multi-Applicant Musaned Report Import (.xlsx)
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Upload a Musaned employment requests report (.xlsx), preview matched candidates and agencies via dry run, and confirm import.
              </p>
            </div>
          </div>

          {selectedFileName && (
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
              <span>{selectedFileName}</span>
            </div>
          )}
        </div>

        {step === "upload" && (
          <div className="space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              className="hidden"
            />

            <div
              onClick={() => !isPreviewing && fileInputRef.current?.click()}
              className="cursor-pointer rounded-xl border-2 border-dashed border-emerald-400/60 dark:border-emerald-700/60 bg-emerald-50/40 dark:bg-emerald-950/15 hover:bg-emerald-50/80 dark:hover:bg-emerald-950/25 transition p-10 text-center space-y-3"
            >
              {isPreviewing ? (
                <div className="flex flex-col items-center gap-2">
                  <Loader2 className="h-8 w-8 animate-spin text-emerald-700" />
                  <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Uploading workbook and generating dry-run preview...
                  </p>
                </div>
              ) : (
                <>
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                    <Upload className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Upload Musaned Excel Report (.xlsx)
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                      Only modern <code>.xlsx</code> workbooks are supported. Old <code>.xls</code> files must be saved as <code>.xlsx</code> first.
                    </p>
                  </div>
                  <Button type="button" size="sm" className="bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold">
                    Choose .xlsx Workbook
                  </Button>
                </>
              )}
            </div>

            {errorMessage && (
              <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-300 space-y-2.5">
                <div className="flex items-start gap-2">
                  <XCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMessage}</span>
                </div>
                {canAllowGap && uploadedFileUrl && (
                  <div className="pt-2 border-t border-rose-200 dark:border-rose-900/60 flex flex-col sm:flex-row sm:items-center gap-2">
                    <Input
                      type="text"
                      value={gapReason}
                      onChange={(e) => setGapReason(e.target.value)}
                      placeholder="Optional gap reason (e.g. Missed one daily export)"
                      className="h-8 text-xs bg-white dark:bg-[#121216] flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={isPreviewing}
                      onClick={() => void runPreviewForUrl(uploadedFileUrl, true, gapReason)}
                      className="h-8 text-xs bg-amber-700 hover:bg-amber-800 text-white font-semibold shrink-0"
                    >
                      {isPreviewing ? (
                        <>
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Checking...
                        </>
                      ) : (
                        "Import anyway"
                      )}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-[#26262d] bg-slate-50 dark:bg-[#16161c] p-3.5 text-xs text-slate-600 dark:text-zinc-400 space-y-1.5">
              <p className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                <Info className="h-4 w-4 text-emerald-700" />
                Import Rules
              </p>
              <ul className="list-disc pl-5 space-y-1 text-[11px]">
                <li>Rows match applicants by passport number, fill empty fields, and never overwrite existing values (differences appear in Conflicts).</li>
                <li>New candidates (passport not in system) with required details are registered as Saudi Muayena workers with their PRO agency and opened at Selected (<code>from_musaned=1</code>; photo, passport scan, and issue place are added later).</li>
                <li>Registered Muayena workers without a case open at Selected; Standard/Draft workers stay without an open case.</li>
                <li>Missing partner agencies from the PRO column are registered automatically for Admin / Manager / edit-agency roles, or flagged as <code>not_registered</code>.</li>
                <li>Cases at Selected move to Processing automatically when FIT medical and contract requirements are met; Departed/Cancelled and non-Saudi cases stay unchanged.</li>
              </ul>
            </div>
          </div>
        )}

        {(step === "review" || step === "results") && activeResponse && (
          <div className="space-y-4">
            {/* Top Status & Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-[#26262d] bg-slate-50 dark:bg-[#16161c] px-3 py-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                <span className="font-bold text-slate-900 dark:text-white">{selectedFileName || "Musaned Report"}</span>
                {activeResponse.format && (
                  <Badge variant="outline" className="text-[10px] uppercase">
                    {activeResponse.format}
                  </Badge>
                )}
                <Badge
                  className={
                    step === "results"
                      ? "bg-emerald-700 text-white text-[10px]"
                      : "bg-blue-700 text-white text-[10px]"
                  }
                >
                  {step === "results" ? "Imported" : "Dry-Run Preview"}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={resetWorkflow} className="h-7.5 text-[11px]">
                  <RefreshCw className="mr-1 h-3 w-3" />
                  Upload Another File
                </Button>
                {step === "review" && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isConfirming}
                    onClick={() => void handleConfirmImport()}
                    className="h-7.5 text-xs bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
                  >
                    {isConfirming ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Importing...
                      </>
                    ) : (
                      <>
                        Confirm &amp; Import Report <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                      </>
                    )}
                  </Button>
                )}
                {step === "results" && (
                  <Link href="/applicants">
                    <Button type="button" size="sm" className="h-7.5 text-xs bg-emerald-800 hover:bg-emerald-900 text-white font-semibold">
                      Go to Applicants
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {errorMessage && (
              <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-300 space-y-2.5">
                <div className="flex items-start gap-2">
                  <XCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMessage}</span>
                </div>
                {canAllowGap && uploadedFileUrl && step === "review" && (
                  <div className="pt-2 border-t border-rose-200 dark:border-rose-900/60 flex flex-col sm:flex-row sm:items-center gap-2">
                    <Input
                      type="text"
                      value={gapReason}
                      onChange={(e) => setGapReason(e.target.value)}
                      placeholder="Optional gap reason"
                      className="h-8 text-xs bg-white dark:bg-[#121216] flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={isConfirming}
                      onClick={() => void handleConfirmImport(true)}
                      className="h-8 text-xs bg-amber-700 hover:bg-amber-800 text-white font-semibold shrink-0"
                    >
                      {isConfirming ? "Importing..." : "Import anyway"}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {activeResponse.continuity && (
              <div className="rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/20 px-3 py-2 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
                <Info className="h-4 w-4 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
                <div>
                  {activeResponse.continuity.message ? (
                    <span>{activeResponse.continuity.message}</span>
                  ) : activeResponse.continuity.is_first_import ? (
                    <span>First Musaned import recorded (baseline established for future overlap checks).</span>
                  ) : (
                    <span>
                      Overlaps the last import by{" "}
                      <strong>
                        {activeResponse.continuity.shared_candidates ??
                          activeResponse.continuity.shared_with_previous ??
                          activeResponse.continuity.overlap_count ??
                          0}
                      </strong>{" "}
                      candidate(s)
                      {activeResponse.continuity.previous_imported_on
                        ? ` (imported on ${String(activeResponse.continuity.previous_imported_on).slice(0, 16)}`
                        : ""}
                      {activeResponse.continuity.previous_imported_by
                        ? `${activeResponse.continuity.previous_imported_on ? " " : " ("}by ${activeResponse.continuity.previous_imported_by})`
                        : activeResponse.continuity.previous_imported_on
                        ? ")"
                        : ""}
                      {(activeResponse.continuity.gap_allowed || activeResponse.continuity.allow_gap) &&
                        " • Gap override allowed"}
                      {activeResponse.continuity.gap_reason
                        ? ` (${activeResponse.continuity.gap_reason})`
                        : ""}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Summary KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-[#24242c] bg-slate-50/70 dark:bg-[#16161c]">
                <div className="text-[10px] uppercase font-bold text-slate-500">Total Rows</div>
                <div className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                  {summary.rows ?? rows.length}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20">
                <div className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-400">Matched</div>
                <div className="text-lg font-bold font-mono text-emerald-900 dark:text-emerald-200 mt-0.5">
                  {summary.matched ?? 0}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50/60 dark:bg-teal-950/20">
                <div className="text-[10px] uppercase font-bold text-teal-700 dark:text-teal-400">
                  {step === "review" ? "Would Create" : "Created"}
                </div>
                <div className="text-lg font-bold font-mono text-teal-900 dark:text-teal-200 mt-0.5">
                  {step === "review" ? (summary.would_create ?? 0) : (summary.created ?? 0)}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/60 dark:bg-indigo-950/20">
                <div className="text-[10px] uppercase font-bold text-indigo-700 dark:text-indigo-400">Cases Opened</div>
                <div className="text-lg font-bold font-mono text-indigo-900 dark:text-indigo-200 mt-0.5">
                  {summary.cases_opened ?? 0}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/60 dark:bg-sky-950/20">
                <div className="text-[10px] uppercase font-bold text-sky-700 dark:text-sky-400">To Processing</div>
                <div className="text-lg font-bold font-mono text-sky-900 dark:text-sky-200 mt-0.5">
                  {summary.moved_to_processing ?? 0}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20">
                <div className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-400">Not Found</div>
                <div className="text-lg font-bold font-mono text-amber-900 dark:text-amber-200 mt-0.5">
                  {summary.not_found ?? 0}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-orange-200 dark:border-orange-900/60 bg-orange-50/60 dark:bg-orange-950/20">
                <div className="text-[10px] uppercase font-bold text-orange-700 dark:text-orange-400">Ambiguous / Held</div>
                <div className="text-lg font-bold font-mono text-orange-900 dark:text-orange-200 mt-0.5">
                  {(summary.ambiguous ?? 0) + (summary.held_at_selected ?? 0)}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20">
                <div className="text-[10px] uppercase font-bold text-rose-700 dark:text-rose-400">Dup / Inv • Agencies</div>
                <div className="text-lg font-bold font-mono text-rose-900 dark:text-rose-200 mt-0.5">
                  {(summary.duplicate ?? 0) + (summary.invalid ?? 0)} • {agenciesCreated.length}
                </div>
              </div>
            </div>

            {step === "review" && (
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                Confirming also selects matched <strong>CV Generated</strong> applicants for the agency in their row
                and moves them to <strong>Selected</strong>.
              </p>
            )}

            {step === "results" && overwriteError && (
              <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-300">
                Could not confirm that the conflicting values were replaced: {overwriteError}
              </div>
            )}

            {step === "results" && (selections.length > 0 || selectionError) && (
              <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/20 p-3 text-xs space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Agency selection</p>
                {selectionError && (
                  <p className="text-rose-700 dark:text-rose-400">Applicants were not selected: {selectionError}</p>
                )}
                {selections.map((o) => (
                  <p
                    key={o.applicant}
                    className={o.status === "selected" ? "text-emerald-800 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}
                  >
                    {o.name}
                    {o.status === "selected" ? ` selected for ${o.agency}` : ` not selected: ${o.reason}`}
                  </p>
                ))}
              </div>
            )}

            {/* Agency Registration & Unmapped Columns Notices */}
            {(agenciesCreated.length > 0 || agenciesNotRegistered.length > 0 || unmappedColumns.length > 0) && (
              <div className="space-y-2 text-xs">
                {agenciesCreated.length > 0 && (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-3 flex items-start gap-2">
                    <Building2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold text-emerald-900 dark:text-emerald-200">
                        {step === "review" ? "Agencies that will be registered:" : "New agencies registered:"}{" "}
                      </span>
                      <span className="text-emerald-800 dark:text-emerald-300">
                        {agenciesCreated.join(", ")}
                      </span>
                    </div>
                  </div>
                )}

                {agenciesNotRegistered.length > 0 && (
                  <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-3 flex items-start gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold text-amber-900 dark:text-amber-200">
                        {activeResponse?.dry_run
                          ? "Agencies not in the system yet (registered on import by an Admin, Manager or agency editor):"
                          : "Agencies not registered (insufficient permission):"}{" "}
                      </span>
                      <span className="text-amber-800 dark:text-amber-300">
                        {agenciesNotRegistered.join(", ")}
                      </span>
                    </div>
                  </div>
                )}

                {unmappedColumns.length > 0 && (
                  <div className="rounded-lg border border-slate-200 dark:border-[#26262d] bg-slate-50 dark:bg-[#16161c] p-3 flex items-start gap-2">
                    <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                    <div className="text-[11px] text-slate-600 dark:text-zinc-300">
                      <span className="font-semibold">Unused workbook columns (ignored by importer): </span>
                      {unmappedColumns.join(", ")}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Status Filter Strip */}
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                <Users className="h-3.5 w-3.5 text-slate-500 mr-1" />
                {[
                  { id: "all", label: `All (${rows.length})` },
                  { id: "matched", label: `Matched (${summary.matched ?? 0})` },
                  ...(step === "review"
                    ? [{ id: "would_create", label: `Would Create (${summary.would_create ?? 0})` }]
                    : [{ id: "created", label: `Created (${summary.created ?? 0})` }]),
                  { id: "not_found", label: `Not Found (${summary.not_found ?? 0})` },
                  { id: "ambiguous", label: `Ambiguous (${summary.ambiguous ?? 0})` },
                  { id: "duplicate", label: `Duplicate (${summary.duplicate ?? 0})` },
                  { id: "invalid", label: `Invalid (${summary.invalid ?? 0})` },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setRowStatusFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                      rowStatusFilter === pill.id
                        ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                        : "bg-slate-100 text-slate-600 dark:bg-[#1b1b22] dark:text-zinc-400 hover:bg-slate-200"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Rows Preview / Result Table */}
            <div className="rounded-xl border border-slate-200 dark:border-[#24242c] overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#16161c] border-b border-slate-200 dark:border-[#24242c] text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  <tr>
                    <th className="px-3 py-2.5">Line</th>
                    <th className="px-3 py-2.5">Passport &amp; File Name</th>
                    <th className="px-3 py-2.5">Match</th>
                    <th className="px-3 py-2.5">Agency (PRO)</th>
                    <th className="px-3 py-2.5">Fields Filled</th>
                    <th className="px-3 py-2.5">Conflicts &amp; Warnings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#202028]">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        No rows match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, idx) => {
                      const appUpdates = formatUpdateEntries(row.applicant_updates);
                      const plcUpdates = formatUpdateEntries(row.placement_updates);
                      const conflicts = Array.isArray(row.conflicts) ? row.conflicts : [];
                      const warnings = Array.isArray(row.warnings) ? row.warnings : [];

                      return (
                        <tr key={`${row.line ?? idx}-${row.passport_number || idx}`} className="align-top hover:bg-slate-50/70 dark:hover:bg-[#16161e]/60">
                          <td className="px-3 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                            {rows.indexOf(row) + 1}
                          </td>
                          <td className="px-3 py-2.5 space-y-0.5 min-w-[180px]">
                            <div className="font-mono font-bold text-slate-900 dark:text-white">
                              {row.passport_number || "No Passport"}
                            </div>
                            <div className="text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                              {row.candidate_name || "—"}
                            </div>
                            {(row.full_name || row.applicant) && (
                              <div className="text-[10.5px] text-emerald-700 dark:text-emerald-400">
                                Matched: {row.full_name || row.applicant}
                                {row.placement ? ` • ${row.placement}` : ""}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap space-y-1">
                            <div>{getRowStatusBadge(row.status)}</div>
                            {row.opens_case && (
                              <Badge variant="outline" className="text-[9.5px] border-indigo-300 text-indigo-800 dark:text-indigo-300 block w-fit">
                                {step === "review" ? "Would open case" : "Opened case"}
                              </Badge>
                            )}
                            {row.stage && (
                              <div className="text-[10px] text-slate-600 dark:text-zinc-300 max-w-[140px] whitespace-normal">
                                {row.stage.moved ? (
                                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                    {row.stage.from} → {row.stage.to}
                                  </span>
                                ) : (
                                  <span className="text-amber-700 dark:text-amber-400">
                                    Held at {row.stage.from || "Selected"}
                                    {row.stage.reason ? `: ${row.stage.reason}` : ""}
                                  </span>
                                )}
                              </div>
                            )}
                            {(row.status === "created" || row.status === "would_create") && (
                              <div className="text-[9.5px] text-amber-700 dark:text-amber-400 whitespace-normal">
                                Documents missing (add on applicant page)
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 space-y-1 min-w-[160px]">
                            <div className="font-medium text-slate-800 dark:text-zinc-200">
                              {row.agency?.name || row.agency?.contractor || "—"}
                            </div>
                            {getAgencyStateBadge(row.agency?.state)}
                          </td>
                          <td className="px-3 py-2.5 space-y-1 min-w-[210px]">
                            {appUpdates.length === 0 && plcUpdates.length === 0 ? (
                              <span className="text-[11px] text-slate-400">No empty fields to fill</span>
                            ) : (
                              <div className="space-y-1 text-[11px]">
                                {appUpdates.map(([k, v]) => (
                                  <div key={`app-${k}`} className="font-mono">
                                    <span className="text-slate-500">Applicant.{k}:</span>{" "}
                                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{v}</span>
                                  </div>
                                ))}
                                {plcUpdates.map(([k, v]) => (
                                  <div key={`plc-${k}`} className="font-mono">
                                    <span className="text-slate-500">Placement.{k}:</span>{" "}
                                    <span className="text-blue-700 dark:text-blue-400 font-semibold">{v}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 space-y-1 min-w-[220px]">
                            {conflicts.map((c, cIdx) => {
                              const conflictKey = musanedConflictKey(row, c);
                              const replaced = overwrite?.replaced.has(conflictKey);
                              const reason = overwrite?.errors.get(conflictKey);
                              return (
                                <div key={cIdx} className="rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-2 py-1 text-[10.5px] text-amber-900 dark:text-amber-300">
                                  <span className="font-bold">
                                    {step === "review" ? "Will replace" : replaced ? "Replaced" : overwrite ? "Not replaced" : "Not confirmed"} ({c.doctype}.{c.field}):
                                  </span>{" "}
                                  <code>{String(c.current ?? "—")}</code> with file <code>{String(c.in_file ?? "—")}</code>
                                  {reason && <span className="block text-rose-700 dark:text-rose-400">{reason}</span>}
                                </div>
                              );
                            })}
                            {warnings.map((w, wIdx) => (
                              <div key={wIdx} className="rounded bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 px-2 py-1 text-[10.5px] text-rose-800 dark:text-rose-300 flex items-start gap-1">
                                <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
                                <span>{w}</span>
                              </div>
                            ))}
                            {conflicts.length === 0 && warnings.length === 0 && (
                              <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                Clean
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
