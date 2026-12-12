"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  FileText,
  FileSearch,
  CheckCircle2,
  XCircle,
  Building2,
  UploadCloud,
  Eye,
  Loader2,
  FileUp,
  FileCheck2,
  RefreshCw,
  Download,
  Printer,
  AlertCircle,
  ExternalLink,
  Plane,
  Shield,
  Stamp,
  User,
  HelpCircle,
  FileBadge2,
  Pencil,
  AlertTriangle,
  Save,
  HeartPulse,
  ArrowRight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PremiumDropzone } from "@/components/ui/PremiumDropzone";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useAuth } from "@/components/providers/AuthProvider";
import { extractRoleName } from "@/lib/auth/permissions";
import { getApplicantV2, updateApplicantV2, V2ApplicantDetails } from "@/lib/api/v2/applicants";
import { resolveSelectedMedicalEligibility } from "@/lib/api/v2/medical";
import {
  createMuayenaPlacementV2,
  getPlacementV2,
  listPlacementsV2,
  listPlacementsForApplicantV2,
  uploadContractV2,
  uploadPlacementContractV2,
  uploadVisaV2,
  uploadPlacementVisaV2,
  advancePlacementToProcessingWithMedicalSyncV2,
  resolvePlacementDocumentReadiness,
  updatePlacementParsedFieldsV2,
  V2PlacementRecord,
} from "@/lib/api/v2/placements";
import { MusanedContractInfo } from "@/components/applicant/MusanedContractInfo";
import { isSelectedByMusaned } from "@/lib/musaned/auto-select";
import { listContractorsV2, V2ContractorRecord } from "@/lib/api/v2/contractors";
import {
  uploadFileV2,
  parseContractFileV2,
  parseVisaFileV2,
  getFileDownloadUrl,
  V2ParsedContractData,
  V2ParsedVisaData,
  V2ContractExtractionMetadata,
} from "@/lib/api/v2/documents";
import { cn } from "@/lib/utils";
import { shortRef } from "@/lib/utils/display-id";

/**
 * Extracts only valid, non-null, non-empty, non-zero values from a source object,
 * stripping internal DocType metadata and extraction status blocks so unpopulated placement fields do not clobber
 * extracted document data.
 */
export function extractValidContractFields(source: any): Record<string, any> {
  if (!source || typeof source !== "object") return {};
  const cleaned: Record<string, any> = {};
  const ignoredKeys = new Set([
    "name", "doctype", "owner", "creation", "modified", "modified_by",
    "idx", "docstatus", "_user_tags", "_comments", "_assign", "_liked_by",
    "status", "message", "success", "extraction"
  ]);

  for (const [key, value] of Object.entries(source)) {
    if (ignoredKeys.has(key)) continue;
    if (value !== null && value !== undefined && value !== "" && value !== 0 && value !== "0") {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Counts meaningful extracted contract fields to accurately discriminate
 * between full extraction, partial extraction, and extraction failure.
 */
export function countExtractedContractFields(parsed: Record<string, any>): number {
  if (!parsed || typeof parsed !== "object") return 0;
  let count = 0;
  if (parsed.contract_signed_date || parsed.contract_date) count++;
  if (parsed.contract_number) count++;
  if (parsed.employer_name || parsed.sponsor_name) count++;
  if (parsed.employer_national_id || parsed.sponsor_id) count++;
  if (parsed.salary_amount || parsed.contract_salary_amount || parsed.salary) count++;
  if (parsed.saudi_agency_name || parsed.kuwait_agency_name || parsed.contractor_name) count++;
  if (parsed.visa_number) count++;
  if (parsed.employment_site || parsed.work_site) count++;
  if (parsed.contract_duration || parsed.duration || parsed.contract_period) count++;
  return count;
}

/**
 * Counts meaningful extracted visa fields.
 */
export function countExtractedVisaFields(parsed: Record<string, any>): number {
  if (!parsed || typeof parsed !== "object") return 0;
  let count = 0;
  if (parsed.visa_number) count++;
  if (parsed.visa_type) count++;
  if (parsed.visa_issue_date || parsed.issue_date) count++;
  if (parsed.visa_expiry_date || parsed.expiry_date) count++;
  if (parsed.sponsor_name || parsed.employer_name) count++;
  if (parsed.sponsor_id || parsed.civil_id || parsed.employer_national_id) count++;
  return count;
}

export default function PlacementDocumentCenterPage() {
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const rawId = params?.id;
  const applicantId = typeof rawId === "string" ? decodeURIComponent(rawId) : Array.isArray(rawId) ? decodeURIComponent(rawId[0]) : "";

  // Active Document Tab: "contract" | "visa"
  const [activeTab, setActiveTab] = React.useState<"contract" | "visa">("contract");

  // Contract upload state
  const [contractFile, setContractFile] = React.useState<File | null>(null);
  const [contractPreviewUrl, setContractPreviewUrl] = React.useState<string>("");
  const [isContractUploading, setIsContractUploading] = React.useState(false);
  const [isRetryingExtraction, setIsRetryingExtraction] = React.useState(false);
  const [contractParseResult, setContractParseResult] = React.useState<V2ParsedContractData | null>(null);
  const [contractExtractionMeta, setContractExtractionMeta] = React.useState<V2ContractExtractionMetadata | null>(null);
  const [isApprovingContract, setIsApprovingContract] = React.useState(false);
  const [isContractApproved, setIsContractApproved] = React.useState(false);
  const [isAdvancingToProcessing, setIsAdvancingToProcessing] = React.useState(false);
  const [musanedUploadReport, setMusanedUploadReport] = React.useState<any>(null);

  const { authUser, roles = [], isReadOnly } = useAuth();
  const canAdvancePlacement = React.useMemo(() => {
    if (!authUser || isReadOnly()) return false;
    const emailLower = (authUser.email || "").toLowerCase().trim();
    if (emailLower === "administrator") return true;
    return roles.some((r) =>
      [
        "admin",
        "manager",
        "system manager",
        "administrator",
        "operations manager",
        "operation manager",
        "agency admin",
        "contract parser",
        "ticketer",
      ].includes(extractRoleName(r))
    );
  }, [authUser, isReadOnly, roles]);

  // Visa upload state
  const [visaFile, setVisaFile] = React.useState<File | null>(null);
  const [visaPreviewUrl, setVisaPreviewUrl] = React.useState<string>("");
  const [isVisaUploading, setIsVisaUploading] = React.useState(false);
  const [isRetryingVisaExtraction, setIsRetryingVisaExtraction] = React.useState(false);
  const [visaParseResult, setVisaParseResult] = React.useState<V2ParsedVisaData | null>(null);

  // Inline Excel-like editing state for Employment Contract
  const [contractFields, setContractFields] = React.useState({
    contract_number: "",
    contract_signed_date: "",
    contract_duration: "",
    contract_salary_amount: "",
    contract_salary_currency: "",
    employer_name: "",
    employer_national_id: "",
    employer_address: "",
    employment_site: "",
    saudi_agency_name: "",
    saudi_agency_license: "",
    kuwait_agency_name: "",
    kuwait_agency_license: "",
    visa_number: "",
  });
  const [isSavingContractFields, setIsSavingContractFields] = React.useState(false);
  const [isContractDirty, setIsContractDirty] = React.useState(false);

  // Inline Excel-like editing state for Kuwait eVisa
  const [visaFields, setVisaFields] = React.useState({
    visa_number: "",
    visa_reference_number: "",
    visa_type: "",
    visa_issue_date: "",
    visa_expiry_date: "",
    sponsor_name: "",
    sponsor_id: "",
    kuwait_agency_name: "",
    kuwait_agency_license: "",
  });
  const [isSavingVisaFields, setIsSavingVisaFields] = React.useState(false);
  const [isVisaDirty, setIsVisaDirty] = React.useState(false);
  const [backendVisaExtractionFailed, setBackendVisaExtractionFailed] = React.useState(false);

  // Active Preview Target
  const [previewFileUrl, setPreviewFileUrl] = React.useState<string>("");

  // 1. Fetch Applicant Details via V2 API
  const {
    data: applicant,
    isLoading: isApplicantLoading,
    refetch: refetchApplicant,
  } = useQuery<V2ApplicantDetails | null>({
    queryKey: ["v2_applicant_doc_center", applicantId],
    queryFn: () => (applicantId ? getApplicantV2(applicantId) : Promise.resolve(null)),
    enabled: !!applicantId,
    staleTime: 30000,
  });

  // 2. Fetch Placements for this Applicant via V2 API
  const {
    data: placements = [],
    isLoading: isPlacementsLoading,
    refetch: refetchPlacements,
  } = useQuery<V2PlacementRecord[]>({
    queryKey: ["v2_placements_for_doc_center", applicantId, applicant?.active_placement],
    queryFn: async () => {
      if (!applicantId) return [];

      const cleanApplicantId = applicantId.trim();
      const lowerApplicantId = cleanApplicantId.toLowerCase();

      // Priority 1: If applicant document already has active_placement linked, fetch directly
      const linkedPlacementName = typeof applicant?.active_placement === "string"
        ? applicant.active_placement.trim()
        : (applicant?.active_placement as any)?.name?.trim();

      if (linkedPlacementName) {
        try {
          const direct = await getPlacementV2(linkedPlacementName);
          if (direct && direct.name) {
            return [direct];
          }
        } catch {
          // Fall through
        }
      }

      // Priority 2: If applicantId is itself a Placement name (e.g. PLM-XXXXX), fetch directly
      if (cleanApplicantId.toUpperCase().startsWith("PLM-")) {
        try {
          const direct = await getPlacementV2(cleanApplicantId);
          if (direct && direct.name) {
            return [direct];
          }
        } catch {
          // Fall through
        }
      }

      // Priority 3: Placements filtered to this applicant (server filter + client check)
      try {
        const filtered = await listPlacementsForApplicantV2(cleanApplicantId);
        if (filtered.length > 0) {
          return filtered;
        }
      } catch {
        // Fall through
      }

      // Priority 4: Unfiltered listPlacementsV2 with case-insensitive match
      try {
        const all = await listPlacementsV2(undefined, 250);
        const matched = all.filter(
          (p) =>
            (p.applicant && p.applicant.toLowerCase().trim() === lowerApplicantId) ||
            (p.name && p.name.toLowerCase().trim() === lowerApplicantId)
        );
        if (matched.length > 0) return matched;
      } catch {
        // Fall through
      }

      return [];
    },
    enabled: !!applicantId,
    staleTime: 15000,
  });

  const activePlacement = React.useMemo(() => {
    if (!placements || placements.length === 0) return null;
    const isApplicantCancelled = applicant?.status === "Cancelled" || (applicant as any)?.workflow_stage === "Cancelled";
    const linkedName = typeof applicant?.active_placement === "string"
      ? applicant.active_placement.trim().toLowerCase()
      : (applicant?.active_placement as any)?.name?.trim()?.toLowerCase();
    if (linkedName) {
      const matchedLinked = placements.find((p) => p.name?.toLowerCase().trim() === linkedName);
      if (matchedLinked) {
        if (!isApplicantCancelled && matchedLinked.status === "Cancelled") {
          const nonCancelledAlternative = placements.find((p) => p.status !== "Cancelled");
          if (nonCancelledAlternative) return nonCancelledAlternative;
          return null;
        }
        return matchedLinked;
      }
    }
    const nonCancelled = placements.find((p) => p.status !== "Cancelled");
    if (nonCancelled) return nonCancelled;
    if (isApplicantCancelled) return placements[0];
    return null;
  }, [placements, applicant?.active_placement, applicant?.status, (applicant as any)?.workflow_stage]);
  const destinationCountry = activePlacement?.destination_country || applicant?.destination_country || "Saudi Arabia";
  const isKuwait = destinationCountry === "Kuwait";

  const isMuayena = React.useMemo(() => {
    return (
      applicant?.entry_track === "Muayena" ||
      applicant?.applicant_type === "Muayena" ||
      Boolean((applicant as any)?.is_muayena)
    );
  }, [applicant]);

  // Saudi contract details come only from the Musaned report: shown read-only, nothing to attach.
  // A Muayena case still needs its contract upload to be created.
  const musanedOnly = isSelectedByMusaned(destinationCountry) && !(isMuayena && !activePlacement);

  // Separate document readiness and Selected -> Processing medical eligibility checks
  const docReadiness = React.useMemo(
    () => resolvePlacementDocumentReadiness(applicant, activePlacement),
    [applicant, activePlacement]
  );
  const selectedMedicalEligibility = React.useMemo(
    () => resolveSelectedMedicalEligibility(applicant, activePlacement),
    [applicant, activePlacement]
  );

  // List agencies for destination country when Muayena candidate needs placement initialization
  const { data: muayenaContractors = [] } = useQuery({
    queryKey: ["contractors_list_for_muayena_doc_center", destinationCountry],
    queryFn: () => listContractorsV2(destinationCountry ? { country: destinationCountry } : undefined),
    enabled: Boolean(isMuayena && !activePlacement),
    staleTime: 60_000,
  });

  const [muayenaContractor, setMuayenaContractor] = React.useState<string>("");

  React.useEffect(() => {
    if (applicant) {
      const initialAgency = applicant.agent || applicant.muayena_agency || (applicant as any)?.contractor || "";
      if (initialAgency) {
        setMuayenaContractor(initialAgency);
      }
    }
  }, [applicant]);

  // Set default preview from existing placement files
  React.useEffect(() => {
    if (activePlacement?.contract_file && !previewFileUrl) {
      if (!activePlacement.contract_file.startsWith("uploads/")) {
        setPreviewFileUrl(activePlacement.contract_file);
      }
    } else if (activePlacement?.visa_file && !previewFileUrl) {
      if (!activePlacement.visa_file.startsWith("uploads/")) {
        setPreviewFileUrl(activePlacement.visa_file);
      }
    }
  }, [activePlacement, previewFileUrl]);

  // Synchronize inline contract fields from active placement or parsed results when not dirty
  React.useEffect(() => {
    if (activePlacement || contractParseResult) {
      setContractFields((prev) => ({
        contract_number: isContractDirty ? prev.contract_number : (activePlacement?.contract_number || contractParseResult?.contract_number || prev.contract_number),
        contract_signed_date: isContractDirty ? prev.contract_signed_date : (activePlacement?.contract_signed_date || contractParseResult?.contract_signed_date || contractParseResult?.contract_date || prev.contract_signed_date),
        contract_duration: isContractDirty ? prev.contract_duration : ((activePlacement as any)?.contract_duration || (contractParseResult as any)?.contract_duration || prev.contract_duration || (isKuwait ? "2 Years" : "")),
        contract_salary_amount: isContractDirty ? prev.contract_salary_amount : (String((activePlacement as any)?.contract_salary_amount || (contractParseResult as any)?.contract_salary_amount || (contractParseResult as any)?.salary_amount || "") || prev.contract_salary_amount),
        contract_salary_currency: isContractDirty ? prev.contract_salary_currency : ((activePlacement as any)?.contract_salary_currency || (contractParseResult as any)?.contract_salary_currency || (contractParseResult as any)?.salary_currency || prev.contract_salary_currency || (isKuwait ? "KWD" : "SAR")),
        employer_name: isContractDirty ? prev.employer_name : (activePlacement?.employer_name || contractParseResult?.employer_name || contractParseResult?.sponsor_name || prev.employer_name),
        employer_national_id: isContractDirty ? prev.employer_national_id : (activePlacement?.employer_national_id || contractParseResult?.employer_national_id || contractParseResult?.sponsor_id || prev.employer_national_id),
        employer_address: isContractDirty ? prev.employer_address : ((activePlacement as any)?.employer_address || (contractParseResult as any)?.employer_address || (contractParseResult as any)?.sponsor_address || prev.employer_address),
        employment_site: isContractDirty ? prev.employment_site : (activePlacement?.employment_site || (contractParseResult as any)?.employment_site || prev.employment_site || (isKuwait ? "Kuwait" : "")),
        saudi_agency_name: isContractDirty ? prev.saudi_agency_name : ((activePlacement as any)?.saudi_agency_name || contractParseResult?.saudi_agency_name || contractParseResult?.contractor_name || prev.saudi_agency_name),
        saudi_agency_license: isContractDirty ? prev.saudi_agency_license : ((activePlacement as any)?.saudi_agency_license || (contractParseResult as any)?.saudi_agency_license || prev.saudi_agency_license),
        kuwait_agency_name: isContractDirty ? prev.kuwait_agency_name : ((activePlacement as any)?.kuwait_agency_name || contractParseResult?.kuwait_agency_name || contractParseResult?.contractor_name || prev.kuwait_agency_name),
        kuwait_agency_license: isContractDirty ? prev.kuwait_agency_license : ((activePlacement as any)?.kuwait_agency_license || (contractParseResult as any)?.kuwait_agency_license || prev.kuwait_agency_license),
        visa_number: isContractDirty ? prev.visa_number : (activePlacement?.visa_number || contractParseResult?.visa_number || visaParseResult?.visa_number || prev.visa_number),
      }));
    }
  }, [activePlacement, contractParseResult, isKuwait, isContractDirty]);

  // Synchronize inline visa fields from active placement or parsed results when not dirty
  React.useEffect(() => {
    if (activePlacement || visaParseResult) {
      setVisaFields((prev) => ({
        visa_number: isVisaDirty ? prev.visa_number : (activePlacement?.visa_number || (activePlacement as any)?.visa_reference_number || visaParseResult?.visa_number || prev.visa_number),
        visa_reference_number: isVisaDirty ? prev.visa_reference_number : ((activePlacement as any)?.visa_reference_number || (visaParseResult as any)?.visa_reference_number || (visaParseResult as any)?.reference || prev.visa_reference_number),
        visa_type: isVisaDirty ? prev.visa_type : ((activePlacement as any)?.visa_type || visaParseResult?.visa_type || prev.visa_type || "Work Visa"),
        visa_issue_date: isVisaDirty ? prev.visa_issue_date : ((activePlacement as any)?.visa_issue_date || visaParseResult?.issue_date || (visaParseResult as any)?.visa_issue_date || prev.visa_issue_date),
        visa_expiry_date: isVisaDirty ? prev.visa_expiry_date : ((activePlacement as any)?.visa_expiry_date || visaParseResult?.expiry_date || (visaParseResult as any)?.visa_expiry_date || prev.visa_expiry_date),
        sponsor_name: isVisaDirty ? prev.sponsor_name : (activePlacement?.employer_name || activePlacement?.sponsor_name || visaParseResult?.sponsor_name || prev.sponsor_name),
        sponsor_id: isVisaDirty ? prev.sponsor_id : (activePlacement?.employer_national_id || (activePlacement as any)?.sponsor_civil_id || visaParseResult?.sponsor_id || (visaParseResult as any)?.civil_id || prev.sponsor_id),
        kuwait_agency_name: isVisaDirty ? prev.kuwait_agency_name : ((activePlacement as any)?.kuwait_agency_name || (visaParseResult as any)?.kuwait_agency_name || (activePlacement as any)?.contractor_name || prev.kuwait_agency_name),
        kuwait_agency_license: isVisaDirty ? prev.kuwait_agency_license : ((activePlacement as any)?.kuwait_agency_license || (visaParseResult as any)?.kuwait_agency_license || prev.kuwait_agency_license),
      }));
    }
  }, [activePlacement, visaParseResult, isVisaDirty]);

  // Helper to extract clean file extension from filename or URL
  const getFileExtension = React.useCallback((nameOrUrl: string, fallback = "pdf") => {
    if (!nameOrUrl) return fallback;
    const clean = nameOrUrl.split("?")[0].split("#")[0];
    const lastDot = clean.lastIndexOf(".");
    if (lastDot !== -1 && lastDot < clean.length - 1) {
      const ext = clean.substring(lastDot + 1).toLowerCase();
      if (ext.length <= 5) return ext;
    }
    return fallback;
  }, []);

  const currentContractUrl = contractPreviewUrl || previewFileUrl;
  const currentContractName = (
    contractFile?.name ||
    activePlacement?.contract_file?.split("/").pop()?.split("?")[0]?.split("#")[0] ||
    previewFileUrl.split("/").pop()?.split("?")[0]?.split("#")[0] ||
    ""
  ).toLowerCase();

  const isWordContract = React.useMemo(() => {
    return (
      currentContractName.endsWith(".docx") ||
      currentContractName.endsWith(".doc") ||
      currentContractName.endsWith(".odt") ||
      currentContractName.endsWith(".rtf") ||
      currentContractName.endsWith(".txt") ||
      (contractFile?.type?.includes("wordprocessingml") ?? false) ||
      (contractFile?.type?.includes("msword") ?? false) ||
      (contractFile?.type?.includes("opendocument.text") ?? false) ||
      (contractFile?.type?.includes("rtf") ?? false) ||
      (contractFile?.type?.includes("text/plain") ?? false)
    );
  }, [currentContractName, contractFile]);

  const contractDownloadExt = React.useMemo(() => {
    if (contractFile?.name) {
      return getFileExtension(contractFile.name, isWordContract ? "docx" : "pdf");
    }
    if (currentContractUrl) {
      return getFileExtension(currentContractUrl, isWordContract ? "docx" : "pdf");
    }
    return isWordContract ? "docx" : "pdf";
  }, [contractFile, currentContractUrl, isWordContract, getFileExtension]);

  const handleDownloadContract = React.useCallback(() => {
    const url = contractPreviewUrl || previewFileUrl;
    if (!url) return;
    const a = document.createElement("a");
    a.href = getFileDownloadUrl(url);
    a.download = `Contract_${applicantId || "candidate"}.${contractDownloadExt}`;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success("Document downloaded!");
  }, [contractPreviewUrl, previewFileUrl, applicantId, contractDownloadExt]);

  // Dynamic resolver for target placement ensuring resilience across race conditions,
  // multi-role access (Registrar/Parser/Foreign Agency), and direct placement linking
  const resolveTargetPlacement = React.useCallback(async (): Promise<V2PlacementRecord | null> => {
    const isApplicantCancelled = applicant?.status === "Cancelled" || (applicant as any)?.workflow_stage === "Cancelled";

    // 1. If activePlacement is already set in component state, use it
    if (activePlacement) {
      if (!isApplicantCancelled && activePlacement.status === "Cancelled") {
        // Do not use cancelled placement for an active applicant
      } else {
        return activePlacement;
      }
    }

    const cleanApplicantId = (applicantId || "").trim();
    const lowerApplicantId = cleanApplicantId.toLowerCase();

    // 2. Check if applicant document has active_placement linked
    let pName = typeof applicant?.active_placement === "string"
      ? applicant.active_placement.trim()
      : (applicant?.active_placement as any)?.name?.trim();

    // 3. If not yet loaded on local applicant, fetch fresh applicant doc
    if (!pName && cleanApplicantId) {
      try {
        const freshApp = await getApplicantV2(cleanApplicantId);
        pName = typeof freshApp?.active_placement === "string"
          ? freshApp.active_placement.trim()
          : (freshApp?.active_placement as any)?.name?.trim();
      } catch {
        // Fall through
      }
    }

    // 4. If we have a linked placement name, fetch via getPlacementV2
    if (pName) {
      try {
        const direct = await getPlacementV2(pName);
        if (direct && direct.name) {
          if (!isApplicantCancelled && direct.status === "Cancelled") {
            // Do not treat cancelled placement as active
          } else {
            return direct;
          }
        }
      } catch {
        // Fall through
      }
    }

    // 5. If applicantId is itself a Placement name (e.g. PLM-XXXXX), fetch directly
    if (cleanApplicantId.toUpperCase().startsWith("PLM-")) {
      try {
        const direct = await getPlacementV2(cleanApplicantId);
        if (direct && direct.name) {
          if (!isApplicantCancelled && direct.status === "Cancelled") {
            // Do not treat cancelled placement as active
          } else {
            return direct;
          }
        }
      } catch {
        // Fall through
      }
    }

    // 6. Placements filtered to this applicant (server filter + client check)
    try {
      const filtered = await listPlacementsForApplicantV2(cleanApplicantId);
      if (filtered.length > 0) {
        const nonCanc = filtered.find((p) => p.status !== "Cancelled");
        if (nonCanc) return nonCanc;
        if (isApplicantCancelled) return filtered[0];
      }
    } catch {
      // Fall through
    }

    // 7. Unfiltered listPlacementsV2 fallback
    try {
      const all = await listPlacementsV2(undefined, 250);
      const matched = all.filter(
        (p) =>
          (p.applicant && p.applicant.toLowerCase().trim() === lowerApplicantId) ||
          (p.name && p.name.toLowerCase().trim() === lowerApplicantId)
      );
      if (matched.length > 0) {
        const nonCanc = matched.find((p) => p.status !== "Cancelled");
        if (nonCanc) return nonCanc;
        if (isApplicantCancelled) return matched[0];
      }
    } catch {
      // Fall through
    }

    return null;
  }, [activePlacement, applicant, applicantId]);

  // Upload & Attach Contract Mutation
  const handleUploadContract = async (previewOnly = false) => {
    if (!contractFile) {
      toast.error("No file selected", { description: "Please choose a contract document first." });
      return;
    }

    const isXlsxFile = contractFile.name.toLowerCase().trim().endsWith(".xlsx");
    setIsContractUploading(true);
    try {
      // Authoritatively resolve target placement before validating status
      let targetPlacement = activePlacement;
      if (!targetPlacement && !previewOnly) {
        targetPlacement = await resolveTargetPlacement();
      }

      // Wait: if Muayena or Selected/Processing/etc., proceed directly

      const isApplicantCancelled = applicant?.status === "Cancelled" || (applicant as any)?.workflow_stage === "Cancelled";

      // If placement is cancelled but applicant is active (e.g. restarted), Muayena track creates a new placement case
      if (targetPlacement && targetPlacement.status === "Cancelled") {
        if (isMuayena && !isApplicantCancelled) {
          targetPlacement = null;
        } else if (!previewOnly) {
          toast.error("Placement Cancelled", {
            description: "This placement case has been cancelled. Contracts cannot be attached to cancelled placements.",
          });
          return;
        }
      }
      if (!targetPlacement && !previewOnly) {
        if (isMuayena) {
          if (!isXlsxFile && !muayenaContractor && muayenaContractors.length > 0) {
            toast.error("Partner Agency Required", {
              description: "Please select an allocated partner agency before uploading the contract (or upload a Musaned .xlsx report).",
            });
            return;
          }
          // 1. Upload contract file
          const uploadRes = await uploadFileV2(
            contractFile,
            false,
            "Placement"
          );
          const fileId = uploadRes.id || uploadRes.file_id || uploadRes.file_url || "";
          if (!fileId) {
            throw new Error("Upload completed, but no file reference was returned.");
          }
          const downloadUrl = getFileDownloadUrl(fileId);
          setPreviewFileUrl(downloadUrl);
          setContractPreviewUrl(downloadUrl);

          // 2. Initialize Muayena Placement with uploaded contract / Musaned .xlsx
          const muayenaRes = await createMuayenaPlacementV2(
            applicantId,
            muayenaContractor.trim() || undefined,
            fileId
          );
          const createdPlacement = (muayenaRes as any)?.placement || (muayenaRes as any)?.message || muayenaRes;
          const createdPlacementName =
            createdPlacement?.name ||
            createdPlacement?.placement_name ||
            (muayenaRes as any)?.placement_name ||
            "";
          const muayenaMusaned = (createdPlacement as any)?.musaned || (muayenaRes as any)?.musaned || null;
          setMusanedUploadReport(muayenaMusaned);

          // Pre-fill parsed fields if returned by backend, or extract cleanly via parseContractFileV2
          let validPlacement = extractValidContractFields(createdPlacement);
          let extraction = createdPlacement?.extraction || (createdPlacement as any)?.message?.extraction;

          if (countExtractedContractFields(validPlacement) === 0 && !muayenaMusaned) {
            try {
              const parsed = await parseContractFileV2(
                fileId,
                destinationCountry,
                applicant?.passport_number || undefined
              );
              const parsedFields = extractValidContractFields(parsed);
              if (Object.keys(parsedFields).length > 0) {
                validPlacement = { ...validPlacement, ...parsedFields };
                if (createdPlacementName) {
                  await updatePlacementParsedFieldsV2(createdPlacementName, parsedFields).catch((saveErr) => {
                    console.warn("[Muayena Upload] Could not persist parsed fields:", saveErr);
                  });
                }
              }
              if (parsed.extraction) {
                extraction = parsed.extraction;
              }
            } catch (parseErr) {
              console.warn("[Muayena Upload] Contract OCR fallback warning:", parseErr);
            }
          }

          if (Object.keys(validPlacement).length > 0) {
            setContractParseResult((prev: any) => ({
              ...(prev ? extractValidContractFields(prev) : {}),
              ...validPlacement,
            }));
          }
          if (muayenaMusaned) {
            const conflictCount = Array.isArray(muayenaMusaned.conflicts) ? muayenaMusaned.conflicts.length : 0;
            toast.success(
              conflictCount > 0 ? "Musaned Excel Applied (With Conflicts)" : "Musaned Excel Applied",
              {
                description: `Saved to Musaned file on ${createdPlacementName || "new Muayena placement"} without altering PDF contract_file.${conflictCount > 0 ? ` ${conflictCount} existing value(s) differed and were not overwritten.` : ""}`,
              }
            );
          } else if (extraction) {
            setContractExtractionMeta(extraction);
          }
          setIsContractDirty(false);

          const extractedCount = countExtractedContractFields(validPlacement);
          toast.success(
            extractedCount > 0
              ? "Muayena Case Created & Contract Extracted"
              : "Muayena Placement Case Initialized",
            {
              description:
                extractedCount > 0
                  ? `Placement created at Selected stage (${extractedCount} terms extracted).`
                  : "Placement case created at Selected stage with contract attached.",
            }
          );

          if (createdPlacementName) {
            const optimisticPlacement: V2PlacementRecord = {
              ...(createdPlacement && typeof createdPlacement === "object" ? createdPlacement : {}),
              ...validPlacement,
              name: createdPlacementName,
              applicant: (createdPlacement as any)?.applicant || applicantId,
              destination_country: (createdPlacement as any)?.destination_country || destinationCountry,
              contract_file: isXlsxFile ? createdPlacement?.contract_file : (createdPlacement?.contract_file || fileId),
              musaned_file: (createdPlacement as any)?.musaned_file || (isXlsxFile ? fileId : undefined),
              status: createdPlacement?.status || "Selected",
            } as V2PlacementRecord;
            queryClient.setQueryData(
              ["v2_placements_for_doc_center", applicantId, createdPlacementName],
              [optimisticPlacement]
            );
            queryClient.setQueryData(
              ["v2_placements_for_doc_center", applicantId, applicant?.active_placement],
              [optimisticPlacement]
            );
          }

          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center"] }),
            queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] }),
            queryClient.invalidateQueries({ queryKey: ["applicant_v2", applicantId] }),
            queryClient.invalidateQueries({ queryKey: ["applicant", applicantId] }),
            queryClient.invalidateQueries({ queryKey: ["applicant-placements", applicantId] }),
            queryClient.invalidateQueries({ queryKey: ["placements"] }),
            queryClient.invalidateQueries({ queryKey: ["applicants"] }),
            queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] }),
          ]);
          await refetchApplicant();
          await refetchPlacements();

          setContractFile(null);
          return;
        }

        toast.error("No Active Placement", {
          description: "Candidate must be Selected with an active Placement record before attaching contracts.",
        });
        return;
      }


      // 1. Upload file via uploadFileV2
      const uploadRes = await uploadFileV2(
        contractFile,
        false,
        "Placement",
        targetPlacement?.name
      );

      const fileId = uploadRes.id || uploadRes.file_id || uploadRes.file_url || "";
      if (!fileId) {
        throw new Error("Upload completed, but no file reference was returned.");
      }
      const downloadUrl = getFileDownloadUrl(fileId);
      setPreviewFileUrl(downloadUrl);
      setContractPreviewUrl(downloadUrl);

      if (previewOnly) {
        // Run OCR / Musaned Excel parsing preview only (does not attach to placement)
        try {
          const parsed = await parseContractFileV2(
            fileId,
            destinationCountry,
            applicant?.passport_number || undefined
          );
          if (parsed.format === "musaned" && (parsed.rows?.length || 0) > 1 && !parsed.matched_musaned_row) {
            toast.warning("Passport Not Found in Musaned Workbook", {
              description: `Parsed ${parsed.rows?.length || 0} rows, but none matched passport ${applicant?.passport_number || "N/A"}.`,
            });
          } else {
            const validParsed = extractValidContractFields(parsed);
            setContractParseResult(validParsed);
          }
          const count = countExtractedContractFields(extractValidContractFields(parsed));
          const extraction = parsed.extraction;
          if (parsed.format === "musaned") {
            const matched = parsed.matched_musaned_row || parsed.rows?.[0];
            if (matched) {
              toast.success("Musaned Excel Parsed for Preview", {
                description: `Extracted fields for ${matched.candidate_name || applicant?.full_name || "candidate"}. Review and upload to apply.`,
              });
            }
          } else if (extraction) {
            switch (extraction.status) {
              case "ok":
                toast.success("Contract Parsed for Preview", {
                  description: `Structured fields extracted (${extraction.fields_found?.length || count} fields). Review and then attach.`,
                });
                break;
              case "reader_missing":
                toast.warning("Automatic Document Reader Unavailable", {
                  description: extraction.message || "Automatic document reading is unavailable right now. Please enter terms manually.",
                });
                break;
              case "no_fields":
                toast.info("No Matching Terms", {
                  description: extraction.message || "No contract terms matched the expected format. Please enter terms manually.",
                });
                break;
              case "no_text":
                toast.warning("No Readable Text", {
                  description: extraction.message || "Could not read text from this document. Please enter terms manually.",
                });
                break;
              case "file_unreadable":
                toast.error("File Unreadable", {
                  description: extraction.message || "This file could not be read. Please verify the file or enter terms manually.",
                });
                break;
              default:
                toast.info("Preview Extraction", { description: extraction.message || "Review extracted terms below." });
            }
          } else if (count >= 4) {
            toast.success("Contract Parsed for Preview", {
              description: "Structured fields extracted from contract file. Review and then attach.",
            });
          } else if (count > 0) {
            toast.info("Partial Terms Extracted for Preview", {
              description: "Some fields extracted. Review and then attach to placement.",
            });
          } else {
            toast.warning("Extraction Incomplete", {
              description: "Could not extract structured fields. You can still attach and edit terms manually.",
            });
          }
        } catch (e: any) {
          toast.error("Contract Preview Extraction Failed", {
            description: e?.message || "Failed to extract terms from preview document.",
          });
        }
      } else {
        // Authoritative upload_contract attachment to Placement (backend extracts and saves in one operation)
        const uploadContractRes = await uploadContractV2(targetPlacement!.name, fileId);
        const uploadedMusaned = (uploadContractRes as any)?.musaned || null;
        setMusanedUploadReport(uploadedMusaned);

        let validPlacement = extractValidContractFields(uploadContractRes);
        let extraction = uploadContractRes?.extraction || (uploadContractRes as any)?.message?.extraction;

        if (countExtractedContractFields(validPlacement) === 0 && !extraction && !uploadedMusaned) {
          try {
            const parsed = await parseContractFileV2(
              fileId,
              destinationCountry,
              applicant?.passport_number || undefined
            );
            const parsedFields = extractValidContractFields(parsed);
            if (Object.keys(parsedFields).length > 0) {
              validPlacement = { ...validPlacement, ...parsedFields };
              await updatePlacementParsedFieldsV2(targetPlacement!.name, parsedFields).catch((saveErr) => {
                console.warn("[Contract Upload] Could not persist parsed fields:", saveErr);
              });
            }
            if (parsed.extraction) {
              extraction = parsed.extraction;
            }
          } catch (parseErr) {
            console.warn("[Contract Upload] OCR fallback warning:", parseErr);
          }
        }

        if (Object.keys(validPlacement).length > 0) {
          setContractParseResult((prev: any) => ({
            ...(prev ? extractValidContractFields(prev) : {}),
            ...validPlacement,
          }));
        }
        if (uploadedMusaned) {
          const conflictCount = Array.isArray(uploadedMusaned.conflicts) ? uploadedMusaned.conflicts.length : 0;
          toast.success(
            conflictCount > 0 ? "Musaned Excel Applied (With Conflicts)" : "Musaned Excel Applied",
            {
              description: `Saved to Musaned file on ${targetPlacement!.name} without altering PDF contract_file.${conflictCount > 0 ? ` ${conflictCount} existing value(s) differed and were not overwritten.` : ""}`,
            }
          );
        } else if (extraction) {
          setContractExtractionMeta(extraction);
        }
        setIsContractDirty(false);
        const extractedCount = countExtractedContractFields(validPlacement);

        if (uploadedMusaned) {
          // Musaned upload toast already displayed above
        } else if (extraction) {
          switch (extraction.status) {
            case "ok":
              toast.success("Contract Attached & Info Extracted", {
                description: `Contract attached to ${targetPlacement!.name}. Terms extracted (${extraction.fields_found?.length || extractedCount} fields found). Review and approve to save.`,
              });
              break;
            case "reader_missing":
              toast.warning("Automatic Document Reader Unavailable", {
                description: extraction.message || "Contract attached, but automatic document reading is unavailable. Please enter terms manually.",
              });
              break;
            case "no_fields":
              toast.info("No Matching Contract Terms Found", {
                description: extraction.message || "Contract attached, but no fields matched the destination format. Please enter terms manually.",
              });
              break;
            case "no_text":
              toast.warning("No Readable Text in Contract", {
                description: extraction.message || "Contract attached, but no readable text was obtained from the file. Please enter terms manually.",
              });
              break;
            case "file_unreadable":
              toast.error("Contract File Unreadable", {
                description: extraction.message || "The attached file could not be read. Please enter terms manually.",
              });
              break;
            default:
              if (extractedCount > 0) {
                toast.success("Contract Attached", { description: extraction.message || "Review extracted info below." });
              } else {
                toast.info("Contract Attached", { description: extraction.message || "Please enter terms manually." });
              }
          }
        } else {
          // Fallback for older server responses without extraction block
          if (extractedCount >= 4) {
            toast.success("Contract Attached & Info Extracted", {
              description: `Contract attached to ${targetPlacement!.name}. Review extracted info below and approve to save.`,
            });
          } else if (extractedCount > 0) {
            toast.info("Contract Attached — Partial Info Extracted", {
              description: `Contract attached to ${targetPlacement!.name}. Some terms were extracted. Review and complete the remaining fields below.`,
            });
          } else {
            toast.warning("Contract Attached (Manual Entry Required)", {
              description: "Contract attached successfully, but information could not be extracted. Please review and enter terms manually.",
            });
          }
        }

        setContractFile(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center"] }),
          queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] }),
          queryClient.invalidateQueries({ queryKey: ["placements"] }),
          queryClient.invalidateQueries({ queryKey: ["applicants"] }),
          queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] }),
        ]);
        await Promise.all([refetchPlacements(), refetchApplicant()]);
      }
    } catch (err: any) {
      toast.error("Contract Upload Failed", {
        description: err?.message || "Failed to attach contract file. Please try again.",
      });
    } finally {
      setIsContractUploading(false);
    }
  };

  // One-click Retry Extraction for Attached Contract
  const handleRetryContractExtraction = async () => {
    const targetFile = activePlacement?.contract_file || previewFileUrl || contractPreviewUrl;
    if (!targetFile || targetFile.startsWith("uploads/")) {
      toast.error("Contract Document Needs Re-upload", {
        description: "Please attach the contract document using the file uploader below.",
      });
      return;
    }

    setIsRetryingExtraction(true);
    try {
      const parsed = await parseContractFileV2(
        targetFile,
        destinationCountry,
        applicant?.passport_number || undefined
      );
      const validParsed = extractValidContractFields(parsed);
      const validPlacement = extractValidContractFields(activePlacement);
      const combined = {
        ...validPlacement,
        ...validParsed,
      };
      setContractParseResult((prev: any) => ({
        ...(prev ? extractValidContractFields(prev) : {}),
        ...combined,
      }));

      const newlyExtractedCount = countExtractedContractFields(validParsed);
      if (newlyExtractedCount > 0) {
        setIsContractDirty(true);
      }

      const count = countExtractedContractFields(combined);
      const extraction = parsed.extraction;
      if (extraction) {
        setContractExtractionMeta(extraction);
        switch (extraction.status) {
          case "ok":
            toast.success("Contract Info Extracted", {
              description: `Terms extracted successfully (${extraction.fields_found?.length || count} fields). Review below and approve.`,
            });
            break;
          case "reader_missing":
            toast.warning("Automatic Document Reader Unavailable", {
              description: extraction.message || "Automatic document reading is unavailable right now. Please enter contract terms manually.",
            });
            break;
          case "no_fields":
            toast.info("No Matching Terms", {
              description: extraction.message || "File read successfully, but no fields matched destination layout. Please enter terms manually.",
            });
            break;
          case "no_text":
            toast.warning("No Readable Text in File", {
              description: extraction.message || "No readable text obtained from document. Please enter terms manually.",
            });
            break;
          case "file_unreadable":
            toast.error("File Unreadable", {
              description: extraction.message || "Stored contract file could not be read.",
            });
            break;
          default:
            toast.info("Extraction Result", { description: extraction.message || "Review terms below." });
        }
      } else if (count >= 4) {
        toast.success("Contract Info Extracted", {
          description: "Contract document parsed successfully. Review extracted terms below and approve to save.",
        });
      } else if (count > 0) {
        toast.info("Contract Terms Partially Extracted", {
          description: "Some terms were extracted. Review and complete the remaining terms manually.",
        });
      } else {
        toast.warning("Contract Extraction Incomplete", {
          description: "Could not extract structured information from this document. Please review and enter terms manually using Edit Terms.",
        });
      }
    } catch (err: any) {
      toast.error("Contract Extraction Failed", {
        description: err?.message || "Failed to extract terms from contract file. Please try again.",
      });
    } finally {
      setIsRetryingExtraction(false);
    }
  };

  // Approve Extracted Contract Data (Verifies & saves extracted contract fields without advancing placement stage)
  const handleApproveContractData = async () => {
    let targetPlacement = activePlacement;
    if (!targetPlacement) {
      targetPlacement = await resolveTargetPlacement();
    }
    if (!targetPlacement) {
      toast.error("No active placement record found.");
      return;
    }

    const hasContract = Boolean(
      targetPlacement.contract_file ||
      targetPlacement.contract_number ||
      contractParseResult?.contract_number ||
      (applicant as any)?.contract_file ||
      (applicant as any)?.contract_number
    );
    if (!hasContract) {
      toast.error("Signed Contract Required", {
        description: "Please upload and attach the signed contract document before approving contract data.",
      });
      return;
    }

    setIsApprovingContract(true);
    try {
      // Save and approve the extracted contract fields on the placement without
      // duplicating an already-valid registration medical record.
      const payloadToUpdate: Record<string, any> = {};
      const employerName = contractFields.employer_name || contractParseResult?.employer_name || contractParseResult?.sponsor_name;
      const employerId = contractFields.employer_national_id || contractParseResult?.employer_national_id || contractParseResult?.sponsor_id;
      const agencyName = contractFields.saudi_agency_name || contractParseResult?.saudi_agency_name || contractParseResult?.contractor_name;
      const contractDate = contractFields.contract_signed_date || contractParseResult?.contract_signed_date || contractParseResult?.contract_date;
      const employerAddress = contractFields.employer_address || (contractParseResult as any)?.employer_address || (contractParseResult as any)?.sponsor_address;
      const salaryAmount = contractFields.contract_salary_amount || (contractParseResult as any)?.contract_salary_amount || (contractParseResult as any)?.salary_amount;
      const salaryCurrency = contractFields.contract_salary_currency || (contractParseResult as any)?.contract_salary_currency || (contractParseResult as any)?.salary_currency;
      const employmentSite = contractFields.employment_site || (contractParseResult as any)?.employment_site;
      const contractDuration = contractFields.contract_duration || (contractParseResult as any)?.contract_duration;
      const kuwaitAgencyName = contractFields.kuwait_agency_name || (contractParseResult as any)?.kuwait_agency_name;
      const kuwaitAgencyLicense = contractFields.kuwait_agency_license || (contractParseResult as any)?.kuwait_agency_license;
      const saudiAgencyLicense = contractFields.saudi_agency_license || (contractParseResult as any)?.saudi_agency_license;
      const contractNumber = contractFields.contract_number || contractParseResult?.contract_number;
      const visaNumber = contractFields.visa_number || contractParseResult?.visa_number;

      if (contractNumber) payloadToUpdate.contract_number = contractNumber;
      if (visaNumber) payloadToUpdate.visa_number = visaNumber;
      if (employerName) payloadToUpdate.employer_name = employerName;
      if (employerId) payloadToUpdate.employer_national_id = employerId;
      if (agencyName) payloadToUpdate.saudi_agency_name = agencyName;
      if (saudiAgencyLicense) payloadToUpdate.saudi_agency_license = saudiAgencyLicense;
      if (contractDate) payloadToUpdate.contract_signed_date = contractDate;
      if (employerAddress) payloadToUpdate.employer_address = employerAddress;
      if (salaryAmount) payloadToUpdate.contract_salary_amount = salaryAmount;
      if (salaryCurrency) payloadToUpdate.contract_salary_currency = salaryCurrency;
      if (employmentSite) payloadToUpdate.employment_site = employmentSite;
      if (contractDuration) payloadToUpdate.contract_duration = contractDuration;
      if (kuwaitAgencyName) payloadToUpdate.kuwait_agency_name = kuwaitAgencyName;
      if (kuwaitAgencyLicense) payloadToUpdate.kuwait_agency_license = kuwaitAgencyLicense;

      if (!musanedOnly && Object.keys(payloadToUpdate).length > 0) {
        await updatePlacementParsedFieldsV2(targetPlacement.name, payloadToUpdate);
      }

      // 3. Synchronize extracted sponsor & visa details directly to the Applicant document
      const applicantUpdatePayload: Record<string, any> = {};
      const visaNum = contractParseResult?.visa_number || targetPlacement.visa_number;
      const sponsorName = employerName || targetPlacement.employer_name;
      const sponsorId = employerId || targetPlacement.employer_national_id;
      const contractNum = contractParseResult?.contract_number || targetPlacement.contract_number;
      const agency = agencyName || targetPlacement.saudi_agency_name;
      const sponsorPhone = (contractParseResult as any)?.sponsor_phone || (contractParseResult as any)?.employer_phone || (targetPlacement as any)?.employer_phone;
      const sponsorAddress = employerAddress || (targetPlacement as any)?.employer_address;
      const sponsorEmail = (contractParseResult as any)?.sponsor_email || (contractParseResult as any)?.employer_email || (targetPlacement as any)?.employer_email;

      if (visaNum) applicantUpdatePayload.visa_number = visaNum;
      if (sponsorName) applicantUpdatePayload.sponsor_name = sponsorName;
      if (sponsorId) applicantUpdatePayload.sponsor_id = sponsorId;
      if (contractNum) applicantUpdatePayload.contract_number = contractNum;
      if (agency) applicantUpdatePayload.agent = agency;
      if (sponsorPhone) applicantUpdatePayload.sponsor_phone = sponsorPhone;
      if (sponsorAddress) applicantUpdatePayload.sponsor_address = sponsorAddress;
      if (sponsorEmail) applicantUpdatePayload.sponsor_email = sponsorEmail;

      if (Object.keys(applicantUpdatePayload).length > 0 && applicantId) {
        try {
          await updateApplicantV2(applicantId, applicantUpdatePayload);
        } catch (applicantErr) {
          console.warn("[handleApproveContractData] Failed to update applicant fields:", applicantErr);
        }
      }

      setIsContractApproved(true);
      toast.success("Contract Approved Successfully!", {
        description: `Contract details saved. Redirecting to candidate profile...`,
      });

      queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant_v2", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant-placements", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      queryClient.invalidateQueries({ queryKey: ["applicants"] });
      queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] });
      queryClient.invalidateQueries({ queryKey: ["clearance_queue_workspace"] });

      setTimeout(() => {
        router.push(`/applicants/${encodeURIComponent(applicantId)}`);
      }, 1200);
    } catch (err: any) {
      toast.error("Failed to Approve Contract", {
        description: err?.message || "Failed to save and approve extracted contract details.",
      });
    } finally {
      setIsApprovingContract(false);
    }
  };

  // Save Inline Contract Fields Directly to Placement and Applicant
  const handleSaveInlineContractFields = async () => {
    let targetPlacement = activePlacement;
    if (!targetPlacement) {
      targetPlacement = await resolveTargetPlacement();
    }
    if (!targetPlacement) {
      toast.error("No active placement record found.");
      return;
    }

    setIsSavingContractFields(true);
    try {
      const payloadToUpdate: Record<string, any> = {
        ...(contractFields.contract_number ? { contract_number: contractFields.contract_number.trim() } : {}),
        ...(contractFields.contract_signed_date ? { contract_signed_date: contractFields.contract_signed_date.trim() } : {}),
        ...(contractFields.contract_duration ? { contract_duration: contractFields.contract_duration.trim() } : {}),
        ...(contractFields.contract_salary_amount ? { contract_salary_amount: contractFields.contract_salary_amount.trim() } : {}),
        ...(contractFields.contract_salary_currency ? { contract_salary_currency: contractFields.contract_salary_currency.trim() } : {}),
        ...(contractFields.employer_name ? { employer_name: contractFields.employer_name.trim() } : {}),
        ...(contractFields.employer_national_id ? { employer_national_id: contractFields.employer_national_id.trim() } : {}),
        ...(contractFields.employer_address ? { employer_address: contractFields.employer_address.trim() } : {}),
        ...(contractFields.employment_site ? { employment_site: contractFields.employment_site.trim() } : {}),
        ...(contractFields.saudi_agency_name ? { saudi_agency_name: contractFields.saudi_agency_name.trim() } : {}),
        ...(contractFields.saudi_agency_license ? { saudi_agency_license: contractFields.saudi_agency_license.trim() } : {}),
        ...(contractFields.kuwait_agency_name ? { kuwait_agency_name: contractFields.kuwait_agency_name.trim() } : {}),
        ...(contractFields.kuwait_agency_license ? { kuwait_agency_license: contractFields.kuwait_agency_license.trim() } : {}),
        ...(contractFields.visa_number ? { visa_number: contractFields.visa_number.trim() } : {}),
      };

      await updatePlacementParsedFieldsV2(targetPlacement.name, payloadToUpdate);

      // Also update applicant if relevant
      const applicantUpdate: Record<string, any> = {};
      if (contractFields.employer_name) applicantUpdate.sponsor_name = contractFields.employer_name.trim();
      if (contractFields.employer_national_id) applicantUpdate.sponsor_id = contractFields.employer_national_id.trim();
      if (contractFields.visa_number) applicantUpdate.visa_number = contractFields.visa_number.trim();
      if (contractFields.contract_number) applicantUpdate.contract_number = contractFields.contract_number.trim();
      if (Object.keys(applicantUpdate).length > 0 && applicantId) {
        try {
          await updateApplicantV2(applicantId, applicantUpdate);
        } catch (e) {
          console.warn("[SaveContract] Failed to sync applicant fields:", e);
        }
      }

      setContractParseResult((prev: any) => ({
        ...prev,
        ...payloadToUpdate,
      }));
      setIsContractDirty(false);
      toast.success("Contract Terms Saved", {
        description: "Contract details updated and saved to placement successfully.",
      });
      queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant_v2", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      queryClient.invalidateQueries({ queryKey: ["applicants"] });
      queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] });
    } catch (err: any) {
      toast.error("Failed to Save Contract Terms", {
        description: err?.message || "Failed to update placement contract terms.",
      });
    } finally {
      setIsSavingContractFields(false);
    }
  };

  // Save Inline Kuwait eVisa Fields Directly to Placement and Applicant
  const handleSaveInlineVisaFields = async () => {
    let targetPlacement = activePlacement;
    if (!targetPlacement) {
      targetPlacement = await resolveTargetPlacement();
    }
    if (!targetPlacement) {
      toast.error("No active placement record found.");
      return;
    }

    setIsSavingVisaFields(true);
    try {
      const payloadToUpdate: Record<string, any> = {
        ...(visaFields.visa_number ? { visa_number: visaFields.visa_number.trim() } : {}),
        ...(visaFields.visa_reference_number ? { visa_reference_number: visaFields.visa_reference_number.trim() } : {}),
        ...(visaFields.visa_type ? { visa_type: visaFields.visa_type.trim() } : {}),
        ...(visaFields.visa_issue_date ? { visa_issue_date: visaFields.visa_issue_date.trim() } : {}),
        ...(visaFields.visa_expiry_date ? { visa_expiry_date: visaFields.visa_expiry_date.trim() } : {}),
        ...(visaFields.sponsor_name ? { employer_name: visaFields.sponsor_name.trim(), sponsor_name: visaFields.sponsor_name.trim() } : {}),
        ...(visaFields.sponsor_id ? { employer_national_id: visaFields.sponsor_id.trim(), sponsor_civil_id: visaFields.sponsor_id.trim() } : {}),
        ...(visaFields.kuwait_agency_name ? { kuwait_agency_name: visaFields.kuwait_agency_name.trim() } : {}),
        ...(visaFields.kuwait_agency_license ? { kuwait_agency_license: visaFields.kuwait_agency_license.trim() } : {}),
      };

      await updatePlacementParsedFieldsV2(targetPlacement.name, payloadToUpdate);

      // Synchronize to applicant
      const applicantUpdate: Record<string, any> = {};
      if (visaFields.visa_number) applicantUpdate.visa_number = visaFields.visa_number.trim();
      if (visaFields.sponsor_name) applicantUpdate.sponsor_name = visaFields.sponsor_name.trim();
      if (visaFields.sponsor_id) applicantUpdate.sponsor_id = visaFields.sponsor_id.trim();
      if (Object.keys(applicantUpdate).length > 0 && applicantId) {
        try {
          await updateApplicantV2(applicantId, applicantUpdate);
        } catch (e) {
          console.warn("[SaveVisa] Failed to sync applicant fields:", e);
        }
      }

      setVisaParseResult((prev: any) => ({
        ...prev,
        ...payloadToUpdate,
      }));
      setIsVisaDirty(false);
      toast.success("Kuwait eVisa Details Saved", {
        description: "eVisa information updated and saved to placement. Redirecting to applicants list...",
      });
      queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant_v2", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["applicant-placements", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["placements"] });
      queryClient.invalidateQueries({ queryKey: ["applicants"] });
      queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] });
      queryClient.invalidateQueries({ queryKey: ["clearance_queue_workspace"] });
      queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      router.push("/applicants");
    } catch (err: any) {
      toast.error("Failed to Save Visa Details", {
        description: err?.message || "Failed to update placement visa details.",
      });
    } finally {
      setIsSavingVisaFields(false);
    }
  };

  // Proceed from Selected -> Processing using the documented registration/Selected medical rule
  const handleProceedToProcessing = async () => {
    let targetPlacement = activePlacement;
    if (!targetPlacement) {
      targetPlacement = await resolveTargetPlacement();
    }
    if (!targetPlacement) {
      toast.error("No active placement record found.");
      return;
    }

    const readiness = resolvePlacementDocumentReadiness(applicant, targetPlacement);
    if (!readiness.hasRequiredDocument) {
      toast.error("Document Required", {
        description: "Please upload and save the signed contract or Kuwait eVisa before proceeding to Processing.",
      });
      return;
    }

    const medEligibility = resolveSelectedMedicalEligibility(applicant, targetPlacement);
    if (!medEligibility.isEligible) {
      toast.error(medEligibility.summaryTitle, {
        description: medEligibility.summaryDetail,
      });
      return;
    }

    setIsAdvancingToProcessing(true);
    try {
      await advancePlacementToProcessingWithMedicalSyncV2({
        placementName: targetPlacement.name,
        applicant,
        placement: targetPlacement,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center", applicantId] }),
        queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] }),
        queryClient.invalidateQueries({ queryKey: ["applicant_v2", applicantId] }),
        queryClient.invalidateQueries({ queryKey: ["applicant", applicantId] }),
        queryClient.invalidateQueries({ queryKey: ["placements", applicantId] }),
        queryClient.invalidateQueries({ queryKey: ["applicant-placements", applicantId] }),
        queryClient.invalidateQueries({ queryKey: ["placements"] }),
        queryClient.invalidateQueries({ queryKey: ["applicants"] }),
        queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] }),
        queryClient.invalidateQueries({ queryKey: ["clearance_steps_for_applicant"] }),
        queryClient.invalidateQueries({ queryKey: ["clearance_queue_workspace"] }),
        queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] }),
      ]);
      await Promise.all([refetchPlacements(), refetchApplicant()]);
      toast.success("Placement advanced to Processing", {
        description: `Placement ${targetPlacement.name} is now in Processing.`,
      });
    } catch (err: any) {
      toast.error("Proceed to Processing Failed", {
        description: err?.message || "Could not advance placement to Processing.",
      });
    } finally {
      setIsAdvancingToProcessing(false);
    }
  };

  // Upload & Attach Kuwait eVisa Mutation
  const handleUploadVisa = async (previewOnly = false) => {
    if (!visaFile) {
      toast.error("No file selected", { description: "Please choose an eVisa document first." });
      return;
    }

    setIsVisaUploading(true);
    try {
      let targetPlacement = activePlacement;
      if (!targetPlacement && !previewOnly) {
        targetPlacement = await resolveTargetPlacement();
      }

      if (!targetPlacement && !previewOnly) {
        toast.error("No Active Placement", {
          description: "Candidate must be Selected with an active Placement record before attaching visa documents.",
        });
        return;
      }
      if (targetPlacement && targetPlacement.status === "Cancelled" && !previewOnly) {
        toast.error("Placement Cancelled", {
          description: "This placement case has been cancelled. Visa documents cannot be attached to cancelled placements.",
        });
        return;
      }

      // 1. Upload file via uploadFileV2
      const uploadRes = await uploadFileV2(
        visaFile,
        false,
        "Placement",
        targetPlacement?.name
      );

      const fileId = uploadRes.id || uploadRes.file_id || uploadRes.file_url || "";
      if (!fileId) {
        throw new Error("Upload completed, but no file reference was returned.");
      }
      setPreviewFileUrl(fileId);

      if (previewOnly) {
        // Run OCR parsing preview only
        try {
          const parsed = await parseVisaFileV2(fileId);
          const validParsed = extractValidContractFields(parsed);
          setVisaParseResult(validParsed);
          const count = countExtractedVisaFields(validParsed);
          if (count >= 3) {
            setBackendVisaExtractionFailed(false);
            toast.success("eVisa Parsed for Preview", {
              description: `Structured fields extracted (${count} fields). Review below.`,
            });
          } else if (count > 0) {
            setBackendVisaExtractionFailed(false);
            toast.info("Partial eVisa Extracted for Preview", {
              description: "Some visa details extracted. Review below and enter remaining details.",
            });
          } else {
            setBackendVisaExtractionFailed(true);
            toast.warning("No Visa Details Extracted", {
              description: "No structured details could be read from this visa document. Please enter the fields manually below.",
              duration: 8000,
            });
          }
        } catch (e: any) {
          setBackendVisaExtractionFailed(true);
          toast.error("eVisa Preview Extraction Failed", {
            description: e?.message || "Failed to extract visa details from preview file.",
          });
        }
      } else {
        // Authoritative upload_visa attachment to Placement
        const res = await uploadVisaV2(targetPlacement!.name, fileId);
        // Also run OCR extraction immediately so extracted fields populate
        let parsed: any = null;
        let parseError: any = null;
        try {
          parsed = await parseVisaFileV2(fileId);
        } catch (e: any) {
          parseError = e;
          console.warn("[Visa Doc] OCR parsing error:", e);
        }

        const validPlacement = extractValidContractFields(res);
        const validParsed = parsed ? extractValidContractFields(parsed) : {};
        const combined = {
          ...validPlacement,
          ...validParsed,
        };
        if (Object.keys(combined).length > 0) {
          setVisaParseResult((prev: any) => ({
            ...(prev ? extractValidContractFields(prev) : {}),
            ...combined,
          }));
        }

        const extractedCount = countExtractedVisaFields(combined);

        if (!parseError && extractedCount >= 3) {
          setBackendVisaExtractionFailed(false);
          toast.success("Kuwait eVisa Attached & Info Extracted", {
            description: `Visa attached to ${targetPlacement!.name}. Structured fields extracted (${extractedCount} fields).`,
          });
          // Auto-save extracted fields to placement
          if (Object.keys(validParsed).length > 0) {
            await updatePlacementParsedFieldsV2(targetPlacement!.name, validParsed);
          }
        } else if (!parseError && extractedCount > 0) {
          setBackendVisaExtractionFailed(false);
          toast.info("Kuwait eVisa Attached — Partial Info Extracted", {
            description: `Visa attached to ${targetPlacement!.name}. Some visa details were extracted. Review and complete any missing terms.`,
          });
          if (Object.keys(validParsed).length > 0) {
            await updatePlacementParsedFieldsV2(targetPlacement!.name, validParsed);
          }
        } else {
          setBackendVisaExtractionFailed(true);
          toast.warning("No Visa Details Extracted", {
            description: "No structured details could be read from this visa document. Please enter the fields manually below.",
            duration: 8000,
          });
        }

        setVisaFile(null);
        queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center"] });
        queryClient.invalidateQueries({ queryKey: ["applicants"] });
        queryClient.invalidateQueries({ queryKey: ["applicants-placement-join"] });
        queryClient.invalidateQueries({ queryKey: ["placements"] });
        refetchPlacements();
        refetchApplicant();
      }
    } catch (err: any) {
      toast.error("eVisa Upload Failed", {
        description: err?.message || "Failed to attach visa file. Please try again.",
      });
    } finally {
      setIsVisaUploading(false);
    }
  };

  // One-click Retry Extraction for Kuwait eVisa
  const handleRetryVisaExtraction = async () => {
    const targetFileUrl = previewFileUrl || visaPreviewUrl || activePlacement?.visa_file;
    if (!targetFileUrl || targetFileUrl.startsWith("uploads/")) {
      toast.error("eVisa Document Needs Re-upload", {
        description: "Please attach an eVisa document using the file uploader below.",
      });
      return;
    }

    setIsRetryingVisaExtraction(true);
    try {
      const parsed = await parseVisaFileV2(targetFileUrl);
      const validParsed = extractValidContractFields(parsed);
      const validPlacement = extractValidContractFields(activePlacement);
      const combined = {
        ...validPlacement,
        ...validParsed,
      };
      setVisaParseResult((prev: any) => ({
        ...(prev ? extractValidContractFields(prev) : {}),
        ...combined,
      }));

      const count = countExtractedVisaFields(combined);
      if (count >= 3) {
        setBackendVisaExtractionFailed(false);
        toast.success("eVisa Info Extracted", {
          description: `Visa document parsed successfully (${count} fields).`,
        });
        if (activePlacement?.name && Object.keys(validParsed).length > 0) {
          await updatePlacementParsedFieldsV2(activePlacement.name, validParsed);
        }
      } else if (count > 0) {
        setBackendVisaExtractionFailed(false);
        toast.info("Partial eVisa Extracted", {
          description: "Some details were extracted. Review and complete the remaining details manually.",
        });
        if (activePlacement?.name && Object.keys(validParsed).length > 0) {
          await updatePlacementParsedFieldsV2(activePlacement.name, validParsed);
        }
      } else {
        setBackendVisaExtractionFailed(true);
        toast.warning("No Visa Details Extracted", {
          description: "No structured details could be read from this visa document. Please enter fields manually below.",
          duration: 8000,
        });
      }
    } catch (err: any) {
      setBackendVisaExtractionFailed(true);
      toast.error("Visa Extraction Failed", {
        description: err?.message || "Failed to extract details from the visa document. Please review and enter the fields manually.",
        duration: 8000,
      });
    } finally {
      setIsRetryingVisaExtraction(false);
    }
  };

  // Edit Parsed Fields Dialog State (Contract Parser)
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [editFields, setEditFields] = React.useState({
    contract_number: "",
    contract_signed_date: "",
    contract_duration: "",
    contract_salary_amount: "",
    contract_salary_currency: "",
    visa_number: "",
    visa_type: "",
    visa_issue_date: "",
    visa_expiry_date: "",
    visa_reference_number: "",
    employer_name: "",
    employer_national_id: "",
    employer_address: "",
    saudi_agency_name: "",
    saudi_agency_license: "",
    kuwait_agency_name: "",
    kuwait_agency_license: "",
    employment_site: "",
  });
  const [isSavingParsedFields, setIsSavingParsedFields] = React.useState(false);

  const handleOpenEditModal = () => {
    if (!activePlacement) return;
    setEditFields({
      contract_number: activePlacement.contract_number || contractParseResult?.contract_number || "",
      contract_signed_date: activePlacement.contract_signed_date || contractParseResult?.contract_signed_date || contractParseResult?.contract_date || "",
      contract_duration: (activePlacement as any).contract_duration || (contractParseResult as any)?.contract_duration || "",
      contract_salary_amount: String((activePlacement as any).contract_salary_amount || (contractParseResult as any)?.contract_salary_amount || (contractParseResult as any)?.salary_amount || ""),
      contract_salary_currency: (activePlacement as any).contract_salary_currency || (contractParseResult as any)?.contract_salary_currency || (contractParseResult as any)?.salary_currency || (isKuwait ? "KWD" : "SAR"),
      visa_number: activePlacement.visa_number || contractParseResult?.visa_number || visaParseResult?.visa_number || "",
      visa_type: (activePlacement as any).visa_type || (contractParseResult as any)?.visa_type || (visaParseResult as any)?.visa_type || "",
      visa_issue_date: (activePlacement as any).visa_issue_date || (visaParseResult as any)?.visa_issue_date || "",
      visa_expiry_date: (activePlacement as any).visa_expiry_date || (visaParseResult as any)?.visa_expiry_date || "",
      visa_reference_number: (activePlacement as any).visa_reference_number || (visaParseResult as any)?.visa_reference_number || "",
      employer_name: activePlacement.employer_name || contractParseResult?.employer_name || contractParseResult?.sponsor_name || "",
      employer_national_id: activePlacement.employer_national_id || contractParseResult?.employer_national_id || contractParseResult?.sponsor_id || "",
      employer_address: (activePlacement as any).employer_address || (contractParseResult as any)?.employer_address || (contractParseResult as any)?.sponsor_address || "",
      saudi_agency_name: (activePlacement as any).saudi_agency_name || contractParseResult?.saudi_agency_name || contractParseResult?.contractor_name || "",
      saudi_agency_license: (activePlacement as any).saudi_agency_license || (contractParseResult as any)?.saudi_agency_license || "",
      kuwait_agency_name: (activePlacement as any).kuwait_agency_name || (contractParseResult as any)?.kuwait_agency_name || (contractParseResult as any)?.contractor_name || "",
      kuwait_agency_license: (activePlacement as any).kuwait_agency_license || (contractParseResult as any)?.kuwait_agency_license || "",
      employment_site: activePlacement.employment_site || (contractParseResult as any)?.employment_site || "",
    });
    setIsEditModalOpen(true);
  };

  const handleSaveParsedFields = async () => {
    if (!activePlacement) return;
    setIsSavingParsedFields(true);
    try {
      await updatePlacementParsedFieldsV2(activePlacement.name, editFields);
      // Synchronously propagate edits into local parse result so UI cards update immediately
      setContractParseResult((prev: any) => ({
        ...prev,
        ...editFields,
      }));
      setContractExtractionMeta(null);
      toast.success("Placement Parsed Fields Updated", {
        description: "Permitted contract and visa terms updated successfully.",
      });
      setIsEditModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["v2_placements_for_doc_center", applicantId] });
      queryClient.invalidateQueries({ queryKey: ["v2_applicant_doc_center", applicantId] });
    } catch (err: any) {
      toast.error("Failed to Update Parsed Fields", {
        description: err?.message || "Failed to update placement fields. Please try again.",
      });
    } finally {
      setIsSavingParsedFields(false);
    }
  };

  const renderMedicalEligibilityNotice = () => {
    if (selectedMedicalEligibility.coveredByRegistrationMedical) {
      return (
        <div className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 px-2.5 py-1.5 text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px]">
            <Shield className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div>
              <span className="font-bold">Covered by registration medical</span>
              <span className="ml-1.5 font-mono text-[10.5px] text-emerald-700 dark:text-emerald-400">
                {selectedMedicalEligibility.summaryDetail}
              </span>
            </div>
          </div>
        </div>
      );
    }

    if (selectedMedicalEligibility.isEligible) {
      return (
        <div className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 px-2.5 py-1.5 text-xs text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="text-[11px]">
            <span className="font-bold">{selectedMedicalEligibility.summaryTitle}</span>
            <span className="ml-1.5 text-emerald-700 dark:text-emerald-400">
              {selectedMedicalEligibility.summaryDetail}
            </span>
          </div>
        </div>
      );
    }

    return (
      <div
        className={cn(
          "rounded-md border px-2.5 py-1.5 text-xs flex items-start gap-1.5",
          selectedMedicalEligibility.status === "UNFIT"
            ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-800/60 text-rose-900 dark:text-rose-300"
            : "bg-amber-50 dark:bg-amber-950/40 border-amber-200/70 dark:border-amber-800/60 text-amber-900 dark:text-amber-300"
        )}
      >
        <AlertTriangle
          className={cn(
            "h-3.5 w-3.5 shrink-0 mt-0.5",
            selectedMedicalEligibility.status === "UNFIT"
              ? "text-rose-600 dark:text-rose-400"
              : "text-amber-600 dark:text-amber-400"
          )}
        />
        <div className="text-[11px] leading-snug">
          <span className="font-bold block">{selectedMedicalEligibility.summaryTitle}</span>
          <span className="block opacity-90">{selectedMedicalEligibility.summaryDetail}</span>
        </div>
      </div>
    );
  };

  const renderProceedToProcessingButton = (hasUnsavedEdits: boolean) => {
    if (!activePlacement || activePlacement.status !== "Selected" || !canAdvancePlacement) {
      return null;
    }

    const canProceed =
      docReadiness.hasRequiredDocument &&
      selectedMedicalEligibility.isEligible &&
      !hasUnsavedEdits &&
      !isAdvancingToProcessing &&
      !isApprovingContract &&
      !isSavingContractFields &&
      !isSavingVisaFields;

    const disabledReason = !docReadiness.hasRequiredDocument
      ? musanedOnly
        ? "Upload the Musaned report on the Applicants list before proceeding to Processing."
        : "Upload and save the contract or Kuwait eVisa document before proceeding to Processing."
      : hasUnsavedEdits
      ? "Save your extracted field edits before proceeding to Processing."
      : !selectedMedicalEligibility.isEligible
      ? selectedMedicalEligibility.summaryDetail
      : "Advance this placement from Selected to Processing";

    return (
      <Button
        type="button"
        disabled={!canProceed}
        onClick={handleProceedToProcessing}
        title={disabledReason}
        className={cn(
          "w-full font-bold text-xs h-8.5 shadow-sm flex items-center justify-center gap-2",
          canProceed
            ? "bg-blue-700 hover:bg-blue-800 text-white cursor-pointer"
            : "bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed"
        )}
      >
        {isAdvancingToProcessing ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Proceeding to Processing...
          </>
        ) : (
          <>
            <Plane className="h-3.5 w-3.5" />
            Proceed to Processing
          </>
        )}
      </Button>
    );
  };

  if (isApplicantLoading || isPlacementsLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] text-xs text-slate-500 gap-3">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
        <span>Loading Placement Document Center...</span>
      </div>
    );
  }

  return (
    <div className="h-full max-h-full overflow-y-auto overflow-x-hidden space-y-2.5 pr-1 pb-4">
      {/* ------------------------------------------------------------- */}
      {/* Top Header & Breadcrumb                                       */}
      {/* ------------------------------------------------------------- */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap">
          <Link
            href={`/applicants/${encodeURIComponent(applicantId)}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Dossier
          </Link>
          <span className="text-slate-300 dark:text-zinc-700">•</span>
          <span className="text-xs font-mono text-slate-400">
            {applicantId}
          </span>
          <span className="text-slate-300 dark:text-zinc-700">•</span>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            Placement Document Center
          </h1>
          <Badge
            variant="outline"
            className="text-[10px] font-bold uppercase bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800 py-0"
          >
            Verified Placement Documents
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              refetchApplicant();
              refetchPlacements();
            }}
            className="text-xs h-7 px-2.5"
          >
            <RefreshCw className="h-3 w-3 mr-1" />
            Refresh
          </Button>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* Placement & Candidate Context Strip (Compact 1-Row Bar)      */}
      {/* ------------------------------------------------------------- */}
      <div className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262632] bg-white dark:bg-[#121217] shadow-xs flex items-center justify-between flex-wrap gap-x-4 gap-y-1 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-slate-400">Candidate:</span>
          <span className="font-bold text-slate-900 dark:text-white truncate max-w-[150px]">
            {applicant?.full_name || "Unknown Candidate"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-slate-400">Passport:</span>
          <span className="font-mono font-semibold text-slate-800 dark:text-zinc-200">
            {applicant?.passport_number || "Not Recorded"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-slate-400">Destination:</span>
          <span className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1">
            <Plane className="h-3 w-3 text-emerald-600" />
            {destinationCountry}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-slate-400">Placement:</span>
          {activePlacement ? (
            <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
              {shortRef(activePlacement.name)}
            </span>
          ) : isMuayena ? (
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold text-[11px]">
              Muayena In-Hand
            </span>
          ) : (
            <span className="text-amber-700 dark:text-amber-400 font-semibold">
              No Placement Yet
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-slate-400">Status:</span>
          {activePlacement ? (
            <Badge
              variant="outline"
              className="text-[10px] py-0 font-semibold border-emerald-300 text-emerald-800 dark:text-emerald-400 bg-emerald-50/50"
            >
              {activePlacement.status}
            </Badge>
          ) : isMuayena ? (
            <Badge
              variant="outline"
              className="text-[10px] py-0 font-semibold border-amber-300 text-amber-800 dark:text-amber-400 bg-amber-50/50"
            >
              Direct Placement
            </Badge>
          ) : (
            <span className="text-slate-400">N/A</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-slate-400">Contractor:</span>
          <span className="font-semibold text-slate-800 dark:text-zinc-200 truncate max-w-[140px]">
            {activePlacement?.contractor || activePlacement?.contractor_name || (isMuayena && muayenaContractor) || "Unassigned"}
          </span>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* Navigation Tabs (Contract vs Kuwait Visa)                     */}
      {/* ------------------------------------------------------------- */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-[#22222a] pb-1.5">
        <button
          type="button"
          onClick={() => setActiveTab("contract")}
          className={cn(
            "px-3 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1.5",
            activeTab === "contract"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
              : "text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-[#181820]"
          )}
        >
          <FileText className="h-3 w-3" />
          Employment Contract
          {activePlacement?.contract_file && (
            <CheckCircle2 className="h-3 w-3 text-emerald-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("visa")}
          className={cn(
            "px-3 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1.5",
            activeTab === "visa"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
              : "text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-[#181820]"
          )}
        >
          <Stamp className="h-3 w-3" />
          Kuwait eVisa
          {isKuwait && activePlacement?.visa_file && (
            <CheckCircle2 className="h-3 w-3 text-emerald-400" />
          )}
          {!isKuwait && (
            <span className="text-[10px] opacity-60 font-normal">(Kuwait Only)</span>
          )}
        </button>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* Tab 1: Employment Contract Upload & Parsing                   */}
      {/* ------------------------------------------------------------- */}
      {activeTab === "contract" && (
        <div className={cn("grid grid-cols-1 gap-3 lg:gap-4 items-start", !musanedOnly && "lg:grid-cols-2")}>
          {/* Left Column: Document Viewer */}
          {!musanedOnly && (
          <div>
            <Card className="border-slate-200 dark:border-[#222228] bg-white dark:bg-[#121216] flex flex-col">
              <CardHeader className="py-2 px-3">
                <CardTitle className="text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Eye className="h-3.5 w-3.5 text-slate-500" />
                    Document Viewer
                  </span>
                  {(contractPreviewUrl || previewFileUrl) && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const url = getFileDownloadUrl(contractPreviewUrl || previewFileUrl);
                          const win = window.open(url, "_blank");
                          win?.focus();
                        }}
                        className="h-6 px-2 text-[11px] border-slate-300 dark:border-[#26262d] font-semibold text-slate-700 dark:text-zinc-300"
                        title="Print / Open Document"
                      >
                        <Printer className="h-3 w-3 mr-1 text-slate-500" />
                        Print / Open
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={handleDownloadContract}
                        className="h-6 px-2 text-[11px] bg-blue-900 hover:bg-blue-950 text-white font-semibold"
                        title={`Download (${contractDownloadExt.toUpperCase()})`}
                      >
                        <Download className="h-3 w-3 mr-1" />
                        Download ({contractDownloadExt.toUpperCase()})
                      </Button>
                    </div>
                  )}
                  {previewFileUrl && !contractPreviewUrl && (
                    <span className="text-[10px] font-mono text-slate-400 truncate max-w-[160px]">
                      {previewFileUrl.startsWith("file_") ? "Attached Document" : previewFileUrl}
                    </span>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-1.5 bg-slate-100 dark:bg-[#0d0d11] rounded-b-xl overflow-hidden flex items-center justify-center h-[420px] lg:h-[480px]">
                {/* Safe preview: only local blob PDFs load in iframe to prevent auto-downloading */}
                {contractPreviewUrl?.startsWith("blob:") && contractFile?.type === "application/pdf" ? (
                  <iframe
                    src={contractPreviewUrl}
                    title="Contract Document Viewer"
                    className="w-full h-full rounded-lg border-0"
                  />
                ) : (contractPreviewUrl || previewFileUrl || activePlacement?.contract_file) ? (
                  <div className="flex flex-col items-center justify-center p-6 text-center space-y-3 h-full w-full bg-white dark:bg-[#121216] rounded-lg border border-slate-200 dark:border-[#222228]">
                    <div className="w-16 h-16 rounded-2xl bg-blue-100 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center shadow-xs">
                      <FileText className="h-8 w-8 text-blue-700 dark:text-blue-400" />
                    </div>
                    <div className="space-y-1 max-w-sm">
                      <p className="text-xs font-bold text-slate-800 dark:text-zinc-100 truncate px-2">
                        {contractFile?.name || (currentContractUrl ? (currentContractUrl.startsWith("file_") ? "Attached Signed Contract" : currentContractUrl.split("/").pop()?.split("?")[0]) : "Signed Contract Document")}
                      </p>
                      <Badge variant="outline" className="text-[10px] uppercase font-mono border-blue-300 dark:border-blue-800 text-blue-800 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30">
                        {isWordContract ? `Microsoft Word Document (${contractDownloadExt.toUpperCase()})` : `Contract Document (${contractDownloadExt.toUpperCase()})`}
                      </Badge>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400 pt-1">
                        Contract document is attached to this placement. Extracted terms are editable directly in the excel-like panel on the right.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleDownloadContract}
                        className="text-xs h-7.5 px-3 border-blue-200 dark:border-blue-900/60 text-blue-800 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <Download className="h-3.5 w-3.5 mr-1.5" />
                        Download {contractDownloadExt.toUpperCase()}
                      </Button>
                      {currentContractUrl && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            window.open(getFileDownloadUrl(currentContractUrl), "_blank");
                          }}
                          className="text-xs h-7.5 px-3 bg-blue-900 hover:bg-blue-950 text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                          Open in New Tab
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-center text-xs text-slate-400 space-y-2 p-6">
                    <FileText className="h-10 w-10 text-slate-300 dark:text-zinc-700 mx-auto" />
                    <p className="font-semibold text-slate-600 dark:text-zinc-300">
                      No document loaded for preview
                    </p>
                    <p className="text-[11px]">
                      Upload a contract to inspect or download.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
          )}

          {/* Right Column: Upload & Extracted Fields */}
          <div className="space-y-2.5">
            {/* Card 1: Compact Attach Signed Contract */}
            {!musanedOnly && (
            <Card className="border-slate-200 dark:border-[#222228] bg-white dark:bg-[#121216]">
              <CardHeader className="py-2 px-3">
                <CardTitle className="text-xs font-bold flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <FileUp className="h-3.5 w-3.5 text-emerald-600" />
                    Attach Signed Contract
                  </span>
                  {(activePlacement?.contract_file || (activePlacement as any)?.musaned_file) ? (
                    <Badge variant="outline" className="text-[9.5px] py-0 border-emerald-300 text-emerald-800 bg-emerald-50">
                      {activePlacement?.contract_file ? "Contract Attached" : "Musaned Attached"}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[9.5px] py-0 border-slate-300 text-slate-500">
                      Not Attached
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>

              <CardContent className="px-3 pb-2.5 pt-0 space-y-2">
                <>
                    {isMuayena && !activePlacement && (
                      <div className="space-y-1.5 pb-2.5">
                        <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 text-emerald-700" />
                          Allocated Partner Agency ({destinationCountry}){" "}
                          {contractFile?.name?.toLowerCase().trim().endsWith(".xlsx") ? (
                            <span className="text-[10px] font-normal text-emerald-700 dark:text-emerald-400">(Optional for .xlsx — read from sheet)</span>
                          ) : (
                            <span className="text-rose-500">*</span>
                          )}
                        </Label>
                        <Select
                          value={muayenaContractor}
                          onChange={(e) => setMuayenaContractor(e.target.value)}
                          disabled={isContractUploading}
                          className="h-8 text-xs"
                        >
                          <option value="">Select Partner Agency...</option>
                          {muayenaContractors.map((c: V2ContractorRecord) => (
                            <option key={c.name} value={c.name}>
                              {c.company_name || c.name} {c.country ? `(${c.country})` : ""}
                            </option>
                          ))}
                        </Select>
                        <p className="text-[10.5px] text-slate-500 dark:text-zinc-400">
                          Prefilled with worker&apos;s registered agency. Uploading contract binds candidate directly to this partner agency.
                        </p>
                      </div>
                    )}

                    <PremiumDropzone
                      id="contract-doc-dropzone"
                      variant="compact"
                      accept=".pdf, .docx, .odt, .xlsx, image/png, image/jpeg, image/jpg, image/webp, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/vnd.oasis.opendocument.text, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      value={contractFile || contractPreviewUrl}
                      fileName={contractFile?.name || (activePlacement?.contract_file ? "Employment Contract" : (activePlacement as any)?.musaned_file ? "Musaned Report (.xlsx)" : undefined)}
                      fileSize={contractFile?.size}
                      isLoading={isContractUploading}
                      loadingText="Uploading & extracting contract info..."
                      label="Employment Contract / Musaned Excel (.xlsx)"
                      description="PDF, Word (.docx, .odt), Excel (.xlsx), or image (PNG, JPEG, WebP up to 20MB)"
                      onFileSelect={(file) => {
                        const lower = file.name.toLowerCase().trim();
                        if (lower.endsWith(".xls")) {
                          toast.error("Unsupported Format (.xls)", {
                            description: "Old .xls files are not supported — please save it as .xlsx and upload again.",
                          });
                          return;
                        }
                        if (lower.endsWith(".doc")) {
                          toast.error("Unsupported Format (.doc)", {
                            description: "Legacy Word .doc files are not supported. Please save as .docx or .pdf before uploading.",
                          });
                          return;
                        }
                        setContractFile(file);
                        setContractPreviewUrl(URL.createObjectURL(file));
                      }}
                      onRemove={() => {
                        setContractFile(null);
                        setContractPreviewUrl("");
                      }}
                    />

                    {contractFile && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <Button
                          type="button"
                          disabled={
                            !contractFile ||
                            isContractUploading ||
                            (!isMuayena && isPlacementsLoading && !activePlacement) ||
                            (isMuayena && !activePlacement && !contractFile.name.toLowerCase().trim().endsWith(".xlsx") && !muayenaContractor && muayenaContractors.length > 0)
                          }
                          onClick={() => handleUploadContract(false)}
                          className="flex-1 bg-emerald-900 hover:bg-emerald-950 dark:bg-emerald-700 text-white text-xs font-semibold h-7.5 shadow-xs"
                        >
                          {isContractUploading || (isPlacementsLoading && !activePlacement) ? (
                            <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                          ) : (
                            <FileCheck2 className="h-3 w-3 mr-1.5" />
                          )}
                          {isMuayena && !activePlacement
                            ? "Create Case & Extract Contract"
                            : isPlacementsLoading && !activePlacement
                            ? "Verifying placement..."
                            : "Extract contract info"}
                        </Button>
                      </div>
                    )}

                    {musanedUploadReport && (
                      <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 p-2 text-[11px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-emerald-900 dark:text-emerald-300">
                            Musaned Row Applied ({musanedUploadReport.passport_number || applicant?.passport_number || "Matched"})
                          </span>
                          {musanedUploadReport.agency?.name && (
                            <Badge variant="outline" className="text-[10px] py-0 border-emerald-300 text-emerald-800 dark:text-emerald-300">
                              Agency: {musanedUploadReport.agency.name} ({musanedUploadReport.agency.state || "matched"})
                            </Badge>
                          )}
                        </div>
                        {Array.isArray(musanedUploadReport.conflicts) && musanedUploadReport.conflicts.length > 0 && (
                          <div className="text-[10.5px] text-amber-800 dark:text-amber-300">
                            <strong>Conflicts (existing values kept):</strong>{" "}
                            {musanedUploadReport.conflicts.map((c: any) => `${c.field}: ${c.current} (file: ${c.in_file})`).join(" • ")}
                          </div>
                        )}
                        {Array.isArray(musanedUploadReport.warnings) && musanedUploadReport.warnings.length > 0 && (
                          <div className="text-[10.5px] text-amber-800 dark:text-amber-300">
                            {musanedUploadReport.warnings.join(" • ")}
                          </div>
                        )}
                      </div>
                    )}
                  </>
              </CardContent>
            </Card>
            )}

            {/* Card 2: Extracted Contract Terms & Approve Action */}
            <Card className="border-slate-200 dark:border-[#222228] bg-white dark:bg-[#121216]">
              <CardHeader className="py-2 px-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-xs font-bold flex items-center gap-1.5">
                      <FileCheck2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      {musanedOnly ? "Contract Information (from Musaned)" : "Extracted Contract Terms"}
                    </CardTitle>
                  </div>
                  <div className={cn("flex items-center gap-1.5", musanedOnly && "hidden")}>
                    {isContractDirty && (
                      <Badge variant="outline" className="text-[10px] text-amber-700 bg-amber-50 border-amber-300 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800 py-0.5">
                        Unsaved Edits
                      </Badge>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSaveInlineContractFields}
                      disabled={isSavingContractFields || (!isContractDirty && !activePlacement)}
                      className="text-[11px] h-6 px-2.5 gap-1 bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
                    >
                      {isSavingContractFields ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : (
                        <Save className="h-2.5 w-2.5" />
                      )}
                      Save Terms
                    </Button>
                    {(activePlacement?.contract_file || previewFileUrl || contractPreviewUrl) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isRetryingExtraction || isContractUploading}
                        onClick={handleRetryContractExtraction}
                        className="text-[11px] h-6 px-2 gap-1 border-emerald-500/40 text-emerald-800 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                      >
                        {isRetryingExtraction ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-2.5 w-2.5" />
                        )}
                        Retry Extraction
                      </Button>
                    )}
                    {activePlacement && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleOpenEditModal}
                        className="text-[11px] h-6 px-2 gap-1 border-slate-300 text-slate-700 dark:border-zinc-700 dark:text-zinc-300 hover:bg-slate-100"
                        title="Open Advanced Modal Editor"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                        Modal
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="px-3 pb-3 pt-0 space-y-2">
                {contractExtractionMeta?.status === "reader_missing" && (
                  <div className="p-2.5 rounded-lg border border-amber-300/80 bg-amber-50/90 dark:bg-amber-950/30 dark:border-amber-800 text-amber-950 dark:text-amber-200 text-xs flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <div className="font-semibold text-xs text-amber-900 dark:text-amber-200">Automatic Document Reader Unavailable</div>
                      <div className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 leading-relaxed">
                        {contractExtractionMeta.message || "Automatic document reading is unavailable right now. You can enter all fields directly below."}
                      </div>
                    </div>
                  </div>
                )}

                {contractExtractionMeta?.status === "no_fields" && (
                  <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/90 dark:bg-blue-950/30 dark:border-blue-800 text-blue-950 dark:text-blue-200 text-xs flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <div className="font-semibold text-xs text-blue-900 dark:text-blue-200">No Matching Fields Found</div>
                      <div className="text-[11px] text-blue-800 dark:text-blue-300 mt-0.5 leading-relaxed">
                        {contractExtractionMeta.message || "Contract attached, but no fields matched destination layout. Please type terms directly below."}
                      </div>
                    </div>
                  </div>
                )}

                {musanedOnly ? (
                  <MusanedContractInfo placement={activePlacement} />
                ) : (
                  <>
                {/* Excel-like Editable Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-xs">
                  {/* Signed Date */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Signed Date</span>
                    <Input
                      type="date"
                      value={contractFields.contract_signed_date}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, contract_signed_date: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Salary Amount */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Salary Amount</span>
                    <Input
                      type="text"
                      placeholder="e.g. 1500"
                      value={contractFields.contract_salary_amount}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, contract_salary_amount: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Currency */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Currency</span>
                    <Select
                      value={contractFields.contract_salary_currency}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, contract_salary_currency: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0"
                    >
                      <option value="SAR">SAR</option>
                      <option value="KWD">KWD</option>
                      <option value="USD">USD</option>
                      <option value="ETB">ETB</option>
                      <option value="AED">AED</option>
                      <option value="QAR">QAR</option>
                    </Select>
                  </div>

                  {/* Contract Number */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Contract Number</span>
                    <Input
                      type="text"
                      placeholder="e.g. CON-2026-001"
                      value={contractFields.contract_number}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, contract_number: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Employer / Sponsor Name */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Employer / Sponsor</span>
                    <Input
                      type="text"
                      placeholder="Employer name"
                      value={contractFields.employer_name}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, employer_name: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Employer National ID */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Employer ID / Civil ID</span>
                    <Input
                      type="text"
                      placeholder="e.g. 1029384756"
                      value={contractFields.employer_national_id}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, employer_national_id: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Employment Site */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Employment Site</span>
                    <Input
                      type="text"
                      placeholder="e.g. Kuwait City / Riyadh"
                      value={contractFields.employment_site}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, employment_site: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Contract Duration */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Contract Duration</span>
                    <Input
                      type="text"
                      placeholder="e.g. 2 Years"
                      value={contractFields.contract_duration}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, contract_duration: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Visa Number */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Visa Number</span>
                    <Input
                      type="text"
                      placeholder="e.g. 1300987654"
                      value={contractFields.visa_number}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, visa_number: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Partner Agency */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">
                      {isKuwait ? "Kuwait Partner Agency" : "Saudi Partner Agency"}
                    </span>
                    <Input
                      type="text"
                      placeholder="Agency Name"
                      value={isKuwait ? contractFields.kuwait_agency_name : contractFields.saudi_agency_name}
                      onChange={(e) => {
                        if (isKuwait) {
                          setContractFields((p) => ({ ...p, kuwait_agency_name: e.target.value }));
                        } else {
                          setContractFields((p) => ({ ...p, saudi_agency_name: e.target.value }));
                        }
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Agency License */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Agency License #</span>
                    <Input
                      type="text"
                      placeholder="License #"
                      value={isKuwait ? contractFields.kuwait_agency_license : contractFields.saudi_agency_license}
                      onChange={(e) => {
                        if (isKuwait) {
                          setContractFields((p) => ({ ...p, kuwait_agency_license: e.target.value }));
                        } else {
                          setContractFields((p) => ({ ...p, saudi_agency_license: e.target.value }));
                        }
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>

                  {/* Employer Address */}
                  <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Employer Address</span>
                    <Input
                      type="text"
                      placeholder="e.g. Block 4, Street 12"
                      value={contractFields.employer_address}
                      onChange={(e) => {
                        setContractFields((p) => ({ ...p, employer_address: e.target.value }));
                        setIsContractDirty(true);
                      }}
                      className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                    />
                  </div>
                </div>
                  </>
                )}

                  {!musanedOnly && activePlacement?.contract_file && (
                    <div className="p-1.5 px-2 rounded-md bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/50 dark:border-emerald-800/40 flex items-center">
                      <a
                        href={getFileDownloadUrl(activePlacement.contract_file)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-400 hover:underline truncate"
                        title={activePlacement.contract_file}
                      >
                        <Download className="h-3 w-3 shrink-0" />
                        <span className="truncate">View File</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      </a>
                    </div>
                  )}

                {/* Stage Advancement Action Gate */}
                {activePlacement && (
                  <div className="pt-2 border-t border-slate-100 dark:border-[#222228] space-y-1.5">
                    {activePlacement.status === "Selected" ? (
                      <>
                        {docReadiness.hasRequiredDocument ? (
                          <div className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 px-2.5 py-1.5 text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-2">
                            <div className="font-semibold flex items-center gap-1.5 text-[11px]">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>
                                {docReadiness.hasContract
                                  ? musanedOnly ? "Contract Details Received — Ready for Verification" : "Contract Attached — Ready for Verification"
                                  : "Kuwait eVisa Saved — Ready for Processing"}
                              </span>
                            </div>
                            {!musanedOnly && (
                              <span className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80 hidden sm:inline">
                                Approving terms saves extracted details to placement
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 px-2.5 py-1.5 text-xs text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span className="text-[11px] font-semibold">
                              {musanedOnly
                                ? "No contract number yet: upload the Musaned report before approving"
                                : "Signed Contract Document Required before approving"}
                            </span>
                          </div>
                        )}
                        {renderMedicalEligibilityNotice()}
                        {isContractApproved ? (
                          <div className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 p-2 text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-2 animate-in fade-in">
                            <div className="flex items-center gap-1.5 font-bold text-xs text-emerald-800 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              <span>Contract Approved Successfully! Returning...</span>
                            </div>
                            <Link href={`/applicants/${encodeURIComponent(applicantId)}`}>
                              <Button size="sm" variant="outline" className="text-xs h-6.5 px-2 border-emerald-300 text-emerald-800 hover:bg-emerald-100">
                                Return to Dossier Now
                              </Button>
                            </Link>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            disabled={isApprovingContract || !Boolean(activePlacement.contract_file || activePlacement.contract_number)}
                            onClick={handleApproveContractData}
                            className={cn(
                              "w-full font-bold text-xs h-8.5 shadow-sm flex items-center justify-center gap-2",
                              Boolean(activePlacement.contract_file || activePlacement.contract_number)
                                ? "bg-emerald-800 hover:bg-emerald-900 text-white cursor-pointer"
                                : "bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed"
                            )}
                          >
                            {isApprovingContract ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Approving Contract...
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Approve Contract
                              </>
                            )}
                          </Button>
                        )}
                        {renderProceedToProcessingButton(isContractDirty)}
                      </>
                    ) : activePlacement.status === "Processing" ? (
                      <div className="rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 px-2.5 py-1.5 text-xs text-blue-900 dark:text-blue-300 flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                          <span className="text-[11px]">Placement is active in <strong>Processing</strong> stage.</span>
                        </div>
                        <Link href={`/applicants/${encodeURIComponent(applicantId)}`}>
                          <Button variant="outline" size="sm" className="text-xs h-6 px-2">
                            View Candidate Dossier
                          </Button>
                        </Link>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500 italic">
                        Current Placement Status: <strong>{activePlacement.status}</strong>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* Tab 2: Kuwait eVisa Upload & Parsing                          */}
      {/* ------------------------------------------------------------- */}
      {activeTab === "visa" && (
        <>
          {!isKuwait ? (
            <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50/50 dark:bg-blue-950/20 text-xs text-blue-900 dark:text-blue-300 space-y-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="text-xs font-bold">
                  eVisa Upload Specific to Kuwait Corridor
                </h3>
              </div>
              <p className="leading-relaxed text-[11px]">
                Candidate <strong>{applicant?.full_name}</strong> is designated for <strong>{destinationCountry}</strong>.
                Direct eVisa document upload and parsing is implemented exclusively for the Kuwait corridor.
                For Saudi Arabia, consular visa clearance is coordinated via the <strong>Taeshir</strong> biometric gate and <strong>Saudi Embassy Stamping</strong> clearance steps.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4 items-start">
              {/* Left Column: Upload & Actions */}
              <div className="space-y-2.5">
                <Card className="border-slate-200 dark:border-[#222228] bg-white dark:bg-[#121216]">
                  <CardHeader className="py-2 px-3">
                    <CardTitle className="text-xs font-bold flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Stamp className="h-3.5 w-3.5 text-emerald-600" />
                        Attach Kuwait eVisa Document
                      </span>
                      {activePlacement?.visa_file ? (
                        <Badge variant="outline" className="text-[9.5px] py-0 border-emerald-300 text-emerald-800 bg-emerald-50">
                          Visa Attached
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[9.5px] py-0 border-slate-300 text-slate-500">
                          Not Attached
                        </Badge>
                      )}
                    </CardTitle>
                  </CardHeader>

                  <CardContent className="px-3 pb-2.5 pt-0 space-y-2">
                    <PremiumDropzone
                      id="visa-doc-dropzone"
                      variant="compact"
                      value={visaFile || visaPreviewUrl}
                      fileName={visaFile?.name || (activePlacement?.visa_file ? "Kuwait eVisa Document" : undefined)}
                      fileSize={visaFile?.size}
                      isLoading={isVisaUploading}
                      loadingText="Processing and parsing Kuwait eVisa..."
                      label="Kuwait eVisa Document"
                      description="PDF or image"
                      onFileSelect={(file) => {
                        setVisaFile(file);
                        setVisaPreviewUrl(URL.createObjectURL(file));
                      }}
                      onRemove={() => {
                        setVisaFile(null);
                        setVisaPreviewUrl("");
                      }}
                    />

                    {visaFile && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <Button
                          type="button"
                          disabled={!visaFile || isVisaUploading}
                          onClick={() => handleUploadVisa(false)}
                          className="flex-1 bg-emerald-900 hover:bg-emerald-950 dark:bg-emerald-700 text-white text-xs font-semibold h-7.5 shadow-xs"
                        >
                          {isVisaUploading ? (
                            <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                          ) : (
                            <FileCheck2 className="h-3 w-3 mr-1.5" />
                          )}
                          Extract Visa Info
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          disabled={!visaFile || isVisaUploading}
                          onClick={() => handleUploadVisa(true)}
                          className="text-xs h-7.5 px-2.5"
                          title="Preview extracted details without saving yet"
                        >
                          <Eye className="h-3 w-3 mr-1" />
                          Preview Extract
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Extracted Visa Fields Card with Excel-like inline editing */}
                <Card className="border-slate-200 dark:border-[#222228] bg-white dark:bg-[#121216]">
                  <CardHeader className="py-2 px-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-xs font-bold flex items-center gap-1.5">
                        <FileCheck2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        Extracted Visa Information
                      </CardTitle>
                      <div className="flex items-center gap-1.5">
                        {isVisaDirty && (
                          <Badge variant="outline" className="text-[10px] text-amber-700 bg-amber-50 border-amber-300 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800 py-0.5">
                            Unsaved Edits
                          </Badge>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          onClick={handleSaveInlineVisaFields}
                          disabled={isSavingVisaFields || (!isVisaDirty && !activePlacement)}
                          className="text-[11px] h-6 px-2.5 gap-1 bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
                        >
                          {isSavingVisaFields ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Save className="h-2.5 w-2.5" />
                          )}
                          Save Visa Details
                        </Button>
                        {(activePlacement?.visa_file || previewFileUrl || visaPreviewUrl) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isRetryingVisaExtraction || isVisaUploading}
                            onClick={handleRetryVisaExtraction}
                            className="text-[11px] h-6 px-2 gap-1 border-emerald-500/40 text-emerald-800 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                          >
                            {isRetryingVisaExtraction ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-2.5 w-2.5" />
                            )}
                            Extract Visa Info
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="px-3 pb-3 pt-0 space-y-2">
                    {/* Backend Extractor Gap Alert Banner */}
                    {backendVisaExtractionFailed && (
                      <div className="p-2.5 rounded-lg border border-amber-300/80 bg-amber-50/90 dark:bg-amber-950/30 dark:border-amber-800 text-amber-950 dark:text-amber-200 text-xs flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <span className="font-bold text-xs text-amber-900 dark:text-amber-200 block">
                            No Visa Details Automatically Extracted
                          </span>
                          <span className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed block mt-0.5">
                            No structured visa fields (Visa Number, Issue Date, Expiry Date, Sponsor) could be read from this file. You can enter all fields manually below.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Excel-like Editable Grid for Kuwait eVisa */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs">
                      {/* Visa Number */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Visa Number</span>
                        <Input
                          type="text"
                          placeholder="e.g. 210987654321"
                          value={visaFields.visa_number}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, visa_number: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>

                      {/* Visa Reference Number */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Visa Reference #</span>
                        <Input
                          type="text"
                          placeholder="e.g. REF-12345"
                          value={visaFields.visa_reference_number}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, visa_reference_number: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>

                      {/* Visa Type */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Visa Type</span>
                        <Input
                          type="text"
                          placeholder="e.g. Work Visa"
                          value={visaFields.visa_type}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, visa_type: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>

                      {/* Issue Date */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Issue Date</span>
                        <Input
                          type="date"
                          value={visaFields.visa_issue_date}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, visa_issue_date: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>

                      {/* Expiry Date */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Expiry Date</span>
                        <Input
                          type="date"
                          value={visaFields.visa_expiry_date}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, visa_expiry_date: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>

                      {/* Sponsor Name */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Sponsor Name</span>
                        <Input
                          type="text"
                          placeholder="Sponsor Full Name"
                          value={visaFields.sponsor_name}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, sponsor_name: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>

                      {/* Sponsor Civil ID */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Sponsor Civil ID</span>
                        <Input
                          type="text"
                          placeholder="e.g. 285010112345"
                          value={visaFields.sponsor_id}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, sponsor_id: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>


                      {/* Kuwait Agency License */}
                      <div className="p-1 px-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a] space-y-0.5">
                        <span className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 block leading-tight">Agency License #</span>
                        <Input
                          type="text"
                          placeholder="License #"
                          value={visaFields.kuwait_agency_license}
                          onChange={(e) => {
                            setVisaFields((p) => ({ ...p, kuwait_agency_license: e.target.value }));
                            setIsVisaDirty(true);
                          }}
                          className="h-6.5 text-xs font-mono font-semibold px-1.5 py-0 bg-white dark:bg-[#121217] border-slate-200 dark:border-[#2a2a35] focus:ring-1 focus:ring-emerald-500 rounded"
                        />
                      </div>
                    </div>

                    {/* Bottom Save Action Button */}
                    <div className="pt-1">
                      <Button
                        type="button"
                        disabled={isSavingVisaFields || !activePlacement}
                        onClick={handleSaveInlineVisaFields}
                        className="w-full bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs h-7.5 shadow-sm flex items-center justify-center gap-1.5"
                      >
                        {isSavingVisaFields ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Saving Visa Details...
                          </>
                        ) : (
                          <>
                            <Save className="h-3 w-3" />
                            Save & Confirm Visa Details
                          </>
                        )}
                      </Button>
                    </div>

                    {activePlacement?.status === "Selected" && (
                      <div className="pt-2 border-t border-slate-100 dark:border-[#222228] space-y-1.5">
                        {renderMedicalEligibilityNotice()}
                        {renderProceedToProcessingButton(isVisaDirty)}
                      </div>
                    )}

                    {activePlacement?.visa_file && (
                      <div className="pt-1">
                        <a
                          href={getFileDownloadUrl(activePlacement.visa_file)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-400 hover:underline"
                        >
                          <Download className="h-3 w-3" />
                          View Attached Visa File ({activePlacement.visa_file.startsWith("file_") ? "Attached Document" : activePlacement.visa_file})
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Right Column: Embedded Preview (Safe against auto-download) */}
              <div>
                <Card className="border-slate-200 dark:border-[#222228] bg-white dark:bg-[#121216] flex flex-col">
                  <CardHeader className="py-2 px-3">
                    <CardTitle className="text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <Eye className="h-3.5 w-3.5 text-slate-500" />
                        Visa Document Viewer
                      </span>
                      {(visaPreviewUrl || previewFileUrl || activePlacement?.visa_file) && (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const target = visaPreviewUrl || previewFileUrl || activePlacement?.visa_file;
                              if (!target) return;
                              const url = getFileDownloadUrl(target);
                              const win = window.open(url, "_blank");
                              win?.focus();
                            }}
                            className="h-6 px-2 text-[11px] border-slate-300 dark:border-[#26262d] font-semibold text-slate-700 dark:text-zinc-300"
                            title="Print Visa Document"
                          >
                            <Printer className="h-3 w-3 mr-1 text-slate-500" />
                            Print
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              const target = visaPreviewUrl || previewFileUrl || activePlacement?.visa_file;
                              if (!target) return;
                              const url = getFileDownloadUrl(target);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = `eVisa_${applicantId || "candidate"}.pdf`;
                              a.target = "_blank";
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              toast.success("Visa document downloaded!");
                            }}
                            className="h-6 px-2 text-[11px] bg-blue-900 hover:bg-blue-950 text-white font-semibold"
                            title="Save as PDF"
                          >
                            <Download className="h-3 w-3 mr-1" />
                            Save as PDF
                          </Button>
                        </div>
                      )}
                      {previewFileUrl && !visaPreviewUrl && (
                        <span className="text-[10px] font-mono text-slate-400 truncate max-w-[160px]">
                          {previewFileUrl.startsWith("file_") ? "Attached Document" : previewFileUrl}
                        </span>
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-1.5 bg-slate-100 dark:bg-[#0d0d11] rounded-b-xl overflow-hidden flex items-center justify-center h-[420px] lg:h-[480px]">
                    {/* Safe preview: only local blob loads in iframe to prevent auto-downloading */}
                    {visaPreviewUrl?.startsWith("blob:") ? (
                      <iframe
                        src={visaPreviewUrl}
                        title="Kuwait eVisa Viewer"
                        className="w-full h-full rounded-lg border-0"
                      />
                    ) : (visaPreviewUrl || previewFileUrl || activePlacement?.visa_file) ? (
                      <div className="flex flex-col items-center justify-center p-6 text-center space-y-3 h-full w-full bg-white dark:bg-[#121216] rounded-lg border border-slate-200 dark:border-[#222228]">
                        <div className="w-16 h-16 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center shadow-xs">
                          <Stamp className="h-8 w-8 text-emerald-700 dark:text-emerald-400" />
                        </div>
                        <div className="space-y-1 max-w-sm">
                          <p className="text-xs font-bold text-slate-800 dark:text-zinc-100 truncate px-2">
                            {visaFile?.name || "Kuwait eVisa Document"}
                          </p>
                          <Badge variant="outline" className="text-[10px] uppercase font-mono border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30">
                            Kuwait Electronic Visa (eVisa)
                          </Badge>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400 pt-1">
                            eVisa document is securely stored. Use manual download or open in a new tab below.
                          </p>
                        </div>
                        <div className="flex items-center gap-2 pt-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const target = visaPreviewUrl || previewFileUrl || activePlacement?.visa_file;
                              if (!target) return;
                              const url = getFileDownloadUrl(target);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = `Kuwait_eVisa_${applicantId || "candidate"}.pdf`;
                              a.target = "_blank";
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              toast.success("Visa document downloaded!");
                            }}
                            className="text-xs h-7.5 px-3 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                          >
                            <Download className="h-3.5 w-3.5 mr-1.5" />
                            Download eVisa
                          </Button>
                          {(visaPreviewUrl || previewFileUrl || activePlacement?.visa_file) && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                const target = visaPreviewUrl || previewFileUrl || activePlacement?.visa_file;
                                if (!target) return;
                                window.open(getFileDownloadUrl(target), "_blank");
                              }}
                              className="text-xs h-7.5 px-3 bg-emerald-900 hover:bg-emerald-950 text-white"
                            >
                              <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                              Open in New Tab
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-center text-xs text-slate-400 space-y-2 p-6">
                        <Stamp className="h-10 w-10 text-slate-300 dark:text-zinc-700 mx-auto" />
                        <p className="font-semibold text-slate-600 dark:text-zinc-300">
                          No visa document loaded for preview
                        </p>
                        <p className="text-[11px]">
                          Choose an eVisa document to preview or attach.
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </>
      )}

      {/* Edit Parsed Terms Modal (Contract Parser Permitted Fields Only) */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <Pencil className="h-4 w-4 text-emerald-600" />
              Edit Placement Parsed Terms
            </DialogTitle>
            <DialogDescription className="text-xs">
              Update extracted contract and visa parameters for Placement <strong>{activePlacement?.name}</strong>.
              <span className="block text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                Note: Only contract and visa terms may be modified here. Stage progression is managed automatically through the operational workflow.
              </span>
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2 text-xs">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Contract Number</label>
              <Input
                value={editFields.contract_number}
                onChange={(e) => setEditFields({ ...editFields, contract_number: e.target.value })}
                placeholder="e.g. CON-2026-001"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Contract Signed Date</label>
              <Input
                type="date"
                value={editFields.contract_signed_date}
                onChange={(e) => setEditFields({ ...editFields, contract_signed_date: e.target.value })}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Contract Duration</label>
              <Input
                value={editFields.contract_duration}
                onChange={(e) => setEditFields({ ...editFields, contract_duration: e.target.value })}
                placeholder="e.g. 2 Years"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Salary Amount</label>
              <Input
                type="number"
                value={editFields.contract_salary_amount}
                onChange={(e) => setEditFields({ ...editFields, contract_salary_amount: e.target.value })}
                placeholder="e.g. 1500"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Salary Currency</label>
              <Input
                value={editFields.contract_salary_currency}
                onChange={(e) => setEditFields({ ...editFields, contract_salary_currency: e.target.value.toUpperCase() })}
                placeholder={isKuwait ? "KWD" : "SAR"}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Visa Number</label>
              <Input
                value={editFields.visa_number}
                onChange={(e) => setEditFields({ ...editFields, visa_number: e.target.value })}
                placeholder="e.g. 1908334046"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Visa Type</label>
              <Input
                value={editFields.visa_type}
                onChange={(e) => setEditFields({ ...editFields, visa_type: e.target.value })}
                placeholder="Work / Employment"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Visa Reference Number</label>
              <Input
                value={editFields.visa_reference_number}
                onChange={(e) => setEditFields({ ...editFields, visa_reference_number: e.target.value })}
                placeholder="e.g. REF-KUW-881"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Visa Issue Date</label>
              <Input
                type="date"
                value={editFields.visa_issue_date}
                onChange={(e) => setEditFields({ ...editFields, visa_issue_date: e.target.value })}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Visa Expiry Date</label>
              <Input
                type="date"
                value={editFields.visa_expiry_date}
                onChange={(e) => setEditFields({ ...editFields, visa_expiry_date: e.target.value })}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Employer / Sponsor Name</label>
              <Input
                value={editFields.employer_name}
                onChange={(e) => setEditFields({ ...editFields, employer_name: e.target.value })}
                placeholder="e.g. Mohammed Al-Otaibi"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Employer National ID / Iqama</label>
              <Input
                value={editFields.employer_national_id}
                onChange={(e) => setEditFields({ ...editFields, employer_national_id: e.target.value })}
                placeholder="e.g. 1098234710"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Employment Site / City</label>
              <Input
                value={editFields.employment_site}
                onChange={(e) => setEditFields({ ...editFields, employment_site: e.target.value })}
                placeholder="e.g. Riyadh / Kuwait City"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Employer Address</label>
              <Input
                value={editFields.employer_address}
                onChange={(e) => setEditFields({ ...editFields, employer_address: e.target.value })}
                placeholder="Full address in host country"
                className="h-8 text-xs"
              />
            </div>

            {!isKuwait ? (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Saudi Agency Partner Name</label>
                  <Input
                    value={editFields.saudi_agency_name}
                    onChange={(e) => setEditFields({ ...editFields, saudi_agency_name: e.target.value })}
                    placeholder="Partner agency name"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Saudi Agency License №</label>
                  <Input
                    value={editFields.saudi_agency_license}
                    onChange={(e) => setEditFields({ ...editFields, saudi_agency_license: e.target.value })}
                    placeholder="e.g. LIC-KSA-991"
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Kuwait Agency Partner Name</label>
                  <Input
                    value={editFields.kuwait_agency_name}
                    onChange={(e) => setEditFields({ ...editFields, kuwait_agency_name: e.target.value })}
                    placeholder="Kuwait partner agency"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">Kuwait Agency License №</label>
                  <Input
                    value={editFields.kuwait_agency_license}
                    onChange={(e) => setEditFields({ ...editFields, kuwait_agency_license: e.target.value })}
                    placeholder="e.g. LIC-KUW-882"
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSavingParsedFields}
              onClick={() => setIsEditModalOpen(false)}
              className="text-xs h-8"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isSavingParsedFields}
              onClick={handleSaveParsedFields}
              className="text-xs h-8 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5"
            >
              {isSavingParsedFields && <Loader2 className="h-3 w-3 animate-spin" />}
              Save Parsed Terms
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
