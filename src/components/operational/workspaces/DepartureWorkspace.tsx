"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Plane,
  Ticket,
  HeartPulse,
  Calendar,
  Clock,
  User,
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Edit3,
  FileDown,
  Puzzle,
} from "lucide-react";
import { OperationalColumn, WorkspaceApplicantRow } from "@/types/workspace";
import { OperationalTable } from "../OperationalTable";
import { ExcelTextInput, ExcelSelect, ExcelDateInput } from "../ExcelCellComponents";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  recordTicketDetailsV2,
  recordRescheduleV2,
  recordPredepartureMedicalResultV2,
  advancePlacementV2,
  advancePlacementToDepartedV2,
  getPlacementV2,
  setTicketingRemarksV2,
} from "@/lib/api/v2/placements";
import {
  checkAdvanceToTicketedGate,
  checkConfirmDepartureGate,
  checkRescheduleGate,
  isMedical2ExemptForGender,
  isPlaceholderTicketNumber,
  isPlacementCancelled,
  isPlacementDeparted,
} from "@/lib/workflow/prerequisites";
import { getCalendarDaysRemaining, parseLocalCalendarDay } from "@/lib/api/v2/medical";
import { renderCvPdfV2 } from "@/lib/api/v2/cv";
import { sendApplicantToExtension } from "@/lib/extensionBridge";
import { useAuth } from "@/components/providers/AuthProvider";
import { hasAnyV2Role } from "@/lib/auth/v2Roles";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { VisaValidUntil } from "../VisaValidUntil";
import { UndoLastStepButton } from "@/components/ui/UndoLastStepButton";

interface DepartureWorkspaceProps {
  data: WorkspaceApplicantRow[];
  isLoading: boolean;
  onRefresh: () => void;
  employees: { name: string; full_name?: string; email?: string }[];
  corridorFilter: string;
  onCorridorChange: (corridor: string) => void;
}

export function DepartureWorkspace({
  data,
  isLoading,
  onRefresh,
  employees,
  corridorFilter,
  onCorridorChange,
}: DepartureWorkspaceProps) {
  const queryClient = useQueryClient();
  const { authUser, roles, can } = useAuth();

  const authUserV2 = authUser
    ? {
        user: authUser.email,
        full_name: authUser.full_name || authUser.email,
        roles: Array.isArray(authUser.roles) ? authUser.roles : [],
      }
    : null;
  const isStrictAdmin = Boolean(
    (authUser?.email || "").toLowerCase() === "administrator" ||
      (roles || []).some((r: any) =>
        ["admin", "administrator", "system manager"].includes(
          String(r).trim().toLowerCase()
        )
      ) ||
      (authUserV2?.roles || []).some((r: any) =>
        ["admin", "administrator", "system manager"].includes(
          String(r).trim().toLowerCase()
        )
      )
  );
  const isAdmin =
    isStrictAdmin ||
    (authUserV2?.roles || []).some((r: any) =>
      ["manager", "agency admin"].includes(String(r).trim().toLowerCase())
    );
  const canEdit = can("manageTicketing");

  // Edit Modal State (Triggered ONLY via Action 'Edit' button, not row click)
  const [editingRow, setEditingRow] = React.useState<WorkspaceApplicantRow | null>(null);

  // Form State for Edit Modal (Airlines and Medical Exam Date removed as requested)
  const [modalTicketStatus, setModalTicketStatus] = React.useState<
    "Pending" | "Booked" | "Cancelled"
  >("Pending");
  const [modalTicketNumber, setModalTicketNumber] = React.useState("");
  const [modalFlightDate, setModalFlightDate] = React.useState("");
  const [modalFlightTime, setModalFlightTime] = React.useState("");
  const [modalTicketCost, setModalTicketCost] = React.useState<number | "">("");
  const [modalTicketDetails, setModalTicketDetails] = React.useState("");
  const [modalEmployee, setModalEmployee] = React.useState("");

  // Medical 2: preserve Pending vs Pass (FIT) vs Failed (UNFIT)
  const [modalMedical2Result, setModalMedical2Result] = React.useState<"Pending" | "Pass" | "Failed">("Pending");
  const [modalMedical2Remark, setModalMedical2Remark] = React.useState("");

  // Departure fields
  const [modalDepartureStatus, setModalDepartureStatus] = React.useState<
    "Pending" | "Departed" | "Rescheduled" | "Cancelled"
  >("Pending");
  const [modalRescheduleDate, setModalRescheduleDate] = React.useState("");
  const [modalRescheduleCause, setModalRescheduleCause] = React.useState<"Internal" | "Airport">(
    "Airport"
  );
  const [modalRescheduleCost, setModalRescheduleCost] = React.useState<number | "">("");

  // Modal field-level errors for immediate feedback
  const [modalFieldErrors, setModalFieldErrors] = React.useState<Record<string, string>>({});
  const setModalFieldError = React.useCallback((field: string, msg: string) => {
    setModalFieldErrors((prev) => ({ ...prev, [field]: msg }));
  }, []);
  const clearModalFieldError = React.useCallback((field: string) => {
    setModalFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  // Sync edit modal state when editingRow changes
  React.useEffect(() => {
    if (!editingRow) return;
    setModalFieldErrors({});

    const tkt = editingRow.ticket;
    const dep = editingRow.departure;

    setModalTicketStatus(editingRow.ticketStatus === "Booked" ? "Booked" : "Pending");
    setModalTicketNumber(
      editingRow.ticketNumber && editingRow.ticketNumber !== "—"
        ? editingRow.ticketNumber
        : tkt?.ticket_number || ""
    );
    setModalFlightDate(tkt?.flight_date || "");
    setModalFlightTime((tkt as any)?.flight_time || (dep as any)?.flight_time || "");
    setModalTicketCost((tkt as any)?.ticket_cost || "");
    setModalTicketDetails(editingRow.ticketRemark || "");
    setModalEmployee((tkt as any)?.employee || (dep as any)?.employee || "");

    const med2Val = String((dep as any)?.medical_2_result || (dep as any)?.medical_2_status || "").toUpperCase().trim();
    setModalMedical2Result(
      med2Val === "FIT" || med2Val === "PASS"
        ? "Pass"
        : med2Val === "UNFIT" || med2Val === "FAIL" || med2Val === "FAILED"
        ? "Failed"
        : "Pending"
    );
    setModalMedical2Remark((dep as any)?.medical_2_remark || "");

    const isDep = Boolean(dep?.departed_on);
    setModalDepartureStatus(isDep ? "Departed" : "Pending");
    setModalRescheduleDate((dep as any)?.reschedule_date || "");
    setModalRescheduleCause(
      (dep as any)?.reschedule_cause === "Internal" ? "Internal" : "Airport"
    );
    setModalRescheduleCost((dep as any)?.reschedule_cost || "");

    // Fetch latest placement details
    const placementName = editingRow.placementId || editingRow.dsrName;
    if (placementName) {
      getPlacementV2(placementName)
        .then((freshPlc) => {
          if (!freshPlc) return;
          if (freshPlc.ticket_number) setModalTicketNumber(freshPlc.ticket_number);
          if (freshPlc.status === "Ticketed" || freshPlc.status === "Departed" || freshPlc.ticket_number) {
            setModalTicketStatus("Booked");
          }
          if (freshPlc.flight_date) {
            const parts = freshPlc.flight_date.split(" ");
            setModalFlightDate(parts[0]);
            if (parts[1]) setModalFlightTime(parts[1]);
          }
          if (freshPlc.flight_time) setModalFlightTime(freshPlc.flight_time);
          if (freshPlc.ticket_cost !== undefined && freshPlc.ticket_cost !== null) {
            setModalTicketCost(freshPlc.ticket_cost);
          }
          const freshMed2 = String(freshPlc.medical_2_result || freshPlc.medical_2_status || "").toUpperCase().trim();
          if (freshMed2) {
            setModalMedical2Result(
              freshMed2 === "FIT" || freshMed2 === "PASS"
                ? "Pass"
                : freshMed2 === "UNFIT" || freshMed2 === "FAIL" || freshMed2 === "FAILED"
                ? "Failed"
                : "Pending"
            );
          }
          if (freshPlc.status === "Departed" || freshPlc.departed_on) {
            setModalDepartureStatus("Departed");
          }
        })
        .catch(() => {});
    }
  }, [editingRow]);

  // In-cell quick update helpers
  const handleUpdateTicketNumber = async (row: WorkspaceApplicantRow, ticketNo: string) => {
    if (!canEdit) {
      toast.error("Permission Denied: Read-only access.");
      throw new Error("Permission denied");
    }
    const placementName = row.placementId || row.dsrName;
    if (!placementName) {
      toast.error("No linked placement found");
      throw new Error("No linked placement found");
    }
    const plcStatus = row.placementStatus || row.plc?.status || row.stageStatus;
    const gate = checkAdvanceToTicketedGate({
      placement: { ...(row.plc || {}), status: plcStatus },
      ticketNumber: ticketNo,
      authUser: authUserV2,
    });
    if (!gate.allowed) {
      toast.error(gate.reason || "Cannot save ticket number");
      throw new Error(gate.reason || "Cannot save ticket number");
    }
    try {
      const flightDate =
        row.flightDate ||
        (row.ticket as any)?.flight_date ||
        new Date().toISOString().split("T")[0];
      await recordTicketDetailsV2(placementName, ticketNo.trim(), flightDate);

      // Only advance to Ticketed if currently Stamped (conforming to state machine gate)
      if (ticketNo.trim() && String(plcStatus || "").toLowerCase() === "stamped") {
        await advancePlacementV2(placementName, "Ticketed");
      }
      toast.success("Ticket Number saved");
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      await queryClient.invalidateQueries({ queryKey: ["placements"] });
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save ticket number");
      throw err;
    }
  };

  const handleUpdateFlightDate = async (row: WorkspaceApplicantRow, flightDate: string) => {
    if (!canEdit) {
      toast.error("Permission Denied: Read-only access.");
      throw new Error("Permission denied");
    }
    const placementName = row.placementId || row.dsrName;
    if (!placementName) {
      toast.error("No linked placement found");
      throw new Error("No linked placement found");
    }
    const plcStatus = row.placementStatus || row.plc?.status || row.stageStatus;
    const tktNo =
      (row.ticketNumber && row.ticketNumber !== "—"
        ? row.ticketNumber
        : (row.ticket as any)?.ticket_number) || "";
    const gate = checkAdvanceToTicketedGate({
      placement: { ...(row.plc || {}), status: plcStatus },
      ticketNumber: tktNo,
      authUser: authUserV2,
    });
    if (!gate.allowed) {
      toast.error(gate.reason || "Record a valid ticket number before setting flight date.");
      throw new Error(gate.reason || "Valid ticket number required");
    }
    try {
      await recordTicketDetailsV2(placementName, tktNo, flightDate.trim());
      toast.success("Flight date saved");
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      await queryClient.invalidateQueries({ queryKey: ["placements"] });
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save flight date");
      throw err;
    }
  };

  const handleUpdateFlightTime = async (row: WorkspaceApplicantRow, flightTime: string) => {
    if (!canEdit) {
      toast.error("Permission Denied: Read-only access.");
      throw new Error("Permission denied");
    }
    const placementName = row.placementId || row.dsrName;
    if (!placementName) {
      toast.error("No linked placement found");
      throw new Error("No linked placement found");
    }
    const plcStatus = row.placementStatus || row.plc?.status || row.stageStatus;
    const tktNo =
      (row.ticketNumber && row.ticketNumber !== "—"
        ? row.ticketNumber
        : (row.ticket as any)?.ticket_number) || "";
    const gate = checkAdvanceToTicketedGate({
      placement: { ...(row.plc || {}), status: plcStatus },
      ticketNumber: tktNo,
      authUser: authUserV2,
    });
    if (!gate.allowed) {
      toast.error(gate.reason || "Record a valid ticket number before setting flight time.");
      throw new Error(gate.reason || "Valid ticket number required");
    }
    try {
      const fDate =
        row.flightDate ||
        (row.ticket as any)?.flight_date ||
        new Date().toISOString().split("T")[0];
      // Sent empty, the backend takes the time off.
      await recordTicketDetailsV2(placementName, tktNo, fDate.trim(), undefined, flightTime.trim());
      toast.success("Flight time saved");
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      await queryClient.invalidateQueries({ queryKey: ["placements"] });
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save flight time");
      throw err;
    }
  };

  const handleUpdateMedical2 = async (
    row: WorkspaceApplicantRow,
    result: "Pending" | "Pass" | "Failed"
  ) => {
    if (!canEdit) {
      toast.error("Permission Denied: Read-only access.");
      throw new Error("Permission denied");
    }
    const placementName = row.placementId || row.dsrName;
    if (!placementName) return;
    const plcStatus = row.placementStatus || row.plc?.status || row.stageStatus;
    if (isPlacementDeparted(plcStatus) || isPlacementCancelled(plcStatus)) {
      toast.error(`Cannot modify Medical 2: placement is ${plcStatus}.`);
      throw new Error(`Placement is ${plcStatus}`);
    }
    if (result === "Pending") {
      toast.info("Select Pass (FIT) or Failed (UNFIT) to record a Medical 2 screening result.");
      return;
    }
    try {
      await recordPredepartureMedicalResultV2(
        placementName,
        result === "Pass" ? "FIT" : "UNFIT"
      );
      toast.success(`Medical 2 recorded as ${result}`);
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save Medical 2 result");
      throw err;
    }
  };

  const handleUpdateDepartureStatus = async (
    row: WorkspaceApplicantRow,
    status: "Pending" | "Departed" | "Rescheduled" | "Cancelled"
  ) => {
    if (!canEdit) {
      toast.error("Permission Denied: Read-only access.");
      throw new Error("Permission denied");
    }
    const placementName = row.placementId || row.dsrName;
    if (!placementName) return;
    const plcStatus = row.placementStatus || row.plc?.status || row.stageStatus;
    if (isPlacementDeparted(plcStatus) || isPlacementCancelled(plcStatus)) {
      toast.error(`Placement is ${plcStatus} and cannot be altered here.`);
      throw new Error(`Placement is ${plcStatus}`);
    }
    if (status === "Rescheduled") {
      setEditingRow(row);
      setModalDepartureStatus("Rescheduled");
      toast.info("Enter reschedule date and cause in the drawer to reschedule flight.");
      return;
    }
    if (status === "Cancelled") {
      toast.error("Cancellation must be performed via the dedicated Cancel workflow with a written reason.");
      return;
    }
    if (status !== "Departed") return;

    const resolveRowGender = (r: WorkspaceApplicantRow | null | undefined) =>
      r?.gender || r?.applicant?.gender || (r?.plc as any)?.applicant_gender || (r?.plc as any)?.gender || "";
    const rowGender = resolveRowGender(row);

    const depGate = checkConfirmDepartureGate({
      placement: { ...(row.plc || {}), status: plcStatus },
      gender: rowGender,
      ticketNumber: row.ticketNumber,
      flightDate: row.flightDate || (row.plc as any)?.flight_date,
      medical2Status: row.medical2Status,
      authUser: authUserV2,
    });
    if (!depGate.allowed) {
      toast.error("Departure Blocked", { description: depGate.reason });
      throw new Error(depGate.reason || "Departure prerequisites unmet");
    }

    try {
      await advancePlacementToDepartedV2({
        placementName,
        currentStatus: plcStatus,
        ticketNumber: row.ticketNumber,
        flightDate: row.flightDate,
        flightTime: row.flightTime,
        medical2Status: row.medical2Status,
        gender: rowGender,
      });
      toast.success(`Placement marked Departed for ${row.fullName}!`);
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to update departure status");
      throw err;
    }
  };

  // In-cell quick update helper: Remark (the ticketing remark)
  const handleUpdateRemark = async (row: WorkspaceApplicantRow, remark: string) => {
    try {
      const placementName = row.placementId || row.dsrName;
      if (!placementName) throw new Error("No linked placement found");
      await setTicketingRemarksV2(placementName, remark.trim());
      toast.success("Remark saved");
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      await queryClient.invalidateQueries({ queryKey: ["applicants"] });
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save remark");
      throw err;
    }
  };

  // Modal Save Mutation
  const modalSaveMutation = useMutation({
    mutationFn: async () => {
      if (!editingRow) return;
      if (!canEdit) {
        throw new Error("Permission Denied: You do not have permission to edit Ticketing & Departure.");
      }
      const placementName = editingRow.placementId || editingRow.dsrName;
      if (!placementName) {
        throw new Error("No linked active placement found for this candidate.");
      }
      const plcStatus = String(editingRow.placementStatus || editingRow.plc?.status || editingRow.stageStatus || "").trim();
      if (isPlacementDeparted(plcStatus) || isPlacementCancelled(plcStatus)) {
        throw new Error(`Placement is already ${plcStatus} and cannot be edited.`);
      }

      const editingGender =
        editingRow.gender ||
        editingRow.applicant?.gender ||
        (editingRow.plc as any)?.applicant_gender ||
        (editingRow.plc as any)?.gender ||
        "";
      const isMaleExempt = isMedical2ExemptForGender(editingGender);

      // Early field-level validation
      const errors: Record<string, string> = {};
      if ((modalTicketStatus === "Booked" || modalDepartureStatus === "Departed") && isPlaceholderTicketNumber(modalTicketNumber)) {
        errors.ticketNumber = "Cannot advance to Ticketed: a valid ticket number is required.";
      }
      if (!isPlaceholderTicketNumber(modalTicketNumber)) {
        const ticketGate = checkAdvanceToTicketedGate({
          placement: editingRow.plc || { status: plcStatus },
          ticketNumber: modalTicketNumber,
          authUser: authUserV2,
        });
        if (!ticketGate.allowed && plcStatus.toLowerCase() !== "stamped" && plcStatus.toLowerCase() !== "ticketed") {
          errors.ticketNumber = ticketGate.reason || "Placement must reach Stamped before ticketing.";
        }
      }
      if (modalDepartureStatus === "Departed") {
        const effFlightDate = String(modalFlightDate || editingRow.flightDate || (editingRow.plc as any)?.flight_date || "").trim();
        const flightDay = parseLocalCalendarDay(effFlightDate);
        if (!flightDay) {
          errors.flightDate = "Flight date is required before confirming departure.";
        } else {
          const daysUntilFlight = getCalendarDaysRemaining(effFlightDate);
          if (daysUntilFlight !== null && daysUntilFlight > 0) {
            errors.flightDate = `Cannot confirm departure before flight date (${effFlightDate.split(" ")[0]}).`;
          }
        }
        if (modalMedical2Result === "Failed" || String(editingRow.medical2Status || "").toUpperCase().trim() === "UNFIT") {
          errors.medical2 = "Cannot confirm departure: recorded Medical 2 result is UNFIT.";
        } else if (!isMaleExempt && modalMedical2Result !== "Pass") {
          errors.medical2 = "Cannot confirm departure: pre-departure Medical 2 must be FIT.";
        }
      }
      if (modalDepartureStatus === "Cancelled") {
        throw new Error("Cancellation requires the dedicated Cancel action with a written reason.");
      }
      if (modalDepartureStatus === "Rescheduled") {
        const reschGate = checkRescheduleGate({
          placement: editingRow.plc || { status: plcStatus, ticket_number: editingRow.ticketNumber, flight_date: editingRow.flightDate },
          ticketNumber: modalTicketNumber || editingRow.ticketNumber,
          flightDate: modalFlightDate || editingRow.flightDate,
          authUser: authUserV2,
        });
        if (!reschGate.allowed) {
          errors.rescheduleDate = reschGate.reason || "Reschedule requires a valid ticket and flight date first.";
        }
        if (!modalRescheduleDate) {
          errors.rescheduleDate = "Reschedule date is required.";
        }
        if (modalRescheduleCause === "Internal" && (!modalRescheduleCost || Number(modalRescheduleCost) <= 0)) {
          errors.rescheduleCost = "Internal reschedule requires penalty cost > 0.";
        }
      }
      if (Object.keys(errors).length > 0) {
        setModalFieldErrors(errors);
        throw new Error(Object.values(errors)[0]);
      }

      // 1. Record Ticket Details (no airline!)
      if (!isPlaceholderTicketNumber(modalTicketNumber)) {
        await recordTicketDetailsV2(
          placementName,
          modalTicketNumber.trim(),
          modalFlightDate || new Date().toISOString().split("T")[0],
          typeof modalTicketCost === "number" ? modalTicketCost : undefined,
          modalFlightTime.trim()
        );

        if (modalTicketStatus === "Booked" && plcStatus.toLowerCase() === "stamped") {
          await advancePlacementV2(placementName, "Ticketed");
        }
      }

      // 2. Record Pre-departure Medical 2 Check ONLY when explicitly recorded as Pass (FIT) or Failed (UNFIT)
      if (modalMedical2Result === "Pass" || modalMedical2Result === "Failed") {
        await recordPredepartureMedicalResultV2(
          placementName,
          modalMedical2Result === "Pass" ? "FIT" : "UNFIT"
        );
      }

      // Ticket notes are the ticketing remark.
      let ticketNote = modalTicketDetails.trim();
      const med2Note = modalMedical2Remark.trim();
      if (med2Note && !ticketNote.includes(med2Note)) {
        ticketNote = ticketNote ? `${ticketNote} | Medical 2: ${med2Note}` : `Medical 2: ${med2Note}`;
      }
      if (ticketNote !== (editingRow.ticketRemark || "").trim()) {
        await setTicketingRemarksV2(placementName, ticketNote);
      }

      // 3. Record Reschedule if applicable
      if (modalDepartureStatus === "Rescheduled" && modalRescheduleDate) {
        await recordRescheduleV2(
          placementName,
          modalRescheduleDate,
          modalRescheduleCause,
          typeof modalRescheduleCost === "number" ? modalRescheduleCost : undefined,
          undefined,
          undefined,
          modalFlightTime.trim()
        );
      }

      // 4. Record Departure Gate (enforces Ticketed + Medical 2 FIT for non-exempt genders)
      if (modalDepartureStatus === "Departed") {
        await advancePlacementToDepartedV2({
          placementName,
          currentStatus: plcStatus,
          ticketNumber: modalTicketNumber.trim() || editingRow.ticketNumber,
          flightDate: modalFlightDate || editingRow.flightDate,
          flightTime: modalFlightTime.trim() || editingRow.flightTime,
          ticketCost: typeof modalTicketCost === "number" ? modalTicketCost : undefined,
          medical2Status: modalMedical2Result === "Pass" ? "FIT" : modalMedical2Result === "Failed" ? "UNFIT" : editingRow.medical2Status,
          gender: editingGender,
        });
      }
    },
    onSuccess: async () => {
      toast.success(
        `Flight & Departure details for ${editingRow?.fullName} updated successfully!`
      );
      setEditingRow(null);
      await queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
      onRefresh();
    },
    onError: (err: any) => {
      const msg = formatCleanErrorMessage(err);
      setModalFieldError("general", msg);
      toast.error(msg);
    },
  });

  // Columns definition: Direct in-cell editing, elevated drawer fields, airline & exam date removed
  const columns: OperationalColumn<WorkspaceApplicantRow>[] = [
    {
      id: "edit",
      header: "EDIT",
      width: "48px",
      align: "center",
      sortable: false,
      cell: (row) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setEditingRow(row);
          }}
          className="p-1 rounded text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 transition-colors"
          title="Edit Candidate Record"
        >
          <Edit3 className="h-4 w-4" />
        </button>
      ),
    },
    {
      id: "no",
      header: "NO",
      width: "48px",
      align: "center",
      sortable: false,
      isReadOnly: true,
      cell: (_row, index) => (
        <span className="font-semibold text-slate-500 dark:text-zinc-400 font-mono text-xs">
          {index ?? 1}
        </span>
      ),
    },
    {
      id: "name",
      header: "NAME",
      accessorKey: "fullName",
      width: "200px",
      isReadOnly: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold text-[10px] border border-emerald-300/40 uppercase">
            {row.fullName.substring(0, 2)}
          </div>
          <span className="font-semibold text-slate-900 dark:text-white uppercase truncate block max-w-[180px]">
            {row.fullName}
          </span>
        </div>
      ),
    },
    {
      id: "passport",
      header: "PASSPORT",
      accessorKey: "passportNumber",
      width: "120px",
      isReadOnly: true,
      cell: (row) => (
        <span className="font-mono font-medium text-slate-700 dark:text-zinc-300">
          {row.passportNumber}
        </span>
      ),
    },
    {
      id: "visaDeadline",
      header: "VISA VALID UNTIL",
      width: "155px",
      align: "center",
      isReadOnly: true,
      cell: (row) => {
        const deadline =
          (row as any)?.visa_deadline ||
          (row.embassy as any)?.visa_deadline ||
          (row.departure as any)?.visa_deadline ||
          "";
        if (!deadline) return <span className="text-slate-400 font-mono text-xs">—</span>;

        const deadlineDate = new Date(deadline);
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        deadlineDate.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil(
          (deadlineDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
        );

        return (
          <div className="flex flex-col items-center">
            <span className="font-mono text-xs font-semibold text-slate-800 dark:text-zinc-200">
              {deadline}
            </span>
            <span
              className={cn(
                "text-[10px] font-bold px-1.5 py-0.5 rounded-full mt-0.5",
                diffDays < 0
                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
                  : diffDays <= 7
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
              )}
            >
              {diffDays < 0
                ? `${Math.abs(diffDays)}d expired`
                : `${diffDays}d remaining`}
            </span>
          </div>
        );
      },
    },
    {
      id: "ticketNumber",
      header: "TICKET NUMBER",
      width: "150px",
      editable: true,
      cell: (row) => {
        const val =
          row.ticketNumber && row.ticketNumber !== "—"
            ? row.ticketNumber
            : (row.ticket as any)?.ticket_number || "";
        return (
          <ExcelTextInput
            value={val}
            placeholder="Ticket #"
            disabled={!canEdit}
            onSave={(val) => handleUpdateTicketNumber(row, val)}
            className="font-mono font-bold text-blue-900 dark:text-blue-300"
          />
        );
      },
    },
    {
      id: "flightDate",
      header: "FLIGHT DATE",
      width: "140px",
      editable: true,
      cell: (row) => {
        const fDate = row.flightDate || (row.ticket as any)?.flight_date || "";
        return (
          <ExcelDateInput
            value={fDate}
            disabled={!canEdit}
            onSave={(val) => handleUpdateFlightDate(row, val)}
          />
        );
      },
    },
    {
      id: "flightTime",
      header: "FLIGHT TIME",
      width: "110px",
      editable: true,
      cell: (row) => {
        const fTime =
          row.flightTime ||
          (row.ticket as any)?.flight_time ||
          (row.departure as any)?.flight_time ||
          "";
        return (
          <ExcelTextInput
            value={fTime}
            placeholder="e.g. 14:30"
            disabled={!canEdit}
            onSave={(val) => handleUpdateFlightTime(row, val)}
            className="font-mono"
          />
        );
      },
    },
    {
      id: "medical2",
      header: "MEDICAL 2 RESULT",
      width: "130px",
      align: "center",
      editable: true,
      cell: (row) => {
        const rowGender =
          row.gender || row.applicant?.gender || (row.plc as any)?.applicant_gender || (row.plc as any)?.gender || "";
        if (isMedical2ExemptForGender(rowGender)) {
          return (
            <Badge
              variant="outline"
              className="text-[10px] font-semibold bg-emerald-50/70 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800"
              title="Male applicants are exempt from Pre-Departure Medical 2"
            >
              Not Required
            </Badge>
          );
        }
        const med2Raw = String(
          (row.departure as any)?.medical_2_result ||
            (row.departure as any)?.medical_2_status ||
            row.medical2Status ||
            ""
        )
          .toUpperCase()
          .trim();
        const normalized: "Pending" | "Pass" | "Failed" =
          med2Raw === "FIT" || med2Raw === "PASS"
            ? "Pass"
            : med2Raw === "UNFIT" || med2Raw === "FAIL" || med2Raw === "FAILED"
            ? "Failed"
            : "Pending";
        const isTerminal =
          isPlacementDeparted(row.placementStatus || row.plc?.status) ||
          isPlacementCancelled(row.placementStatus || row.plc?.status);

        return (
          <ExcelSelect
            value={normalized}
            options={[
              { value: "Pending", label: "Pending" },
              { value: "Pass", label: "Pass (FIT)" },
              { value: "Failed", label: "Failed (UNFIT)" },
            ]}
            disabled={!canEdit || isTerminal}
            onSave={(val) => handleUpdateMedical2(row, val as any)}
            className={
              normalized === "Pass"
                ? "font-bold text-emerald-700 dark:text-emerald-400"
                : normalized === "Failed"
                ? "font-bold text-rose-700 dark:text-rose-400"
                : "font-semibold text-amber-700 dark:text-amber-400"
            }
          />
        );
      },
    },
    {
      id: "status",
      header: "DEPARTURE STATUS",
      width: "140px",
      align: "center",
      editable: true,
      cell: (row) => {
        const plcStatus = row.placementStatus || row.plc?.status || row.stageStatus;
        const isDep = Boolean((row.departure as any)?.departed_on) || isPlacementDeparted(plcStatus);
        const currentVal = isDep ? "Departed" : "Pending";
        const isTerminal = isDep || isPlacementCancelled(plcStatus);

        return (
          <ExcelSelect
            value={currentVal}
            options={[
              { value: "Pending", label: "Pending" },
              { value: "Departed", label: "Departed" },
              { value: "Rescheduled", label: "Rescheduled" },
            ]}
            disabled={!canEdit || isTerminal}
            onSave={(val) => handleUpdateDepartureStatus(row, val as any)}
            className={
              currentVal === "Departed"
                ? "font-bold text-emerald-700 dark:text-emerald-400"
                : "font-semibold text-amber-700 dark:text-amber-400"
            }
          />
        );
      },
    },
    {
      id: "sponsorName",
      header: "SPONSOR NAME",
      accessorKey: "sponsorName",
      width: "160px",
      isReadOnly: true,
      cell: (row) => (
        <span className="text-slate-900 dark:text-white uppercase font-semibold truncate block max-w-[150px]">
          {row.sponsorName || "—"}
        </span>
      ),
    },
    {
      id: "remark",
      header: "REMARK",
      width: "160px",
      editable: true,
      cell: (row) => (
        <ExcelTextInput
          value={row.ticketRemark || ""}
          placeholder="Add remark..."
          disabled={!canEdit}
          onSave={(val) => handleUpdateRemark(row, val)}
          className="text-xs"
        />
      ),
    },
    {
      id: "final_action",
      header: "ACTION",
      width: "135px",
      align: "center",
      sortable: false,
      cell: (row) => (
        <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {/* Candidate Dossier / CV PDF */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                toast.info("Preparing candidate dossier...");
                const blob = await renderCvPdfV2(row.applicantId);
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `Candidate_${row.passportNumber || row.applicantId}.pdf`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                window.URL.revokeObjectURL(url);
                toast.success("Dossier downloaded successfully!");
              } catch {
                window.open(`/applicants/${row.applicantId}/cv`, "_blank");
              }
            }}
            className="h-7 px-2 text-[11px] font-semibold gap-1 text-emerald-800 dark:text-emerald-300 border-emerald-400/40 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
            title="Download Candidate Dossier / CV"
          >
            <FileDown className="h-3 w-3" />
            <span>Doc</span>
          </Button>

          {/* Send to Browser Extension Button */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const res = await sendApplicantToExtension(row.applicant || (row as any));
                if (res.success) {
                  toast.success(`${row.fullName} loaded into Extension!`);
                } else {
                  toast.info(`Candidate dispatched to Extension (${row.applicantId})`);
                }
              } catch (err: any) {
                toast.error("Failed to send candidate to extension", {
                  description: formatCleanErrorMessage(err),
                });
              }
            }}
            className="h-7 px-2 text-[11px] font-semibold gap-1 text-indigo-700 dark:text-indigo-300 border-indigo-400/40 hover:bg-indigo-50 dark:hover:bg-indigo-950/60"
            title="Load into Chrome Extension for flight manifest & eVisa checks"
          >
            <Puzzle className="h-3 w-3 text-indigo-500" />
            <span>Extension</span>
          </Button>

          {/* Undo Placement Step */}
          {(row.placementId || row.dsrName) && (
            <UndoLastStepButton
              doctype="Placement"
              name={row.placementId || row.dsrName || ""}
              askOnClick
              onSuccess={onRefresh}
              size="sm"
              className="h-7 px-2 text-[11px]"
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <OperationalTable
        title="Flight Ticketing & Airport Departure"
        subtitle="Airline booking, flight scheduling, pre-departure medical fitness, and Bole Airport dispatch."
        columns={columns}
        data={data}
        isLoading={isLoading}
        selectedRowId={editingRow?.applicantId}
        onRowClick={() => {
          // Explicitly do not open drawer or modal on row click
        }}
        onRefresh={onRefresh}
        corridorFilter={corridorFilter}
        onCorridorChange={onCorridorChange}
      />

      {/* ------------------------------------------------------------- */}
      {/* Edit Modal Dialog (Replaces Side Drawer)                     */}
      {/* ------------------------------------------------------------- */}
      <Dialog open={!!editingRow} onOpenChange={(open) => !open && setEditingRow(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#121216] border-slate-200 dark:border-[#2a2a35] p-6 shadow-2xl">
          <DialogHeader>
            <div className="flex items-center gap-3 pb-2 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-950/80 text-blue-700 dark:text-blue-400 font-bold border border-blue-200 dark:border-blue-800">
                <Plane className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span className="uppercase">{editingRow?.fullName}</span>
                  <Badge
                    className={
                      modalDepartureStatus === "Departed"
                        ? "bg-emerald-600 text-white font-bold text-[10px]"
                        : "bg-amber-500 text-white font-bold text-[10px]"
                    }
                  >
                    {modalDepartureStatus}
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
                  Passport: <span className="font-mono font-bold text-slate-700 dark:text-zinc-300">{editingRow?.passportNumber}</span> | Country: {editingRow?.destinationCountry || "Saudi Arabia"}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 py-3 text-xs">
            {/* Dossier Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-[#18181f] border border-slate-200 dark:border-[#262632]">
              <div>
                <Label className="text-[11px] text-slate-500 dark:text-zinc-400">Destination</Label>
                <div className="font-semibold text-slate-800 dark:text-zinc-200 mt-0.5">
                  {editingRow?.destinationCountry || "Saudi Arabia"}
                </div>
              </div>
              <div>
                <Label className="text-[11px] text-slate-500 dark:text-zinc-400">Sponsor Name</Label>
                <div className="font-semibold text-slate-800 dark:text-zinc-200 mt-0.5 uppercase">
                  {editingRow?.sponsorName || "—"}
                </div>
              </div>
              <div>
                <Label className="text-[11px] text-slate-500 dark:text-zinc-400">Visa Number</Label>
                <div className="font-mono font-semibold text-slate-800 dark:text-zinc-200 mt-0.5">
                  {editingRow?.visaNumber || "—"}
                </div>
              </div>
              <div>
                <Label className="text-[11px] text-slate-500 dark:text-zinc-400">Visa Valid Until</Label>
                {(() => {
                  const deadline =
                    (editingRow as any)?.visa_deadline ||
                    (editingRow?.embassy as any)?.visa_deadline ||
                    (editingRow?.departure as any)?.visa_deadline ||
                    "";
                  if (!deadline) {
                    return <div className="font-mono text-slate-400 mt-0.5 text-xs">—</div>;
                  }
                  const deadlineDate = new Date(deadline);
                  const now = new Date();
                  now.setHours(0, 0, 0, 0);
                  deadlineDate.setHours(0, 0, 0, 0);
                  const diffDays = Math.ceil(
                    (deadlineDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
                  );
                  return (
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="font-mono font-semibold text-slate-800 dark:text-zinc-200 text-xs">{deadline}</span>
                      <span
                        className={cn(
                          "text-[10px] font-bold px-1.5 py-0.5 rounded-full",
                          diffDays < 0
                            ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
                            : diffDays <= 7
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                        )}
                      >
                        {diffDays < 0 ? `${Math.abs(diffDays)}d expired` : `${diffDays}d left`}
                      </span>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Ticket Booking Fields (Airline removed as requested) */}
            <div className="rounded-xl border border-slate-200 dark:border-[#2c2c36] p-4 bg-white dark:bg-[#16161c] space-y-3">
              <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-zinc-200">
                <Ticket className="h-4 w-4 text-blue-600" />
                <span>Flight Ticket Information</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Ticket Status
                  </Label>
                  <div className="mt-1">
                    <Select
                      value={modalTicketStatus}
                      disabled={!canEdit || modalSaveMutation.isPending}
                      onChange={(e) => {
                        const nextStatus = e.target.value as any;
                        setModalTicketStatus(nextStatus);
                        if (nextStatus === "Booked" && !modalTicketNumber.trim()) {
                          setModalFieldError("ticketNumber", "Ticket / PNR number is required when Booked.");
                        } else {
                          clearModalFieldError("ticketNumber");
                        }
                      }}
                      className="h-9 text-xs font-semibold"
                    >
                      <option value="Pending">Pending (Not Booked)</option>
                      <option value="Booked">Booked (Ticket Issued)</option>
                      <option value="Cancelled">Cancelled</option>
                    </Select>
                  </div>
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Ticket / PNR Number
                  </Label>
                  <Input
                    type="text"
                    placeholder="e.g. 071-2394829103"
                    value={modalTicketNumber}
                    disabled={!canEdit || modalSaveMutation.isPending}
                    onChange={(e) => {
                      setModalTicketNumber(e.target.value);
                      clearModalFieldError("ticketNumber");
                    }}
                    onBlur={() => {
                      if (modalTicketStatus === "Booked" && !modalTicketNumber.trim()) {
                        setModalFieldError("ticketNumber", "Ticket / PNR number is required when Booked.");
                      }
                    }}
                    className={cn(
                      "h-9 mt-1 text-xs font-mono font-bold bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]",
                      modalFieldErrors.ticketNumber && "border-rose-500 ring-1 ring-rose-500/20"
                    )}
                  />
                  {modalFieldErrors.ticketNumber && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      <span>{modalFieldErrors.ticketNumber}</span>
                    </p>
                  )}
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Flight Date
                  </Label>
                  <Input
                    type="date"
                    value={modalFlightDate}
                    disabled={!canEdit || modalSaveMutation.isPending}
                    onChange={(e) => {
                      setModalFlightDate(e.target.value);
                      clearModalFieldError("flightDate");
                    }}
                    className={cn(
                      "h-9 mt-1 text-xs bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]",
                      modalFieldErrors.flightDate && "border-rose-500 ring-1 ring-rose-500/20"
                    )}
                  />
                  {modalFieldErrors.flightDate && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      <span>{modalFieldErrors.flightDate}</span>
                    </p>
                  )}
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Flight Time
                  </Label>
                  <Input
                    type="text"
                    placeholder="e.g. 14:30"
                    value={modalFlightTime}
                    disabled={!canEdit || modalSaveMutation.isPending}
                    onChange={(e) => setModalFlightTime(e.target.value)}
                    className="h-9 mt-1 text-xs font-mono bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]"
                  />
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Ticket Cost (ETB)
                  </Label>
                  <Input
                    type="number"
                    placeholder="e.g. 45000"
                    value={modalTicketCost}
                    disabled={!canEdit || modalSaveMutation.isPending}
                    onChange={(e) =>
                      setModalTicketCost(e.target.value ? Number(e.target.value) : "")
                    }
                    className="h-9 mt-1 text-xs bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]"
                  />
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Ticket Notes
                  </Label>
                  <Input
                    type="text"
                    placeholder="e.g. Direct flight via Bole Airport"
                    value={modalTicketDetails}
                    disabled={!canEdit || modalSaveMutation.isPending}
                    onChange={(e) => setModalTicketDetails(e.target.value)}
                    className="h-9 mt-1 text-xs bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]"
                  />
                </div>
              </div>
            </div>

            {/* Medical 2 Section: Only include result (Pass or Failed), exam date removed */}
            <div className="rounded-xl border border-slate-200 dark:border-[#2c2c36] p-4 bg-white dark:bg-[#16161c] space-y-3">
              <div className="flex items-center justify-between gap-2 font-bold text-slate-800 dark:text-zinc-200">
                <div className="flex items-center gap-2">
                  <HeartPulse className="h-4 w-4 text-emerald-600" />
                  <span>Medical 2 (Pre-departure Fitness)</span>
                </div>
                {isMedical2ExemptForGender(
                  editingRow?.gender || editingRow?.applicant?.gender || (editingRow?.plc as any)?.applicant_gender || (editingRow?.plc as any)?.gender
                ) && (
                  <Badge variant="outline" className="text-[10px] font-semibold bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300">
                    Not Required (Male Exempt)
                  </Badge>
                )}
              </div>

              {isMedical2ExemptForGender(
                editingRow?.gender || editingRow?.applicant?.gender || (editingRow?.plc as any)?.applicant_gender || (editingRow?.plc as any)?.gender
              ) ? (
                <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                  Male candidates do not require Pre-Departure Medical 2 before confirming departure.
                </p>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Medical 2 Result
                  </Label>
                  <div className="mt-1">
                    <Select
                      value={modalMedical2Result}
                      disabled={!canEdit || modalSaveMutation.isPending || isPlacementDeparted(editingRow?.placementStatus || editingRow?.plc?.status) || isPlacementCancelled(editingRow?.placementStatus || editingRow?.plc?.status)}
                      onChange={(e) => {
                        const nextRes = e.target.value as any;
                        setModalMedical2Result(nextRes);
                        clearModalFieldError("medical2");
                      }}
                      error={Boolean(modalFieldErrors.medical2)}
                      className="h-9 text-xs font-semibold"
                    >
                      <option value="Pending">Pending (Required for Departure)</option>
                      <option value="Pass">Pass (FIT)</option>
                      <option value="Failed">Failed (UNFIT)</option>
                    </Select>
                  </div>
                  {modalFieldErrors.medical2 && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      <span>{modalFieldErrors.medical2}</span>
                    </p>
                  )}
                </div>

                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Medical 2 Remark
                  </Label>
                  <Input
                    type="text"
                    placeholder="e.g. Normal repeat checkup"
                    value={modalMedical2Remark}
                    disabled={!canEdit || modalSaveMutation.isPending}
                    onChange={(e) => setModalMedical2Remark(e.target.value)}
                    className="h-9 mt-1 text-xs bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]"
                  />
                </div>
              </div>
              )}
            </div>

            {/* Bole Airport Departure Confirmation */}
            <div className="rounded-xl border border-slate-200 dark:border-[#2c2c36] p-4 bg-white dark:bg-[#16161c] space-y-3">
              <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-zinc-200">
                <Plane className="h-4 w-4 text-emerald-600" />
                <span>Bole Airport Dispatch</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Departure Status
                  </Label>
                  <div className="mt-1">
                    <Select
                      value={modalDepartureStatus}
                      disabled={!canEdit || modalSaveMutation.isPending}
                      onChange={(e) => {
                        const nextDep = e.target.value as any;
                        setModalDepartureStatus(nextDep);
                        clearModalFieldError("medical2");
                        if (nextDep === "Rescheduled" && !modalRescheduleDate) {
                          setModalFieldError("rescheduleDate", "Reschedule date is required.");
                        } else {
                          clearModalFieldError("rescheduleDate");
                        }
                      }}
                      className="h-9 text-xs font-semibold"
                    >
                      <option value="Pending">Pending (Not Dispatched)</option>
                      <option value="Departed">Departed (Successfully Boarded)</option>
                      <option value="Rescheduled">Rescheduled</option>
                      <option value="Cancelled">Cancelled</option>
                    </Select>
                  </div>
                </div>

                {modalDepartureStatus === "Rescheduled" && (
                  <>
                    <div>
                      <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                        New Reschedule Date
                      </Label>
                      <Input
                        type="date"
                        value={modalRescheduleDate}
                        disabled={!canEdit || modalSaveMutation.isPending}
                        onChange={(e) => {
                          setModalRescheduleDate(e.target.value);
                          clearModalFieldError("rescheduleDate");
                        }}
                        onBlur={() => {
                          if (!modalRescheduleDate) {
                            setModalFieldError("rescheduleDate", "Reschedule date is required.");
                          }
                        }}
                        className={cn(
                          "h-9 mt-1 text-xs bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]",
                          modalFieldErrors.rescheduleDate && "border-rose-500 ring-1 ring-rose-500/20"
                        )}
                      />
                      {modalFieldErrors.rescheduleDate && (
                        <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1">
                          <AlertCircle className="h-3 w-3 shrink-0" />
                          <span>{modalFieldErrors.rescheduleDate}</span>
                        </p>
                      )}
                    </div>
                    <div>
                      <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                        Reschedule Cause
                      </Label>
                      <div className="mt-1">
                        <Select
                          value={modalRescheduleCause}
                          disabled={!canEdit || modalSaveMutation.isPending}
                          onChange={(e) => {
                            const cause = e.target.value as any;
                            setModalRescheduleCause(cause);
                            if (cause === "Internal" && (!modalRescheduleCost || Number(modalRescheduleCost) <= 0)) {
                              setModalFieldError("rescheduleCost", "Internal reschedule requires penalty cost > 0.");
                            } else {
                              clearModalFieldError("rescheduleCost");
                            }
                          }}
                          className="h-9 text-xs"
                        >
                          <option value="Airport">Airport / Flight Delay</option>
                          <option value="Internal">Agency Internal Cause</option>
                        </Select>
                      </div>
                    </div>
                    <div>
                      <Label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                        Reschedule Penalty Cost (ETB)
                      </Label>
                      <Input
                        type="number"
                        placeholder="e.g. 5000"
                        value={modalRescheduleCost}
                        disabled={!canEdit || modalSaveMutation.isPending}
                        onChange={(e) => {
                          setModalRescheduleCost(e.target.value ? Number(e.target.value) : "");
                          clearModalFieldError("rescheduleCost");
                        }}
                        onBlur={() => {
                          if (modalRescheduleCause === "Internal" && (!modalRescheduleCost || Number(modalRescheduleCost) <= 0)) {
                            setModalFieldError("rescheduleCost", "Internal reschedule requires penalty cost > 0.");
                          }
                        }}
                        className={cn(
                          "h-9 mt-1 text-xs bg-white dark:bg-[#1a1a20] border-slate-200 dark:border-[#2c2c36]",
                          modalFieldErrors.rescheduleCost && "border-rose-500 ring-1 ring-rose-500/20"
                        )}
                      />
                      {modalFieldErrors.rescheduleCost && (
                        <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1">
                          <AlertCircle className="h-3 w-3 shrink-0" />
                          <span>{modalFieldErrors.rescheduleCost}</span>
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
            {modalFieldErrors.general && (
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{modalFieldErrors.general}</span>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t border-slate-100 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={modalSaveMutation.isPending}
              onClick={() => setEditingRow(null)}
              className="text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                modalSaveMutation.isPending ||
                !canEdit ||
                isPlacementDeparted(editingRow?.placementStatus || editingRow?.plc?.status) ||
                isPlacementCancelled(editingRow?.placementStatus || editingRow?.plc?.status)
              }
              onClick={() => modalSaveMutation.mutate()}
              className="text-xs font-semibold bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white"
            >
              {modalSaveMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
