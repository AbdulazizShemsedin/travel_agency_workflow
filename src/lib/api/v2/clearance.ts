/**
 * V2 Clearance Lifecycle API
 * 
 * Authoritative Backend Endpoints:
 * - POST /api/method/agency_tracking.api.clearance.read?op=list_my_clearance_steps
 * - POST /api/method/agency_tracking.api.clearance.write?op=start_clearance_step
 * - POST /api/method/agency_tracking.api.clearance.write?op=complete_clearance_step
 * - POST /api/method/agency_tracking.api.clearance.write?op=reassign_clearance_step
 * - POST /api/method/agency_tracking.api.clearance.write?op=submit_embassy_step
 * - POST /api/method/agency_tracking.api.clearance.write?op=stamp_embassy_step
 * - POST /api/method/agency_tracking.api.clearance.write?op=reject_embassy_step
 * - POST /api/method/agency_tracking.api.placement.read?op=get_placement_officers
 */

import { requestV2, ApiV2Error } from "./client";
import { cleanFileId } from "./documents";
import { V2UserTodoItem } from "@/types/workspace";

export interface V2ClearanceStepItem {
  name: string;
  title?: string;
  step_type: string;
  sequence_order: number;
  is_mandatory: number | boolean;
  status: "Pending" | "In Progress" | "Issued" | "Complete" | "Submitted" | "Stamped" | "Rejected" | "Cancelled" | string;
  placement: string;
  assigned_officer?: string;
  date_started?: string | null;
  date_completed?: string | null;
  completed_by?: string | null;
  reference_no?: string | null;
  amount?: number | null;
  payment_status?: string | null;
  wakala_amount?: number | null;
  wakala_status?: string | null;
  wakala_reference_no?: string | null;
  police_ashara_reference_no?: string | null;
  police_ashara_status?: string | null;
  police_ashara_payment_status?: string | null;
  police_ashara_amount?: number | null;
  police_ashara_appointment_date?: string | null;
  police_ashara_remark?: string | null;
  payments?: any[];
  injaz_application_id?: string | null;
  appointment_date?: string | null;
  injaz_outcome?: string | null;
  rejection_remark?: string;
  lmis_status?: string | null;
  lmis_rejection_reasons?: string | string[] | null;
  step_name?: string;
  applicant?: string;
  applicant_name?: string;
  full_name?: string;
  passport_number?: string;
  destination_country?: string;
  placement_name?: string;
  contractor?: string;
  contractor_name?: string;
  creation?: string;
  modified?: string;
  notes?: string;
  [key: string]: any;
}

export type V2ClearanceStep = V2ClearanceStepItem;

/**
 * Normalizes single Clearance Step payloads whether the backend returns the
 * document directly or wraps it in `{ message }`, `{ step }`, `{ clearance_step }`,
 * `{ doc }`, or `{ data }`.
 */
export function unwrapClearanceStepPayload(res: unknown): V2ClearanceStepItem | null {
  if (!res || typeof res !== "object") return null;
  const r = res as Record<string, any>;
  const candidates = [r.message, r.step, r.clearance_step, r.doc, r.data, r];
  for (const candidate of candidates) {
    if (
      candidate &&
      typeof candidate === "object" &&
      !Array.isArray(candidate) &&
      ("name" in candidate || "step_type" in candidate || "police_ashara_status" in candidate || "status" in candidate)
    ) {
      return candidate as V2ClearanceStepItem;
    }
  }
  return (r.message && typeof r.message === "object" ? r.message : r) as V2ClearanceStepItem;
}

/**
 * Fetches the current user's role-scoped clearance step queue.
 */
export async function listMyClearanceStepsV2(
  placement?: string,
  limitPageLength?: number
): Promise<V2ClearanceStepItem[]> {
  try {
    const body: Record<string, any> = {};
    if (placement) body.placement = placement;
    if (limitPageLength !== undefined) body.limit_page_length = limitPageLength;

    let result: V2ClearanceStepItem[] | { steps?: V2ClearanceStepItem[]; items?: V2ClearanceStepItem[] };
    try {
      result = await requestV2<
        V2ClearanceStepItem[] | { steps?: V2ClearanceStepItem[]; items?: V2ClearanceStepItem[] }
      >(
        "/api/method/agency_tracking.api.clearance.read?op=list_my_clearance_steps",
        { method: "POST", body: Object.keys(body).length > 0 ? body : undefined }
      );
    } catch (err: any) {
      if (limitPageLength !== undefined && (err?.statusCode === 400 || err?.statusCode === 422)) {
        result = await requestV2<
          V2ClearanceStepItem[] | { steps?: V2ClearanceStepItem[]; items?: V2ClearanceStepItem[] }
        >(
          "/api/method/agency_tracking.api.clearance.read?op=list_my_clearance_steps",
          { method: "POST", body: placement ? { placement } : undefined }
        );
      } else {
        throw err;
      }
    }

    if (Array.isArray(result)) {
      return result;
    }
    if (result && Array.isArray((result as any).items)) {
      return (result as any).items;
    }
    if (result && Array.isArray((result as any).steps)) {
      return (result as any).steps;
    }
    return [];
  } catch (err: any) {
    if (
      err?.status === 403 ||
      err?.statusCode === 403 ||
      String(err?.message || "").includes("PermissionError") ||
      String(err?.message || "").includes("No permission")
    ) {
      return [];
    }
    throw err;
  }
}

/**
 * Marks a Clearance Step In Progress.
 */
export async function startClearanceStepV2(
  clearanceStepName: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=start_clearance_step",
    {
      method: "POST",
      body: { clearance_step_name: clearanceStepName },
    }
  );
}

/**
 * Marks a non-Embassy Clearance Step Complete (Issued for LMIS; Complete for others).
 * Also supports data corrections (reference_no, amount, date_completed) on already-completed steps.
 */
export async function completeClearanceStepV2(
  clearanceStepName: string,
  referenceNo?: string,
  amount?: number,
  dateCompleted?: string
): Promise<{ message?: string | V2ClearanceStepItem; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=complete_clearance_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(referenceNo ? { reference_no: referenceNo } : {}),
        ...(amount !== undefined ? { amount } : {}),
        ...(dateCompleted ? { date_completed: dateCompleted } : {}),
      },
    }
  );
}

/**
 * Reverses a clearance step's terminal outcome (Issued/Complete/Stamped/Rejected).
 * Authoritative Backend Endpoint: clearance_api.reopen_clearance_step (New 2026-09-12)
 * Permitted roles: Manager / Admin / System Manager only.
 */
export async function reopenClearanceStepV2(
  clearanceStepName: string,
  reason: string,
  targetStatus: "Pending" | "In Progress" | "Submitted" = "In Progress"
): Promise<{ message: V2ClearanceStepItem; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=reopen_clearance_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        reason: reason.trim(),
        target_status: targetStatus,
      },
    }
  );
}

/**
 * Reassigns a Clearance Step to a different officer.
 */
export async function reassignClearanceStepV2(
  clearanceStepName: string,
  newOfficerEmail: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=reassign_clearance_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        new_officer: newOfficerEmail,
      },
    }
  );
}

/**
 * Submits an Embassy step's documents (Monday schedule).
 * Backend Note (2026-09-11): Blocks on unpaid Wakala on the Saudi corridor.
 * Managers/Admins can supply overrideReason if authorized.
 */
export async function submitEmbassyStepV2(
  clearanceStepName: string,
  overrideReason?: string,
  dateSubmitted?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=submit_embassy_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(overrideReason ? { override_reason: overrideReason } : {}),
        ...(dateSubmitted ? { date_submitted: dateSubmitted } : {}),
      },
    }
  );
}

/**
 * Records the Wakala fee payment on a Saudi-corridor Embassy step only (step_type == "Embassy").
 * Authoritative Backend Endpoint: clearance_api.record_wakala_payment (Updated 2026-09-11)
 * Permitted roles: Manager/Admin/System Manager, assigned officer, or Saudi Embassy role holder.
 * Note: reference_no param writes to dedicated wakala_reference_no field on backend.
 */
export async function recordWakalaPaymentV2(
  clearanceStepName: string,
  wakalaStatus: "Pending" | "Paid" = "Paid",
  wakalaAmount?: number,
  paidDate?: string,
  referenceNo?: string
): Promise<{ message?: V2ClearanceStepItem; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=record_wakala_payment",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        wakala_status: wakalaStatus,
        ...(typeof wakalaAmount === "number" ? { wakala_amount: wakalaAmount } : {}),
        ...(paidDate ? { paid_date: paidDate } : {}),
        ...(referenceNo ? { reference_no: referenceNo } : {}),
      },
    }
  );
}

/**
 * Marks an Embassy step Stamped (Thursday success outcome).
 * Backend Note (2026-09-16): Blocks on unpaid Wakala on the Saudi corridor with 417.
 * Managers/Admins can supply overrideReason if authorized.
 */
export async function stampEmbassyStepV2(
  clearanceStepName: string,
  referenceNo?: string,
  overrideReason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=stamp_embassy_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(referenceNo ? { reference_no: referenceNo } : {}),
        ...(overrideReason ? { override_reason: overrideReason } : {}),
      },
    }
  );
}

/**
 * Marks an Embassy step Rejected (Thursday failure outcome).
 */
export async function rejectEmbassyStepV2(
  clearanceStepName: string,
  rejectionRemark: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=reject_embassy_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        rejection_remark: rejectionRemark,
      },
    }
  );
}

/**
 * Rejects an Embassy Clearance Step.
 * Per backend state machine rules, only Embassy steps can be rejected (via reject_embassy_step).
 */
export async function rejectClearanceStepV2(
  clearanceStepName: string,
  rejectionRemark: string,
  stepType?: string
): Promise<{ message?: string; [key: string]: any }> {
  if (stepType && stepType !== "Embassy" && stepType !== "Kuwait Embassy") {
    throw new Error("Only Embassy clearance steps can be rejected.");
  }
  return rejectEmbassyStepV2(clearanceStepName, rejectionRemark);
}


export interface V2PlacementOfficerItem {
  step_type: string;
  user: string;
  full_name?: string;
  [key: string]: any;
}

/**
 * Gets open ToDo assignments for each clearance step on a Placement.
 * Sourced from agency_tracking.chat_engine.get_placement_officers.
 */
export async function getPlacementOfficersV2(
  placementName: string
): Promise<V2PlacementOfficerItem[]> {
  const result = await requestV2<V2PlacementOfficerItem[] | { officers?: V2PlacementOfficerItem[] }>(
    "/api/method/agency_tracking.api.placement.read?op=get_placement_officers",
    {
      method: "POST",
      body: { placement_name: placementName },
    }
  );

  if (Array.isArray(result)) return result;
  if (result && Array.isArray((result as any).officers)) return (result as any).officers;
  return [];
}

/**
 * Assigns or reassigns a clearance step to an officer (creates the officer's ToDo).
 * Authoritative Backend Endpoint: clearance_api.assign_clearance_step
 * Roles: Manager, Admin, Clearance Officer, System Manager
 */
export async function assignClearanceStepV2(
  clearanceStepName: string,
  user: string
): Promise<{ status?: string; clearance_step?: string; assigned_to?: string; message?: string }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=assign_clearance_step",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        user,
      },
    }
  );
}

/**
 * Lists clearance steps assigned to the calling officer with placement/applicant context.
 * Authoritative Backend Endpoint: clearance_api.list_assigned_steps (alias of list_my_clearance_steps)
 */
export async function listAssignedStepsV2(placement?: string): Promise<V2ClearanceStepItem[]> {
  const result = await requestV2<V2ClearanceStepItem[] | { steps?: V2ClearanceStepItem[] }>(
    "/api/method/agency_tracking.api.clearance.read?op=list_assigned_steps",
    { method: "POST", body: placement ? { placement } : undefined }
  );

  if (Array.isArray(result)) return result;
  if (result && Array.isArray((result as any).steps)) return (result as any).steps;
  return [];
}

/**
 * Renders the official Injaz PDF document for Saudi Arabia placements.
 * Authoritative Backend Endpoint: clearance_api.render_injaz_pdf
 * Roles: Management, assigned officer, or step's mapped country role
 */
export async function renderInjazPdfV2(
  target: string | { clearance_step_name?: string; placement_name?: string }
): Promise<Blob> {
  const body =
    typeof target === "string"
      ? target.startsWith("PLM-")
        ? { placement_name: target }
        : { clearance_step_name: target }
      : target;

  return requestV2<Blob>(
    "/api/method/agency_tracking.api.clearance.read?op=render_injaz_pdf",
    {
      method: "POST",
      body,
      headers: {
        Accept: "application/pdf, application/octet-stream, */*",
      },
    }
  );
}

/**
 * Books or updates a Taeshir appointment and Injaz Application ID (E-number).
 * Authoritative Backend Endpoint: clearance_api.set_taeshir_appointment
 */
export async function setTaeshirAppointmentV2(
  clearanceStepName: string,
  appointmentDate: string | null | undefined,
  injazApplicationId: string
): Promise<{ message?: string; [key: string]: any }> {
  const trimmed = typeof appointmentDate === "string" ? appointmentDate.trim() : "";
  const validDate = trimmed && /^\d{4}-\d{2}-\d{2}/.test(trimmed)
    ? trimmed.split("T")[0].split(" ")[0]
    : null;

  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=set_taeshir_appointment",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        appointment_date: validDate,
        injaz_application_id: injazApplicationId,
      },
    }
  );
}

/**
 * Reschedules a Taeshir appointment without forfeiting Injaz payment.
 * Authoritative Backend Endpoint: clearance_api.reschedule_taeshir_appointment
 */
export async function rescheduleTaeshirAppointmentV2(
  clearanceStepName: string,
  newAppointmentDate: string,
  cause: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=reschedule_taeshir_appointment",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        new_appointment_date: newAppointmentDate,
        cause,
      },
    }
  );
}

/**
 * Records an Injaz visa fee payment.
 * Authoritative Backend Endpoint: clearance_api.record_injaz_payment (Updated 2026-09-12)
 * payment_status defaults to "Paid", or "Unpaid" to fix a mistaken confirmation without forfeit.
 */
export async function recordInjazPaymentV2(
  clearanceStepName: string,
  paymentStatusOrAmount?: "Paid" | "Unpaid" | "Printed" | number,
  currency?: string,
  receiptNumber?: string,
  paidDate?: string,
  paymentStatus: "Paid" | "Unpaid" | "Printed" = "Paid"
): Promise<{ message?: string; [key: string]: any }> {
  let effectivePaymentStatus: "Paid" | "Unpaid" | "Printed" = paymentStatus;
  let effectiveAmount: number | undefined;

  if (typeof paymentStatusOrAmount === "string") {
    effectivePaymentStatus = paymentStatusOrAmount;
  } else if (typeof paymentStatusOrAmount === "number") {
    effectiveAmount = paymentStatusOrAmount;
  }

  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=record_injaz_payment",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        payment_status: effectivePaymentStatus,
        ...(typeof effectiveAmount === "number" ? { amount: effectiveAmount } : {}),
        ...(currency ? { currency } : {}),
        ...(receiptNumber ? { receipt_number: receiptNumber } : {}),
        ...(paidDate ? { paid_date: paidDate } : {}),
      },
    }
  );
}

/**
 * Forfeits the current Injaz attempt and opens a brand new attempt with a new application ID.
 * Backend Endpoint: agency_tracking.clearance_api.forfeit_injaz_and_restart
 * Note (2026-10-14): reason, newAppointmentDate, and newInjazApplicationId are optional.
 */
export async function forfeitInjazAndRestartV2(
  clearanceStepName: string,
  reason?: string,
  newAppointmentDate?: string,
  newInjazApplicationId?: string
): Promise<V2ClearanceStepItem> {
  const res = await requestV2<{ message?: V2ClearanceStepItem } | V2ClearanceStepItem>(
    "/api/method/agency_tracking.api.clearance.write?op=forfeit_injaz_and_restart",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(reason ? { reason } : {}),
        ...(newAppointmentDate ? { new_appointment_date: newAppointmentDate } : {}),
        ...(newInjazApplicationId ? { new_injaz_application_id: newInjazApplicationId } : {}),
      },
    }
  );
  return (res as any)?.message ?? (res as any);
}

/**
 * Returns the official Injaz paper's context and values from the backend.
 * Authoritative Backend Endpoint: clearance_api.get_injaz_paper (New 2026-10-14)
 * Takes either clearance_step_name or placement_name.
 */
export async function getInjazPaperV2(
  identifier: string
): Promise<{ message?: any; [key: string]: any }> {
  // The paper is read by its Te'shir step, or by the case (PLM-) it belongs to. Sending a step id as
  // placement_name made the backend look for a case of that name ("No case found for this step").
  let id = String(identifier || "").trim();
  if (/^APP-/i.test(id)) {
    const { listPlacementsForApplicantV2 } = await import("./placements");
    const cases = await listPlacementsForApplicantV2(id);
    const live = cases.find((p) => p.status !== "Cancelled") || cases[0];
    if (!live?.name) throw new ApiV2Error(`${id} has no case with an Injaz paper.`, 404, "DoesNotExistError");
    id = live.name;
  }
  const isCase = /^PLM-/i.test(id);
  return requestV2(
    "/api/method/agency_tracking.api.clearance.read?op=get_injaz_paper",
    {
      method: "POST",
      body: {
        clearance_step_name: id,
        ...(isCase ? { placement_name: id } : {}),
      },
    }
  );
}

/**
 * Records Kuwait LMIS Police Ashara sub-check appointment, payment, status, and remarks.
 * Authoritative Backend Endpoint: clearance_api.record_police_ashara (New 2026-09-12)
 * Must be step_type == "Kuwait LMIS".
 */
export async function recordPoliceAsharaV2(
  clearanceStepName: string,
  params: {
    police_ashara_status?: "Pending" | "Scheduled" | "Completed" | "Failed" | string;
    police_ashara_payment_status?: "Not Applicable" | "Pending" | "Paid" | string;
    police_ashara_amount?: number;
    police_ashara_appointment_date?: string;
    police_ashara_remark?: string;
  }
): Promise<{ message: V2ClearanceStepItem; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=record_police_ashara",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(params.police_ashara_status ? { police_ashara_status: params.police_ashara_status } : {}),
        ...(params.police_ashara_payment_status ? { police_ashara_payment_status: params.police_ashara_payment_status } : {}),
        ...(typeof params.police_ashara_amount === "number" ? { police_ashara_amount: params.police_ashara_amount } : {}),
        ...(params.police_ashara_appointment_date ? { police_ashara_appointment_date: params.police_ashara_appointment_date } : {}),
        ...(params.police_ashara_remark ? { police_ashara_remark: params.police_ashara_remark } : {}),
      },
    }
  );
}

/**
 * Records a generic line-item payment on any Clearance Step (e.g. Insurance premium).
 * Authoritative Backend Endpoint: clearance_api.record_other_payment (New 2026-09-12)
 * Supports adding a new row or correcting an existing one with payment_row_name.
 */
export async function recordOtherPaymentV2(
  clearanceStepName: string,
  params: {
    payment_type?: string;
    amount?: number;
    currency?: string;
    status?: "Pending" | "Paid";
    remark?: string;
    receipt_url?: string;
    payment_row_name?: string;
  }
): Promise<{ message: V2ClearanceStepItem; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=record_other_payment",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(params.payment_type ? { payment_type: params.payment_type } : {}),
        ...(typeof params.amount === "number" ? { amount: params.amount } : {}),
        ...(params.currency ? { currency: params.currency } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.remark ? { remark: params.remark } : {}),
        ...(params.receipt_url ? { receipt_url: cleanFileId(params.receipt_url) } : {}),
        ...(params.payment_row_name ? { payment_row_name: params.payment_row_name } : {}),
      },
    }
  );
}

/**
 * Updates Kuwait Police Ashara fields on a Kuwait LMIS Clearance Step.
 * @deprecated Use recordPoliceAsharaV2 for validated backend RPC
 */
export async function updateKuwaitPoliceAsharaV2(
  clearanceStepName: string,
  fields: {
    police_ashara_appointment_date?: string;
    police_ashara_status?: "Pending" | "Scheduled" | "Completed" | "Failed" | string;
    police_ashara_amount?: number;
    police_ashara_remark?: string;
    reference_no?: string;
    [key: string]: any;
  }
): Promise<any> {
  // Delegate to authoritative recordPoliceAsharaV2 if possible
  return recordPoliceAsharaV2(clearanceStepName, fields);
}

/**
 * Fetches the full Clearance Step document via authoritative clearance_api.get_clearance_step.
 * Provides all sub-flow fields (injaz, wakala, police_ashara, payment details, notes).
 * Authoritative Backend Endpoint: clearance_api.get_clearance_step (New 2026-10-12)
 */
export async function getClearanceStepDocV2(
  clearanceStepName: string
): Promise<V2ClearanceStepItem | null> {
  try {
    const res = await requestV2<{ message?: V2ClearanceStepItem } | V2ClearanceStepItem>(
      "/api/method/agency_tracking.api.clearance.read?op=get_clearance_step",
      {
        method: "POST",
        body: {
          clearance_step_name: clearanceStepName,
          name: clearanceStepName,
        },
      }
    );
    return unwrapClearanceStepPayload(res);
  } catch (err) {
    console.warn("getClearanceStepDocV2 error:", err);
    return null;
  }
}

export const getClearanceStepV2 = getClearanceStepDocV2;

/**
 * Fetches the calling user's To-Do queue with human-readable task descriptions.
 * Authoritative Backend Endpoint: clearance_api.list_my_todos (New 2026-09-16)
 * @param status Optional filter: "Open" (default), "Closed", "Cancelled", or "" for all.
 */
export async function listMyTodosV2(
  status: string = "Open"
): Promise<V2UserTodoItem[]> {
  const res = await requestV2<{ message: V2UserTodoItem[] }>(
    "/api/method/agency_tracking.api.clearance.read?op=list_my_todos",
    {
      method: "POST",
      body: status !== undefined ? { status } : {},
    }
  );
  return Array.isArray(res?.message) ? res.message : Array.isArray(res) ? (res as any) : [];
}

export const LMIS_WORKING_STATUSES = [
  "IN PROGRESS",
  "NO FILE & NO COC",
  "NO FILE & TAKEN",
  "NO FILE & PULLED",
  "NO FILE & MEDICAL NOT ONLINE",
  "HAVE FILE & TAKEN",
  "HAVE FILE & PULLED",
  "HAVE FILE & MEDICAL NOT ONLINE",
  "HAVE FILE & NO COC",
  "PULLED",
  "INSURANCE",
  "PAYMENT",
  "PAYMENT SUBMITTED",
  "PAYMENT VERIFIED",
  "REJECTED",
  "CHECKED",
  "ISSUED",
  "VERIFIED",
  "MOLS PENDING",
  "PARTNER PENDING",
  "COC NOT ONLINE",
  "TAKEN",
  "OTHER",
] as const;

export type V2LmisWorkingStatus = (typeof LMIS_WORKING_STATUSES)[number];

/**
 * Working LMIS statuses selectable manually by staff.
 * "ISSUED" is excluded because it can only be assigned through the bulk LMIS Contracts import.
 * "OTHER" is not offered to staff; records that already hold it still display it.
 */
export const LMIS_SELECTABLE_WORKING_STATUSES = LMIS_WORKING_STATUSES.filter(
  (st) => st !== "ISSUED" && st !== "OTHER"
);

export const LMIS_REJECTION_REASONS = [
  "Employment contract",
  "Passport",
  "Working visa",
  "Emergency contact",
  "Insurance",
  "Original ID",
] as const;

export type V2LmisRejectionReason = (typeof LMIS_REJECTION_REASONS)[number];

/**
 * Sets the working LMIS status on an LMIS clearance step.
 * Authoritative Backend Endpoint: clearance_api.set_lmis_status
 * 23 office working statuses (with IN PROGRESS first, REJECTED, and OTHER last).
 * "ISSUED" completes the step.
 * If lmis_status === "REJECTED", rejection_reasons must contain one or more valid reasons.
 * If lmis_status === "OTHER", other_status is free text up to 140 characters.
 * For taken statuses, taken_by_agency and taken_by_phone are optional.
 */
export async function setLmisStatusV2(
  clearanceStepName: string,
  lmisStatus: string,
  rejectionReasons?: string[] | string,
  referenceNo?: string,
  dateCompleted?: string,
  otherStatus?: string,
  takenByAgency?: string,
  takenByPhone?: string
): Promise<{ message?: string; [key: string]: any }> {
  const body: Record<string, any> = {
    clearance_step_name: clearanceStepName,
    lmis_status: lmisStatus,
  };
  if (rejectionReasons) {
    body.rejection_reasons = Array.isArray(rejectionReasons)
      ? rejectionReasons
      : rejectionReasons.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (referenceNo) body.reference_no = referenceNo;
  if (dateCompleted) body.date_completed = dateCompleted;
  if (otherStatus) body.other_status = otherStatus;
  if (takenByAgency !== undefined) body.taken_by_agency = takenByAgency;
  if (takenByPhone !== undefined) body.taken_by_phone = takenByPhone;

  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=set_lmis_status",
    {
      method: "POST",
      body,
    }
  );
}

/**
 * Sets Tesheer follow-up status (INFORMED, RECEIVED, READY TO EMBASSY).
 * Authoritative Backend Endpoint: clearance_api.set_taeshir_status (New 2026-10-11)
 */
export async function setTaeshirStatusV2(
  clearanceStepName: string,
  taeshirStatus: "INFORMED" | "RECEIVED" | "READY TO EMBASSY" | string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=set_taeshir_status",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        taeshir_status: taeshirStatus,
      },
    }
  );
}

/**
 * Sets visa issue date on an Embassy clearance step (both Saudi and Kuwait).
 * Authoritative Backend Endpoint: clearance_api.set_visa_issue_date (New 2026-10-11)
 */
export async function setVisaIssueDateV2(
  clearanceStepName: string,
  visaIssueDate: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=set_visa_issue_date",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        visa_issue_date: visaIssueDate,
      },
    }
  );
}

/**
 * Undoes Injaz forfeit and restart on a Taeshir step.
 * Authoritative Backend Endpoint: clearance_api.undo_forfeit_injaz (New 2026-10-12)
 */
export async function undoForfeitInjazV2(
  clearanceStepName: string,
  reason?: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=undo_forfeit_injaz",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        ...(reason ? { reason } : {}),
      },
    }
  );
}

/**
 * Sets remarks on a specific clearance step (B1: separate remark per clearance step).
 * Authoritative Backend Endpoint: clearance_api.set_step_remarks
 * Roles: Whoever may act on the step (assigned officer, step role, Manager, Admin)
 */
export async function setStepRemarksV2(
  clearanceStepName: string,
  remarks: string
): Promise<{ message?: string; [key: string]: any }> {
  return requestV2(
    "/api/method/agency_tracking.api.clearance.write?op=set_step_remarks",
    {
      method: "POST",
      body: {
        clearance_step_name: clearanceStepName,
        remarks,
      },
    }
  );
}

/**
 * Updates LMIS Issue Date (date_completed) on an LMIS Clearance / Kuwait LMIS step
 * without triggering manual LMIS status changes or manual Issued transitions.
 */
export async function updateLmisIssueDateV2(
  clearanceStepName: string,
  dateCompleted: string,
  knownModified?: string
): Promise<{ date_completed: string; step?: V2ClearanceStepItem | null }> {
  const step = await getClearanceStepDocV2(clearanceStepName);
  const cleanDate = String(dateCompleted || "").trim();
  const isAlreadyIssued =
    String(step?.status || "").toLowerCase() === "issued" ||
    String(step?.status || "").toLowerCase() === "complete" ||
    String(step?.lmis_status || "").toUpperCase() === "ISSUED";

  if (isAlreadyIssued) {
    const res = await completeClearanceStepV2(
      clearanceStepName,
      undefined,
      undefined,
      cleanDate || undefined
    );
    return {
      date_completed: cleanDate,
      step: unwrapClearanceStepPayload(res) || step,
    };
  }

  const { saveClearanceGridV2 } = await import("./clearance_grid");
  const modified = step?.modified || knownModified || "";
  const results = await saveClearanceGridV2([
    {
      name: clearanceStepName,
      modified,
      fields: {
        date_completed: cleanDate || null,
      },
    },
  ]);

  const firstResult = results[0];
  if (firstResult && firstResult.ok === false) {
    throw new ApiV2Error(
      firstResult.error || "Could not update LMIS Issue Date.",
      firstResult.conflict ? 409 : 400
    );
  }

  return {
    date_completed: cleanDate,
    step: (firstResult?.row as unknown as V2ClearanceStepItem) || step,
  };
}
