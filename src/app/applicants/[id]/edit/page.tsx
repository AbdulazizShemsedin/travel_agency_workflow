"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ArrowLeft, Loader2, AlertTriangle } from "lucide-react";
import { getApplicantV2, listPlacementsForApplicantV2, listMyClearanceStepsV2, V2ApplicantDetails } from "@/lib/api/v2";
import { ApplicantRegistrationForm } from "@/components/applicant/ApplicantRegistrationForm";
import { Button } from "@/components/ui/button";

const IDENTITY_LOCK_STATUSES = new Set([
  "Selected",
  "Processing",
  "Stamped",
  "Ticketed",
  "Departed",
]);

export default function EditApplicantPage() {
  const params = useParams();
  const router = useRouter();
  const rawId = params?.id;
  const applicantId = typeof rawId === "string" ? decodeURIComponent(rawId) : Array.isArray(rawId) ? decodeURIComponent(rawId[0]) : "";

  const { data: applicant, isLoading, isError } = useQuery<V2ApplicantDetails>({
    queryKey: ["applicant", applicantId],
    queryFn: () => getApplicantV2(applicantId),
    enabled: !!applicantId,
  });

  const { data: placements = [] } = useQuery({
    queryKey: ["placements", applicantId],
    queryFn: () => listPlacementsForApplicantV2(applicantId),
    enabled: !!applicantId,
  });

  const activePlacement = React.useMemo(() => {
    if (!placements || placements.length === 0) return null;
    return placements.find((p: any) => p.status !== "Cancelled") || null;
  }, [placements]);

  const { data: clearanceSteps = [] } = useQuery({
    queryKey: ["clearance_steps_for_edit_applicant", activePlacement?.name],
    queryFn: () => listMyClearanceStepsV2(activePlacement!.name),
    enabled: !!activePlacement?.name,
  });

  const taeshirInjazId = React.useMemo(() => {
    const step = clearanceSteps.find(
      (s: any) =>
        s.step_type === "Injaz" ||
        s.step_type === "Taeshir" ||
        String(s.step_type || "").toLowerCase().includes("injaz") ||
        String(s.step_type || "").toLowerCase().includes("taeshir") ||
        String(s.step_type || "").toLowerCase().includes("ta'shir")
    );
    return (step as any)?.injaz_application_id || (step as any)?.e_number || "";
  }, [clearanceSteps]);

  const enrichedApplicant = React.useMemo(() => {
    if (!applicant) return applicant;
    return {
      ...applicant,
      application_number:
        (applicant as any).application_number ||
        taeshirInjazId ||
        (activePlacement as any)?.injaz_application_id ||
        (activePlacement as any)?.e_number ||
        "",
      visa_number: applicant.visa_number || activePlacement?.visa_number || (activePlacement as any)?.visa_reference_number || "",
      sponsor_name: (applicant as any).sponsor_name || activePlacement?.employer_name || (activePlacement as any)?.sponsor_name || "",
      sponsor_id: (applicant as any).sponsor_id || activePlacement?.employer_national_id || (activePlacement as any)?.sponsor_civil_id || "",
      sponsor_phone: (applicant as any).sponsor_phone || (activePlacement as any)?.employer_phone || (activePlacement as any)?.sponsor_phone || "",
      sponsor_address: (applicant as any).sponsor_address || (activePlacement as any)?.employer_address || (activePlacement as any)?.sponsor_address || "",
      sponsor_arabic: (applicant as any).sponsor_arabic || "",
      sponsor_email: (applicant as any).sponsor_email || (activePlacement as any)?.employer_email || (activePlacement as any)?.sponsor_email || "",
      agent: (applicant as any).agent || activePlacement?.saudi_agency_name || (activePlacement as any)?.kuwait_agency_name || "",
      contract_number: (applicant as any).contract_number || activePlacement?.contract_number || "",
      video_url:
        applicant?.experience_video ||
        applicant?.video_url ||
        (applicant as any)?.intro_video ||
        (applicant as any)?.video ||
        (activePlacement as any)?.video_url ||
        "",
      intro_video:
        applicant?.experience_video ||
        applicant?.video_url ||
        (applicant as any)?.intro_video ||
        (applicant as any)?.video ||
        (activePlacement as any)?.video_url ||
        "",
      video:
        applicant?.experience_video ||
        applicant?.video_url ||
        (applicant as any)?.intro_video ||
        (applicant as any)?.video ||
        (activePlacement as any)?.video_url ||
        "",
      active_placement: activePlacement,
    };
  }, [applicant, activePlacement, taeshirInjazId]);

  const isIdentityLocked = React.useMemo(() => {
    return activePlacement ? IDENTITY_LOCK_STATUSES.has(activePlacement.status) : false;
  }, [activePlacement]);

  if (isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-800 dark:text-emerald-400" />
        <span className="ml-2 text-sm text-slate-600 dark:text-zinc-300">Loading applicant data...</span>
      </div>
    );
  }

  if (isError || !applicant) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-8 text-center space-y-4">
        <h3 className="text-lg font-bold text-rose-800 dark:text-rose-300">Applicant Not Found</h3>
        <p className="text-xs text-rose-600 dark:text-rose-400">
          The requested record ({applicantId}) does not exist.
        </p>
        <Link href="/applicants">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> Back to Applicants Directory
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Breadcrumb & Header */}
      <div className="space-y-1">
        <Link
          href={`/applicants/${encodeURIComponent(applicantId)}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 hover:text-emerald-800 dark:hover:text-emerald-400 transition mb-1"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Applicant Details
        </Link>
        <nav className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
          <Link href="/applicants" className="hover:text-emerald-800 dark:hover:text-emerald-400 transition">
            Applicants
          </Link>
          <ChevronRight className="h-3 w-3 text-slate-400" />
          <Link href={`/applicants/${encodeURIComponent(applicantId)}`} className="hover:text-emerald-800 dark:hover:text-emerald-400 transition">
            {applicant.full_name || applicantId}
          </Link>
          <ChevronRight className="h-3 w-3 text-slate-400" />
          <span className="text-emerald-900 dark:text-emerald-400 font-bold">Edit & Register</span>
        </nav>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Edit Applicant: {applicant.full_name}
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-zinc-400 mt-1">
              {applicant.passport_number && (
                <span className="flex items-center gap-1 font-medium">
                  <span className="text-slate-400 dark:text-zinc-500">Passport:</span>
                  <strong className="font-mono font-bold text-slate-800 dark:text-zinc-200">{applicant.passport_number}</strong>
                </span>
              )}
              {applicant.destination_country && (
                <>
                  <span>•</span>
                  <span className="flex items-center gap-1 font-medium">
                    <span className="text-slate-400 dark:text-zinc-500">Destination:</span>
                    <strong className="text-slate-800 dark:text-zinc-200">{applicant.destination_country}</strong>
                  </span>
                </>
              )}
              <span>•</span>
              <span className="flex items-center gap-1">
                <span className="text-slate-400 dark:text-zinc-500">Stage:</span>
                <strong className="text-slate-800 dark:text-zinc-200">{applicant.applicant_state}</strong>
              </span>
              <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-600">
                ({applicant.name})
              </span>
            </div>
          </div>
          <Link
            href={`/applicants/${encodeURIComponent(applicantId)}`}
            className="text-xs text-slate-600 dark:text-zinc-300 hover:text-slate-900 font-medium py-1 px-2.5 rounded-lg border border-slate-200 dark:border-[#26262d] bg-white dark:bg-[#121215] hover:bg-slate-50 w-fit"
          >
            Cancel & Return to Details
          </Link>
        </div>
      </div>


      {/* Multi-step Registration Workflow Form pre-filled with existing data */}
      <ApplicantRegistrationForm
        existingApplicantId={applicant.name}
        initialData={enrichedApplicant as any}
        lockedIdentityFields={isIdentityLocked}
        onSuccessRedirect={() => router.push("/applicants")}
      />
    </div>
  );
}
