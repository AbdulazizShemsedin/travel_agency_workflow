/**
 * V2 Placement Lifecycle API
 * 
 * Authoritative Backend Endpoints:
 * - POST /api/method/agency_tracking.api.placement.write?op=create_muayena_placement
 * - POST /api/method/agency_tracking.api.placement.read?op=list_placements
 * - POST /api/method/agency_tracking.api.placement.write?op=upload_contract
 * - POST /api/method/agency_tracking.api.placement.write?op=upload_visa
 * - POST /api/method/agency_tracking.api.placement.write?op=record_selected_medical_result
 * - POST /api/method/agency_tracking.api.placement.write?op=record_predeparture_medical_result
 * - POST /api/method/agency_tracking.api.placement.write?op=advance_placement
 * - POST /api/method/agency_tracking.api.placement.write?op=record_ticket_details
 * - POST /api/method/agency_tracking.api.placement.write?op=record_reschedule
 */

import { requestV2, ApiV2Error, isV1Unavailable } from "./client";
import { cleanFileId, buildFileRefArgs } from "./documents";
import {
  formatLocalIsoDate,
  getCalendarDaysRemaining,
  parseLocalCalendarDay,
  resolveSelectedMedicalEligibility,
} from "./medical";

export type V2PlacementStatus =
  | "Selected"
  | "Processing"
  | "Stamped"
  | "Ticketed"
  | "Departed"
  | "Cancelled";

export interface V2PlacementRecord {
  name: string;
  applicant: string;
  applicant_name?: string;
  full_name?: string;
  contractor: string;
  contractor_name?: string;
  status: V2PlacementStatus | string;
  destination_country?: string;
  target_job?: string;
  contract_signed_date?: string;
  contract_number?: string;
  visa_number?: string;
  visa_issue_date?: string;
  visa_expiry_date?: string;
  employer_name?: string;
  medical_selected_status?: "FIT" | "UNFIT" | "Pending" | string;
  medical_selected_examination_date?: string;
  medical_selected_expiry_date?: string;
  medical_2_status?: "FIT" | "UNFIT" | "Pending" | string;
  medical_2_examination_date?: string;
  medical_2_date?: string;
  ticket_number?: string;
  ticket_status?: string;
  flight_number?: string;
  flight_date?: string;
  flight_time?: string;
  departure_status?: string;
  departure_date?: string;
  departure_time?: string;
  airline?: string;
  pnr_code?: string;
  ticket_cost?: number;
  is_rescheduled?: number | boolean;
  reschedule_date?: string;
  reschedule_cause?: "Internal" | "Airport" | string;
  reschedule_cost?: number;
  cycle_number?: number;
  departed_on?: string;
  corridor_state?: string;
  is_muayena?: number;
  arrival_confirmed?: number;
  // Musaned imported read-only case fields
  musaned_contract_number?: string;
  etawtheeq_contract_number?: string;
  musaned_created_on?: string;
  musaned_contract_type?: string;
  border_number?: string;
  musaned_issuing_authority?: string;
  musaned_payment_status?: string;
  musaned_request_status?: string;
  embassy_approval_date?: string;
  epro_approval_date?: string;
  fmol_approval_date?: string;
  candidate_arrival_date?: string;
  musaned_file?: string;
  musaned_imported_on?: string;
  musaned?: any;
  creation?: string;
  modified?: string;
  [key: string]: any;
}

/**
 * Creates a Placement directly for Muayena track candidate with contract in hand.
 */
export async function createMuayenaPlacementV2(
  applicantName: string,
  contractorName?: string,
  fileIdOrUrl?: string
): Promise<{ name?: string; placement_name?: string; message?: string; [key: string]: any }> {
  const cleanId = cleanFileId(fileIdOrUrl);
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=create_muayena_placement",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        ...(contractorName ? { contractor_name: contractorName } : {}),
        ...(cleanId ? buildFileRefArgs(cleanId) : {}),
      },
    }
  );
}

/**
 * Lists Placements the caller's role can read.
 * Authoritative V2 replacement for raw /api/resource/Placement fallback.
 */
export async function listPlacementsV2(
  filters?: Record<string, any> | any[] | string,
  limitPageLength?: number,
  orderBy?: string,
  limitStart?: number,
  withTotal?: 0
): Promise<V2PlacementRecord[]>;
export async function listPlacementsV2(
  filters: Record<string, any> | any[] | string | undefined,
  limitPageLength: number | undefined,
  orderBy: string | undefined,
  limitStart: number | undefined,
  withTotal: 1
): Promise<{ data: V2PlacementRecord[]; total_count: number }>;
export async function listPlacementsV2(
  filters?: Record<string, any> | any[] | string,
  limitPageLength: number = 100,
  orderBy: string = "modified desc",
  limitStart: number = 0,
  withTotal: number = 0
): Promise<V2PlacementRecord[] | { data: V2PlacementRecord[]; total_count: number }> {
  // Guard against TanStack Query passing QueryFunctionContext ({ queryKey, signal }) as filters
  let cleanFilters = filters;
  if (
    cleanFilters &&
    typeof cleanFilters === "object" &&
    ("queryKey" in cleanFilters || "signal" in cleanFilters)
  ) {
    cleanFilters = undefined;
  }

  // A backend without /v1: the old list_placements with a field-map filter.
  if (isV1Unavailable()) {
    const filtersParam = typeof cleanFilters === "object" ? JSON.stringify(cleanFilters) : cleanFilters;
    const old = await requestV2<any>("/api/method/agency_tracking.api.placement.read?op=list_placements", {
      method: "POST",
      legacy: true,
      body: {
        ...(filtersParam ? { filters: filtersParam } : {}),
        limit_page_length: limitPageLength,
        limit_start: limitStart,
        ...(withTotal ? { with_total: withTotal } : {}),
        order_by: orderBy,
      },
    });
    const rows: V2PlacementRecord[] = Array.isArray(old) ? old : Array.isArray(old?.data) ? old.data : Array.isArray(old?.placements) ? old.placements : [];
    return withTotal ? { data: rows, total_count: Number(old?.total_count ?? rows.length) } : rows;
  }

  // /v1/placements takes named filters instead of a `filters` expression.
  const qs = new URLSearchParams();
  const f: Record<string, any> =
    cleanFilters && typeof cleanFilters === "object" && !Array.isArray(cleanFilters)
      ? cleanFilters
      : typeof cleanFilters === "string" && cleanFilters.trim().startsWith("{")
      ? JSON.parse(cleanFilters)
      : {};
  if (cleanFilters && (Array.isArray(cleanFilters) || (typeof cleanFilters === "string" && !cleanFilters.trim().startsWith("{")))) {
    // A list of conditions has no /v1 form; refuse rather than answer every placement.
    throw new ApiV2Error("listPlacementsV2: pass filters as { field: value }", 400, "ValidationError");
  }
  for (const [key, raw] of Object.entries(f)) {
    // ["in", [a, b]] and ["=", a] reduce to their values; plain values pass as they are.
    const value = Array.isArray(raw) && typeof raw[0] === "string" && ["in", "="].includes(raw[0]) ? raw[1] : raw;
    const text = Array.isArray(value) ? value.map(String).join(",") : String(value ?? "").trim();
    if (!text) continue;
    const param = { destination_country: "destination", name: "q" }[key] || key;
    if (!["status", "contractor", "applicant", "destination", "q"].includes(param)) {
      throw new ApiV2Error(`listPlacementsV2: /v1/placements cannot filter by ${key}`, 400, "ValidationError");
    }
    qs.set(param, text);
  }
  const [field, dir] = String(orderBy || "modified desc").trim().split(/\s+/);
  const sort = `${(dir || "asc").toLowerCase() === "desc" ? "-" : ""}${field}`;
  if (["-modified", "modified", "-creation", "creation", "name", "-name"].includes(sort)) qs.set("sort", sort);
  qs.set("limit", String(Math.min(Math.max(limitPageLength || 100, 1), 500)));
  if (limitStart) qs.set("offset", String(limitStart));

  let result: { items?: V2PlacementRecord[]; total?: number };
  try {
    result = await requestV2<{ items?: V2PlacementRecord[]; total?: number }>(`/v1/placements?${qs}`, {
      method: "GET",
      raw: true,
    });
  } catch (err: any) {
    // The first call to a backend without /v1 lands here; isV1Unavailable() is then known.
    if (err?.statusCode === 404 && !err?.excType) {
      await requestV2("/api/method/agency_tracking.api.auth.read?op=get_current_user", { method: "POST" }).catch(() => {});
      if (isV1Unavailable()) return listPlacementsV2(cleanFilters as any, limitPageLength, orderBy, limitStart, withTotal as any) as any;
    }
    throw err;
  }
  const list: V2PlacementRecord[] = Array.isArray(result?.items) ? result.items : [];

  if (withTotal) {
    return {
      data: list,
      total_count: Number(result?.total ?? list.length),
    };
  }

  return list;
}

/**
 * Lists the Placements that belong to one Applicant.
 *
 * Sends the filter as a field map (`{ applicant }`), the shape every backend
 * reads, and then keeps only rows whose `applicant` matches. The second step
 * matters: a backend that ignores or misreads the filter returns every
 * Placement, and showing another applicant's case on this page would let its
 * buttons act on the wrong case.
 */
export async function listPlacementsForApplicantV2(
  applicantId: string
): Promise<V2PlacementRecord[]> {
  const id = String(applicantId || "").trim();
  if (!id) return [];
  const rows = await listPlacementsV2({ applicant: id });
  const want = id.toLowerCase();
  return rows.filter(
    (p) => String(p?.applicant || "").trim().toLowerCase() === want
  );
}

/**
 * Uploads a contract file and sets contract fields on Placement.
 */
export async function uploadPlacementContractV2(
  placementName: string,
  fileIdOrUrl: string,
  contractNumber?: string,
  contractSignedDate?: string
): Promise<{ message?: string; [key: string]: any }> {
  const cleanId = cleanFileId(fileIdOrUrl);
  const result = await requestV2(
    "/api/method/agency_tracking.api.placement.write?op=upload_contract",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...buildFileRefArgs(cleanId),
      },
    }
  );
  // upload_contract stores the file only; the number and date are saved as parsed fields.
  if (contractNumber || contractSignedDate) {
    await updatePlacementParsedFieldsV2(placementName, {
      ...(contractNumber ? { contract_number: contractNumber } : {}),
      ...(contractSignedDate ? { contract_signed_date: contractSignedDate } : {}),
    });
  }
  return result;
}

/**
 * Uploads a visa file and sets visa fields on Placement (Kuwait only).
 */
export async function uploadPlacementVisaV2(
  placementName: string,
  fileIdOrUrl: string,
  visaNumber?: string,
  visaIssueDate?: string,
  visaExpiryDate?: string
): Promise<{ message?: string; [key: string]: any }> {
  const cleanId = cleanFileId(fileIdOrUrl);
  if (!cleanId) {
    // If no file is provided, update the parsed visa fields directly via update_placement_parsed_fields
    return updatePlacementParsedFieldsV2(placementName, {
      ...(visaNumber ? { visa_number: visaNumber } : {}),
      ...(visaIssueDate ? { visa_issue_date: visaIssueDate } : {}),
      ...(visaExpiryDate ? { visa_expiry_date: visaExpiryDate } : {}),
    });
  }
  const result = await requestV2(
    "/api/method/agency_tracking.api.placement.write?op=upload_visa",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...buildFileRefArgs(cleanId),
      },
    }
  );
  // upload_visa stores the file only; the visa details are saved as parsed fields.
  if (visaNumber || visaIssueDate || visaExpiryDate) {
    await updatePlacementParsedFieldsV2(placementName, {
      ...(visaNumber ? { visa_number: visaNumber } : {}),
      ...(visaIssueDate ? { visa_issue_date: visaIssueDate } : {}),
      ...(visaExpiryDate ? { visa_expiry_date: visaExpiryDate } : {}),
    });
  }
  return result;
}

export const uploadContractV2 = uploadPlacementContractV2;
export const uploadVisaV2 = uploadPlacementVisaV2;

/**
 * Records the Stage 1 medical check result (Selected -> Processing gate).
 */
export async function recordSelectedMedicalResultV2(
  placementName: string,
  status: "FIT" | "UNFIT",
  examinationDate?: string,
  expiryDate?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=record_selected_medical_result",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        status,
        ...(examinationDate ? { examination_date: examinationDate } : {}),
        ...(expiryDate ? { expiry_date: expiryDate } : {}),
      },
    }
  );
}

/**
 * Records the pre-departure (Medical 2) result (~72h before flight).
 * Gates Ticketed -> Departed. UNFIT automatically cancels Applicant + Placement.
 */
export async function recordPredepartureMedicalResultV2(
  placementName: string,
  status: "FIT" | "UNFIT",
  examinationDate?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=record_predeparture_medical_result",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        status,
        ...(examinationDate ? { examination_date: examinationDate } : {}),
      },
    }
  );
}

export interface V2NextAction {
  action: string;
  endpoint: string;
  op: string;
  to_status?: string;
  blocked?: boolean;
  reason?: string | null;
  can_override?: boolean;
}

/**
 * Reads next actions allowed for current user on any target record.
 * Authoritative Backend Endpoint: GET agency_tracking.api.actions.read?op=next_actions&doctype=<doctype>&name=<name>
 * Works for Applicant, Placement, Clearance Step, Applicant Transaction, Complaint, Commission Batch Request, etc.
 */
export async function getNextActionsV2(
  doctype: string,
  name: string
): Promise<{ doctype: string; name: string; status: string; next_actions: V2NextAction[] }> {
  const result = await requestV2<any>(
    `/api/method/agency_tracking.api.actions.read?op=next_actions&doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`,
    { method: "GET" }
  );
  return result?.message || result || { doctype, name, status: "", next_actions: [] };
}

/**
 * Moves a Placement forward via the sanctioned server state transition.
 */
export async function advancePlacementV2(
  placementName: string,
  newStatus: V2PlacementStatus,
  overrideReason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=advance_placement",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        new_status: newStatus,
        ...(overrideReason ? { override_reason: overrideReason } : {}),
      },
    }
  );
}

/**
 * Records ticket details and flight date.
 * Ticket cost is strictly in ETB (backend rejects any other currency).
 * Re-calling with new ticket cost edits the same ledger row.
 * Returns optional warning if row was voided/rejected by Finance.
 */
export async function recordTicketDetailsV2(
  placementName: string,
  ticketNumber: string,
  flightDate: string,
  ticketCost?: number,
  flightTime?: string
): Promise<{ message?: string; warning?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=record_ticket_details",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ticket_number: ticketNumber,
        flight_date: flightDate,
        currency: "ETB",
        ...(ticketCost !== undefined && Number(ticketCost) > 0 ? { ticket_cost: Number(ticketCost) } : {}),
        ...(flightTime !== undefined ? { flight_time: flightTime } : {}),
      },
    }
  );
}

/**
 * Records a ticket reschedule.
 * Airport reschedule costs nothing (no cost sent).
 * Internal reschedule requires reschedule_cost (ETB), optional new ticket_number.
 * Pass transaction=<reschedule_transaction> to correct a previously logged internal reschedule.
 */
export async function recordRescheduleV2(
  placementName: string,
  rescheduleDate: string,
  rescheduleCause: "Internal" | "Airport",
  rescheduleCost?: number,
  ticketNumber?: string,
  transaction?: string,
  flightTime?: string
): Promise<{ message?: string; reschedule_transaction?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=record_reschedule",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        reschedule_date: rescheduleDate,
        reschedule_cause: rescheduleCause,
        currency: "ETB",
        ...(rescheduleCause === "Internal" && rescheduleCost !== undefined ? { reschedule_cost: rescheduleCost } : {}),
        ...(ticketNumber ? { ticket_number: ticketNumber } : {}),
        ...(transaction ? { transaction } : {}),
        ...(flightTime !== undefined ? { flight_time: flightTime } : {}),
      },
    }
  );
}

/**
 * Updates LMIS employer and contract fields on a Placement.
 * Authoritative Backend Endpoint: placement_api.update_placement_for_lmis (New 2026-10-11)
 * Roles: Saudi LMIS, Kuwait LMIS, Manager, Admin
 */
export async function updatePlacementForLmisV2(
  placementName: string,
  fields: {
    employer_city?: string;
    employer_house_number?: string;
    employer_phone?: string;
    employer_alt_phone?: string;
    contract_start_date?: string;
    contract_end_date?: string;
  }
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=update_placement_for_lmis",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...fields,
      },
    }
  );
}

/**
 * Records flight outcome: "Local return" (at Ticketed) or "International return" (at Departed).
 * Authoritative Backend Endpoint: placement_api.record_flight_outcome (New 2026-10-12)
 * Roles: Ticketer, Manager, Admin
 */
export async function recordFlightOutcomeV2(
  placementName: string,
  outcome: "Local return" | "International return" | string,
  outcomeDate?: string,
  reason?: string
): Promise<{ message?: string; replacement_owed?: number; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=record_flight_outcome",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        outcome,
        ...(outcomeDate ? { outcome_date: outcomeDate } : {}),
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Undoes a previously recorded flight outcome.
 * Authoritative Backend Endpoint: placement_api.undo_flight_outcome (New 2026-10-12)
 */
export async function undoFlightOutcomeV2(
  placementName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=undo_flight_outcome",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Clears a pre-departure medical result.
 * Authoritative Backend Endpoint: placement_api.clear_predeparture_medical_result (New 2026-10-12)
 */
export async function clearPredepartureMedicalResultV2(
  placementName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=clear_predeparture_medical_result",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Clears a selected-stage medical result while placement is Selected.
 * Authoritative Backend Endpoint: placement_api.clear_selected_medical_result (New 2026-10-12)
 */
export async function clearSelectedMedicalResultV2(
  placementName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=clear_selected_medical_result",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Undoes a flight reschedule.
 * Authoritative Backend Endpoint: placement_api.undo_reschedule (New 2026-10-12)
 */
export async function undoRescheduleV2(
  placementName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=undo_reschedule",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Waives replacement owed for a returned worker (Manager / Admin).
 * Authoritative Backend Endpoint: placement_api.waive_replacement (New 2026-10-12)
 */
export async function waiveReplacementV2(
  placementName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=waive_replacement",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Undoes waiver of replacement.
 * Authoritative Backend Endpoint: placement_api.undo_waive_replacement (New 2026-10-12)
 */
export async function undoWaiveReplacementV2(
  placementName: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=undo_waive_replacement",
    {
      method: "POST",
      body: {
        placement_name: placementName,
      },
    }
  );
}

/**
 * Fetches the full Placement document.
 * Authoritative Backend Endpoint: placement_api.get_placement
 */
export async function getPlacementV2(
  placementName?: string
): Promise<V2PlacementRecord> {
  const result = await requestV2<V2PlacementRecord | { message: V2PlacementRecord }>(
    "/api/method/agency_tracking.api.placement.read?op=get_placement",
    {
      method: "POST",
      body: placementName ? { placement_name: placementName } : {},
    }
  );

  if (result && "message" in result && result.message) {
    return result.message as V2PlacementRecord;
  }
  return result as V2PlacementRecord;
}

/**
 * Updates parsed contract and visa fields on a Placement.
 * Authoritative Backend Endpoint: placement_api.update_placement_parsed_fields
 * Roles: Contract Parser, Manager, Admin, System Manager
 */
export async function updatePlacementParsedFieldsV2(
  placementName: string,
  fields: {
    visa_number?: string;
    visa_type?: string;
    visa_issue_date?: string;
    visa_expiry_date?: string;
    visa_reference_number?: string;
    contract_number?: string;
    contract_signed_date?: string;
    contract_salary_amount?: string | number;
    contract_salary_currency?: string;
    employer_name?: string;
    employer_national_id?: string;
    employer_address?: string;
    saudi_agency_name?: string;
    saudi_agency_license?: string;
    kuwait_agency_name?: string;
    kuwait_agency_license?: string;
    employment_site?: string;
    contract_duration?: string;
    [key: string]: any;
  }
): Promise<V2PlacementRecord> {
  const ALLOWED_PARSED_PROPS = new Set([
    "contract_duration",
    "contract_end_date",
    "contract_number",
    "contract_salary_amount",
    "contract_salary_currency",
    "contract_signed_date",
    "contract_start_date",
    "employer_address",
    "employer_alt_phone",
    "employer_city",
    "employer_house_number",
    "employer_name",
    "employer_national_id",
    "employer_phone",
    "employment_site",
    "kuwait_agency_license",
    "kuwait_agency_name",
    "saudi_agency_license",
    "saudi_agency_name",
    "sponsor_civil_id",
    "sponsor_name",
    "visa_expiry_date",
    "visa_issue_date",
    "visa_number",
    "visa_reference_number",
    "visa_type",
  ]);

  const ALIAS_MAP: Record<string, string> = {
    salary_amount: "contract_salary_amount",
    salary: "contract_salary_amount",
    salary_currency: "contract_salary_currency",
    currency: "contract_salary_currency",
    contract_date: "contract_signed_date",
    signed_date: "contract_signed_date",
    sponsor_id: "employer_national_id",
    employer_id: "employer_national_id",
    civil_id: "sponsor_civil_id",
    work_site: "employment_site",
    duration: "contract_duration",
    contract_period: "contract_duration",
  };

  const cleanFields: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null && v !== "") {
      const canonicalKey = ALIAS_MAP[k] || k;
      if (ALLOWED_PARSED_PROPS.has(canonicalKey)) {
        cleanFields[canonicalKey] = typeof v === "string" ? v.trim() : v;
      }
    }
  }

  // Prevent sending an empty JSON payload that causes backend 417 "No editable field supplied"
  const hasSuppliedField = Object.keys(cleanFields).length > 0;
  if (!hasSuppliedField) {
    return { name: placementName } as V2PlacementRecord;
  }

  const result = await requestV2<V2PlacementRecord | { message: V2PlacementRecord }>(
    "/api/method/agency_tracking.api.placement.write?op=update_placement_parsed_fields",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        ...cleanFields,
      },
    }
  );

  if (result && "message" in result && result.message) {
    return result.message as V2PlacementRecord;
  }
  return result as V2PlacementRecord;
}

/**
 * Lists Placements scoped to the current foreign agency portal user.
 * Accepts optional contractorName for internal staff viewing a specific agency's placements.
 * Authoritative Backend Endpoint: portal_api.list_my_placements
/**
 * Sets remarks on Ticket & Departure screen (B5: separate Ticket & Departure screen remark).
 * Authoritative Backend Endpoint: placement_api.set_ticketing_remarks
 * Roles: Ticketer, Manager, Admin
 */
export async function setTicketingRemarksV2(
  placementName: string,
  remarks: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.placement.write?op=set_ticketing_remarks",
    {
      method: "POST",
      body: {
        placement_name: placementName,
        remarks,
      },
    }
  );
}

export interface V2SelectCandidateResponse {
  placement_name?: string;
  status?: string;
  message?: string;
  [key: string]: any;
}

/**
 * Directly selects a candidate for an agency by internal staff.
 * `select_candidate` always creates the placement in status "Selected" (no "Requested" step).
 * Endpoint: POST /api/method/agency_tracking.api.portal.write?op=select_candidate
 */
export async function selectCandidateDirectlyV2(
  applicantName: string,
  contractorName: string,
  replacementFor?: string
): Promise<V2SelectCandidateResponse> {
  if (!contractorName || !contractorName.trim()) {
    throw new Error("Contractor/Agency name is required for candidate selection.");
  }
  const body: Record<string, any> = {
    applicant_name: applicantName,
    contractor_name: contractorName.trim(),
  };
  if (replacementFor && typeof replacementFor === "string" && replacementFor.trim()) {
    const trimmed = replacementFor.trim();
    body.replacement_for = trimmed;
    body.free_replacement_for_complaint = trimmed;
  }
  return requestV2<V2SelectCandidateResponse>(
    "/api/method/agency_tracking.api.portal.write?op=select_candidate",
    {
      method: "POST",
      body,
    }
  );
}

export interface SelectionQueryClientLike {
  setQueryData?: <T = unknown>(
    queryKey: unknown[],
    updater: (oldData: T | undefined) => T | undefined
  ) => unknown;
  invalidateQueries: (filters: {
    queryKey: unknown[];
    refetchType?: "active" | "inactive" | "all" | "none";
  }) => Promise<void> | void;
}

export interface SelectionCacheSyncOptions {
  applicantName?: string;
  placementResponse?: unknown;
  contractorName?: string;
  destinationCountry?: string;
}

type SelectionRecord = Record<string, unknown>;

function unwrapPlacementResponse(response: unknown): SelectionRecord | null {
  if (!response || typeof response !== "object") return null;
  const obj = response as SelectionRecord;
  if (obj.placement && typeof obj.placement === "object") {
    return obj.placement as SelectionRecord;
  }
  if (obj.message && typeof obj.message === "object") {
    return obj.message as SelectionRecord;
  }
  return obj;
}

/**
 * Synchronizes React Query caches across Applicant Directory and Placement views
 * immediately after selecting a candidate or undoing a selection.
 */
export async function syncSelectionQueryCaches(
  queryClient: SelectionQueryClientLike,
  options: SelectionCacheSyncOptions = {}
): Promise<void> {
  const rawResponse = unwrapPlacementResponse(options.placementResponse);

  const placementName = String(
    rawResponse?.name || rawResponse?.placement_name || ""
  ).trim();
  const applicantName = String(
    rawResponse?.applicant || options.applicantName || ""
  ).trim();
  const resolvedStatus = String(rawResponse?.status || "").trim();

  if (queryClient.setQueryData && applicantName && placementName && resolvedStatus) {
    const resolvedContractor = String(
      rawResponse?.contractor ||
        rawResponse?.contractor_name ||
        options.contractorName ||
        ""
    );
    const resolvedContractorName = String(
      rawResponse?.contractor_name ||
        rawResponse?.contractor ||
        options.contractorName ||
        ""
    );
    const optimisticPlacement: SelectionRecord = {
      ...rawResponse,
      name: placementName,
      applicant: applicantName,
      contractor: resolvedContractor,
      contractor_name: resolvedContractorName,
      destination_country:
        rawResponse?.destination_country || options.destinationCountry || "",
      status: resolvedStatus,
      modified: rawResponse?.modified || new Date().toISOString(),
    };

    queryClient.setQueryData<SelectionRecord[]>(["applicants-placement-join"], (old) => {
      if (!Array.isArray(old)) return old;
      const lowerPlc = placementName.toLowerCase();
      const filtered = old.filter(
        (p) => String(p?.name || "").toLowerCase().trim() !== lowerPlc
      );
      return [optimisticPlacement, ...filtered];
    });

    queryClient.setQueryData<SelectionRecord[]>(["applicants"], (old) => {
      if (!Array.isArray(old)) return old;
      const lowerApp = applicantName.toLowerCase();
      return old.map((row) => {
        if (String(row?.name || "").toLowerCase().trim() !== lowerApp) return row;
        return {
          ...row,
          active_placement: placementName,
          contractor_name:
            optimisticPlacement.contractor_name || row.contractor_name,
          modified: optimisticPlacement.modified,
        };
      });
    });
  }

  const keysToInvalidate: unknown[][] = [
    ["applicant"],
    ["applicants"],
    ["applicants-placement-join"],
    ["placement"],
    ["placements"],
    ["applicant-placements"],
    ["dashboard-clearance-steps"],
    ["operational_workspace_v2"],
    ["v2_applicant_doc_center"],
    ["v2_placements_for_doc_center"],
    ["undoable_step"],
  ];

  await Promise.all(
    keysToInvalidate.map((queryKey) =>
      Promise.resolve(
        queryClient.invalidateQueries({ queryKey, refetchType: "active" })
      )
    )
  );
}

/**
 * Puts an unavailable candidate back into the available pool.
 * Authoritative Backend Endpoint: placement_api.make_applicant_available
 * Roles: Registrar, Manager, Admin
 */
export async function makeApplicantAvailableV2(
  applicantName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.applicant.write?op=make_applicant_available",
    {
      method: "POST",
      body: {
        applicant_name: applicantName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

export interface PlacementDocumentReadiness {
  isKuwait: boolean;
  hasContract: boolean;
  hasKuwaitVisa: boolean;
  hasRequiredDocument: boolean;
}

type UnknownRecord = Record<string, unknown>;

function firstTruthyString(...values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === "string" && val.trim()) return val;
    if (typeof val === "number") return String(val);
  }
  return null;
}

/**
 * Determines whether a placement has the contract or (for Kuwait) eVisa
 * document/details required to proceed cleanly from Selected -> Processing.
 */
export function resolvePlacementDocumentReadiness(
  applicant?: UnknownRecord | null,
  plcRecord?: UnknownRecord | null
): PlacementDocumentReadiness {
  const effectiveContractFile = firstTruthyString(
    applicant?.contract_file_url,
    applicant?.contract_doc_url,
    applicant?.contract_file,
    plcRecord?.contract_file,
    plcRecord?.contract_file_url
  );
  const effectiveContractDate = firstTruthyString(
    applicant?.contract_signed_date,
    applicant?.contract_date,
    plcRecord?.contract_signed_date
  );
  const effectiveContractNo = firstTruthyString(
    applicant?.contract_number,
    applicant?.contract_no,
    plcRecord?.contract_number,
    plcRecord?.contract_no
  );

  const isKuwait = String(
    applicant?.destination_country ||
      applicant?.country ||
      plcRecord?.destination_country ||
      ""
  )
    .toLowerCase()
    .includes("kuwait");

  const hasContract = Boolean(
    effectiveContractNo ||
      effectiveContractFile ||
      (isKuwait &&
        (effectiveContractDate ||
          applicant?.employment_site ||
          plcRecord?.employment_site))
  );

  const hasKuwaitVisa = Boolean(
    isKuwait &&
      (plcRecord?.visa_file ||
        plcRecord?.visa_file_url ||
        applicant?.visa_file ||
        applicant?.visa_file_url ||
        plcRecord?.visa_number ||
        plcRecord?.visa_no ||
        plcRecord?.visa_reference_number ||
        plcRecord?.visa_issue_date ||
        plcRecord?.visa_expiry_date)
  );

  return {
    isKuwait,
    hasContract,
    hasKuwaitVisa,
    hasRequiredDocument: Boolean(hasContract || hasKuwaitVisa),
  };
}

export interface AdvanceToProcessingOptions {
  placementName: string;
  applicant?: UnknownRecord | null;
  placement?: UnknownRecord | null;
}

function isSelectedMedicalPendingGateError(err: unknown): boolean {
  const errObj = (err && typeof err === "object" ? err : null) as UnknownRecord | null;
  const msg = String(errObj?.message || err || "").toLowerCase();
  const statusCode = errObj?.statusCode;
  if (statusCode !== undefined && statusCode !== 417 && statusCode !== 400) {
    return false;
  }
  return (
    msg.includes("medical") &&
    (msg.includes("selected") || msg.includes("pending") || msg.includes("fit"))
  );
}

/**
 * Advances a Selected placement to Processing.
 * First attempts the direct backend advance_placement RPC; if the backend
 * requires an explicit Selected-stage medical result while the candidate
 * already holds an unexpired Registration FIT medical, records that FIT
 * result via record_selected_medical_result and retries advancing cleanly.
 */
export async function advancePlacementToProcessingWithMedicalSyncV2({
  placementName,
  applicant,
  placement,
}: AdvanceToProcessingOptions): Promise<Record<string, unknown>> {
  try {
    return await advancePlacementV2(placementName, "Processing");
  } catch (err) {
    const eligibility = resolveSelectedMedicalEligibility(applicant, placement);
    const canSyncRegistrationFit =
      eligibility.isEligible &&
      eligibility.coveredByRegistrationMedical &&
      placement?.medical_selected_status !== "FIT" &&
      isSelectedMedicalPendingGateError(err);

    if (!canSyncRegistrationFit) {
      throw err;
    }

    const examDate =
      firstTruthyString(
        placement?.medical_selected_examination_date,
        eligibility.examDate,
        applicant?.medical_issue_date,
        applicant?.exam_date
      ) || formatLocalIsoDate();
    const expiryDate =
      firstTruthyString(
        placement?.medical_selected_expiry_date,
        eligibility.expiryDate,
        applicant?.medical_expiry_date
      ) || undefined;

    await recordSelectedMedicalResultV2(placementName, "FIT", examDate, expiryDate);
    return await advancePlacementV2(placementName, "Processing");
  }
}

export interface AdvanceToDepartedOptions {
  placementName: string;
  currentStatus?: string | null;
  ticketNumber?: string | null;
  flightDate?: string | null;
  flightTime?: string | null;
  ticketCost?: number;
  medical2Status?: string | null;
  gender?: string | null;
  ensureMedical2Fit?: boolean;
  allowFallbackTicketNumber?: boolean;
}

/**
 * Transitions a Placement to Departed along the authoritative state machine:
 * Stamped -> (record_ticket_details if needed) -> Ticketed -> (Medical 2 FIT if needed) -> Departed.
 * Reads live Placement state from getPlacementV2 first so stale UI state never
 * skips Stamped -> Ticketed and throws "Cannot move Placement from 'Stamped' to 'Departed'".
 */
export async function advancePlacementToDepartedV2({
  placementName,
  currentStatus,
  ticketNumber,
  flightDate,
  flightTime,
  ticketCost,
  medical2Status,
  gender,
  ensureMedical2Fit = false,
  allowFallbackTicketNumber = false,
}: AdvanceToDepartedOptions): Promise<Record<string, unknown>> {
  let livePlacement: V2PlacementRecord | null = null;
  try {
    livePlacement = await getPlacementV2(placementName);
  } catch {
    livePlacement = null;
  }

  let status = String(livePlacement?.status || currentStatus || "").trim();
  if (status === "Departed") {
    return (livePlacement as Record<string, unknown>) || { name: placementName, status: "Departed" };
  }
  if (status === "Cancelled") {
    throw new Error(`Placement ${placementName} is Cancelled and cannot be moved to Departed.`);
  }

  const sanitizeDisplayPlaceholder = (val?: string | null) => {
    const trimmed = String(val || "").trim();
    const upper = trimmed.toUpperCase();
    return upper === "—" || upper === "-" || upper === "TKT-PENDING" || upper === "PENDING" ? "" : trimmed;
  };

  const providedTicket = sanitizeDisplayPlaceholder(ticketNumber);
  const serverTicket = sanitizeDisplayPlaceholder(livePlacement?.ticket_number);
  const providedFlightDate = sanitizeDisplayPlaceholder(flightDate);
  const serverFlightDate = sanitizeDisplayPlaceholder(
    String(livePlacement?.flight_date || "").split(" ")[0]
  );
  const providedFlightTime = sanitizeDisplayPlaceholder(flightTime);
  const serverFlightTime = sanitizeDisplayPlaceholder((livePlacement as any)?.flight_time);

  if (status.toLowerCase() === "stamped") {
    const effectiveTicket = providedTicket || serverTicket;
    if (!effectiveTicket) {
      throw new Error(
        `Cannot advance to Ticketed: a valid ticket number is required before moving Placement ${placementName} from Stamped to Ticketed and Departed.`
      );
    }
    const effectiveFlightDate = providedFlightDate || serverFlightDate || formatLocalIsoDate();
    const needsTicketWrite =
      !serverTicket ||
      (providedTicket && providedTicket !== serverTicket) ||
      (providedFlightDate && providedFlightDate !== serverFlightDate) ||
      (typeof ticketCost === "number" && ticketCost > 0) ||
      Boolean(providedFlightTime && providedFlightTime !== serverFlightTime);

    if (needsTicketWrite) {
      await recordTicketDetailsV2(
        placementName,
        effectiveTicket,
        effectiveFlightDate,
        ticketCost,
        providedFlightTime || undefined
      );
    }

    const ticketedPlc = await advancePlacementV2(placementName, "Ticketed");
    status = String(ticketedPlc?.status || "Ticketed").trim();
  }

  const effectiveTicketAfterTicketing = providedTicket || serverTicket || sanitizeDisplayPlaceholder(livePlacement?.ticket_number);
  if (!effectiveTicketAfterTicketing) {
    throw new Error("Cannot confirm departure: a valid ticket number is required.");
  }

  const effMed2 = String(livePlacement?.medical_2_status || medical2Status || "")
    .toUpperCase()
    .trim();
  if (effMed2 === "UNFIT") {
    throw new Error("Cannot confirm departure: pre-departure Medical 2 result is UNFIT.");
  }

  const effGender = String(
    gender ?? (livePlacement as any)?.applicant_gender ?? (livePlacement as any)?.gender ?? ""
  )
    .trim()
    .toLowerCase();
  const isMaleExempt = effGender === "male";

  if (!isMaleExempt && effMed2 !== "FIT") {
    throw new Error("Cannot confirm departure: pre-departure Medical 2 must be FIT.");
  }

  const effectiveFlightDate =
    providedFlightDate ||
    serverFlightDate ||
    sanitizeDisplayPlaceholder(String(livePlacement?.flight_date || "").split(" ")[0]);
  const parsedFlightDay = parseLocalCalendarDay(effectiveFlightDate);
  if (!parsedFlightDay) {
    throw new Error("Cannot confirm departure: flight date must be recorded first.");
  }
  const daysUntilFlight = getCalendarDaysRemaining(effectiveFlightDate);
  if (daysUntilFlight !== null && daysUntilFlight > 0) {
    throw new Error(
      `Cannot confirm departure before flight date (${formatLocalIsoDate(parsedFlightDay)}).`
    );
  }

  if (status.toLowerCase() === "stamped") {
    throw new Error(`Placement ${placementName} must reach Ticketed before moving to Departed.`);
  }

  return await advancePlacementV2(placementName, "Departed");
}

export interface V2DepartureWatchRow {
  placement: string;
  placement_status: string;
  contractor?: string | null;
  destination_country?: string | null;
  flight_date: string;
  flight_time?: string | null;
  ticket_number?: string | null;
  is_rescheduled?: number | boolean | null;
  reschedule_date?: string | null;
  reschedule_cause?: string | null;
  applicant: string;
  full_name?: string | null;
  passport_number?: string | null;
  days_to_flight: number;
}

export interface V2DepartureWatchResponse {
  view: "soon" | "missed" | string;
  from?: string;
  to?: string;
  summary: {
    soon: number;
    missed: number;
  };
  start: number;
  length: number;
  rows: V2DepartureWatchRow[];
}

/**
 * Fetches server-computed Departure card counts and rows (`view: "soon" | "missed"`).
 * Endpoint: POST /api/method/agency_tracking.api.placement.read?op=list_departures
 */
export async function listDeparturesV2(params: {
  view?: "soon" | "missed";
  search?: string;
  start?: number;
  length?: number;
} = {}): Promise<V2DepartureWatchResponse> {
  const safeLength = Math.min(500, Math.max(1, Number(params.length ?? 100)));
  const res = await requestV2<{ message?: Partial<V2DepartureWatchResponse> } & Partial<V2DepartureWatchResponse>>(
    "/api/method/agency_tracking.api.placement.read?op=list_departures",
    {
      method: "POST",
      legacy: true,
      body: {
        view: params.view || "soon",
        search: (params.search || "").trim(),
        start: Math.max(0, Number(params.start ?? 0)),
        length: safeLength,
      },
    }
  );
  const data = (res?.message && typeof res.message === "object" ? res.message : res) as Partial<V2DepartureWatchResponse>;
  return {
    view: String(data?.view || params.view || "soon"),
    from: data?.from,
    to: data?.to,
    summary: {
      soon: Number(data?.summary?.soon ?? 0),
      missed: Number(data?.summary?.missed ?? 0),
    },
    start: Number(data?.start ?? 0),
    length: Number(data?.length ?? safeLength),
    rows: Array.isArray(data?.rows) ? data.rows : [],
  };
}



