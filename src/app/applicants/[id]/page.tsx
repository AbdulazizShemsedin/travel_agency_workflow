"use client";

import { getFileDownloadUrl } from "@/lib/api/v2/documents";
import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Ban,
  AlertTriangle,
  AlertCircle,
  Film,
  Video,
  Eye,
  FileText,
  Briefcase,
  Building2,
  History,
  RefreshCw,
  Info,
  Inbox,
} from "lucide-react";
import { getApplicantV2, listPlacementsForApplicantV2, listMyClearanceStepsV2, V2ApplicantDetails } from "@/lib/api/v2";
import {
  restartApplicantV2,
  cancelApplicantV2,
  restoreApplicantProcessV2,
  getPreCancellationSnapshot,
  getApplicantMediaUrlV2,
} from "@/lib/api/v2/applicants";
import { resolveSelectedMedicalEligibility } from "@/lib/api/v2/medical";
import {
  advancePlacementToProcessingWithMedicalSyncV2,
  resolvePlacementDocumentReadiness,
} from "@/lib/api/v2/placements";
import { ApplicantRegistrationForm } from "@/components/applicant/ApplicantRegistrationForm";
import { UndoLastStepButton } from "@/components/ui/UndoLastStepButton";
import { SecureVideoPlayer } from "@/components/video/SecureVideoPlayer";
import { MuayenaPlacementModal } from "@/components/applicant/MuayenaPlacementModal";
import { SelectForAgencyModal } from "@/components/applicant/SelectForAgencyModal";
import { MedicalBadge } from "@/components/ui/MedicalBadge";
import { useAuth } from "@/components/providers/AuthProvider";
import { isRoleReadOnly } from "@/lib/auth/v2Roles";
import { extractRoleName, isPureForeignAgency } from "@/lib/auth/permissions";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const CANONICAL_STAGES = [
  "Draft",
  "Registered",
  "CV Generated",
  "Selected",
  "Processing",
  "Stamped",
  "Ticketed",
  "Departed",
];

const MUAYENA_STAGES = [
  "Draft",
  "Registered",
  "Processing",
  "Stamped",
  "Ticketed",
  "Departed",
];

const STAGE_DISPLAY_LABELS: Record<string, string> = {
  Draft: "Draft",
  Registered: "Registered",
  "CV Generated": "CV Generated",
  Selected: "Selected",
  Processing: "Processing (LMIS and Teashir)",
  Stamped: "Stamped / Embassy",
  Ticketed: "Ticketed",
  Departed: "Departed",
};

const IDENTITY_LOCK_STATUSES = new Set([
  "Selected",
  "Processing",
  "Stamped",
  "Ticketed",
  "Departed",
]);

export default function ApplicantDetailPage() {
  const params = useParams();
  const router = useRouter();
  const rawId = params?.id;
  const applicantId = typeof rawId === "string" ? decodeURIComponent(rawId) : Array.isArray(rawId) ? decodeURIComponent(rawId[0]) : "";
  const queryClient = useQueryClient();

  const { data: applicant, isLoading, isError, refetch: refetchApplicant } = useQuery<V2ApplicantDetails>({
    queryKey: ["applicant", applicantId],
    queryFn: () => getApplicantV2(applicantId),
    enabled: !!applicantId,
  });

  const { data: placements = [], refetch: refetchPlacements } = useQuery({
    queryKey: ["placements", applicantId],
    queryFn: () => listPlacementsForApplicantV2(applicantId),
    enabled: !!applicantId,
  });

  const refetchAll = React.useCallback(async () => {
    await Promise.all([
      refetchApplicant(),
      refetchPlacements(),
      queryClient.invalidateQueries({ queryKey: ["applicants"] }),
      queryClient.invalidateQueries({ queryKey: ["placements"] }),
    ]);
  }, [refetchApplicant, refetchPlacements, queryClient]);

  const activePlacement = React.useMemo(() => {
    if (!placements || placements.length === 0) return null;
    return placements.find((p: any) => p.status !== "Cancelled") || null;
  }, [placements]);

  const { data: clearanceSteps = [] } = useQuery({
    queryKey: ["clearance_steps_for_applicant", activePlacement?.name],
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

  const isMuayena = React.useMemo(() => {
    return (
      applicant?.entry_track === "Muayena" ||
      (applicant as any)?.applicant_type === "Muayena" ||
      Boolean((applicant as any)?.is_muayena) ||
      Boolean(activePlacement?.is_muayena)
    );
  }, [applicant, activePlacement]);

  const enrichedApplicant = React.useMemo(() => {
    if (!applicant) return applicant;
    const trackValue =
      (applicant as any)?.entry_track === "Muayena" ||
      (applicant as any)?.applicant_type === "Muayena" ||
      Boolean((applicant as any)?.is_muayena)
        ? "Muayena"
        : "Standard";
    return {
      ...applicant,
      entry_track: trackValue,
      applicant_type: trackValue,
      is_muayena: trackValue === "Muayena" ? 1 : 0,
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
        applicant?.video_url ||
        (applicant as any)?.intro_video ||
        (applicant as any)?.video ||
        (activePlacement as any)?.video_url ||
        "",
      intro_video:
        applicant?.video_url ||
        (applicant as any)?.intro_video ||
        (applicant as any)?.video ||
        (activePlacement as any)?.video_url ||
        "",
      video:
        applicant?.video_url ||
        (applicant as any)?.intro_video ||
        (applicant as any)?.video ||
        (activePlacement as any)?.video_url ||
        "",
      active_placement: activePlacement,
    };
  }, [applicant, activePlacement, taeshirInjazId]);

  const candidateVideoUrl = React.useMemo(() => {
    return (
      applicant?.experience_video ||
      applicant?.video_url ||
      (applicant as any)?.intro_video ||
      (applicant as any)?.video ||
      (activePlacement as any)?.video_url ||
      ""
    );
  }, [applicant, activePlacement]);

  const isIdentityLocked = React.useMemo(() => {
    return activePlacement ? IDENTITY_LOCK_STATUSES.has(activePlacement.status) : false;
  }, [activePlacement]);

  // Authoritative stage machine resolution
  const currentStage = React.useMemo(() => {
    if (!applicant) return "Draft";
    const ownStatus = String(applicant.status || applicant.applicant_state || "Draft");
    if (ownStatus === "Cancelled") return "Cancelled";
    if (activePlacement && activePlacement.status) {
      if (String(activePlacement.status) === "Cancelled") return "Cancelled";
      if (["Selected", "Processing", "Stamped", "Ticketed", "Departed"].includes(String(activePlacement.status))) {
        return String(activePlacement.status);
      }
    }
    return ownStatus;
  }, [applicant, activePlacement]);

  const isKuwait = (applicant?.destination_country || activePlacement?.destination_country || "").toLowerCase().includes("kuwait");
  const activeStages = isMuayena ? MUAYENA_STAGES : CANONICAL_STAGES;

  const normalizedStageForProgress = React.useMemo(() => {
    if (!isMuayena) return currentStage;
    if (currentStage === "CV Generated") return "Registered";
    if (currentStage === "Selected") return "Processing";
    return currentStage;
  }, [isMuayena, currentStage]);

  const currentStageIndex = activeStages.indexOf(normalizedStageForProgress);

  // Video Modal State
  const [isVideoModalOpen, setIsVideoModalOpen] = React.useState(false);

  const {
    data: mediaUrlData,
    isLoading: isMediaLoading,
    refetch: refetchMediaUrl,
  } = useQuery({
    queryKey: ["applicant-media-url", applicant?.name, "experience_video"],
    queryFn: async () => {
      if (!applicant?.name) return null;
      return await getApplicantMediaUrlV2(applicant.name, "experience_video");
    },
    enabled: Boolean(applicant?.name && candidateVideoUrl),
    staleTime: 1000 * 60 * 90, // 90 min (backend signed URL expires in 2 hours)
    retry: false,
  });

  const activeVideoPlayUrl = mediaUrlData !== undefined ? (mediaUrlData?.url || "") : candidateVideoUrl;

  // Pre-cancellation snapshot derivation
  const preCancellationSnapshot = React.useMemo(() => {
    return getPreCancellationSnapshot(applicant, placements);
  }, [applicant, placements]);

  // Restore Process Modal State
  const [isRestoreModalOpen, setIsRestoreModalOpen] = React.useState(false);
  const [restoreReason, setRestoreReason] = React.useState("");
  const [restoreErrorNotice, setRestoreErrorNotice] = React.useState<string | null>(null);

  const restoreMutation = useMutation({
    mutationFn: async () => {
      if (!applicant) throw new Error("No applicant record to restore.");
      if (!restoreReason.trim()) throw new Error("A written restoration reason is required.");
      if (preCancellationSnapshot.isMedicalUnfit) {
        throw new Error(
          "Cannot restore process with UNFIT medical result. Please perform authorized medical re-examination/correction first."
        );
      }
      return await restoreApplicantProcessV2(applicant.name, restoreReason.trim());
    },
    onSuccess: (data) => {
      setIsRestoreModalOpen(false);
      setRestoreReason("");
      setRestoreErrorNotice(null);
      refetchAll();
      toast.success(data?.message || "Applicant process successfully restored to previous state.");
    },
    onError: (err: any) => {
      toast.error("Restoration failed", { description: err?.message || String(err) });
    },
  });

  // Restart as New Attempt Modal State
  const [isRestartModalOpen, setIsRestartModalOpen] = React.useState(false);
  const [restartTargetStatus, setRestartTargetStatus] = React.useState<"Draft" | "Registered">("Registered");

  const restartMutation = useMutation({
    mutationFn: async () => {
      if (!applicant) throw new Error("No applicant record to restart.");
      return await restartApplicantV2(applicant.name, restartTargetStatus);
    },
    onSuccess: (data) => {
      setIsRestartModalOpen(false);
      refetchAll();
      toast.success(data?.message || `Applicant restarted to ${restartTargetStatus} (new cycle).`);
    },
    onError: (err: any) => {
      toast.error("Restart failed", { description: err?.message || String(err) });
    },
  });

  // Cancel Modal State
  const [isCancelModalOpen, setIsCancelModalOpen] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");

  const cancelMutation = useMutation({
    mutationFn: async () => {
      if (!applicant) throw new Error("No applicant record to cancel.");
      return await cancelApplicantV2(applicant.name, cancelReason.trim() || "Administrative cancellation");
    },
    onSuccess: (data) => {
      setIsCancelModalOpen(false);
      setCancelReason("");
      refetchAll();
      toast.warning(data?.message || "Applicant process cancelled.");
    },
    onError: (err: any) => {
      toast.error("Cancellation failed", { description: err?.message || String(err) });
    },
  });

  const { authUser, roles, hasRole, isReadOnly } = useAuth();
  const [isMuayenaModalOpen, setIsMuayenaModalOpen] = React.useState(false);
  const [isSelectAgencyModalOpen, setIsSelectAgencyModalOpen] = React.useState(false);

  const docReadiness = React.useMemo(
    () => resolvePlacementDocumentReadiness(applicant, activePlacement),
    [applicant, activePlacement]
  );

  const selectedMedicalEligibility = React.useMemo(
    () => resolveSelectedMedicalEligibility(applicant, activePlacement),
    [applicant, activePlacement]
  );

  const advanceToProcessingMutation = useMutation({
    mutationFn: async () => {
      if (!activePlacement?.name) throw new Error("No active placement found.");
      return await advancePlacementToProcessingWithMedicalSyncV2({
        placementName: activePlacement.name,
        applicant,
        placement: activePlacement,
      });
    },
    onSuccess: async () => {
      await refetchAll();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] }),
        queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] }),
        queryClient.invalidateQueries({ queryKey: ["clearance_steps_for_applicant"] }),
      ]);
      toast.success("Placement advanced to Processing.", {
        description: `${applicant?.full_name || applicantId} is now in Processing stage.`,
      });
    },
    onError: (err: any) => {
      toast.error("Advance to Processing Failed", {
        description: err?.message || String(err),
      });
    },
  });

  const isManagerOrAdmin = React.useMemo(() => {
    const r = authUser?.roles || [];
    return r.some((role) =>
      ["Admin", "Manager", "System Manager", "Administrator"].includes(role)
    );
  }, [authUser]);

  // A user whose every role is view-only gets no Cancel / Restore / Restart buttons. Anyone with a
  // writable role still sees them; the backend decides whether that role may do it.
  const canChangeCase = isManagerOrAdmin || !isReadOnly();

  const canSelectForAgency = React.useMemo(() => {
    if (!isManagerOrAdmin) return false;
    if (isMuayena) return false;
    if (activePlacement) return false;
    if (currentStage === "Cancelled") return false;
    return currentStage === "CV Generated" || currentStage === "Registered";
  }, [isManagerOrAdmin, isMuayena, activePlacement, currentStage]);

  const canCreateMuayena = React.useMemo(() => {
    if (!authUser && roles.length === 0) return false;
    const isSuper = Boolean(
      hasRole("Admin") ||
      hasRole("Manager") ||
      hasRole("System Manager") ||
      (authUser?.roles || []).some(
        (r) =>
          r.toLowerCase() === "admin" ||
          r.toLowerCase() === "manager" ||
          r.toLowerCase() === "system manager"
      )
    );
    if (isSuper) return true;
    if (hasRole("Registrar") && !isReadOnly("Registrar")) return true;
    if (hasRole("Contract Parser") && !isReadOnly("Contract Parser")) return true;
    return false;
  }, [authUser, roles, hasRole, isReadOnly]);

  if (isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-800 dark:text-emerald-400" />
        <span className="ml-2 text-sm text-slate-600 dark:text-zinc-300">Loading applicant details...</span>
      </div>
    );
  }

  if (isError || !applicant) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-8 text-center space-y-4">
        <h3 className="text-lg font-bold text-rose-800 dark:text-rose-300">Applicant Record Not Found</h3>
        <p className="text-xs text-rose-600 dark:text-rose-400">
          The requested applicant record could not be found.
        </p>
        <Link href="/applicants">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> Back to Applicants Directory
          </Button>
        </Link>
      </div>
    );
  }

  const fullName =
    applicant.full_name ||
    [applicant.first_name, applicant.middle_name, applicant.last_name].filter(Boolean).join(" ") ||
    applicant.name;

  const isInternationalReturn = (applicant as any)?.flight_outcome === "International return";

  return (
    <div className="space-y-6 pb-12">
      {/* Navigation & Header */}
      <div className="space-y-2">
        <Link
          href="/applicants"
          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 hover:text-emerald-800 dark:hover:text-emerald-400 transition"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Applicants List
        </Link>

        {/* Big Name & Action Bar */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pt-1">
          <div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white uppercase">
              {fullName}
            </h1>

            {/* Destination, Phone, Passport Details */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-zinc-300 mt-2">
              <div>
                <span className="text-slate-400 dark:text-zinc-500 font-medium">Destination:</span>{" "}
                <strong className="text-slate-900 dark:text-white font-semibold">
                  {applicant.destination_country || "—"}
                </strong>
              </div>
              <span className="text-slate-300 dark:text-zinc-700">•</span>
              <div>
                <span className="text-slate-400 dark:text-zinc-500 font-medium">Phone:</span>{" "}
                <strong className="text-slate-900 dark:text-white font-mono font-semibold">
                  {applicant.phone_number || applicant.phone || "—"}
                </strong>
              </div>
              {applicant.passport_number && (
                <>
                  <span className="text-slate-300 dark:text-zinc-700">•</span>
                  <div>
                    <span className="text-slate-400 dark:text-zinc-500 font-medium">Passport:</span>{" "}
                    <strong className="font-mono text-slate-900 dark:text-white font-semibold">
                      {applicant.passport_number}
                    </strong>
                  </div>
                </>
              )}
              <span className="text-slate-300 dark:text-zinc-700">•</span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400 dark:text-zinc-500 font-medium">Track:</span>
                {isMuayena ? (
                  <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-[11px] font-bold uppercase tracking-wide">
                    Muayena Track
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-slate-600 dark:text-zinc-300 border-slate-300 dark:border-zinc-700 text-[11px] font-semibold uppercase">
                    Standard Track
                  </Badge>
                )}
              </div>
              {isMuayena && applicant.muayena_agency && (
                <>
                  <span className="text-slate-300 dark:text-zinc-700">•</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400 dark:text-zinc-500 font-medium">Agency:</span>
                    <strong className="text-slate-900 dark:text-white font-semibold">
                      {applicant.muayena_agency}
                    </strong>
                  </div>
                </>
              )}
              {currentStage === "Cancelled" && (
                <>
                  <span className="text-slate-300 dark:text-zinc-700">•</span>
                  <Badge variant="destructive" className="text-xs uppercase font-bold">
                    Cancelled
                  </Badge>
                </>
              )}
              {isInternationalReturn && (
                <>
                  <span className="text-slate-300 dark:text-zinc-700">•</span>
                  <Badge variant="outline" className="text-xs uppercase font-bold border-amber-400 text-amber-800 bg-amber-50">
                    Departed · International return
                  </Badge>
                </>
              )}
            </div>
          </div>

          {/* Action Column: Resume / Cancel / Undo Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Select for an Agency Button (0.-23: Staff direct selection with no request step) */}
            {canSelectForAgency && (
              <Button
                type="button"
                size="sm"
                onClick={() => setIsSelectAgencyModalOpen(true)}
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-xs gap-1.5"
              >
                <Building2 className="h-3.5 w-3.5" />
                Select for an Agency
              </Button>
            )}

            {/* Upload Contract (Muayena) Button */}
            {isMuayena && !activePlacement && canCreateMuayena && currentStage !== "Cancelled" && (
              <Button
                type="button"
                size="sm"
                onClick={() => router.push(`/applicants/${encodeURIComponent(applicantId)}/contractor-doc`)}
                className="bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs shadow-xs gap-1.5"
              >
                <FileText className="h-3.5 w-3.5" />
                Upload Contract (Muayena)
              </Button>
            )}

            {/* Advance to Processing Button (Selected stage with required doc + FIT registration/Selected medical) */}
            {currentStage === "Selected" &&
              activePlacement &&
              docReadiness.hasRequiredDocument &&
              selectedMedicalEligibility.isEligible &&
              !isReadOnly() &&
              !isPureForeignAgency(authUser) && (
                <Button
                  type="button"
                  size="sm"
                  disabled={advanceToProcessingMutation.isPending}
                  onClick={() => advanceToProcessingMutation.mutate()}
                  title={
                    selectedMedicalEligibility.coveredByRegistrationMedical
                      ? `${selectedMedicalEligibility.summaryTitle}: ${selectedMedicalEligibility.summaryDetail}`
                      : "Advance placement from Selected to Processing"
                  }
                  className="bg-blue-700 hover:bg-blue-800 text-white font-semibold text-xs shadow-xs gap-1.5"
                >
                  {advanceToProcessingMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {advanceToProcessingMutation.isPending ? "Advancing..." : "Advance to Processing"}
                </Button>
              )}

            {/* Play Interview Video Button (when candidate video exists) */}
            {candidateVideoUrl && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setIsVideoModalOpen(true)}
                className="border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-xs font-semibold gap-1.5 shadow-2xs"
              >
                <Film className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Play Interview Video</span>
              </Button>
            )}

            {/* Cancelled Applicant Actions: Restore Previous Process vs Restart as New Attempt */}
            {currentStage === "Cancelled" && canChangeCase && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setRestoreReason("");
                    setRestoreErrorNotice(null);
                    setIsRestoreModalOpen(true);
                  }}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs shadow-xs gap-1.5"
                >
                  <History className="h-3.5 w-3.5" />
                  Restore Previous Process
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsRestartModalOpen(true)}
                  className="border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 font-semibold text-xs shadow-xs gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-slate-500" />
                  Restart as New Attempt
                </Button>
              </div>
            )}

            {/* Send Again button for International return */}
            {isInternationalReturn && currentStage !== "Cancelled" && canChangeCase && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setRestartTargetStatus("Registered");
                  setIsRestartModalOpen(true);
                }}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs shadow-xs gap-1.5"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Send Again (Restart)
              </Button>
            )}

            {/* Undo Applicant Step */}
            <UndoLastStepButton
              doctype="Applicant"
              name={applicant.name}
              label="Undo Applicant Step"
              onSuccess={refetchAll}
            />

            {/* Undo Case Step (Placement) */}
            {activePlacement && (
              <UndoLastStepButton
                doctype="Placement"
                name={activePlacement.name}
                label="Undo Case Step"
                onSuccess={refetchAll}
              />
            )}

            {/* Cancel Applicant button (when not already cancelled) */}
            {currentStage !== "Cancelled" && canChangeCase && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setCancelReason("");
                  setIsCancelModalOpen(true);
                }}
                className="border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold gap-1.5"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel Applicant
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Pending Agency Selection Request Alert Banner */}
      {activePlacement?.status === "Requested" && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border border-amber-300 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <Inbox className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <p className="text-xs font-bold">
                Foreign Agency Selection Request Pending Approval
              </p>
              <p className="text-[11px] text-amber-700 dark:text-amber-300/80">
                Requested by <strong className="font-semibold text-amber-900 dark:text-amber-100">{activePlacement.contractor || "Foreign Agency Partner"}</strong>. This candidate is currently held awaiting internal staff review.
              </p>
            </div>
          </div>
          <Link
            href="/selection-requests"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-amber-600 hover:bg-amber-700 text-white shadow-2xs transition self-start sm:self-auto shrink-0"
          >
            Review in Selection Requests
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Stage Status Bar */}
      <Card className="border-slate-200/80 dark:border-[#222227] bg-white dark:bg-[#121215] p-3 sm:p-4 shadow-xs overflow-x-auto">
        <div className="flex items-center justify-between min-w-[700px] lg:min-w-0 gap-2">
          {activeStages.map((stage, idx) => {
            const isCompleted = idx < currentStageIndex;
            const isCurrent = idx === currentStageIndex;
            return (
              <div key={stage} className="flex items-center flex-1 last:flex-none">
                <div className="flex flex-col items-center gap-1.5">
                  <div
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-all",
                      isCurrent
                        ? "bg-emerald-900 dark:bg-emerald-600 text-white ring-4 ring-emerald-100 dark:ring-emerald-950/60 shadow-xs"
                        : isCompleted
                        ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-400 font-bold"
                        : "bg-slate-100 dark:bg-[#1c1c22] text-slate-400 dark:text-zinc-500 border border-slate-200 dark:border-[#26262d]"
                    )}
                  >
                    {isCompleted ? <CheckCircle2 className="h-4 w-4" /> : idx + 1}
                  </div>
                  <span
                    className={cn(
                      "text-[11px] font-semibold whitespace-nowrap",
                      isCurrent
                        ? "text-emerald-900 dark:text-emerald-400 font-bold"
                        : isCompleted
                        ? "text-slate-700 dark:text-zinc-300"
                        : "text-slate-400 dark:text-zinc-500"
                    )}
                  >
                    {stage === "Processing" ? (isKuwait ? "Processing (LMIS & Telesign)" : "Processing (LMIS and Teashir)") : (STAGE_DISPLAY_LABELS[stage] || stage)}
                  </span>
                </div>
                {idx !== activeStages.length - 1 && (
                  <div
                    className={cn(
                      "h-0.5 flex-1 mx-2",
                      idx < currentStageIndex ? "bg-emerald-800 dark:bg-emerald-600" : "bg-slate-200 dark:bg-[#26262d]"
                    )}
                  />
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Candidate Video Interview Player Card (when candidate video exists) */}
      {candidateVideoUrl && (
        <Card className="border-slate-200/80 dark:border-[#222227] bg-white dark:bg-[#121215] overflow-hidden shadow-xs">
          <div className="px-4 py-2.5 border-b border-slate-100 dark:border-[#202028] bg-slate-50/70 dark:bg-[#16161c] flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 shadow-2xs">
                <Film className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Candidate Interview Video</span>
                  <Badge variant="outline" className="text-[10px] font-bold border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 py-0 h-4 px-1.5">
                    Ready to Play
                  </Badge>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Recorded skill &amp; language interview demonstration
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={getFileDownloadUrl(activeVideoPlayUrl || candidateVideoUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1 px-2.5 py-1 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Open in New Tab</span>
              </a>
            </div>
          </div>
          <div className="p-4 sm:p-5 flex flex-col items-center justify-center bg-slate-950">
            <div className="w-full max-w-2xl rounded-xl overflow-hidden border border-slate-800 shadow-xl bg-black min-h-[220px] flex items-center justify-center">
              {isMediaLoading ? (
                <div className="flex items-center justify-center py-12 text-slate-400">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
                  <span className="ml-2 text-xs font-medium text-slate-300">Loading secure video stream...</span>
                </div>
              ) : activeVideoPlayUrl ? (
                <SecureVideoPlayer
                  key={activeVideoPlayUrl}
                  src={activeVideoPlayUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[380px] object-contain bg-black"
                  onRefreshUrl={async () => {
                    await refetchMediaUrl();
                  }}
                />
              ) : (
                <div className="py-12 text-center text-xs text-slate-400">
                  Video file is processing or unavailable.
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Multi-step Registration Workflow Form pre-filled with existing data */}
      <ApplicantRegistrationForm
        existingApplicantId={applicant.name}
        initialData={enrichedApplicant as any}
        lockedIdentityFields={isIdentityLocked}
        onSuccessRedirect={(id) => {
          queryClient.invalidateQueries({ queryKey: ["applicants"] });
          queryClient.invalidateQueries({ queryKey: ["applicant", id] });
          if (typeof window !== "undefined") {
            window.location.href = "/applicants";
          } else {
            router.push("/applicants");
          }
        }}
      />

      {/* Restore Previous Process Modal (NEW) */}
      <Dialog open={isRestoreModalOpen} onOpenChange={setIsRestoreModalOpen}>
        <DialogContent className="max-w-lg bg-white dark:bg-[#121216] border-slate-200 dark:border-[#222227]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-800 dark:text-emerald-400">
              <History className="h-5 w-5" />
              Restore Previous Process
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
              Restores this cancelled workflow back to its exact pre-cancellation operational state in the current cycle.
              Completed clearance steps and existing attachments are preserved without incrementing cycle number or duplicating records.
            </DialogDescription>
          </DialogHeader>

          {/* Pre-Cancellation Workflow Snapshot Card */}
          <div className="rounded-xl border border-slate-200 dark:border-[#252530] bg-slate-50/80 dark:bg-[#17171d] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-[#22222a] pb-2">
              <span className="font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5 text-emerald-600" />
                Pre-Cancellation Snapshot
              </span>
              <Badge variant="outline" className="text-[10px] font-mono">
                Cycle {preCancellationSnapshot.cycleNumber} (Preserved)
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Prev. Applicant Stage</span>
                <span className="font-bold text-slate-800 dark:text-zinc-100">{preCancellationSnapshot.previousApplicantStage}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Prev. Case Status</span>
                <span className="font-bold text-slate-800 dark:text-zinc-100">{preCancellationSnapshot.previousPlacementStatus}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Assigned Agency</span>
                <span className="font-medium text-slate-700 dark:text-zinc-300">{preCancellationSnapshot.contractorName || "None"}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Destination Country</span>
                <span className="font-medium text-slate-700 dark:text-zinc-300">{preCancellationSnapshot.destinationCountry || "—"}</span>
              </div>
            </div>

            {preCancellationSnapshot.cancellationReason && (
              <div className="pt-2 border-t border-slate-200/60 dark:border-[#22222a] text-[11px]">
                <span className="text-slate-400 text-[10px] block font-semibold uppercase">Recorded Cancellation Reason</span>
                <p className="text-slate-600 dark:text-zinc-400 italic">"{preCancellationSnapshot.cancellationReason}"</p>
              </div>
            )}
          </div>

          {/* Medical UNFIT Warning Guard */}
          {preCancellationSnapshot.isMedicalUnfit && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <div>
                <p className="font-bold">Medical UNFIT Cancellation Guard</p>
                <p className="text-[11px] mt-0.5 text-rose-700 dark:text-rose-300">
                  This candidate was cancelled due to an UNFIT medical examination. Restoration cannot occur until the medical fitness is validly re-examined or cleared through the authorized medical workflow.
                </p>
              </div>
            </div>
          )}

          {/* Backend Readiness Notice */}
          {restoreErrorNotice && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div className="space-y-2 flex-1 min-w-0">
                <p className="font-bold">Backend Service Notice</p>
                <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                  {restoreErrorNotice}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setIsRestoreModalOpen(false);
                    setRestoreErrorNotice(null);
                    setIsRestartModalOpen(true);
                  }}
                  className="h-7 text-xs bg-white dark:bg-zinc-900 border-amber-400 text-amber-900 dark:text-amber-200 hover:bg-amber-100"
                >
                  <RefreshCw className="mr-1.5 h-3 w-3" />
                  Switch to Restart as New Attempt
                </Button>
              </div>
            </div>
          )}

          {/* Restoration Reason (Mandatory) */}
          <div className="space-y-1.5 py-1">
            <label className="text-xs font-semibold text-slate-700 dark:text-zinc-300 flex items-center justify-between">
              <span>Restoration Reason <span className="text-rose-600">*</span></span>
              <span className="text-[10px] text-slate-400 font-normal">Recorded in audit history</span>
            </label>
            <Textarea
              value={restoreReason}
              onChange={(e) => setRestoreReason(e.target.value)}
              placeholder="e.g. Cancelled by mistake; employer reinstated demand; visa re-authorized..."
              rows={3}
              className="text-xs resize-none"
            />
          </div>

          <div className="flex gap-2 justify-end pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsRestoreModalOpen(false);
                setRestoreErrorNotice(null);
              }}
              disabled={restoreMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
              disabled={restoreMutation.isPending || !restoreReason.trim() || preCancellationSnapshot.isMedicalUnfit}
              onClick={() => restoreMutation.mutate()}
            >
              {restoreMutation.isPending ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Restoring Process...</>
              ) : (
                <><History className="h-3.5 w-3.5 mr-1.5" />Confirm Restoration</>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Restart as New Attempt Modal (EXISTING) */}
      <Dialog open={isRestartModalOpen} onOpenChange={setIsRestartModalOpen}>
        <DialogContent className="max-w-md bg-white dark:bg-[#121216] border-slate-200 dark:border-[#222227]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-800 dark:text-emerald-400">
              <RefreshCw className="h-4 w-4" />
              Restart as New Attempt (New Cycle)
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
              Initiates a brand new recruitment cycle for <strong>{fullName}</strong>.
              The applicant cycle number will bump from <strong>Cycle {preCancellationSnapshot.cycleNumber}</strong> to <strong>Cycle {preCancellationSnapshot.cycleNumber + 1}</strong>.
              Previous placement and clearance step records remain archived as historical cancelled records.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
              Target Restart Status
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRestartTargetStatus("Registered")}
                className={cn(
                  "flex-1 py-2.5 px-3 rounded-lg text-xs font-bold border transition text-left space-y-0.5",
                  restartTargetStatus === "Registered"
                    ? "bg-emerald-700 text-white border-emerald-700"
                    : "bg-white dark:bg-[#1a1a22] border-slate-300 dark:border-slate-700 text-slate-700 dark:text-zinc-300 hover:border-emerald-400"
                )}
              >
                <div className="font-bold">Registered</div>
                <div className={cn("text-[10px] font-normal", restartTargetStatus === "Registered" ? "text-emerald-100" : "text-slate-500 dark:text-zinc-400")}>
                  Ready for CV generation
                </div>
              </button>
              <button
                type="button"
                onClick={() => setRestartTargetStatus("Draft")}
                className={cn(
                  "flex-1 py-2.5 px-3 rounded-lg text-xs font-bold border transition text-left space-y-0.5",
                  restartTargetStatus === "Draft"
                    ? "bg-emerald-700 text-white border-emerald-700"
                    : "bg-white dark:bg-[#1a1a22] border-slate-300 dark:border-slate-700 text-slate-700 dark:text-zinc-300 hover:border-emerald-400"
                )}
              >
                <div className="font-bold">Draft</div>
                <div className={cn("text-[10px] font-normal", restartTargetStatus === "Draft" ? "text-emerald-100" : "text-slate-500 dark:text-zinc-400")}>
                  Editable profile intake
                </div>
              </button>
            </div>
          </div>

          <div className="flex gap-2 justify-end pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsRestartModalOpen(false)}
              disabled={restartMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
              disabled={restartMutation.isPending}
              onClick={() => restartMutation.mutate()}
            >
              {restartMutation.isPending ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Restarting (New Cycle)...</>
              ) : (
                <><RefreshCw className="h-3.5 w-3.5 mr-1.5" />Confirm Restart (New Cycle)</>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Cancel Applicant Modal */}
      <Dialog open={isCancelModalOpen} onOpenChange={setIsCancelModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-700 dark:text-rose-400">
              <Ban className="h-4 w-4" />
              Cancel Applicant Process
            </DialogTitle>
            <DialogDescription className="text-xs">
              Are you sure you want to cancel recruitment for <strong>{fullName}</strong>?
              This will freeze the applicant, active placement, and all associated clearance steps.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
              Cancellation Reason (Required) *
            </label>
            <Textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Candidate withdrew, failed embassy interview, or administrative hold..."
              className="w-full h-20 text-xs"
            />
          </div>
          <div className="flex gap-2 justify-end pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsCancelModalOpen(false)}
              disabled={cancelMutation.isPending}
            >
              Close
            </Button>
            <Button
              size="sm"
              className="bg-rose-600 hover:bg-rose-700 text-white"
              disabled={cancelMutation.isPending || !cancelReason.trim()}
              onClick={() => cancelMutation.mutate()}
            >
              {cancelMutation.isPending ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Cancelling...</>
              ) : (
                <><Ban className="h-3.5 w-3.5 mr-1.5" />Confirm Cancel</>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Video Player Modal */}
      <Dialog open={isVideoModalOpen} onOpenChange={setIsVideoModalOpen}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-black border-slate-800 text-white">
          <DialogHeader className="p-3 bg-slate-900 border-b border-slate-800 flex flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-emerald-400" />
              <DialogTitle className="font-bold text-sm uppercase text-white">
                {fullName} • Interview Video
              </DialogTitle>
            </div>
          </DialogHeader>
          <div className="p-2 sm:p-4 flex items-center justify-center bg-black min-h-[300px]">
            {isMediaLoading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
                <span className="ml-2 text-xs text-slate-300">Loading secure video stream...</span>
              </div>
            ) : activeVideoPlayUrl ? (
              <SecureVideoPlayer
                key={activeVideoPlayUrl}
                src={activeVideoPlayUrl}
                controls
                autoPlay
                playsInline
                preload="metadata"
                className="w-full max-h-[500px] object-contain bg-black rounded-lg"
                onRefreshUrl={async () => {
                  toast.info("Refreshing secure video authorization...");
                  await refetchMediaUrl();
                }}
              />
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">
                No video file is available for this applicant.
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Select for an Agency Modal (0.-23) */}
      {isSelectAgencyModalOpen && (
        <SelectForAgencyModal
          isOpen={isSelectAgencyModalOpen}
          onClose={() => setIsSelectAgencyModalOpen(false)}
          applicant={applicant}
          onSuccess={refetchAll}
        />
      )}

      {/* Make Case (Muayena) Modal */}
      {isMuayenaModalOpen && (
        <MuayenaPlacementModal
          isOpen={isMuayenaModalOpen}
          onClose={() => setIsMuayenaModalOpen(false)}
          applicantId={applicant.name}
          applicantName={fullName}
          destinationCountry={applicant.destination_country || ""}
          muayenaAgency={applicant.muayena_agency}
          passportNumber={applicant.passport_number}
          onSuccess={() => {
            refetchAll();
          }}
        />
      )}
    </div>
  );
}

