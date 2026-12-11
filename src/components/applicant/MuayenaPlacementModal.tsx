"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import {
  Building2,
  FileText,
  Loader2,
  AlertCircle,
  FileCheck2,
  Globe2,
  UploadCloud,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { createMuayenaPlacementV2 } from "@/lib/api/v2/placements";
import { uploadFileV2 } from "@/lib/api/v2/documents";
import { listContractorsV2, V2ContractorRecord } from "@/lib/api/v2/contractors";
import { formatApiError } from "@/lib/utils/error-formatter";
import { useAuth } from "@/components/providers/AuthProvider";
import { checkMuayenaPlacementGate } from "@/lib/workflow/prerequisites";

export interface MuayenaPlacementModalProps {
  isOpen: boolean;
  onClose: () => void;
  applicantId: string;
  applicantName: string;
  destinationCountry?: string;
  muayenaAgency?: string;
  initialAgency?: string;
  passportNumber?: string;
  applicantStatus?: string;
  entryTrack?: string;
  medicalStatus?: string;
  onSuccess?: (createdPlacement?: any) => void;
}

export function MuayenaPlacementModal({
  isOpen,
  onClose,
  applicantId,
  applicantName,
  destinationCountry,
  muayenaAgency,
  initialAgency,
  passportNumber,
  applicantStatus,
  entryTrack,
  medicalStatus,
  onSuccess,
}: MuayenaPlacementModalProps) {
  const router = useRouter();
  const { authUser } = useAuth();
  const [contractorName, setContractorName] = React.useState<string>("");
  const [contractFile, setContractFile] = React.useState<File | null>(null);
  const [uploadedFileUrl, setUploadedFileUrl] = React.useState<string>("");
  const [isUploadingFile, setIsUploadingFile] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const destCountry = destinationCountry || "Saudi Arabia";

  // List agencies of this applicant's destination country
  const { data: contractors = [], isLoading: isLoadingAgencies } = useQuery({
    queryKey: ["contractors_list_for_muayena", destCountry],
    queryFn: () => listContractorsV2(destCountry ? { country: destCountry } : undefined),
    enabled: isOpen,
    staleTime: 60_000,
  });

  // Sync initial agency
  React.useEffect(() => {
    if (isOpen) {
      const agencyToPrefill = muayenaAgency || initialAgency || "";
      setContractorName(agencyToPrefill);
      setContractFile(null);
      setUploadedFileUrl("");
      setErrorMsg(null);
    }
  }, [isOpen, muayenaAgency, initialAgency]);

  // Handle direct contract upload
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.name.toLowerCase().trim().endsWith(".xls")) {
      const msg = "Old .xls files are not supported — please save it as .xlsx and upload again.";
      setErrorMsg(msg);
      toast.error(msg);
      e.target.value = "";
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      toast.error("File is too large. Please select a document under 20 MB.");
      return;
    }

    setContractFile(file);
    setIsUploadingFile(true);
    setErrorMsg(null);

    try {
      // Direct upload to storage (private)
      const res = await uploadFileV2(file, true, "Placement");
      const fileIdOrUrl = res.id || res.file_id || res.file_url || (res as any)?.url || (res as any)?.message?.file_url;
      if (!fileIdOrUrl) {
        throw new Error("Upload did not return a valid file reference.");
      }
      setUploadedFileUrl(fileIdOrUrl);
      toast.success("Contract file uploaded to storage.");
    } catch (err: any) {
      const msg = formatApiError(err) || "Failed to upload contract file.";
      setErrorMsg(msg);
      toast.error(msg);
      setContractFile(null);
      setUploadedFileUrl("");
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedAgencyObj = contractors.find((c: any) => c.name === contractorName.trim());
    const isSpreadsheetUpload = Boolean(contractFile?.name?.toLowerCase().trim().endsWith(".xlsx"));
    const muayenaGate = checkMuayenaPlacementGate({
      applicant: {
        status: applicantStatus || "Registered",
        entry_track: entryTrack || "Muayena",
        destination_country: destCountry,
        muayena_agency: contractorName.trim() || muayenaAgency,
        medical_status: medicalStatus,
      },
      agencyCountry: selectedAgencyObj?.country,
      isSpreadsheetUpload,
      authUser,
    });
    if (!muayenaGate.allowed) {
      const msg = muayenaGate.reason || "Prerequisites for Muayena case creation are unmet.";
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await createMuayenaPlacementV2(
        applicantId,
        contractorName.trim() || undefined,
        uploadedFileUrl || undefined
      );

      const placementObj = (res as any)?.placement || (res as any)?.message || res;
      const musanedWarnings = Array.isArray((res as any)?.musaned?.warnings) ? (res as any).musaned.warnings : [];

      toast.success(
        musanedWarnings.length > 0
          ? "Muayena case created from Musaned .xlsx (with warnings — review details)."
          : "Muayena placement case created at Selected stage. Opening Placement Document Center..."
      );
      onSuccess?.(placementObj);
      onClose();
      router.push(`/applicants/${encodeURIComponent(applicantId)}/contractor-doc`);
    } catch (err: any) {
      const msg = formatApiError(err) || "Failed to create Muayena placement.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="max-w-2xl bg-white dark:bg-[#121216] border-slate-200 dark:border-[#222228] p-6 rounded-2xl shadow-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader className="space-y-1.5 pb-3 border-b border-slate-100 dark:border-[#222228]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              <DialogTitle className="text-base font-extrabold uppercase tracking-wide text-slate-900 dark:text-white">
                Make Case (Muayena Track)
              </DialogTitle>
            </div>
            <Badge variant="outline" className="border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-400 font-mono text-[11px]">
              Muayena
            </Badge>
          </div>
          <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
            Create case and bind candidate to partner agency in {destCountry}.
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <div className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 p-3.5 flex items-start gap-3 text-xs text-rose-900 dark:text-rose-200 shadow-2xs">
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Error</span>
              <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">{errorMsg}</p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5 py-2">
          {/* Candidate Summary Card */}
          <div className="rounded-xl border border-slate-200 dark:border-[#26262d] bg-slate-50 dark:bg-[#1a1a22] p-3.5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {applicantName}
              </p>
              {passportNumber && (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono mt-0.5">
                  Passport: {passportNumber}
                </p>
              )}
            </div>
            <div className="text-right">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                <Globe2 className="h-3.5 w-3.5 text-emerald-700" />
                {destCountry}
              </span>
              <p className="text-[10px] text-slate-400">Destination Corridor</p>
            </div>
          </div>

          {/* Foreign Agency Picker */}
          <div className="space-y-1.5">
            <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
              <Building2 className="h-4 w-4 text-emerald-700" />
              Allocated Partner Agency ({destCountry}){" "}
              {contractFile?.name?.toLowerCase().trim().endsWith(".xlsx") ? (
                <span className="text-[10px] font-normal text-slate-400">(Optional for .xlsx)</span>
              ) : (
                <span className="text-rose-500">*</span>
              )}
            </Label>
            <Select
              value={contractorName}
              onChange={(e) => setContractorName(e.target.value)}
              disabled={isSubmitting || isLoadingAgencies}
              className="h-9 text-xs"
            >
              <option value="">Select Agency...</option>
              {contractors.map((c: V2ContractorRecord) => (
                <option key={c.name} value={c.name}>
                  {c.company_name || c.name} {c.country ? `(${c.country})` : ""}
                </option>
              ))}
            </Select>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Prefilled with the worker&apos;s registered agency. You may switch to another partner agency in {destCountry} if reallocating.
            </p>
          </div>

          {/* Direct Contract File Upload */}
          <div className="space-y-2">
            <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-emerald-700" />
              Upload Official Contract File
            </Label>
            <div className="border-2 border-dashed border-slate-300 dark:border-[#2b2b35] rounded-xl p-5 text-center bg-slate-50/50 dark:bg-[#141418] hover:bg-slate-50 dark:hover:bg-[#181820] transition-colors">
              <input
                type="file"
                id="muayena_placement_contract_file"
                accept=".pdf,.docx,.odt,.rtf,.txt,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                disabled={isUploadingFile || isSubmitting}
                className="hidden"
              />
              <label
                htmlFor="muayena_placement_contract_file"
                className="cursor-pointer flex flex-col items-center justify-center gap-2"
              >
                {isUploadingFile ? (
                  <>
                    <Loader2 className="h-7 w-7 text-emerald-700 animate-spin" />
                    <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                      Uploading contract to secure storage...
                    </span>
                  </>
                ) : contractFile ? (
                  <>
                    <FileCheck2 className="h-7 w-7 text-emerald-700" />
                    <div className="text-center">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        {contractFile.name}
                      </p>
                      <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                        ✓ File ready ({Math.round(contractFile.size / 1024)} KB)
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-500 hover:underline">
                      Click to choose a different file
                    </span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-7 w-7 text-slate-400" />
                    <p className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                      Click to select contract document
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      PDF, Word (.docx, .odt), Excel (.xlsx), or image up to 20 MB
                    </p>
                  </>
                )}
              </label>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t border-slate-100 dark:border-[#222228]">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isSubmitting}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting || isUploadingFile}
              className="bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold min-w-[140px]"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Creating Case &amp; Parsing...
                </>
              ) : (
                "Make Case (Muayena)"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
