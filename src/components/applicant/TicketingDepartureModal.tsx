"use client";

import * as React from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ticket,
  Plane,
  HeartPulse,
  Calendar,
  AlertTriangle,
  Loader2,
  CheckCircle2,
  Clock,
  DollarSign,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import {
  recordTicketDetailsV2,
  recordRescheduleV2,
  recordPredepartureMedicalResultV2,
  advancePlacementV2,
  recordFlightOutcomeV2,
  undoFlightOutcomeV2,
  undoRescheduleV2,
  clearPredepartureMedicalResultV2,
  getPlacementV2,
  V2PlacementRecord,
} from "@/lib/api/v2/placements";
import { getApplicantV2 } from "@/lib/api/v2/applicants";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  checkAdvanceToTicketedGate,
  checkConfirmDepartureGate,
  checkRescheduleGate,
  isMedical2ExemptForGender,
  isPlacementCancelled,
  isPlacementDeparted,
} from "@/lib/workflow/prerequisites";

interface TicketingDepartureModalProps {
  isOpen: boolean;
  onClose: () => void;
  placement: V2PlacementRecord | null;
  applicantName: string;
  applicantGender?: string | null;
  initialTab?: "ticket" | "reschedule" | "medical2" | "departure";
  onSuccess?: () => void;
}

export function TicketingDepartureModal({
  isOpen,
  onClose,
  placement: placementProp,
  applicantName,
  applicantGender,
  initialTab = "ticket",
  onSuccess,
}: TicketingDepartureModalProps) {
  const [activeTab, setActiveTab] = React.useState<"ticket" | "reschedule" | "medical2" | "departure">(initialTab);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const queryClient = useQueryClient();
  const { authUser, can } = useAuth();
  const canTicket = can("manageTicketing") || can("createTicket");
  const canDepart = can("manageTicketing") || can("createDeparture");
  const canRecordMed2 = can("manageMedical") || can("manageTicketing");

  // The placement as it is now: the row the window was opened from can be minutes old, and every
  // step here (ticket, Medical 2, departure) changes it.
  const { data: freshPlacement, refetch: refetchPlacement } = useQuery({
    queryKey: ["placement", placementProp?.name],
    queryFn: () => getPlacementV2(placementProp!.name),
    enabled: isOpen && Boolean(placementProp?.name),
    staleTime: 0,
  });
  const placement = (freshPlacement && freshPlacement.name === placementProp?.name ? freshPlacement : placementProp) as V2PlacementRecord;
  const { data: fetchedApplicant } = useQuery({
    queryKey: ["applicant", placement?.applicant],
    queryFn: () => getApplicantV2(placement!.applicant).catch(() => null),
    enabled:
      isOpen &&
      Boolean(placement?.applicant) &&
      !applicantGender &&
      !(placement as any)?.applicant_gender &&
      !(placement as any)?.gender,
  });
  const resolvedGender =
    applicantGender ??
    fetchedApplicant?.gender ??
    (placement as any)?.applicant_gender ??
    (placement as any)?.gender ??
    null;
  const isMed2Exempt = isMedical2ExemptForGender(resolvedGender);

  React.useEffect(() => {
    setActiveTab(initialTab === "medical2" && isMed2Exempt ? "departure" : initialTab);
  }, [initialTab, isOpen, isMed2Exempt]);

  // Ticketing Form State
  const [ticketNumber, setTicketNumber] = React.useState(placement?.ticket_number || "");
  const [flightDate, setFlightDate] = React.useState(placement?.flight_date || "");
  const [flightTime, setFlightTime] = React.useState((placement as any)?.flight_time || "");
  const [ticketCost, setTicketCost] = React.useState<string>(placement?.ticket_cost ? String(placement.ticket_cost) : "");
  const [overrideReason, setOverrideReason] = React.useState<string>("");

  // Reschedule Form State
  const [rescheduleDate, setRescheduleDate] = React.useState("");
  const [rescheduleTime, setRescheduleTime] = React.useState("");
  const [rescheduleCause, setRescheduleCause] = React.useState<"Internal" | "Airport">("Internal");
  const [rescheduleCost, setRescheduleCost] = React.useState("");
  const [newTicketNumber, setNewTicketNumber] = React.useState("");

  // Flight Outcome State
  const [outcomeDate, setOutcomeDate] = React.useState(new Date().toISOString().split("T")[0]);
  const [outcomeReason, setOutcomeReason] = React.useState("");

  // Medical 2 State
  const [medical2Status, setMedical2Status] = React.useState<"FIT" | "UNFIT">("FIT");
  const [medical2ExamDate, setMedical2ExamDate] = React.useState(new Date().toISOString().split("T")[0]);
  const [isUnfitConfirmOpen, setIsUnfitConfirmOpen] = React.useState(false);

  // The form shows this placement's saved ticket (the window is mounted once and reused for every row).
  React.useEffect(() => {
    if (!isOpen) return;
    setTicketNumber(placement?.ticket_number || "");
    setFlightDate(placement?.flight_date || "");
    setFlightTime((placement as any)?.flight_time || "");
    setOverrideReason("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, placement?.name, placement?.ticket_number, placement?.flight_date, (placement as any)?.flight_time]);

  // After any change here: this window, the tables and the Undo buttons read the new state.
  const afterChange = async () => {
    await refetchPlacement();
    queryClient.invalidateQueries({ queryKey: ["placement"] });
    queryClient.invalidateQueries({ queryKey: ["placements"] });
    queryClient.invalidateQueries({ queryKey: ["operational_workspace_v2"] });
    onSuccess?.();
  };

  const visaDeadline = (placement as any)?.visa_deadline || (placement as any)?.visa_valid_until;
  const visaDeadlineInfo = React.useMemo(() => {
    if (!visaDeadline) return null;
    const deadlineDate = new Date(visaDeadline);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    deadlineDate.setHours(0, 0, 0, 0);
    const diffDays = Math.ceil(
      (deadlineDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
    );
    return { deadline: visaDeadline, diffDays };
  }, [visaDeadline]);

  // After every hook: a hook below an early return runs on some renders only (React's hook order).
  if (!placement) return null;

  // 1. Record Ticket Details
  const handleRecordTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    const ticketGate = checkAdvanceToTicketedGate({
      placement,
      ticketNumber,
      overrideReason,
      authUser,
    });
    if (!ticketGate.allowed) {
      toast.error("Ticketing Blocked", { description: ticketGate.reason });
      return;
    }
    if (!flightDate) {
      toast.error("Required Fields Missing", { description: "Please provide ticket number and flight date." });
      return;
    }

    setIsSubmitting(true);
    try {
      const parsedCost = ticketCost ? parseFloat(ticketCost) : undefined;
      const res = await recordTicketDetailsV2(
        placement.name,
        ticketNumber.trim(),
        flightDate,
        parsedCost,
        flightTime ? flightTime.trim() : undefined,
        overrideReason.trim() || undefined
      );
      if (res?.warning) {
        toast.warning("Warning", { description: res.warning });
      }
      // Saving the ticket does not move the case; Stamped -> Ticketed is its own step.
      let moved = placement.status !== "Stamped";
      if (placement.status === "Stamped") {
        try {
          await advancePlacementV2(placement.name, "Ticketed");
          moved = true;
        } catch (advErr: any) {
          toast.error("Ticket saved, but the case did not move to Ticketed", { description: advErr?.message });
        }
      }
      if (moved) {
        toast.success("Ticket Details Recorded", {
          description: placement.status === "Stamped" ? `Flight details saved for ${applicantName}. Stage moved to Ticketed.` : `Flight details saved for ${applicantName}.`,
        });
      }
      await afterChange();
      if (moved) setActiveTab(isMed2Exempt ? "departure" : "medical2");
    } catch (err: any) {
      toast.error("Ticketing Failed", {
        description: err?.message || "Failed to record ticket details. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. Record Flight Reschedule
  const handleRecordReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const rescheduleGate = checkRescheduleGate({
      placement,
      ticketNumber: placement?.ticket_number,
      flightDate: placement?.flight_date,
      authUser,
    });
    if (!rescheduleGate.allowed) {
      toast.error("Reschedule Blocked", {
        description: rescheduleGate.reason || "Cannot reschedule flight.",
      });
      return;
    }
    if (!rescheduleDate) {
      toast.error("Required Field Missing", { description: "Please specify the new rescheduled flight date." });
      return;
    }

    if (rescheduleCause === "Internal" && (!rescheduleCost || parseFloat(rescheduleCost) <= 0)) {
      toast.error("Cost Required", { description: "Internal reschedule requires a new ticket cost in ETB." });
      return;
    }

    setIsSubmitting(true);
    try {
      const parsedCost = rescheduleCause === "Internal" && rescheduleCost ? parseFloat(rescheduleCost) : undefined;
      const res = await recordRescheduleV2(
        placement.name,
        rescheduleDate,
        rescheduleCause,
        parsedCost,
        rescheduleCause === "Internal" && newTicketNumber.trim() ? newTicketNumber.trim() : undefined,
        undefined,
        rescheduleTime ? rescheduleTime.trim() : undefined
      );
      toast.success("Flight Reschedule Recorded", {
        description: res?.message || `Flight rescheduled to ${rescheduleDate}.`,
      });
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Reschedule Failed", {
        description: err?.message || "Failed to record flight reschedule. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Undo Reschedule (N9)
  const handleUndoReschedule = async () => {
    setIsSubmitting(true);
    try {
      await undoRescheduleV2(placement.name);
      toast.success("Reschedule Undone", { description: "Flight details restored to earlier flight." });
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Failed to undo reschedule", { description: err?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Clear Pre-departure Medical 2 Result (N9)
  const handleClearMedical2 = async () => {
    if (!canRecordMed2 || isPlacementDeparted(placement) || isPlacementCancelled(placement)) {
      toast.error("Action Blocked", {
        description: !canRecordMed2
          ? "You do not have permission to modify Medical 2."
          : `Medical 2 cannot be altered once placement is ${placement.status}.`,
      });
      return;
    }
    setIsSubmitting(true);
    try {
      await clearPredepartureMedicalResultV2(placement.name);
      toast.success("Medical 2 Cleared", { description: "Pre-departure medical screening result reset." });
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Failed to clear medical result", { description: err?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Record Local Return (N4)
  const handleRecordLocalReturn = async () => {
    setIsSubmitting(true);
    try {
      await recordFlightOutcomeV2(placement.name, "Local return", undefined, outcomeReason || undefined);
      toast.success("Local Return Recorded", {
        description: "Candidate did not board flight. Case remains Ticketed until rescheduled.",
      });
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Failed to record Local return", { description: err?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Record International Return (N4)
  const handleRecordInternationalReturn = async () => {
    if (!outcomeDate) {
      toast.error("Return Date Required", { description: "Please enter the date candidate returned." });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await recordFlightOutcomeV2(
        placement.name,
        "International return",
        outcomeDate,
        outcomeReason || undefined
      );
      toast.success("International Return Recorded", {
        description: res?.replacement_owed
          ? "Candidate returned within 90 days. A replacement is owed."
          : "Candidate returned 90 days or more after departure. No replacement owed.",
      });
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Failed to record International return", { description: err?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Undo Flight Outcome (N4)
  const handleUndoFlightOutcome = async () => {
    setIsSubmitting(true);
    try {
      await undoFlightOutcomeV2(placement.name);
      toast.success("Flight Outcome Undone");
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Failed to undo flight outcome", { description: err?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 3. Record Pre-Departure Medical 2
  const executeRecordMedical2 = async () => {
    if (!canRecordMed2 || isPlacementDeparted(placement) || isPlacementCancelled(placement)) {
      toast.error("Action Blocked", {
        description: !canRecordMed2
          ? "You do not have permission to record Medical 2."
          : `Medical 2 cannot be altered once placement is ${placement.status}.`,
      });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await recordPredepartureMedicalResultV2(placement.name, medical2Status, medical2ExamDate);
      toast.success("Medical 2 Recorded", {
        description: res?.message || `Pre-departure medical status set to ${medical2Status}.`,
      });
      await afterChange();
      if (medical2Status === "FIT") {
        setActiveTab("departure");
      } else {
        onClose();
      }
    } catch (err: any) {
      toast.error("Medical 2 Failed", {
        description: err?.message || "Failed to record pre-departure medical record. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRecordMedical2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (medical2Status === "UNFIT") {
      setIsUnfitConfirmOpen(true);
      return;
    }
    await executeRecordMedical2();
  };

  // 4. Finalize Departure
  const handleConfirmDeparture = async () => {
    const depGate = checkConfirmDepartureGate({
      placement,
      gender: resolvedGender,
      flightDate: placement?.flight_date || flightDate,
      authUser,
    });
    if (!depGate.allowed) {
      toast.error("Departure Blocked", {
        description: depGate.reason || "Departure prerequisites are unmet.",
      });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await advancePlacementV2(placement.name, "Departed");
      toast.success("Placement Departed", {
        description: res?.message || `Candidate officially Departed. 90-day free-replacement window anchored.`,
      });
      await afterChange();
      onClose();
    } catch (err: any) {
      toast.error("Departure Clearance Failed", {
        description: err?.message || "Unable to confirm departure. Please verify that Medical 2 is passed (FIT).",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[560px] bg-white dark:bg-[#121216] border-slate-200 dark:border-[#222228]">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Plane className="h-5 w-5 text-indigo-600" />
              <DialogTitle className="text-base font-bold text-slate-900 dark:text-white">
                Ticketing & Departure Workspace
              </DialogTitle>
            </div>
            <Badge variant="outline" className="text-[10px] border-indigo-300 text-indigo-800 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300">
              {placement.status || "Ticketing"}
            </Badge>
          </div>
          <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
            Candidate: <strong>{applicantName}</strong> • Current Placement Stage: <strong>{placement.status}</strong>
          </DialogDescription>
          {visaDeadlineInfo && (
            <div className="flex items-center gap-2 mt-1 text-[11px] font-medium">
              <span className="text-slate-500">Visa Valid Until:</span>
              <span className="font-mono font-semibold text-slate-800 dark:text-zinc-200">{visaDeadlineInfo.deadline}</span>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] px-1.5 py-0",
                  visaDeadlineInfo.diffDays < 0
                    ? "border-rose-300 text-rose-700 bg-rose-50 dark:bg-rose-950/60 dark:text-rose-400"
                    : visaDeadlineInfo.diffDays <= 7
                    ? "border-amber-300 text-amber-800 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-300"
                    : "border-emerald-300 text-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-300"
                )}
              >
                {visaDeadlineInfo.diffDays < 0
                  ? `${Math.abs(visaDeadlineInfo.diffDays)}d expired`
                  : `${visaDeadlineInfo.diffDays}d remaining`}
              </Badge>
            </div>
          )}
        </DialogHeader>

        {/* Tab Selection */}
        <div className="flex items-center gap-1 border-b border-slate-200 dark:border-[#202028] pb-2 overflow-x-auto text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("ticket")}
            className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
              activeTab === "ticket"
                ? "bg-indigo-900 text-white dark:bg-indigo-700"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-[#171720]"
            }`}
          >
            <Ticket className="h-3.5 w-3.5" />
            Flight Ticketing
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("reschedule")}
            className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
              activeTab === "reschedule"
                ? "bg-indigo-900 text-white dark:bg-indigo-700"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-[#171720]"
            }`}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reschedule
          </button>
          {!isMed2Exempt && (
            <button
              type="button"
              onClick={() => setActiveTab("medical2")}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
                activeTab === "medical2"
                  ? "bg-indigo-900 text-white dark:bg-indigo-700"
                  : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-[#171720]"
              }`}
            >
              <HeartPulse className="h-3.5 w-3.5" />
              Medical 2 Check
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab("departure")}
            className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
              activeTab === "departure"
                ? "bg-emerald-900 text-white dark:bg-emerald-700"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-[#171720]"
            }`}
          >
            <Plane className="h-3.5 w-3.5" />
            Final Departure
          </button>
        </div>

        {/* Tab 1: Ticketing Form */}
        {activeTab === "ticket" && (() => {
          const ticketGate = checkAdvanceToTicketedGate({
            placement,
            ticketNumber: ticketNumber || "DUMMY-CHECK",
            overrideReason,
            authUser,
          });
          const statusLower = String(placement.status || "").trim().toLowerCase();
          const needsBeforeStampedOverride =
            statusLower !== "stamped" &&
            statusLower !== "ticketed" &&
            statusLower !== "departed" &&
            statusLower !== "cancelled";
          return (
          <form onSubmit={handleRecordTicket} className="space-y-4 py-2">
            {needsBeforeStampedOverride && (
              <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>Placement is Currently &quot;{placement.status}&quot; (Not Yet Stamped)</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  {ticketGate.canOverrideWithReason
                    ? "Ticketing is normally restricted until Embassy is Stamped. As Manager/Admin, provide an override reason below to record ticket details early."
                    : ticketGate.reason}
                </p>
                {ticketGate.canOverrideWithReason && (
                  <div className="space-y-1 pt-1">
                    <Label className="text-[11px] font-semibold">Override Reason *</Label>
                    <Input
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Explain why ticketing is recorded before Stamped..."
                      className="h-8 text-xs bg-white dark:bg-[#141418]"
                    />
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Ticket / E-Ticket Number *</Label>
                <Input
                  required
                  value={ticketNumber}
                  onChange={(e) => setTicketNumber(e.target.value)}
                  placeholder="e.g. ET-07123901"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Flight Departure Date *</Label>
                <Input
                  type="date"
                  required
                  value={flightDate}
                  onChange={(e) => setFlightDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Departure Flight Time</Label>
                <Input
                  type="time"
                  value={flightTime}
                  onChange={(e) => setFlightTime(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Ticket Cost (ETB)</Label>
              <Input
                type="number"
                step="0.01"
                value={ticketCost}
                onChange={(e) => setTicketCost(e.target.value)}
                placeholder="e.g. 45000 (Optional - auto-creates Pending Expense)"
                className="h-9 text-xs font-mono"
              />
              <p className="text-[11px] text-slate-400">
                Supplying cost automatically creates a pending financial disbursement ledger record in ETB.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-[#202028]">
              <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  isSubmitting ||
                  !canTicket ||
                  !ticketNumber.trim() ||
                  !flightDate ||
                  !checkAdvanceToTicketedGate({ placement, ticketNumber, overrideReason, authUser }).allowed
                }
                title={
                  !checkAdvanceToTicketedGate({ placement, ticketNumber, overrideReason, authUser }).allowed
                    ? checkAdvanceToTicketedGate({ placement, ticketNumber, overrideReason, authUser }).reason
                    : undefined
                }
                className="bg-indigo-900 hover:bg-indigo-950 text-white font-semibold text-xs disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
                Record Ticket & Advance
              </Button>
            </div>
          </form>
          );
        })()}

        {/* Tab 2: Reschedule Form */}
        {activeTab === "reschedule" && (() => {
          const rescheduleGate = checkRescheduleGate({
            placement,
            ticketNumber: placement?.ticket_number,
            flightDate: placement?.flight_date,
            authUser,
          });
          return (
          <form onSubmit={handleRecordReschedule} className="space-y-4 py-2">
            {!rescheduleGate.allowed && (
              <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <span>{rescheduleGate.reason}</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">New Flight Date *</Label>
                <Input
                  type="date"
                  required
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">New Flight Time</Label>
                <Input
                  type="time"
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Reschedule Cause *</Label>
                <Select
                  value={rescheduleCause}
                  onChange={(e) => setRescheduleCause(e.target.value as any)}
                  className="h-9 text-xs"
                >
                  <option value="Internal">Internal (Agency Responsibility)</option>
                  <option value="Airport">Airport / Airline Cause (Non-Billed)</option>
                </Select>
              </div>
            </div>

            {rescheduleCause === "Airport" ? (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-zinc-900 text-xs text-slate-600 dark:text-zinc-400">
                Airport/Airline reschedule: flight date moves automatically. No new ticket purchase required and no fee is charged.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">New Ticket Cost (ETB) *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    required
                    value={rescheduleCost}
                    onChange={(e) => setRescheduleCost(e.target.value)}
                    placeholder="e.g. 25000"
                    className="h-9 text-xs font-mono"
                  />
                  <p className="text-[11px] text-slate-400">
                    Internal reschedule purchases a new ticket and creates an auto-approved expense row.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">New Ticket Number (Optional)</Label>
                  <Input
                    type="text"
                    value={newTicketNumber}
                    onChange={(e) => setNewTicketNumber(e.target.value)}
                    placeholder="e.g. ET-089921"
                    className="h-9 text-xs font-mono"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#202028]">
              {Boolean((placement as any)?.is_rescheduled) ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleUndoReschedule}
                  disabled={isSubmitting}
                  className="h-8 text-xs font-semibold"
                >
                  Undo Reschedule
                </Button>
              ) : <div />}
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting || !rescheduleDate || !rescheduleGate.allowed}
                  title={!rescheduleGate.allowed ? rescheduleGate.reason : undefined}
                  className="bg-indigo-900 hover:bg-indigo-950 text-white font-semibold text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
                  Confirm Flight Reschedule
                </Button>
              </div>
            </div>
          </form>
          );
        })()}

        {/* Tab 3: Pre-Departure Medical 2 Form */}
        {activeTab === "medical2" && (
          isMed2Exempt ? (
            <div className="py-4">
              <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold">Not Required (Male Applicant Exempt)</span>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                    Male candidates do not use Pre-Departure Medical 2. Proceed to Final Departure.
                  </p>
                </div>
                <Badge variant="outline" className="border-emerald-400 text-emerald-800 dark:text-emerald-200 shrink-0 text-[10px]">
                  Not Required
                </Badge>
              </div>
            </div>
          ) : (
          <form onSubmit={handleRecordMedical2} className="space-y-4 py-2">
            <div className="p-3 rounded-lg border border-indigo-200 dark:border-indigo-900/40 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs space-y-1">
              <div className="font-bold text-indigo-950 dark:text-indigo-300">
                Pre-Departure Medical 2 Screening (~72h before flight)
              </div>
              <p className="text-slate-600 dark:text-zinc-400 text-[11px]">
                Final medical fitness screening prior to airport departure. UNFIT holds the case at Ticketed (it is not cancelled) until the result is cleared or the case is dealt with.
              </p>
            </div>

            {isMed2Exempt && (
              <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold">Not Required (Male Applicant Exempt)</span>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                    Male candidates are exempt from Pre-Departure Medical 2. You may proceed directly to the Final Departure tab without recording FIT.
                  </p>
                </div>
                <Badge variant="outline" className="border-emerald-400 text-emerald-800 dark:text-emerald-200 shrink-0 text-[10px]">
                  Not Required
                </Badge>
              </div>
            )}

            <div className="space-y-1.5 max-w-xs">
              <Label className="text-xs font-semibold">Medical Result *</Label>
              <Select
                value={medical2Status}
                onChange={(e) => setMedical2Status(e.target.value as "FIT" | "UNFIT")}
                className="h-9 text-xs"
              >
                <option value="FIT">FIT — Clear for Travel</option>
                <option value="UNFIT">UNFIT — Failed Screening</option>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#202028]">
              {Boolean(placement.medical_2_status || (placement as any)?.medical_2_result) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClearMedical2}
                  disabled={isSubmitting}
                  className="h-8 text-xs text-rose-600 border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  Clear Medical 2 Result
                </Button>
              ) : <div />}
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting}
                  className={
                    medical2Status === "FIT"
                      ? "bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-xs"
                      : "bg-rose-700 hover:bg-rose-800 text-white font-semibold text-xs"
                  }
                >
                  {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
                  {medical2Status === "FIT" ? "Record Medical 2 FIT" : "Record Medical 2 UNFIT"}
                </Button>
              </div>
            </div>
          </form>
          )
        )}

        {/* Tab 4: Final Departure Clearance & Outcomes */}
        {activeTab === "departure" && (
          <div className="space-y-4 py-2">
            {placement.status !== "Ticketed" && placement.status !== "Departed" && (
              <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  Prerequisites Required: Stage is Currently "{placement.status}"
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                  A placement cannot move to <strong>Departed</strong> directly from <strong>{placement.status}</strong>. Please complete the prerequisite steps:
                </p>
                <ol className="list-decimal pl-4 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                  <li>Complete and finalize all 3 clearance steps (LMIS, Te'shir, and Embassy Visa Stamping).</li>
                  <li>Record flight ticket details in the <strong>Flight Ticketing</strong> tab to transition this placement to <strong>Ticketed</strong>.</li>
                  <li>
                    {isMed2Exempt
                      ? "Pre-departure Medical 2 is Not Required (Male applicant exempt)."
                      : "Verify that pre-departure Medical 2 is passed (FIT)."}
                  </li>
                </ol>
              </div>
            )}

            {placement.status === "Ticketed" && (() => {
              const depGate = checkConfirmDepartureGate({
                placement,
                gender: resolvedGender,
                flightDate: placement?.flight_date || flightDate,
                authUser,
              });
              return (
              <>
                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-emerald-950 dark:text-emerald-300">
                    <Plane className="h-4 w-4 text-emerald-700" />
                    Confirm Flight Boarding & Departure
                  </div>
                  <p className="text-slate-600 dark:text-zinc-400">
                    Advancing to <strong>Departed</strong> marks the end of the placement clearance pipeline:
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-600 dark:text-zinc-400">
                    <li>Records official departure timestamp.</li>
                    <li>Anchors the <strong>90-day free-replacement guarantee window</strong> for Foreign Agency complaints.</li>
                    <li>Finalizes the placement pipeline.</li>
                  </ul>
                  {!depGate.allowed && (
                    <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-2.5 text-[11px] font-semibold text-rose-800 dark:text-rose-300">
                      {depGate.reason}
                    </div>
                  )}
                  <div className="pt-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleConfirmDeparture}
                      disabled={isSubmitting || !depGate.allowed || !canDepart}
                      title={!depGate.allowed ? depGate.reason : undefined}
                      className="bg-emerald-900 hover:bg-emerald-950 text-white font-semibold text-xs h-8 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Plane className="h-3.5 w-3.5 mr-1.5" />}
                      Confirm Final Departure
                    </Button>
                  </div>
                </div>

                {/* Local Return Outcome Option */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#222228] bg-slate-50 dark:bg-[#16161c] space-y-2.5">
                  <div className="font-semibold text-xs text-slate-800 dark:text-zinc-200">
                    Alternative Outcome: Local Return (Did Not Fly)
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Worker had a ticket but did not board. Case remains Ticketed until a reschedule is logged.
                  </p>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Reason for Local Return (Optional)</Label>
                    <Input
                      value={outcomeReason}
                      onChange={(e) => setOutcomeReason(e.target.value)}
                      placeholder="e.g. Passenger no-show at airport"
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRecordLocalReturn}
                    disabled={isSubmitting || !canDepart}
                    className="h-8 text-xs font-semibold text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800"
                  >
                    Record Local Return
                  </Button>
                </div>
              </>
              );
            })()}

            {placement.status === "Departed" && (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-900 dark:text-emerald-200">
                      ✓ Placement is Departed
                    </span>
                    {(placement as any)?.flight_outcome && (
                      <Badge className="bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 border-rose-300">
                        {(placement as any).flight_outcome}
                      </Badge>
                    )}
                  </div>
                  {(placement as any)?.flight_outcome === "International return" && (
                    <p className="mt-2 text-[11px] text-rose-800 dark:text-rose-300 font-medium">
                      {(placement as any)?.replacement_owed
                        ? "A free replacement is owed (returned within 90 days)."
                        : "No replacement is owed (returned 90 days or more after departure)."}
                    </p>
                  )}
                </div>

                {/* International Return Form if not already recorded */}
                {!(placement as any)?.flight_outcome ? (
                  <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50/40 dark:bg-rose-950/20 space-y-3">
                    <div className="font-semibold text-xs text-rose-950 dark:text-rose-200">
                      Record International Return (Worker Sent Back)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-[11px]">Return Date *</Label>
                        <Input
                          type="date"
                          value={outcomeDate}
                          onChange={(e) => setOutcomeDate(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px]">Reason for Return (Optional)</Label>
                        <Input
                          value={outcomeReason}
                          onChange={(e) => setOutcomeReason(e.target.value)}
                          placeholder="e.g. Contract terminated by sponsor"
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleRecordInternationalReturn}
                      disabled={isSubmitting || !outcomeDate}
                      className="h-8 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white"
                    >
                      Record International Return
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleUndoFlightOutcome}
                    disabled={isSubmitting}
                    className="h-8 text-xs text-slate-600 dark:text-zinc-300"
                  >
                    Undo Flight Outcome
                  </Button>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-[#202028]">
              <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
                Close
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    {/* Confirmation Modal for Pre-Departure Medical 2 UNFIT */}
    <ConfirmationModal
      isOpen={isUnfitConfirmOpen}
      onClose={() => setIsUnfitConfirmOpen(false)}
      onConfirm={async () => {
        try {
          await executeRecordMedical2();
          setIsUnfitConfirmOpen(false);
        } catch {
          // Handled in executeRecordMedical2
        }
      }}
      title="Record Medical 2 UNFIT?"
      description={
        <span>
          Setting Pre-Departure Medical 2 to UNFIT will place{" "}
          <strong>{applicantName}</strong> on hold at Ticketed and block departure until a passing FIT result is recorded or cleared. Confirm recording UNFIT?
        </span>
      }
      confirmLabel="Confirm UNFIT Hold"
      cancelLabel="Go Back"
      variant="danger"
      isLoading={isSubmitting}
    />
    </>
  );
}
