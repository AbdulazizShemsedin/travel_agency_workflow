"use client";

import React from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FileSpreadsheet, ExternalLink } from "lucide-react";
import { getFileDownloadUrl } from "@/lib/api/v2/documents";

export const MUSANED_CASE_FIELD_SPECS: ReadonlyArray<{
  key: string;
  label: string;
  isFile?: boolean;
  isDate?: boolean;
  isMono?: boolean;
}> = [
  { key: "musaned_contract_number", label: "Musaned Contract No", isMono: true },
  { key: "etawtheeq_contract_number", label: "eTawtheeq Contract No", isMono: true },
  { key: "musaned_created_on", label: "Musaned Created On", isDate: true },
  { key: "musaned_contract_type", label: "Contract Type" },
  { key: "border_number", label: "Border Number", isMono: true },
  { key: "musaned_issuing_authority", label: "Issuing Authority" },
  { key: "musaned_payment_status", label: "Payment Status" },
  { key: "musaned_request_status", label: "Request Status" },
  { key: "musaned_epro", label: "Musaned ePRO", isMono: true },
  { key: "embassy_approval_date", label: "Embassy Approval Date", isDate: true },
  { key: "epro_approval_date", label: "ePRO Approval Date", isDate: true },
  { key: "fmol_approval_date", label: "FMOL Approval Date", isDate: true },
  { key: "candidate_arrival_date", label: "Candidate Arrival Date", isDate: true },
  { key: "musaned_imported_on", label: "Musaned Imported On", isDate: true },
  { key: "musaned_file", label: "Musaned File", isFile: true },
];

export function hasAnyMusanedCaseField(placement?: Record<string, any> | null): boolean {
  if (!placement) return false;
  return MUSANED_CASE_FIELD_SPECS.some((f) => {
    const val = placement[f.key];
    return val !== undefined && val !== null && String(val).trim() !== "";
  });
}

function formatReadOnlyValue(val: any, isDate?: boolean): string {
  if (val === undefined || val === null) return "—";
  const str = String(val).trim();
  if (!str) return "—";
  if (isDate && str.includes(" ")) {
    return str.split(" ")[0];
  }
  return str;
}

export function MusanedCaseFieldsCard({
  placement,
  compact = false,
}: {
  placement?: Record<string, any> | null;
  compact?: boolean;
}) {
  if (!hasAnyMusanedCaseField(placement)) {
    return null;
  }

  return (
    <Card
      className={
        compact
          ? "border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/40 p-2.5 space-y-2 shadow-none"
          : "border-slate-200/80 dark:border-[#222227] bg-white dark:bg-[#121215] p-3.5 sm:p-4 space-y-3 shadow-xs"
      }
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#202028] pb-2">
        <div className="flex items-center gap-2">
          <div className="p-1 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </div>
          <span className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
            Musaned Case Details
          </span>
        </div>
        <Badge
          variant="outline"
          className="text-[10px] font-semibold border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/30 py-0 h-4"
        >
          Read-Only
        </Badge>
      </div>

      <div
        className={
          compact
            ? "grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs"
            : "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs"
        }
      >
        {MUSANED_CASE_FIELD_SPECS.map((field) => {
          const raw = placement?.[field.key];
          const text = formatReadOnlyValue(raw, field.isDate);
          const hasValue = text !== "—";

          return (
            <div key={field.key} className="min-w-0">
              <span className="text-slate-400 dark:text-zinc-500 block text-[10px] font-semibold truncate">
                {field.label}
              </span>
              {field.isFile && hasValue ? (
                <a
                  href={getFileDownloadUrl(String(raw))}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline mt-0.5 truncate max-w-full"
                  title={String(raw)}
                >
                  <span className="truncate">View Musaned (.xlsx)</span>
                  <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                </a>
              ) : (
                <span
                  className={`block truncate text-[11px] mt-0.5 ${
                    field.isMono ? "font-mono" : ""
                  } ${
                    hasValue
                      ? "font-semibold text-slate-800 dark:text-zinc-200"
                      : "text-slate-400 dark:text-zinc-600"
                  }`}
                  title={hasValue ? text : undefined}
                >
                  {text}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
