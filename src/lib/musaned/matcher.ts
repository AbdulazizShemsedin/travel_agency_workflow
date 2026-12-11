import { createContractorV2, V2ContractorItem } from "@/lib/api/v2/contractors";
import { updateApplicantV2, V2ApplicantDetails } from "@/lib/api/v2/applicants";
import { MusanedParsedRow } from "./parser";

export type AgencyMatchStatus = "existing" | "potential_duplicate" | "new";

export interface MusanedAgencyCandidate {
  key: string;
  extractedName: string;
  extractedCountry: string;
  extractedEmail: string;
  extractedPhone: string;
  extractedContactPerson: string;
  rowIds: string[];
  matchStatus: AgencyMatchStatus;
  matchedContractor?: V2ContractorItem;
  potentialMatches: V2ContractorItem[];
  // Editable user review state for new / duplicate resolution
  action: "link_existing" | "register_new" | "skip";
  selectedContractorName?: string;
  newCountry: string;
  newEmail: string;
  newContactName: string;
  newPhone: string;
}

export type ApplicantMatchStatus =
  | "matched"
  | "ambiguous"
  | "unmatched"
  | "duplicate"
  | "invalid";

export interface MusanedProposedFieldDiff {
  field: string;
  label: string;
  currentValue: string;
  proposedValue: string;
}

export interface MusanedApplicantMatchRow {
  row: MusanedParsedRow;
  matchStatus: ApplicantMatchStatus;
  matchReason: string;
  matchedBy?: "passport_number" | "national_id" | "labor_id" | "application_number" | "musaned_reference_no" | "manual";
  matchedApplicant?: V2ApplicantDetails;
  candidateMatches: V2ApplicantDetails[];
  agencyKey?: string;
  agencyNotice?: string;
  proposedUpdates: Record<string, unknown>;
  fieldDiffs: MusanedProposedFieldDiff[];
  selectedForImport: boolean;
}

export interface MusanedImportExecutionResult {
  agenciesRegistered: Array<{ key: string; extractedName: string; contractorName: string }>;
  agenciesLinkedExisting: number;
  agenciesFailed: Array<{ key: string; extractedName: string; error: string }>;
  applicantsUpdated: Array<{ rowId: string; applicantName: string; fields: string[] }>;
  applicantsUnchanged: Array<{ rowId: string; applicantName: string; reason: string }>;
  applicantsSkipped: Array<{ rowId: string; reason: string }>;
  applicantsFailed: Array<{ rowId: string; applicantName: string; error: string }>;
}

function normId(val?: string | null): string {
  return String(val || "")
    .toUpperCase()
    .replace(/[\s\-_]/g, "")
    .trim();
}

export function normalizeAgencyNameForCompare(name?: string | null): string {
  return String(name || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\b(llc|co|ltd|inc|corp|est|company|office|agency|recruitment|for)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(normalizeAgencyNameForCompare(a).split(" ").filter(Boolean));
  const setB = new Set(normalizeAgencyNameForCompare(b).split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function matchMusanedAgencies(
  rows: MusanedParsedRow[],
  existingContractors: V2ContractorItem[]
): MusanedAgencyCandidate[] {
  const grouped = new Map<string, MusanedAgencyCandidate>();

  for (const row of rows) {
    const rawName = String(row.extracted.agency_name || "").trim();
    if (!rawName) continue;

    const normKey = normalizeAgencyNameForCompare(rawName) || rawName.toLowerCase();
    const existingGroup = grouped.get(normKey);
    if (existingGroup) {
      existingGroup.rowIds.push(row.rowId);
      if (!existingGroup.extractedCountry && row.extracted.agency_country) {
        existingGroup.extractedCountry = row.extracted.agency_country.trim();
        existingGroup.newCountry = existingGroup.extractedCountry;
      }
      if (!existingGroup.extractedEmail && row.extracted.agency_email) {
        existingGroup.extractedEmail = row.extracted.agency_email.trim();
        existingGroup.newEmail = existingGroup.extractedEmail;
      }
      if (!existingGroup.extractedContactPerson && row.extracted.agency_contact_person) {
        existingGroup.extractedContactPerson = row.extracted.agency_contact_person.trim();
        existingGroup.newContactName = existingGroup.extractedContactPerson;
      }
      continue;
    }

    const rowCountry = String(row.extracted.agency_country || row.extracted.destination_country || "").trim();
    const rowEmail = String(row.extracted.agency_email || "").trim().toLowerCase();
    const rowPhone = String(row.extracted.agency_phone || "").trim();
    const rowContact = String(row.extracted.agency_contact_person || "").trim();

    // 1. Exact contractor match by normalized name or exact email
    const exactMatch = existingContractors.find((c) => {
      const cNames = [c.contractor_name, c.company_name, c.name].filter(Boolean);
      const nameHit = cNames.some(
        (cn) => normalizeAgencyNameForCompare(cn) === normKey && (!rowCountry || !c.country || c.country.trim().toLowerCase() === rowCountry.toLowerCase())
      );
      const contractorEmail = String(c.email || c.user_email || c.user || "").trim().toLowerCase();
      const emailHit = Boolean(rowEmail && contractorEmail === rowEmail);
      return nameHit || emailHit;
    });

    if (exactMatch) {
      grouped.set(normKey, {
        key: normKey,
        extractedName: rawName,
        extractedCountry: rowCountry || exactMatch.country || "",
        extractedEmail: rowEmail,
        extractedPhone: rowPhone,
        extractedContactPerson: rowContact,
        rowIds: [row.rowId],
        matchStatus: "existing",
        matchedContractor: exactMatch,
        potentialMatches: [exactMatch],
        action: "link_existing",
        selectedContractorName: exactMatch.name,
        newCountry: rowCountry || exactMatch.country || "",
        newEmail: rowEmail,
        newContactName: rowContact,
        newPhone: rowPhone,
      });
      continue;
    }

    // 2. Potential duplicates by token overlap >= 0.5
    const potentials = existingContractors.filter((c) => {
      const sim = Math.max(
        tokenJaccardSimilarity(rawName, c.contractor_name || ""),
        tokenJaccardSimilarity(rawName, c.company_name || ""),
        tokenJaccardSimilarity(rawName, c.name || "")
      );
      return sim >= 0.5;
    });

    if (potentials.length > 0) {
      grouped.set(normKey, {
        key: normKey,
        extractedName: rawName,
        extractedCountry: rowCountry,
        extractedEmail: rowEmail,
        extractedPhone: rowPhone,
        extractedContactPerson: rowContact,
        rowIds: [row.rowId],
        matchStatus: "potential_duplicate",
        potentialMatches: potentials,
        action: "skip",
        selectedContractorName: potentials[0].name,
        newCountry: rowCountry,
        newEmail: rowEmail,
        newContactName: rowContact,
        newPhone: rowPhone,
      });
      continue;
    }

    grouped.set(normKey, {
      key: normKey,
      extractedName: rawName,
      extractedCountry: rowCountry,
      extractedEmail: rowEmail,
      extractedPhone: rowPhone,
      extractedContactPerson: rowContact,
      rowIds: [row.rowId],
      matchStatus: "new",
      potentialMatches: [],
      action: "register_new",
      newCountry: rowCountry,
      newEmail: rowEmail,
      newContactName: rowContact,
      newPhone: rowPhone,
    });
  }

  return Array.from(grouped.values());
}

const FIELD_LABELS: Record<string, string> = {
  musaned_reference_no: "Musaned Reference No.",
  musaned_status: "Musaned Status",
  is_uploaded_to_musaned: "Uploaded to Musaned",
  contract_number: "Contract Number",
  visa_number: "Visa Number",
  national_id: "National ID",
  labor_id: "Labor ID",
  application_number: "E-number (Application no)",
  salary_amount: "Salary Amount",
  salary_currency: "Salary Currency",
  target_job: "Target Occupation",
  destination_country: "Destination Country",
  phone: "Phone Number",
  muayena_agency: "Muayena Foreign Agency",
};

export function computeApplicantProposedUpdates(
  row: MusanedParsedRow,
  applicant: V2ApplicantDetails,
  resolvedAgencyName?: string
): {
  updates: Record<string, unknown>;
  diffs: MusanedProposedFieldDiff[];
  agencyNotice?: string;
} {
  const candidateUpdates: Record<string, unknown> = {};

  if (row.extracted.musaned_reference_no) {
    candidateUpdates.musaned_reference_no = row.extracted.musaned_reference_no.trim();
  }
  if (row.normalizedMusanedStatus) {
    candidateUpdates.musaned_status = row.normalizedMusanedStatus;
    candidateUpdates.is_uploaded_to_musaned = row.normalizedMusanedStatus === "Registered" ? 1 : 0;
  }
  if (row.extracted.contract_number) {
    candidateUpdates.contract_number = row.extracted.contract_number.trim();
  }
  if (row.extracted.visa_number) {
    candidateUpdates.visa_number = row.extracted.visa_number.trim();
  }
  if (row.extracted.national_id) {
    candidateUpdates.national_id = row.extracted.national_id.trim();
  }
  if (row.extracted.labor_id) {
    candidateUpdates.labor_id = row.extracted.labor_id.trim();
  }
  if (row.extracted.application_number) {
    candidateUpdates.application_number = row.extracted.application_number.trim();
  }
  if (row.extracted.salary_amount) {
    const n = Number(row.extracted.salary_amount);
    if (Number.isFinite(n) && n > 0) {
      candidateUpdates.salary_amount = n;
    }
  }
  if (row.extracted.salary_currency) {
    candidateUpdates.salary_currency = row.extracted.salary_currency.trim().toUpperCase();
  }
  if (row.extracted.target_job) {
    candidateUpdates.target_job = row.extracted.target_job.trim();
  }
  if (row.extracted.destination_country) {
    candidateUpdates.destination_country = row.extracted.destination_country.trim();
  }
  if (row.extracted.phone) {
    candidateUpdates.phone = row.extracted.phone.trim();
  }

  let agencyNotice: string | undefined;
  const applicantRecord = applicant as Record<string, unknown>;
  const track = String(applicant.entry_track || applicantRecord.applicant_type || "Standard").trim().toLowerCase();
  if (resolvedAgencyName) {
    if (track === "muayena") {
      candidateUpdates.muayena_agency = resolvedAgencyName;
    } else {
      agencyNotice = `Agency "${resolvedAgencyName}" verified (Standard applicants link to agencies at Selection/Placement).`;
    }
  }

  const updates: Record<string, unknown> = {};
  const diffs: MusanedProposedFieldDiff[] = [];

  for (const [key, nextVal] of Object.entries(candidateUpdates)) {
    const currRaw = applicantRecord[key];
    const currStr = currRaw === null || currRaw === undefined ? "" : String(currRaw).trim();
    const nextStr = String(nextVal ?? "").trim();
    if (!nextStr) continue;
    if (currStr === nextStr) continue;

    updates[key] = nextVal;
    diffs.push({
      field: key,
      label: FIELD_LABELS[key] || key,
      currentValue: currStr || "—",
      proposedValue: nextStr,
    });
  }

  return { updates, diffs, agencyNotice };
}

export function matchMusanedApplicants(
  rows: MusanedParsedRow[],
  existingApplicants: V2ApplicantDetails[],
  agencies: MusanedAgencyCandidate[]
): MusanedApplicantMatchRow[] {
  const byPassport = new Map<string, V2ApplicantDetails[]>();
  const byNationalId = new Map<string, V2ApplicantDetails[]>();
  const byLaborId = new Map<string, V2ApplicantDetails[]>();
  const byAppNumber = new Map<string, V2ApplicantDetails[]>();
  const byMusanedRef = new Map<string, V2ApplicantDetails[]>();
  const byFullName = new Map<string, V2ApplicantDetails[]>();

  const indexAdd = (map: Map<string, V2ApplicantDetails[]>, rawKey: unknown, app: V2ApplicantDetails) => {
    const key = normId(typeof rawKey === "string" ? rawKey : "");
    if (!key) return;
    const arr = map.get(key) || [];
    if (!arr.some((a) => a.name === app.name)) arr.push(app);
    map.set(key, arr);
  };

  for (const app of existingApplicants) {
    const appRec = app as Record<string, unknown>;
    indexAdd(byPassport, app.passport_number, app);
    indexAdd(byNationalId, app.national_id, app);
    indexAdd(byLaborId, app.labor_id || appRec.labour_id, app);
    const appNo = String(app.application_number || appRec.e_number || "").trim();
    if (appNo && !appNo.toUpperCase().startsWith("APP-")) {
      indexAdd(byAppNumber, appNo, app);
    }
    indexAdd(byMusanedRef, app.musaned_reference_no, app);

    const nameKey = String(app.full_name || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (nameKey) {
      const arr = byFullName.get(nameKey) || [];
      arr.push(app);
      byFullName.set(nameKey, arr);
    }
  }

  const agencyMap = new Map(agencies.map((a) => [a.key, a]));

  return rows.map((row) => {
    const agencyNameRaw = String(row.extracted.agency_name || "").trim();
    const agencyKey = agencyNameRaw
      ? normalizeAgencyNameForCompare(agencyNameRaw) || agencyNameRaw.toLowerCase()
      : undefined;
    const resolvedAgency = agencyKey ? agencyMap.get(agencyKey) : undefined;
    const resolvedAgencyTarget =
      resolvedAgency?.action === "link_existing" && resolvedAgency.selectedContractorName
        ? resolvedAgency.selectedContractorName
        : undefined;

    if (row.validationErrors.length > 0) {
      return {
        row,
        matchStatus: "invalid",
        matchReason: row.validationErrors.join(" "),
        candidateMatches: [],
        agencyKey,
        proposedUpdates: {},
        fieldDiffs: [],
        selectedForImport: false,
      };
    }

    if (row.duplicateOfRowId) {
      return {
        row,
        matchStatus: "duplicate",
        matchReason: row.isDuplicateConflicting
          ? `Conflicting duplicate of row ${row.duplicateOfRowId}; skipped for manual review.`
          : `Duplicate of row ${row.duplicateOfRowId}; automatically skipped.`,
        candidateMatches: [],
        agencyKey,
        proposedUpdates: {},
        fieldDiffs: [],
        selectedForImport: false,
      };
    }

    const checks: Array<{
      field: "passport_number" | "national_id" | "labor_id" | "application_number" | "musaned_reference_no";
      value: string;
      map: Map<string, V2ApplicantDetails[]>;
    }> = [
      { field: "passport_number", value: normId(row.extracted.passport_number), map: byPassport },
      { field: "national_id", value: normId(row.extracted.national_id), map: byNationalId },
      { field: "labor_id", value: normId(row.extracted.labor_id), map: byLaborId },
      { field: "application_number", value: normId(row.extracted.application_number), map: byAppNumber },
      { field: "musaned_reference_no", value: normId(row.extracted.musaned_reference_no), map: byMusanedRef },
    ];

    const distinctMatchedApplicants = new Map<string, V2ApplicantDetails>();
    let firstMatchedBy: MusanedApplicantMatchRow["matchedBy"] | undefined;
    const matchedFields: string[] = [];

    for (const chk of checks) {
      if (!chk.value) continue;
      const hits = chk.map.get(chk.value) || [];
      if (hits.length > 0) {
        if (!firstMatchedBy) firstMatchedBy = chk.field;
        matchedFields.push(chk.field);
        for (const h of hits) {
          distinctMatchedApplicants.set(h.name, h);
        }
      }
    }

    const candidates = Array.from(distinctMatchedApplicants.values());
    if (candidates.length > 1) {
      return {
        row,
        matchStatus: "ambiguous",
        matchReason: `Identifier matched ${candidates.length} applicants (${matchedFields.join(", ")}). Select the exact candidate manually before importing.`,
        candidateMatches: candidates,
        agencyKey,
        proposedUpdates: {},
        fieldDiffs: [],
        selectedForImport: false,
      };
    }

    if (candidates.length === 1) {
      const app = candidates[0];
      const { updates, diffs, agencyNotice } = computeApplicantProposedUpdates(row, app, resolvedAgencyTarget);
      return {
        row,
        matchStatus: "matched",
        matchReason: `Matched reliably via ${firstMatchedBy}.`,
        matchedBy: firstMatchedBy,
        matchedApplicant: app,
        candidateMatches: candidates,
        agencyKey,
        agencyNotice,
        proposedUpdates: updates,
        fieldDiffs: diffs,
        selectedForImport: diffs.length > 0,
      };
    }

    // Never auto-match by full_name alone
    const rawNameKey = String(row.extracted.full_name || "").toLowerCase().replace(/\s+/g, " ").trim();
    const nameHints = rawNameKey ? byFullName.get(rawNameKey) || [] : [];

    return {
      row,
      matchStatus: "unmatched",
      matchReason:
        nameHints.length > 0
          ? `Name-only match found (${nameHints.length} candidate${nameHints.length > 1 ? "s" : ""}), but automatic name-only matching is blocked. Verify unique Passport, National ID, or Labor ID before selecting manually.`
          : "No existing applicant matched by Passport, National ID, Labor ID, E-number, or Musaned Reference.",
      candidateMatches: nameHints,
      agencyKey,
      proposedUpdates: {},
      fieldDiffs: [],
      selectedForImport: false,
    };
  });
}

export function validateNewAgencyDraft(agency: MusanedAgencyCandidate): string | null {
  if (!agency.extractedName.trim()) return "Agency name is required.";
  if (!agency.newCountry.trim()) return `Destination country is required for "${agency.extractedName}".`;
  if (!agency.newContactName.trim()) return `Contact first name is required for "${agency.extractedName}".`;
  if (!agency.newEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(agency.newEmail.trim())) {
    return `A valid account email is required for "${agency.extractedName}".`;
  }
  return null;
}

/**
 * Executes approved foreign-agency registrations first, then applies confirmed
 * per-applicant updates with bounded concurrency and per-record error isolation.
 */
export async function executeMusanedImport(params: {
  agencies: MusanedAgencyCandidate[];
  applicantMatches: MusanedApplicantMatchRow[];
  existingContractors: V2ContractorItem[];
  alreadyUpdatedRowIds?: Set<string>;
}): Promise<MusanedImportExecutionResult> {
  const { agencies, applicantMatches, existingContractors, alreadyUpdatedRowIds } = params;

  const result: MusanedImportExecutionResult = {
    agenciesRegistered: [],
    agenciesLinkedExisting: 0,
    agenciesFailed: [],
    applicantsUpdated: [],
    applicantsUnchanged: [],
    applicantsSkipped: [],
    applicantsFailed: [],
  };

  const resolvedContractorByKey = new Map<string, string>();
  const existingByNorm = new Map<string, V2ContractorItem>();
  for (const c of existingContractors) {
    const key = normalizeAgencyNameForCompare(c.contractor_name || c.company_name || c.name);
    if (key) existingByNorm.set(key, c);
  }

  for (const agency of agencies) {
    if (agency.action === "link_existing" && agency.selectedContractorName) {
      resolvedContractorByKey.set(agency.key, agency.selectedContractorName);
      result.agenciesLinkedExisting += 1;
      continue;
    }

    if (agency.action !== "register_new") continue;

    // Idempotency guard: if an existing record already matches normalized key, reuse it
    const existingHit = existingByNorm.get(agency.key);
    if (existingHit) {
      resolvedContractorByKey.set(agency.key, existingHit.name);
      result.agenciesLinkedExisting += 1;
      continue;
    }

    const validationErr = validateNewAgencyDraft(agency);
    if (validationErr) {
      result.agenciesFailed.push({
        key: agency.key,
        extractedName: agency.extractedName,
        error: validationErr,
      });
      continue;
    }

    try {
      const created = await createContractorV2({
        contractor_name: agency.extractedName.trim(),
        country: agency.newCountry.trim(),
        user_email: agency.newEmail.trim().toLowerCase(),
        user_first_name: agency.newContactName.trim(),
        ...(agency.newPhone.trim() ? { phone: agency.newPhone.trim() } : {}),
      });
      const createdName = String(created?.name || agency.extractedName.trim());
      resolvedContractorByKey.set(agency.key, createdName);
      result.agenciesRegistered.push({
        key: agency.key,
        extractedName: agency.extractedName,
        contractorName: createdName,
      });
    } catch (err: unknown) {
      result.agenciesFailed.push({
        key: agency.key,
        extractedName: agency.extractedName,
        error: err instanceof Error ? err.message : "Failed to register foreign agency.",
      });
    }
  }

  const workQueue: MusanedApplicantMatchRow[] = [];

  for (const item of applicantMatches) {
    if (alreadyUpdatedRowIds?.has(item.row.rowId)) {
      continue;
    }
    if (!item.selectedForImport || !item.matchedApplicant) {
      result.applicantsSkipped.push({
        rowId: item.row.rowId,
        reason: item.matchReason || "Deselected or unmatched.",
      });
      continue;
    }

    const linkedAgencyName = item.agencyKey ? resolvedContractorByKey.get(item.agencyKey) : undefined;
    const { updates } = computeApplicantProposedUpdates(item.row, item.matchedApplicant, linkedAgencyName);

    if (Object.keys(updates).length === 0) {
      result.applicantsUnchanged.push({
        rowId: item.row.rowId,
        applicantName: item.matchedApplicant.name,
        reason: "All extracted values already match the saved applicant record.",
      });
      continue;
    }

    workQueue.push({
      ...item,
      proposedUpdates: updates,
    });
  }

  const CONCURRENCY = 3;
  for (let i = 0; i < workQueue.length; i += CONCURRENCY) {
    const chunk = workQueue.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (item) => {
        const target = item.matchedApplicant!;
        try {
          await updateApplicantV2(target.name, item.proposedUpdates);
          result.applicantsUpdated.push({
            rowId: item.row.rowId,
            applicantName: target.name,
            fields: Object.keys(item.proposedUpdates),
          });
        } catch (err: unknown) {
          result.applicantsFailed.push({
            rowId: item.row.rowId,
            applicantName: target.name,
            error: err instanceof Error ? err.message : "Update request failed.",
          });
        }
      })
    );
  }

  return result;
}
