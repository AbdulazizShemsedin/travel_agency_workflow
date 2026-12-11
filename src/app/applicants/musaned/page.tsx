"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, ShieldAlert, ArrowLeft } from "lucide-react";
import { MusanedExtractorWorkspace } from "@/components/applicant/MusanedExtractorWorkspace";
import { useAuth } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/button";

export default function MusanedDocPage() {
  const { can, isReadOnly, isLoading } = useAuth();
  const canAccess =
    !isReadOnly() &&
    (can("registerApplicant") || can("manageClearances") || can("manageUsers"));

  if (!isLoading && !canAccess) {
    return (
      <div className="p-8 max-w-lg mx-auto text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Permission Denied</h2>
        <p className="text-xs text-slate-600 dark:text-zinc-400">
          Your assigned role does not authorize bulk Musaned document extraction and updates.
        </p>
        <Link href="/applicants">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> Return to Applicants
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12 max-w-6xl mx-auto">
      <div className="space-y-1">
        <Link
          href="/applicants"
          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 hover:text-emerald-800 dark:hover:text-emerald-400 transition mb-1"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Applicants
        </Link>
        <nav className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
          <Link href="/applicants" className="hover:text-emerald-800 dark:hover:text-emerald-400 transition">
            Applicants
          </Link>
          <ChevronRight className="h-3 w-3 text-slate-400" />
          <span className="text-emerald-900 dark:text-emerald-400">Musaned Extractor</span>
        </nav>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Musaned Upload &amp; Extraction
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Bulk import applicant records and foreign agencies from a Musaned Excel workbook.
            </p>
          </div>
          <Link
            href="/applicants"
            className="text-xs text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white font-medium py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 transition"
          >
            Return to Applicant List
          </Link>
        </div>
      </div>

      <MusanedExtractorWorkspace />
    </div>
  );
}
