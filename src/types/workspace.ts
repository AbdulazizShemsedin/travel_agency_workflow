import type { V2MedicalCurrent } from "@/lib/api/v2/medical";
import * as React from "react";

export interface OperationalColumn<T = any> {
  id: string;
  header: string | React.ReactNode;
  accessorKey?: keyof T;
  width?: string;
  align?: "left" | "center" | "right";
  sortable?: boolean;
  isReadOnly?: boolean;
  editable?: boolean;
  cell: (row: T, index?: number) => React.ReactNode;
}

export interface WorkspaceFilterOption {
  label: string;
  value: string;
}

export interface V2ClearanceQueueRow {
  name: string; // CLR-00001
  step_type: string; // "LMIS Clearance" | "Taeshir" | "Embassy" | "Kuwait LMIS" | "Telesign" | "Kuwait Embassy"
  sequence_order: number;
  is_mandatory: number | boolean; // 1 or 0 or boolean
  status: string; // "Pending" | "In Progress" | "Issued" | "Complete" | "Submitted" | "Stamped" | "Rejected" | "Cancelled"
  date_started?: string | null;
  date_completed?: string | null;
  completed_by?: string | null;
  reference_no?: string | null;
  amount?: number | null;
  payment_status?: string | null;
  rejection_remark?: string | null;

  // Placement context
  placement: string; // PLM-00006
  destination_country?: string; // "Saudi Arabia" | "Kuwait"
  contractor?: string;
  contractor_name?: string;

  // Applicant context
  applicant?: string;
  full_name?: string;
  first_name?: string;
  last_name?: string;
  passport_number?: string;
  phone?: string;
  gender?: string;

  // Clearance sub-flow & wakala properties
  wakala_status?: string | null;
  wakala_amount?: number | null;
  wakala_paid_date?: string | null;
  assigned_officer?: string | null;
  [key: string]: any;
}

export type OperationalStreamType = "cv" | "lms" | "injaz" | "wakala" | "embassy" | "departure" | "follow_up";

export interface WorkspaceApplicantRow {
  applicantId: string;
  applicant: any;
  dossier?: any | null;
  dsrName?: string;
  destinationCountry: string;
  fullName: string;
  gender?: string;
  passportNumber: string;
  phone?: string;
  medicalStatus?: string;
  medicalCurrent?: V2MedicalCurrent;
  medicalDate?: string;
  medicalExpiryDate?: string;
  jobApplied?: string;
  lockedContractor?: string;
  sponsorName?: string;
  sponsorId?: string;
  visaNumber?: string;
  contractNumber?: string;
  contractIssueDate?: string;
  salary?: number | string;
  contractPeriod?: string;

  // Normalized / Sheet Computed Fields
  laborId?: string;
  nationalId?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  cocStatus?: string;
  contractDate?: string;
  duration?: number;
  contractDays?: string;
  agencyName?: string;
  stageStatus?: string;
  medical2Status?: string;
  departureStatus?: string;
  medicalRemaining?: string;
  medicalRemainingDays?: number;
  examRemainingDays?: number;
  injazPayment?: string;
  injazApplicationId?: string;
  appointmentDate?: string;
  teshirStatus?: string;
  policeAsharaStatus?: string;
  policeAsharaAppointmentDate?: string;
  policeAsharaRemark?: string;
  contact?: string;
  remark?: string;
  religion?: string;
  region?: string;
  age?: number | string;
  maritalStatus?: string;
  children?: number | string;
  wakalaStatus?: string;
  wakalaAmount?: number;
  wakalaPaidDate?: string;
  embassyStatus?: string;
  telephone?: string;
  company?: string;
  lmisStatus?: string;
  lmisRejectionReasons?: string;
  lmisCheckStatus?: "checked" | "not_checked" | string;
  lmisCheckedOn?: string;
  lmisCheckedBy?: string;
  lmisCheckedVia?: string;
  issueDate?: string;
  ticketStatus?: string;
  ticketNumber?: string;
  flightDate?: string;
  flightTime?: string;
  visaDeadline?: string;
  visaIssueDate?: string;
  submissionDate?: string;
  embassyRemarks?: string;
  lmisRemark?: string;
  teshirRemark?: string;
  ticketRemark?: string;
  plc?: any | null;

  // Stream-specific records
  lms?: any | null;
  injaz?: any | null;
  wakala?: any | null;
  embassy?: any | null;
  telesign?: any | null;
  stamp?: any | null;
  ticket?: any | null;
  departure?: any | null;

  // V2 linkage
  placementId?: string;
  clearanceStepName?: string;
  [key: string]: any;
}

export interface V2UserTodoItem {
  name: string;
  reference_type: "Clearance Step" | "Placement" | string;
  reference_name: string;
  description: string;
  status: "Open" | "Closed" | "Cancelled" | string;
  creation: string;
  placement?: string;
  step_type?: string;
  step_status?: string;
  is_mandatory?: number | boolean;
}
