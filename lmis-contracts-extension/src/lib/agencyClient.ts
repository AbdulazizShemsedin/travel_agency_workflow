/**
 * Extension -> Travel Agency System Package Builder & Delivery Client
 *
 * Delivers extracted Mode A (Contracts Table) or Mode B (Applicant Detail) JSON packages
 * directly into the web application's dedicated LMIS Import review modal without creating
 * persistent backend drafts or touching LMIS cookies/credentials.
 */

import type { CollectedContractRow } from "./contractsDomScanner";
import type { ApplicantDetailScanResult } from "./applicantDetailScanner";
import { isApprovedAgencyOrigin, type ExtensionAuthSession } from "./extensionAuth";

export type LmisSourceMode = "contracts_table" | "applicant_detail";

export interface UnifiedLmisRecord {
  labor_name: string;
  labor_id: string;
  job_position: string;
  passport_number: string;
  issued_date?: string;
  unclassified_reference?: string;
}

export interface UnifiedLmisPackage {
  source: "ethiopian_lmis_contracts";
  source_mode: LmisSourceMode;
  format_version: 1;
  batch_id: string;
  extracted_at: string;
  source_host: string;
  source_url: string;
  mapping_mode?: string;
  confirmed_contracts_table?: boolean;
  source_evidence: {
    issued_milestone_state?: "completed" | "pending" | "unknown";
    issued_date?: string;
    reasons?: string[];
    needs_additional_verification?: boolean;
  };
  records: UnifiedLmisRecord[];
}

export interface AgencyDeliveryResult {
  ok: boolean;
  targetUrl?: string;
  reusedTab?: boolean;
  message: string;
}

function generateBatchId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12);
  return `lmis-${Date.now()}-${rand}`;
}

export function buildUnifiedContractsPackage(params: {
  sourceHost: string;
  sourceUrl: string;
  mappingMode: "remembered" | "auto" | "manual_confirmed";
  records: CollectedContractRow[];
}): UnifiedLmisPackage {
  return {
    source: "ethiopian_lmis_contracts",
    source_mode: "contracts_table",
    format_version: 1,
    batch_id: generateBatchId(),
    extracted_at: new Date().toISOString(),
    source_host: params.sourceHost,
    source_url: params.sourceUrl,
    mapping_mode: params.mappingMode,
    confirmed_contracts_table: true,
    source_evidence: {
      issued_milestone_state: "completed",
      reasons: ["Extracted from verified Ethiopian LMIS Contracts table."],
    },
    records: params.records.map((r) => ({
      labor_name: String(r.labor_name || "").trim(),
      labor_id: String(r.labor_id || "").trim(),
      job_position: String(r.job_position || "").trim(),
      passport_number: String(r.passport_no || "").trim(),
    })),
  };
}

export function buildUnifiedDetailPackage(params: {
  sourceHost: string;
  scan: ApplicantDetailScanResult;
}): UnifiedLmisPackage {
  const { scan } = params;
  return {
    source: "ethiopian_lmis_contracts",
    source_mode: "applicant_detail",
    format_version: 1,
    batch_id: generateBatchId(),
    extracted_at: new Date().toISOString(),
    source_host: params.sourceHost,
    source_url: scan.pageUrl,
    mapping_mode: "detail_page",
    confirmed_contracts_table: false,
    source_evidence: {
      issued_milestone_state: scan.issuedMilestoneState,
      ...(scan.issuedDate ? { issued_date: scan.issuedDate } : {}),
      reasons: scan.issuedEvidenceReasons,
      needs_additional_verification: scan.needsAdditionalVerification,
    },
    records:
      scan.issuedMilestoneState === "completed"
        ? [
            {
              labor_name: scan.applicant.fullName,
              labor_id: scan.applicant.laborId,
              job_position: scan.applicant.jobPosition,
              passport_number: scan.applicant.passportNumber,
              ...(scan.issuedDate ? { issued_date: scan.issuedDate } : {}),
              ...(scan.applicant.unclassifiedReference
                ? { unclassified_reference: scan.applicant.unclassifiedReference }
                : {}),
            },
          ]
        : [],
  };
}

/**
 * Validates and delivers the extracted package directly to the agency system's Follow-up
 * LMIS import modal via background tab delivery (no persistent backend draft required).
 */
export async function sendPackageToAgencyImportPage(params: {
  session: ExtensionAuthSession;
  pkg: UnifiedLmisPackage;
}): Promise<AgencyDeliveryResult> {
  const { session, pkg } = params;

  if (!isApprovedAgencyOrigin(session.agencyOrigin)) {
    return {
      ok: false,
      message: "Unapproved Travel Agency System origin.",
    };
  }
  if (pkg.records.length === 0) {
    return {
      ok: false,
      message: "No Issued record is eligible for transfer.",
    };
  }
  if (
    pkg.source_mode === "applicant_detail" &&
    pkg.source_evidence.issued_milestone_state !== "completed"
  ) {
    return {
      ok: false,
      message: "Issued on milestone is not confirmed completed. Cannot send as Issued.",
    };
  }

  const chromeExt = (globalThis as any).chrome;
  if (!chromeExt?.runtime?.sendMessage) {
    return {
      ok: false,
      message: "Extension messaging unavailable. Use 'Copy for Manual Paste' instead.",
    };
  }

  try {
    const response = (await chromeExt.runtime.sendMessage({
      type: "OPEN_AND_DELIVER_LMIS_IMPORT",
      agencyOrigin: session.agencyOrigin,
      payloadJson: JSON.stringify(pkg),
    })) as AgencyDeliveryResult | undefined;

    if (!response || !response.ok) {
      return {
        ok: false,
        message:
          response?.message ||
          "Could not deliver records to the agency system tab. Use 'Copy for Manual Paste' below.",
      };
    }

    return response;
  } catch {
    return {
      ok: false,
      message:
        "Could not open or reach the agency system tab. Use 'Copy for Manual Paste' instead.",
    };
  }
}
