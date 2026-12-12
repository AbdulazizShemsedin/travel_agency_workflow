"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  FileText,
  UploadCloud,
  Loader2,
  Building2,
  CheckCircle2,
  AlertCircle,
  FileCheck2,
  Globe2,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { uploadFileV2 } from "@/lib/api/v2";
import { listContractorsV2, V2ContractorRecord } from "@/lib/api/v2/contractors";
import {
  createMuayenaPlacementV2,
  updatePlacementParsedFieldsV2,
} from "@/lib/api/v2/placements";
import { formatApiError } from "@/lib/utils/error-formatter";
import { useAuth } from "@/components/providers/AuthProvider";
import { checkMuayenaPlacementGate } from "@/lib/workflow/prerequisites";

export interface MakeMuayenaCaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  applicant: {
    name: string;
    full_name?: string;
    passport_number?: string;
    destination_country?: string;
    muayena_agency?: string;
    [key: string]: any;
  } | null;
  onSuccess?: (placement: any) => void;
}

export function MakeMuayenaCaseModal({
  isOpen,
  onClose,
  applicant,
  onSuccess,
}: MakeMuayenaCaseModalProps) {
  const { authUser } = useAuth();
  const [selectedAgency, setSelectedAgency] = React.useState<string>("");
  const [contractFile, setContractFile] = React.useState<File | null>(null);
  const [uploadedFileUrl, setUploadedFileUrl] = React.useState<string>("");
  const [isUploadingFile, setIsUploadingFile] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Post-creation parsed fields review state
  const [createdPlacement, setCreatedPlacement] = React.useState<any | null>(null);
  const [isUpdatingParsed, setIsUpdatingParsed] = React.useState(false);
  const [parsedForm, setParsedForm] = React.useState({
    visa_number: "",
    visa_type: "",
    visa_issue_date: "",
    visa_expiry_date: "",
    visa_reference_number: "",
    contract_number: "",
    contract_signed_date: "",
    employer_name: "",
    employer_national_id: "",
    employer_address: "",
    saudi_agency_name: "",
    kuwait_agency_name: "",
    salary_amount: "",
  });

  const destCountry = applicant?.destination_country || "Saudi Arabia";

  // List agencies of this applicant's destination country
  const { data: contractors = [], isLoading: isLoadingAgencies } = useQuery({
    queryKey: ["foreign-contractors-destination", destCountry],
    queryFn: () => listContractorsV2(destCountry ? { country: destCountry } : undefined),
    enabled: Boolean(isOpen && destCountry),
    staleTime: 60_000,
  });

  // Sync initial prefilled agency
  React.useEffect(() => {
    if (applicant) {
      setSelectedAgency(applicant.muayena_agency || "");
      setContractFile(null);
      setUploadedFileUrl("");
      setErrorMsg(null);
      setCreatedPlacement(null);
    }
  }, [applicant, isOpen]);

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
      // Direct upload to Cloudflare storage (private)
      const res = await uploadFileV2(file, true, "Placement");
      const fileIdOrUrl = res.id || res.file_id || res.file_url || (res as any)?.url || (res as any)?.message?.file_url;
      if (!fileIdOrUrl) {
        throw new Error("Upload did not return a valid file reference.");
      }
      setUploadedFileUrl(fileIdOrUrl);
      toast.success("Contract file uploaded to storage successfully.");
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

  // Submit Make Case (Muayena)
  const handleMakeCase = async () => {
    if (!applicant) return;
    const selectedAgencyObj = contractors.find((c: any) => c.name === selectedAgency.trim());
    const isSpreadsheetUpload = Boolean(contractFile?.name?.toLowerCase().trim().endsWith(".xlsx"));
    const muayenaGate = checkMuayenaPlacementGate({
      applicant: {
        ...applicant,
        muayena_agency: selectedAgency.trim() || applicant.muayena_agency,
        entry_track: applicant.entry_track || applicant.applicant_type || "Muayena",
        status: applicant.status || applicant.applicant_state || "Registered",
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
      const result = await createMuayenaPlacementV2(
        applicant.name,
        selectedAgency.trim() || undefined,
        uploadedFileUrl || undefined
      );

      const placementObj = (result as any)?.placement || (result as any)?.message || result;
      setCreatedPlacement(placementObj);

      // Pre-fill parsed fields form from backend extraction
      setParsedForm({
        visa_number: placementObj.visa_number || "",
        visa_type: placementObj.visa_type || "Work",
        visa_issue_date: placementObj.visa_issue_date || "",
        visa_expiry_date: placementObj.visa_expiry_date || "",
        visa_reference_number: placementObj.visa_reference_number || "",
        contract_number: placementObj.contract_number || "",
        contract_signed_date: placementObj.contract_signed_date || "",
        employer_name: placementObj.employer_name || "",
        employer_national_id: placementObj.employer_national_id || placementObj.sponsor_id || "",
        employer_address: placementObj.employer_address || "",
        saudi_agency_name: placementObj.saudi_agency_name || selectedAgency || "",
        kuwait_agency_name: placementObj.kuwait_agency_name || "",
        salary_amount: placementObj.salary_amount ? String(placementObj.salary_amount) : "",
      });

      toast.success(`Placement case created at Selected status for ${applicant.full_name || "worker"}.`);
      if (onSuccess) onSuccess(placementObj);
    } catch (err: any) {
      const msg = formatApiError(err) || "Failed to create Muayena case.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Save reviewed parsed contract fields
  const handleSaveParsedFields = async () => {
    if (!createdPlacement?.name && !createdPlacement?.placement_name) {
      onClose();
      return;
    }

    const pName = createdPlacement.name || createdPlacement.placement_name;
    setIsUpdatingParsed(true);

    try {
      const payload: Record<string, any> = {};
      Object.entries(parsedForm).forEach(([k, v]) => {
        if (v && String(v).trim()) {
          payload[k] = String(v).trim();
        }
      });

      if (parsedForm.salary_amount && !isNaN(Number(parsedForm.salary_amount))) {
        payload.contract_salary_amount = Number(parsedForm.salary_amount);
      }

      await updatePlacementParsedFieldsV2(pName, payload);
      toast.success("Contract fields verified and saved successfully.");
      onClose();
    } catch (err: any) {
      const msg = formatApiError(err) || "Failed to update parsed contract fields.";
      toast.error(msg);
    } finally {
      setIsUpdatingParsed(false);
    }
  };

  if (!applicant) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="max-w-2xl bg-white dark:bg-[#15151a] border border-slate-200 dark:border-[#26262d] p-6 rounded-2xl shadow-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader className="space-y-1.5 pb-3 border-b border-slate-100 dark:border-[#222228]">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg font-extrabold uppercase tracking-wide text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              {createdPlacement ? "Review Parsed Contract Fields" : "Make Case (Muayena Track)"}
            </DialogTitle>
            <Badge variant="outline" className="border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-400 font-mono text-[11px]">
              Muayena
            </Badge>
          </div>
          <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
            {createdPlacement
              ? "The contract has been parsed. Verify the extracted fields below and correct any values if necessary."
              : `Allocate agency and upload contract to generate placement case for ${applicant.full_name || "worker"}.`}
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

        {!createdPlacement ? (
          /* Step 1: Agency Selection & Contract Upload */
          <div className="space-y-5 py-2">
            {/* Candidate Summary Card */}
            <div className="rounded-xl border border-slate-200 dark:border-[#26262d] bg-slate-50 dark:bg-[#1a1a22] p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  {applicant.full_name || "Worker Name"}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono mt-0.5">
                  Passport: {applicant.passport_number || "Not on file"}
                </p>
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
              <Label htmlFor="muayena_agency_picker" className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-emerald-700" />
                Allocated Partner Agency ({destCountry}){" "}
                {contractFile?.name?.toLowerCase().trim().endsWith(".xlsx") ? (
                  <span className="text-[10px] font-normal text-slate-400">(Optional for .xlsx)</span>
                ) : (
                  <span className="text-rose-500">*</span>
                )}
              </Label>
              <Select
                id="muayena_agency_picker"
                value={selectedAgency}
                onChange={(e) => setSelectedAgency(e.target.value)}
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
                  id="muayena_contract_file"
                  accept=".pdf,.docx,.odt,.rtf,.txt,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  disabled={isUploadingFile || isSubmitting}
                  className="hidden"
                />
                <label
                  htmlFor="muayena_contract_file"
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
                          ✓ File ready for extraction ({Math.round(contractFile.size / 1024)} KB)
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
          </div>
        ) : (
          /* Step 2: Review and Correct Extracted Fields */
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-3 flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                Case Initialized at Selected Stage
              </span>
              <span className="text-[10px] text-slate-500 dark:text-zinc-400">
                Verify parsed values before moving to Medical/Processing
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <Label htmlFor="parsed_visa_no" className="text-xs font-semibold">Visa Number</Label>
                <Input
                  id="parsed_visa_no"
                  value={parsedForm.visa_number}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, visa_number: e.target.value }))}
                  className="h-8 text-xs font-mono"
                  placeholder="e.g., 1302849182"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_contract_no" className="text-xs font-semibold">Contract Number</Label>
                <Input
                  id="parsed_contract_no"
                  value={parsedForm.contract_number}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, contract_number: e.target.value }))}
                  className="h-8 text-xs font-mono"
                  placeholder="e.g., CNT-99482"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_employer_name" className="text-xs font-semibold">Employer / Sponsor Name</Label>
                <Input
                  id="parsed_employer_name"
                  value={parsedForm.employer_name}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, employer_name: e.target.value }))}
                  className="h-8 text-xs"
                  placeholder="e.g., MOHAMMED ABDULAZIZ"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_sponsor_id" className="text-xs font-semibold">Sponsor Civil / National ID</Label>
                <Input
                  id="parsed_sponsor_id"
                  value={parsedForm.employer_national_id}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, employer_national_id: e.target.value }))}
                  className="h-8 text-xs font-mono"
                  placeholder="e.g., 1084920194"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_visa_issue" className="text-xs font-semibold">Visa Issue Date</Label>
                <Input
                  id="parsed_visa_issue"
                  type="date"
                  value={parsedForm.visa_issue_date}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, visa_issue_date: e.target.value }))}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_visa_expiry" className="text-xs font-semibold">Visa Expiry Date</Label>
                <Input
                  id="parsed_visa_expiry"
                  type="date"
                  value={parsedForm.visa_expiry_date}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, visa_expiry_date: e.target.value }))}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_salary" className="text-xs font-semibold">Monthly Salary</Label>
                <Input
                  id="parsed_salary"
                  value={parsedForm.salary_amount}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, salary_amount: e.target.value }))}
                  className="h-8 text-xs font-mono"
                  placeholder="e.g., 1000"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="parsed_employer_address" className="text-xs font-semibold">Employer City / Address</Label>
                <Input
                  id="parsed_employer_address"
                  value={parsedForm.employer_address}
                  onChange={(e) => setParsedForm((prev) => ({ ...prev, employer_address: e.target.value }))}
                  className="h-8 text-xs"
                  placeholder="e.g., RIYADH"
                />
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="pt-4 border-t border-slate-100 dark:border-[#222228] flex items-center justify-between sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting || isUpdatingParsed}
            className="text-xs"
          >
            {createdPlacement ? "Skip & Close" : "Cancel"}
          </Button>

          {!createdPlacement ? (
            <Button
              type="button"
              size="sm"
              onClick={handleMakeCase}
              disabled={isSubmitting || isUploadingFile}
              className="text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 text-white min-w-[140px]"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Reading Contract...
                </>
              ) : (
                "Make Case (Muayena)"
              )}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={handleSaveParsedFields}
              disabled={isUpdatingParsed}
              className="text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 text-white min-w-[140px]"
            >
              {isUpdatingParsed ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save & Finish"
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
