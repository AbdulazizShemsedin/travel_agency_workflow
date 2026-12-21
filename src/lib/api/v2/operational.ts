/**
 * Canonical V2 Operational Workspace Data Access Layer
 * Powers the Excel-like operational workspaces:
 * - LMISWorkspace
 * - InjazWorkspace
 * - EmbassyWorkspace
 * - WakalaWorkspace
 * - DepartureWorkspace
 *
 * Source of truth: Real Railway V2 backend via:
 * - listApplicantsV2
 * - listPlacementsV2
 * - listMyClearanceStepsV2
 */

import { ApiV2Error } from "./client";
import { toClientCocStatus } from "@/lib/validations/applicant.schema";
import { getApplicantV2, listApplicantsV2, V2ApplicantDetails } from "./applicants";
import { getPlacementV2, listPlacementsForApplicantV2, listPlacementsV2, V2PlacementRecord } from "./placements";
import { listMyClearanceStepsV2, getClearanceStepDocV2, V2ClearanceStepItem } from "./clearance";
import { listClearanceGridV2, ClearanceGridRow } from "./clearance_grid";
import {
  calculateElapsedCalendarDays,
  formatElapsedDuration,
  getCalendarDaysRemaining,
  resolveEffectiveMedical,
} from "./medical";
import { resolveApplicantsLmisStatus } from "@/lib/lmis/contractsImport";
import type { WorkspaceApplicantRow, OperationalStreamType } from "@/types/workspace";

/**
 * Pure helper to patch a candidate's Police Ashara fields across cached workspace rows
 * immediately after a mutation succeeds, before/alongside background refetch.
 */
export function applyPoliceAsharaUpdateToRows(
  rows: WorkspaceApplicantRow[] | undefined,
  update: {
    applicantId?: string;
    stepName?: string;
    policeAsharaStatus: string;
    policeAsharaAppointmentDate?: string;
    policeAsharaRemark?: string;
    updatedStep?: Record<string, any> | null;
  }
): WorkspaceApplicantRow[] | undefined {
  if (!Array.isArray(rows)) return rows;
  const targetApplicant = (update.applicantId || "").trim().toLowerCase();
  const targetStep = (update.stepName || "").trim().toLowerCase();
  return rows.map((item) => {
    const itemApplicant = (item.applicantId || "").trim().toLowerCase();
    const itemStep = (item.lms?.name || "").trim().toLowerCase();
    const matchesRow =
      (Boolean(targetApplicant) && itemApplicant === targetApplicant) ||
      (Boolean(targetStep) && itemStep === targetStep);
    if (!matchesRow) return item;
    const baseLms =
      item.lms ||
      (update.stepName ? ({ name: update.stepName, step_type: "Kuwait LMIS" } as any) : undefined);
    return {
      ...item,
      policeAsharaStatus: update.policeAsharaStatus,
      policeAsharaAppointmentDate:
        update.policeAsharaAppointmentDate ?? item.policeAsharaAppointmentDate,
      policeAsharaRemark: update.policeAsharaRemark ?? item.policeAsharaRemark,
      lms: baseLms
        ? {
            ...baseLms,
            ...(update.updatedStep || {}),
            police_ashara_status: update.policeAsharaStatus,
            ...(update.policeAsharaAppointmentDate !== undefined
              ? { police_ashara_appointment_date: update.policeAsharaAppointmentDate }
              : {}),
            ...(update.policeAsharaRemark !== undefined
              ? { police_ashara_remark: update.policeAsharaRemark }
              : {}),
          }
        : baseLms,
    };
  });
}

function calculateAge(dobStr?: string): number | string {
  if (!dobStr) return "—";
  const dob = new Date(dobStr);
  if (isNaN(dob.getTime())) return "—";
  const diff = Date.now() - dob.getTime();
  const ageDate = new Date(diff);
  return Math.abs(ageDate.getUTCFullYear() - 1970);
}

export function resolveApplicantStage(app: any, plc: any): string {
  const ownStatus = String(app?.status || app?.applicant_state || "Draft");
  if (ownStatus === "Cancelled") return "Cancelled";
  if (plc && plc.status) {
    if (String(plc.status) === "Cancelled") return "Cancelled";
    if (["Selected", "Processing", "Stamped", "Ticketed", "Departed"].includes(String(plc.status))) {
      return String(plc.status);
    }
  }
  return ownStatus;
}

/**
 * Enriches listed placements that omit `musaned_created_on` or `contract_signed_date`
 * by reading the full Placement via `get_placement`.
 */
async function withFollowUpPlacementDetails(placements: V2PlacementRecord[]): Promise<V2PlacementRecord[]> {
  const result = [...placements];
  const missing = result
    .map((p, index) => ({ p, index }))
    .filter(
      ({ p }) =>
        p.name &&
        p.status !== "Cancelled" &&
        (!("musaned_created_on" in p) || !("contract_signed_date" in p))
    );

  const atOnce = 6;
  for (let start = 0; start < missing.length; start += atOnce) {
    await Promise.all(
      missing.slice(start, start + atOnce).map(async ({ p, index }) => {
        const full = await getPlacementV2(p.name).catch(() => null);
        if (full && (!full.name || full.name === p.name)) {
          result[index] = {
            ...p,
            ...(full.contract_signed_date ? { contract_signed_date: full.contract_signed_date } : {}),
            ...(full.musaned_created_on ? { musaned_created_on: full.musaned_created_on } : {}),
            ...(full.musaned ? { musaned: full.musaned } : {}),
            ...(full.ticket_number ? { ticket_number: full.ticket_number } : {}),
            ...(full.ticket_status ? { ticket_status: full.ticket_status } : {}),
            ...(full.flight_number ? { flight_number: full.flight_number } : {}),
            ...(full.flight_date ? { flight_date: full.flight_date } : {}),
            ...(full.flight_time ? { flight_time: full.flight_time } : {}),
            ...(full.airline ? { airline: full.airline } : {}),
            ...(full.departure_status ? { departure_status: full.departure_status } : {}),
            ...(full.departure_date ? { departure_date: full.departure_date } : {}),
            ...(full.departure_time ? { departure_time: full.departure_time } : {}),
            ...(full.departed_on ? { departed_on: full.departed_on } : {}),
          };
        }
      })
    );
  }
  return result;
}

/**
 * Builds the workspace rows. With `onlyApplicant`, it loads just that applicant and its
 * placements instead of the 100 most recently changed, so a page for an older applicant still
 * finds its row. If that applicant can't be fetched by name (e.g. the id is a passport number),
 * it falls back to the recent lists.
 */
export async function fetchOperationalWorkspaceDataV2(
  streamType: OperationalStreamType,
  corridorFilter: string = "All",
  onlyApplicant?: string
): Promise<WorkspaceApplicantRow[]> {
  try {
    const isNetworkError = (err: any) => {
      if (!err) return false;
      if (typeof window !== "undefined" && typeof navigator !== "undefined" && !navigator.onLine) return true;
      if (err instanceof ApiV2Error && (err.statusCode === 0 || err.excType === "NetworkError")) return true;
      const msg = String(err.message || "").toLowerCase();
      return (
        msg.includes("network error") ||
        msg.includes("failed to fetch") ||
        msg.includes("unable to reach the server") ||
        msg.includes("cannot connect to server") ||
        msg.includes("internet connection") ||
        err?.name === "NetworkError"
      );
    };

    let applicantsError: any = null;
    let placementsError: any = null;

    let single: V2ApplicantDetails | null = null;
    const singleId = String(onlyApplicant || "").trim();
    if (singleId) {
      single = await getApplicantV2(singleId).catch((err) => {
        if (isNetworkError(err)) throw err;
        return null;
      });
      if (!single?.name) single = null;
    }

    const shouldFetchKuwaitGrid =
      streamType !== "wakala" &&
      (Boolean(singleId) ||
        !corridorFilter ||
        corridorFilter === "All" ||
        corridorFilter.toLowerCase().includes("kuwait"));

    const [applicants, placements, clearanceSteps, kuwaitGridRes] = await Promise.all([
      (single
        ? Promise.resolve([single])
        : listApplicantsV2(undefined, 100, "modified desc")
      ).catch((err) => {
        if (isNetworkError(err)) throw err;
        applicantsError = err;
        console.warn("fetchOperationalWorkspaceDataV2: listApplicantsV2 failed", err);
        return [] as V2ApplicantDetails[];
      }),
      (single
        ? listPlacementsForApplicantV2(single.name)
        : listPlacementsV2(undefined, 100, "modified desc")
      ).catch((err) => {
        if (isNetworkError(err)) throw err;
        placementsError = err;
        console.warn("fetchOperationalWorkspaceDataV2: listPlacementsV2 failed", err);
        return [] as V2PlacementRecord[];
      }),
      listMyClearanceStepsV2(undefined, 200).catch((err) => {
        if (isNetworkError(err)) throw err;
        console.warn("fetchOperationalWorkspaceDataV2: listMyClearanceStepsV2 failed", err);
        return [] as V2ClearanceStepItem[];
      }),
      (shouldFetchKuwaitGrid
        ? listClearanceGridV2("Kuwait LMIS", {
            include_closed: 1,
            limit_page_length: 200,
          })
        : Promise.resolve({ data: [] as ClearanceGridRow[], total_count: 0 })
      ).catch(() => ({ data: [] as ClearanceGridRow[], total_count: 0 })),
    ]);

    const kuwaitGridByStepName = new Map<string, ClearanceGridRow>();
    const kuwaitGridByApplicant = new Map<string, ClearanceGridRow>();
    for (const g of kuwaitGridRes?.data || []) {
      if (g?.name) {
        kuwaitGridByStepName.set(String(g.name).toLowerCase().trim(), g);
      }
      if (g?.applicant) {
        const aKey = String(g.applicant).toLowerCase().trim();
        if (!kuwaitGridByApplicant.has(aKey)) {
          kuwaitGridByApplicant.set(aKey, g);
        }
      }
    }

    // If both primary data sources failed, rethrow honest error instead of synthesizing empty 0 records
    if (applicants.length === 0 && placements.length === 0 && (applicantsError || placementsError)) {
      throw (placementsError || applicantsError);
    }

    // The Follow-Up duration counts from `musaned_created_on`, which the list response may omit.
    const casePlacements = streamType === "follow_up" ? await withFollowUpPlacementDetails(placements) : placements;

    const placementsByApplicant = new Map<string, V2PlacementRecord>();
    for (const p of casePlacements) {
      if (p.status === "Cancelled") continue;
      if (p.applicant) {
        const aKey = p.applicant.toLowerCase().trim();
        if (!placementsByApplicant.has(aKey)) {
          placementsByApplicant.set(aKey, p);
        }
      }
      if (p.name) {
        const pKey = p.name.toLowerCase().trim();
        if (!placementsByApplicant.has(pKey)) {
          placementsByApplicant.set(pKey, p);
        }
      }
    }

    const stepsByPlacement = new Map<string, V2ClearanceStepItem[]>();
    const stepsByApplicant = new Map<string, V2ClearanceStepItem[]>();

    for (const s of clearanceSteps) {
      if (s.placement) {
        const key = s.placement.toLowerCase().trim();
        if (!stepsByPlacement.has(key)) stepsByPlacement.set(key, []);
        stepsByPlacement.get(key)!.push(s);
      }
      if (s.applicant) {
        const aKey = s.applicant.toLowerCase().trim();
        if (!stepsByApplicant.has(aKey)) stepsByApplicant.set(aKey, []);
        stepsByApplicant.get(aKey)!.push(s);
      }
    }

    // Synthesize applicant records from placements if list_applicants was refused (e.g. for Ticketer role per T4)
    const effectiveApplicants: V2ApplicantDetails[] =
      applicants.length > 0
        ? applicants
        : placements.map((p) => ({
            name: p.applicant || p.name,
            full_name: p.full_name || "Candidate",
            gender: (p as any).applicant_gender || (p as any).gender || "",
            passport_number: p.passport_number || "",
            photograph: p.photograph || "",
            photo_passport: p.photograph || "",
            photo_full_body: (p as any).photo_full_body || "",
            target_job: p.target_job || "",
            destination_country: p.destination_country || "Saudi Arabia",
            applicant_state: p.status,
            status: p.status,
            active_placement: p.name,
            city: "",
            country: p.destination_country || "Saudi Arabia",
            visa_deadline: (p as any).visa_deadline || "",
          } as any));

    const rows: WorkspaceApplicantRow[] = [];

    // Process all applicants
    for (const applicant of effectiveApplicants) {
      const applicantKey = (applicant.name || "").toLowerCase().trim();
      let plc = placementsByApplicant.get(applicantKey);
      if (applicant.active_placement) {
        const activePlcKey = String(applicant.active_placement).toLowerCase().trim();
        const preferred = placementsByApplicant.get(activePlcKey);
        if (preferred) {
          plc = preferred;
        } else if (single && (!plc || plc.name.toLowerCase().trim() !== activePlcKey)) {
          const directPlc = await getPlacementV2(String(applicant.active_placement).trim()).catch(() => null);
          if (directPlc?.name && directPlc.status !== "Cancelled") {
            plc = directPlc;
          }
        }
      }
      if (
        (single || singleId) &&
        plc?.name &&
        plc.status !== "Cancelled" &&
        (!("departure_status" in plc) || !("ticket_status" in plc) || !("flight_number" in plc))
      ) {
        const directPlc = await getPlacementV2(plc.name).catch(() => null);
        if (directPlc?.name === plc.name) {
          plc = {
            ...plc,
            ...(directPlc.ticket_number ? { ticket_number: directPlc.ticket_number } : {}),
            ...(directPlc.ticket_status ? { ticket_status: directPlc.ticket_status } : {}),
            ...(directPlc.flight_number ? { flight_number: directPlc.flight_number } : {}),
            ...(directPlc.flight_date ? { flight_date: directPlc.flight_date } : {}),
            ...(directPlc.flight_time ? { flight_time: directPlc.flight_time } : {}),
            ...(directPlc.airline ? { airline: directPlc.airline } : {}),
            ...(directPlc.departure_status ? { departure_status: directPlc.departure_status } : {}),
            ...(directPlc.departure_date ? { departure_date: directPlc.departure_date } : {}),
            ...(directPlc.departure_time ? { departure_time: directPlc.departure_time } : {}),
            ...(directPlc.departed_on ? { departed_on: directPlc.departed_on } : {}),
          };
        }
      }
      const dest =
        plc?.destination_country ||
        applicant.destination_country ||
        "Saudi Arabia";

      // Corridor filtering
      if (
        corridorFilter &&
        corridorFilter !== "All" &&
        dest.toLowerCase() !== corridorFilter.toLowerCase()
      ) {
        continue;
      }

      // Stream corridor isolation
      if (streamType === "wakala") {
        if (dest.toLowerCase() === "kuwait") continue;
      }

      const isSaudi = dest.toLowerCase().includes("saudi");
      const isKuwait = dest.toLowerCase().includes("kuwait");

      let siblingSteps = plc
        ? stepsByPlacement.get(plc.name.toLowerCase().trim()) || []
        : stepsByApplicant.get(applicantKey) || [];

      if (siblingSteps.length === 0 && plc?.name && (single || singleId || isKuwait)) {
        siblingSteps = await listMyClearanceStepsV2(plc.name).catch(() => []);
      }

      let lmsStep =
        siblingSteps.find((s) => s.step_type === "LMIS Clearance" || s.step_type === "Kuwait LMIS") ||
        siblingSteps.find((s) => {
          const t = (s.step_type || "").toLowerCase();
          return t.includes("lmis") || t.includes("lms");
        });
      let injazStep =
        siblingSteps.find((s) => s.step_type === "Taeshir" || s.step_type === "Telesign") ||
        siblingSteps.find((s) => {
          const t = (s.step_type || "").toLowerCase();
          return t.includes("taeshir") || t.includes("telesign") || t.includes("injaz");
        });
      let embassyStep = siblingSteps.find(
        (s) =>
          s.step_type === "Embassy" ||
          s.step_type === "Saudi Embassy" ||
          s.step_type === "Kuwait Embassy" ||
          (s.step_type || "").toLowerCase().includes("embassy")
      );

      // Hydrate clearance step details (Police Ashara, Wakala, Telesign/Injaz fields)
      // When single/detail mode or Kuwait applicant with steps, list_my_clearance_steps
      // only returns the 6 basic list fields; getClearanceStepDocV2 and the clearance grid
      // provide the full step fields including police_ashara_status.
      if (single || singleId || isKuwait) {
        const [fullLms, fullInjaz, fullEmbassy] = await Promise.all([
          lmsStep?.name ? getClearanceStepDocV2(lmsStep.name) : Promise.resolve(null),
          injazStep?.name ? getClearanceStepDocV2(injazStep.name) : Promise.resolve(null),
          embassyStep?.name ? getClearanceStepDocV2(embassyStep.name) : Promise.resolve(null),
        ]);
        let gridLms = isKuwait
          ? (lmsStep?.name ? kuwaitGridByStepName.get(lmsStep.name.toLowerCase().trim()) : undefined) ||
            kuwaitGridByApplicant.get(applicantKey)
          : undefined;
        if (
          isKuwait &&
          !gridLms &&
          (single || singleId) &&
          Number(kuwaitGridRes?.total_count || 0) > (kuwaitGridRes?.data?.length || 0)
        ) {
          const targetedGrid = await listClearanceGridV2("Kuwait LMIS", {
            include_closed: 1,
            search: lmsStep?.name || applicant.passport_number || applicant.full_name || applicant.name,
            limit_page_length: 50,
          }).catch(() => ({ data: [] as ClearanceGridRow[], total_count: 0 }));
          gridLms =
            targetedGrid.data.find(
              (g) =>
                (lmsStep?.name && String(g.name).toLowerCase().trim() === lmsStep.name.toLowerCase().trim()) ||
                String(g.applicant || "").toLowerCase().trim() === applicantKey
            ) || targetedGrid.data[0];
        }

        if (!lmsStep && gridLms) {
          lmsStep = {
            name: gridLms.name,
            placement: plc?.name || "",
            step_type: gridLms.step_type || "Kuwait LMIS",
            status: gridLms.status || "Pending",
            sequence_order: 1,
            is_mandatory: 1,
          } as V2ClearanceStepItem;
        }
        if (gridLms || fullLms) {
          const mergedPoliceStatus =
            fullLms?.police_ashara_status && fullLms.police_ashara_status !== "Pending"
              ? fullLms.police_ashara_status
              : gridLms?.police_ashara_status || fullLms?.police_ashara_status || (lmsStep as any)?.police_ashara_status;
          const mergedPoliceDate =
            fullLms?.police_ashara_appointment_date ||
            gridLms?.police_ashara_appointment_date ||
            (lmsStep as any)?.police_ashara_appointment_date;
          const mergedPoliceRemark =
            fullLms?.police_ashara_remark ||
            gridLms?.police_ashara_remark ||
            (lmsStep as any)?.police_ashara_remark;

          lmsStep = {
            ...(lmsStep || {}),
            ...(gridLms || {}),
            ...(fullLms || {}),
            ...(mergedPoliceStatus ? { police_ashara_status: mergedPoliceStatus } : {}),
            ...(mergedPoliceDate ? { police_ashara_appointment_date: mergedPoliceDate } : {}),
            ...(mergedPoliceRemark ? { police_ashara_remark: mergedPoliceRemark } : {}),
          } as V2ClearanceStepItem;
        }
        if (fullInjaz) injazStep = { ...injazStep, ...fullInjaz };
        if (fullEmbassy) embassyStep = { ...embassyStep, ...fullEmbassy };
      }

      // 1. LMIS Completion: LMIS step must be Issued/Completed, and COC fields finished (for Saudi)
      const isLmsIssued =
        lmsStep?.status === "Issued" ||
        lmsStep?.status === "Completed" ||
        lmsStep?.status === "Complete" ||
        lmsStep?.status === "Approved";

      const hasCocFinished =
        !isSaudi ||
        applicant.coc_status === "Issued" ||
        applicant.coc_status === "Passed" ||
        applicant.coc_status === "Have COC" ||
        (lmsStep as any)?.coc_status === "Issued" ||
        (lmsStep as any)?.coc_status === "Passed" ||
        (lmsStep as any)?.coc_status === "Have COC" ||
        Boolean(applicant.exam_date || (lmsStep as any)?.exam_date);

      const isLmsFullyCompleted = Boolean(lmsStep && isLmsIssued && hasCocFinished);

      // 2. Te'shir Completion: Step must be completed/issued and Injaz must be paid
      const isTeshirStepFinished =
        injazStep?.status === "Completed" ||
        injazStep?.status === "Complete" ||
        injazStep?.status === "Issued" ||
        injazStep?.status === "Approved";

      const isInjazPaid =
        String((injazStep as any)?.injaz_payment_status || (injazStep as any)?.payment_status || "").toLowerCase() === "paid";

      const isTeshirFullyCompleted = Boolean(injazStep && isTeshirStepFinished && (!isSaudi || isInjazPaid));

      const isEmbassyFinished =
        embassyStep?.status === "Stamped" ||
        embassyStep?.status === "Completed" ||
        embassyStep?.status === "Approved" ||
        embassyStep?.status === "Issued" ||
        plc?.status === "Stamped" ||
        plc?.status === "Ticketed" ||
        plc?.status === "Departed" ||
        applicant.applicant_state === "Stamped" ||
        applicant.applicant_state === "Ticketed" ||
        applicant.applicant_state === "Departed";

      // ---------------------------------------------------------------------
      // OPERATIONAL SHEET STAGE-GATING:
      // The excel-like sheets (LMIS / Te'shir / Embassy / Departure / Wakala) only
      // list applicants that have actually entered the placement flow. A Placement is
      // created exclusively by Foreign Agency selection or the direct Muayena intake,
      // and the contract/visa documents are uploaded against it. Applicants still in
      // the intake pool (no Placement, no uploaded documents) are not yet on any of
      // these stages and must never appear in the sheets.
      if (streamType === "cv" && (applicant.status === "Cancelled" || applicant.applicant_state === "Cancelled")) {
        continue;
      }

      if (["lms", "injaz", "wakala", "embassy", "departure"].includes(streamType) && (!plc || plc.status === "Cancelled")) {
        continue;
      }

      if (streamType === "injaz") {
        if (!injazStep) continue;
        // CRITICAL EXCEPTION: Saudi LMIS and Taeshir run IN PARALLEL (neither waits for the other).
        // Kuwait Telesign remains sequential after Kuwait LMIS.
        if (isKuwait) {
          const hasStarted = injazStep.status !== "Pending";
          const prevDone = Boolean((injazStep as any).previous_step_done || isLmsIssued);
          if (!hasStarted && !prevDone) {
            continue;
          }
        }
      } else if (streamType === "embassy") {
        const isAlreadyStampedOrBeyond =
          plc?.status === "Stamped" ||
          plc?.status === "Ticketed" ||
          plc?.status === "Departed" ||
          applicant.applicant_state === "Stamped" ||
          applicant.applicant_state === "Ticketed" ||
          applicant.applicant_state === "Departed";

        if (!embassyStep && !isAlreadyStampedOrBeyond) {
          continue;
        }

        const hasStarted = (embassyStep && embassyStep.status !== "Pending") || isAlreadyStampedOrBeyond;
        const precedingDone = isKuwait
          ? Boolean(isLmsIssued && isTeshirStepFinished)
          : Boolean(isLmsIssued && isTeshirStepFinished);
        const prevDone = Boolean((embassyStep as any)?.previous_step_done) || precedingDone;
        if (!hasStarted && !prevDone) {
          continue;
        }
      } else if (streamType === "wakala") {
        const isEmbassyState =
          plc?.status === "Processing" ||
          plc?.status === "Stamped" ||
          plc?.status === "Ticketed" ||
          plc?.status === "Departed";
        if (!embassyStep && !isEmbassyState) {
          continue;
        }
      } else if (streamType === "departure") {
        const isAlreadyTicketedOrBeyond =
          plc?.status === "Ticketed" ||
          plc?.status === "Departed" ||
          applicant.applicant_state === "Ticketed" ||
          applicant.applicant_state === "Departed";

        // Must be stamped by Embassy (and completed Te'shir) before entering Ticket/Departure stage
        const isReadyForDeparture =
          (isEmbassyFinished && isTeshirFullyCompleted) ||
          plc?.status === "Stamped";

        if (!isAlreadyTicketedOrBeyond && !isReadyForDeparture) {
          continue;
        }
      } else if (streamType === "lms") {
        // LMIS sheet: placement must be in Processing or beyond
        const isProcessingOrBeyond =
          plc?.status === "Processing" ||
          plc?.status === "Stamped" ||
          plc?.status === "Ticketed" ||
          plc?.status === "Departed";
        if (!lmsStep && !isProcessingOrBeyond) {
          continue;
        }
      }

      const contractDate = plc?.contract_signed_date || "";
      // Authoritative Musaned contract date only (never musaned_imported_on, creation, or modified)
      const musanedContractDate =
        plc?.musaned_created_on ||
        (plc as any)?.musaned?.musaned_created_on ||
        (applicant as any)?.musaned_created_on ||
        "";

      const durationDays = calculateElapsedCalendarDays(musanedContractDate);
      const formattedDuration = formatElapsedDuration(durationDays);

      const medicalDate =
        applicant.medical_issue_date ||
        applicant.medical_date ||
        (plc as any)?.medical_selected_examination_date ||
        undefined;
      const medicalExpiryDate =
        applicant.medical_expiry_date ||
        (plc as any)?.medical_selected_expiry_date ||
        undefined;
      let medicalRemaining = "—";
      let medicalRemainingDays: number | undefined = undefined;

      if (medicalExpiryDate) {
        const diffDays = getCalendarDaysRemaining(medicalExpiryDate);
        if (diffDays !== null) {
          medicalRemainingDays = diffDays;
          medicalRemaining = diffDays === 0 ? "TODAY" : `${diffDays} DAYS LEFT`;
        }
      }

      const rawInjazPayment = String((injazStep as any)?.injaz_payment_status || (injazStep as any)?.payment_status || "").trim();
      const injazPayment =
        rawInjazPayment.toLowerCase() === "paid"
          ? "Paid"
          : rawInjazPayment.toLowerCase() === "printed"
          ? "Printed"
          : "Unpaid";
      const resolvedLmisStatus = resolveApplicantsLmisStatus({
        lmis_status: lmsStep?.lmis_status,
        step_status: lmsStep?.status,
      });
      const lmisStatus = resolvedLmisStatus === "—" ? "" : resolvedLmisStatus;
      const lmisRejectionReasons =
        lmsStep?.lmis_rejection_reasons ||
        (lmsStep as any)?.rejection_reasons ||
        "";
      const wakalaStatus =
        (embassyStep as any)?.wakala_status ||
        (plc as any)?.wakala_status ||
        "Pending";
      const wakalaAmount =
        typeof (embassyStep as any)?.wakala_amount === "number"
          ? (embassyStep as any).wakala_amount
          : undefined;
      const wakalaPaidDate = (embassyStep as any)?.wakala_paid_date || undefined;
      const embassyStatus =
        embassyStep?.status ||
        (plc?.status === "Stamped" ? "Approved" : "Pending");
      const rawTicketStatus = String((plc as any)?.ticket_status || "").trim();
      const rawTicketNo = String(plc?.ticket_number || "").trim();
      const hasTicketNo = Boolean(rawTicketNo && rawTicketNo.toUpperCase() !== "TKT-PENDING");
      const ticketStatus =
        plc?.status === "Ticketed" ||
        plc?.status === "Departed" ||
        rawTicketStatus.toLowerCase() === "ticketed" ||
        hasTicketNo
          ? "Booked"
          : rawTicketStatus || "Pending";
      const ticketNumber = plc?.ticket_number || "—";

      const policeAsharaStatus =
        (lmsStep as any)?.police_ashara_status ||
        (plc as any)?.police_ashara_status ||
        (plc as any)?.lms_clearance?.police_ashara_status ||
        (isKuwait ? "Pending" : undefined);
      const policeAsharaAppointmentDate =
        (lmsStep as any)?.police_ashara_appointment_date ||
        (plc as any)?.police_ashara_appointment_date ||
        (plc as any)?.lms_clearance?.police_ashara_appointment_date ||
        undefined;
      const policeAsharaRemark =
        (lmsStep as any)?.police_ashara_remark ||
        (plc as any)?.police_ashara_remark ||
        (plc as any)?.lms_clearance?.police_ashara_remark ||
        undefined;

      // Select active clearance step for this stream
      const activeStep =
        streamType === "lms"
          ? lmsStep
          : streamType === "injaz"
          ? injazStep
          : streamType === "embassy"
          ? embassyStep
          : streamType === "wakala"
          ? embassyStep || lmsStep
          : undefined;

      const effMed = resolveEffectiveMedical(applicant, plc);
      const resolvedMedical = effMed.status;

      const row: WorkspaceApplicantRow = {
        applicantId: applicant.name,
        applicant: applicant as any,
        dossier: null,
        dsrName: plc?.name,
        destinationCountry: dest,
        fullName: (
          applicant.full_name ||
          `${applicant.first_name || ""} ${applicant.last_name || ""}`.trim() ||
          applicant.name
        ).toUpperCase(),
        gender: applicant.gender || (plc as any)?.applicant_gender || (plc as any)?.gender || "",
        passportNumber: applicant.passport_number || "—",
        phone: applicant.phone || applicant.phone_number || undefined,
        medicalStatus: resolvedMedical,
        medicalCurrent: (applicant as any).medical_current || (plc as any)?.medical_current || undefined,
        medicalDate,
        medicalExpiryDate,
        jobApplied: applicant.target_job || applicant.job_applied || "Housemaid",
        lockedContractor:
          plc?.contractor_name ||
          plc?.contractor ||
          (applicant as any).contractor_name ||
          applicant.locked_contractor ||
          "—",
        sponsorName:
          plc?.employer_name ||
          (applicant as any).sponsor_name ||
          "—",
        sponsorId:
          (plc as any)?.employer_national_id ||
          (applicant as any).sponsor_id ||
          "—",
        visaNumber:
          plc?.visa_number ||
          (applicant as any).visa_number ||
          "—",
        contractNumber:
          plc?.contract_number ||
          (applicant as any).contract_number ||
          "—",
        contractIssueDate: contractDate || "—",

        // Sheet normalized properties (labor_id is strictly applicant.labor_id, NEVER applicant ID or national ID)
        laborId: applicant.labor_id && !applicant.labor_id.toUpperCase().startsWith("APP-") ? applicant.labor_id : "",
        nationalId: applicant.national_id || "",
        emergencyContactName: applicant.emergency_contact_name || (applicant as any).relative_name || "",
        emergencyContactPhone: applicant.emergency_contact_phone || (applicant as any).relative_phone || "",
        cocStatus: isKuwait ? "—" : (toClientCocStatus(applicant.coc_status) || "No COC"),
        contractDate: contractDate || "—",
        duration: durationDays ?? undefined,
        medicalRemaining,
        medicalRemainingDays,
        injazPayment,
        injazApplicationId:
          (injazStep as any)?.injaz_application_id ||
          (injazStep as any)?.reference_no ||
          "",
        appointmentDate:
          isKuwait
            ? "—"
            : injazStep?.appointment_date ||
              injazStep?.date_started ||
              injazStep?.due_date ||
              "—",
        contact:
          applicant.phone ||
          applicant.phone_number ||
          applicant.emergency_contact_phone ||
          lmsStep?.assigned_officer ||
          "—",
        remark:
          applicant.remarks ||
          lmsStep?.rejection_remark ||
          lmsStep?.notes ||
          embassyStep?.rejection_remark ||
          embassyStep?.notes ||
          "",
        religion: applicant.religion || "—",
        region: applicant.region || applicant.city || applicant.leaving_town || applicant.place_of_birth || "—",
        age: applicant.age ?? (applicant.date_of_birth ? calculateAge(applicant.date_of_birth) : "—"),
        maritalStatus: applicant.marital_status || "Single",
        children: typeof applicant.children === "number" ? applicant.children : 0,
        wakalaStatus: isKuwait ? "—" : wakalaStatus,
        wakalaAmount,
        wakalaPaidDate,
        embassyStatus,
        telephone: applicant.phone || applicant.phone_number || "—",
        company: plc?.contractor_name || plc?.contractor || "—",
        agencyName: plc?.contractor_name || plc?.contractor || plc?.saudi_agency_name || (plc as any)?.kuwait_agency_name || (applicant as any).agent || "—",
        stageStatus: resolveApplicantStage(applicant, plc),
        contractDays: formattedDuration,
        teshirStatus: (() => {
          if (isKuwait) {
            const rawStatus = injazStep?.status || "Pending";
            if (rawStatus.toLowerCase() === "completed" || rawStatus.toLowerCase() === "complete" || Boolean(injazStep?.date_completed)) {
              return "Complete";
            }
            return rawStatus;
          }
          const isDone =
            injazStep?.status === "Completed" ||
            injazStep?.status === "Complete" ||
            injazStep?.status === "Issued" ||
            injazStep?.status === "Approved";
          const rawTaeshir = (injazStep as any)?.taeshir_status;
          if (isDone) return "Completed";
          // The Tesheer status only; the step's own status (Pending) is not one, and a new step has none.
          return rawTaeshir || (injazStep ? "" : "—");
        })(),
        policeAsharaStatus,
        policeAsharaAppointmentDate,
        policeAsharaRemark,
        medical2Status: (plc as any)?.medical_2_status || (applicant as any)?.medical_2_status || "—",
        departureStatus:
          (plc as any)?.flight_outcome === "Local return" ||
          (plc as any)?.flight_outcome === "International return"
            ? (plc as any).flight_outcome
            : plc?.status === "Departed" ||
              (plc as any)?.departure_status === "Departed" ||
              applicant.applicant_state === "Departed" ||
              applicant.status === "Departed"
            ? "Departed"
            : (plc as any)?.departure_status ||
              (applicant as any)?.departure_status ||
              (plc?.status === "Ticketed" ? "Ticketed" : ticketStatus || "—"),
        lmisStatus,
        lmisRejectionReasons:
          typeof lmisRejectionReasons === "string"
            ? lmisRejectionReasons
            : Array.isArray(lmisRejectionReasons)
            ? lmisRejectionReasons.join(", ")
            : "",
        lmisCheckStatus:
          lmsStep?.lmis_check_status ||
          (lmisStatus.toUpperCase() === "ISSUED" ? "checked" : "unchecked"),
        lmisCheckedOn: lmsStep?.lmis_checked_on ? String(lmsStep.lmis_checked_on) : "",
        lmisCheckedBy: lmsStep?.lmis_checked_by ? String(lmsStep.lmis_checked_by) : "",
        lmisCheckedVia: lmsStep?.lmis_checked_via ? String(lmsStep.lmis_checked_via) : "",
        // Strictly display `lmis_issue_date` (empty when unset; never substitute `date_completed`)
        issueDate: lmsStep?.lmis_issue_date
          ? String(lmsStep.lmis_issue_date).split(" ")[0]
          : "",
        ticketStatus,
        ticketNumber,
        flightNumber: String((plc as any)?.flight_number || "").trim(),
        airline: String((plc as any)?.airline || "").trim(),
        flightDate: plc?.flight_date ? plc.flight_date.split(" ")[0] : "",
        flightTime:
          String(
            (plc as any)?.flight_time ||
              (plc?.flight_date?.includes(" ") ? plc.flight_date.split(" ")[1] : "") ||
              ""
          ).trim(),
        visaDeadline:
          (plc as any)?.visa_expiry_date ||
          (plc as any)?.visa_deadline ||
          (embassyStep as any)?.visa_valid_until ||
          (embassyStep as any)?.visa_deadline ||
          (embassyStep as any)?.visa_expiry_date ||
          (applicant as any)?.visa_expiry_date ||
          "",
        visaIssueDate:
          (plc as any)?.visa_issue_date ||
          (embassyStep as any)?.visa_issue_date ||
          (applicant as any)?.visa_issue_date ||
          "",
        submissionDate:
          (embassyStep as any)?.submission_date ||
          (embassyStep as any)?.date_submitted ||
          embassyStep?.date_started?.split(" ")[0] ||
          (embassyStep?.creation ? embassyStep.creation.split(" ")[0] : "") ||
          "",
        embassyRemarks:
          (embassyStep as any)?.remarks ||
          embassyStep?.notes ||
          embassyStep?.rejection_remark ||
          "",
        lmisRemark:
          (lmsStep as any)?.remarks ||
          lmsStep?.notes ||
          lmsStep?.rejection_remark ||
          "",
        teshirRemark:
          (injazStep as any)?.remarks ||
          injazStep?.notes ||
          injazStep?.rejection_remark ||
          "",
        ticketRemark:
          (plc as any)?.ticketing_remarks ||
          (plc as any)?.remarks ||
          "",
        plc,

        // Clearances records
        lms: lmsStep,
        injaz: injazStep,
        telesign: isKuwait ? injazStep : undefined,
        wakala: undefined,
        embassy: embassyStep,
        stamp: embassyStep?.status === "Stamped" ? embassyStep : undefined,
        ticket: plc
          ? ({
              ticket_number: plc.ticket_number || "",
              ticket_status: (plc as any)?.ticket_status || ticketStatus,
              flight_number: (plc as any)?.flight_number || "",
              airline: (plc as any)?.airline || "",
              flight_date: plc.flight_date ? plc.flight_date.split(" ")[0] : "",
              flight_time: String(
                (plc as any)?.flight_time ||
                  (plc.flight_date?.includes(" ") ? plc.flight_date.split(" ")[1] : "") ||
                  ""
              ).trim(),
            } as any)
          : undefined,
        departure:
          plc?.departed_on || (plc as any)?.departure_status || (plc as any)?.departure_date
            ? ({
                departed_on: plc?.departed_on,
                departure_status: (plc as any)?.departure_status,
                departure_date: (plc as any)?.departure_date,
                departure_time: (plc as any)?.departure_time,
              } as any)
            : undefined,

        // V2 Context
        placementId: plc?.name,
        placementStatus: plc?.status,
        clearanceStepName: activeStep?.name,
        isDeparted: plc?.status === "Departed" || applicant.applicant_state === "Departed" || applicant.status === "Departed",
      };

      rows.push(row);
    }

    // Sort rows so applicants recently changed (by applicant, placement, or clearance step) appear on top
    rows.sort((a, b) => {
      const getLatestTimestamp = (row: WorkspaceApplicantRow): number => {
        let maxTime = 0;
        const candidates = [
          row.applicant?.modified,
          row.plc?.modified,
          row.lms?.modified,
          row.injaz?.modified,
          row.embassy?.modified,
          row.ticket?.modified,
          row.applicant?.creation,
          row.plc?.creation,
          row.lms?.creation,
          row.injaz?.creation,
          row.embassy?.creation,
        ];
        for (const c of candidates) {
          if (c) {
            const t = new Date(c).getTime();
            if (!isNaN(t) && t > maxTime) maxTime = t;
          }
        }
        return maxTime;
      };

      return getLatestTimestamp(b) - getLatestTimestamp(a);
    });

    return rows;
  } catch (err) {
    console.error("fetchOperationalWorkspaceDataV2 error:", err);
    return [];
  }
}
