import type { V2MusanedImportRow } from "@/lib/api/v2/documents";
import { getApplicantV2 } from "@/lib/api/v2/applicants";
import { listContractorsV2 } from "@/lib/api/v2/contractors";
import { selectCandidateDirectlyV2 } from "@/lib/api/v2/placements";
import { checkStandardSelectionGate } from "@/lib/workflow/prerequisites";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";

/** Musaned is the Saudi platform: these applicants are selected from its report, never by hand. */
export function isSelectedByMusaned(destinationCountry?: string | null): boolean {
  const country = String(destinationCountry || "").trim();
  return !country || /saudi|^ksa$/i.test(country);
}

export interface MusanedSelectionOutcome {
  applicant: string;
  name: string;
  agency: string;
  status: "selected" | "skipped" | "failed";
  reason?: string;
}

const key = (value: unknown) => String(value || "").trim().toLowerCase();

/**
 * After a confirmed Musaned import, selects each matched CV Generated applicant for the agency in
 * their row, through the same backend call as a manual selection. The backend stays the authority:
 * whatever it rejects is reported as failed. Applicants who already have a case are left alone.
 */
export async function selectMusanedMatches(rows: V2MusanedImportRow[]): Promise<MusanedSelectionOutcome[]> {
  const matched = rows.filter((row) => key(row.status) === "matched" && row.applicant && !row.placement);
  if (matched.length === 0) return [];

  const contractors = await listContractorsV2(undefined, 500);
  const outcomes: MusanedSelectionOutcome[] = [];
  const seen = new Set<string>();

  for (const row of matched) {
    const applicant = String(row.applicant);
    if (seen.has(applicant)) continue;
    seen.add(applicant);

    const rowAgency = String(row.agency?.contractor || row.agency?.name || "").trim();
    const contractor = contractors.find((c) =>
      [c.name, c.contractor_name, c.company_name].some((v) => v && key(v) === key(rowAgency))
    );
    const outcome: MusanedSelectionOutcome = {
      applicant,
      name: row.full_name || row.candidate_name || applicant,
      agency: contractor?.company_name || contractor?.contractor_name || rowAgency,
      status: "skipped",
    };

    try {
      const record = await getApplicantV2(applicant);
      if (record.active_placement) continue; // already selected
      if (!isSelectedByMusaned(record.destination_country)) continue;

      const gate = checkStandardSelectionGate({ applicant: record });
      if (!gate.allowed) {
        outcomes.push({ ...outcome, reason: gate.reason });
      } else if (!rowAgency || key(row.agency?.state) === "not_registered") {
        outcomes.push({ ...outcome, reason: "No registered agency for this row." });
      } else {
        await selectCandidateDirectlyV2(applicant, contractor?.name || rowAgency);
        outcomes.push({ ...outcome, status: "selected" });
      }
    } catch (err) {
      outcomes.push({ ...outcome, status: "failed", reason: formatCleanErrorMessage(err) });
    }
  }

  return outcomes;
}
