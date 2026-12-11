/**
 * V2 Foreign Contractor & Agency API
 * 
 * Authoritative Backend Endpoints:
 * - POST /api/method/agency_tracking.api.contractor.read?op=list_contractors
 * - POST /api/method/agency_tracking.api.contractor.write?op=create_contractor
 */

import { requestV2, ApiV2Error } from "./client";

export interface V2ContractorCommissionRate {
  name?: string;
  destination_country: string;
  entry_track: "Standard" | "Muayena" | string;
  gender: "Male" | "Female" | string;
  rate: number;
  currency: "Country Currency" | "SAR" | "KWD" | "USD" | "ETB" | "AED" | "QAR" | string;
  [key: string]: any;
}

export interface V2ContractorRecord {
  name: string;
  contractor_name: string;
  company_name?: string;
  country: string;
  communication_manager?: string;
  contact_person?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  license_no?: string;
  telephone?: string;
  active_status?: number | boolean;
  batch_mode?: "Manual Only" | "Auto-Threshold" | string;
  batch_threshold?: number;
  default_commission_rates?: V2ContractorCommissionRate[];
  notes?: string;
  creation?: string;
  modified?: string;
  [key: string]: any;
}

export type V2ContractorItem = V2ContractorRecord;

export interface V2CreateContractorPayload {
  contractor_name?: string;
  company_name?: string;
  country?: string;
  communication_manager?: string;
  contact_person?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  notes?: string;
  [key: string]: any;
}

/**
 * Lists Contractors the caller's role can manage.
 */
export async function listContractorsV2(
  filters?: Record<string, any> | any[] | string,
  limitPageLength?: number,
  limitStart?: number,
  withTotal?: 0
): Promise<V2ContractorRecord[]>;
export async function listContractorsV2(
  filters: Record<string, any> | any[] | string | undefined,
  limitPageLength: number | undefined,
  limitStart: number | undefined,
  withTotal: 1
): Promise<{ data: V2ContractorRecord[]; total_count: number }>;
export async function listContractorsV2(
  filters?: Record<string, any> | any[] | string,
  limitPageLength: number = 100,
  limitStart: number = 0,
  withTotal: number = 0
): Promise<V2ContractorRecord[] | { data: V2ContractorRecord[]; total_count: number }> {
  const filtersParam = typeof filters === "object" ? JSON.stringify(filters) : filters;
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.contractor.read?op=list_contractors",
    {
      method: "POST",
      body: {
        ...(filtersParam ? { filters: filtersParam } : {}),
        limit_page_length: limitPageLength,
        limit_start: limitStart,
        ...(withTotal ? { with_total: withTotal } : {}),
      },
    }
  );

  let list: V2ContractorRecord[] = [];
  if (Array.isArray(result)) list = result;
  else if (result && Array.isArray((result as any).data)) list = (result as any).data;
  else if (result && Array.isArray((result as any).message)) list = (result as any).message;
  else if (result && Array.isArray((result as any).contractors)) list = (result as any).contractors;

  if (withTotal) {
    return {
      data: list,
      total_count: Number(result?.total_count ?? list.length),
    };
  }

  return list;
}

/**
 * Registers a new partner agency (internal directory record; no portal login user).
 */
export async function createContractorV2(
  payload: V2CreateContractorPayload
): Promise<{ name?: string; contractor_name?: string; company_name?: string; message?: string; [key: string]: any }> {
  if (!payload.country || !payload.country.trim()) {
    throw new ApiV2Error("Destination country is required to register a foreign agency.", 400);
  }

  const trimmedEmail = (payload.email || "").trim().toLowerCase();
  const trimmedContactPerson = (payload.contact_person || "").trim();
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.contractor.write?op=create_contractor",
    {
      method: "POST",
      body: {
        contractor_name: payload.contractor_name || payload.company_name,
        country: payload.country.trim(),
        ...(trimmedEmail ? { email: trimmedEmail } : {}),
        ...(trimmedContactPerson ? { contact_person: trimmedContactPerson } : {}),
        ...(payload.communication_manager ? { communication_manager: payload.communication_manager } : {}),
        ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
        ...(payload.phone?.trim() ? { phone: payload.phone.trim() } : {}),
        ...(payload.whatsapp?.trim() ? { whatsapp: payload.whatsapp.trim() } : {}),
      },
    }
  );

  return result;
}

/**
 * Updates an existing Contractor record via contractor.write?op=update_contractor.
 */
export async function updateContractorV2(
  name: string,
  payload: {
    contractor_name?: string;
    company_name?: string;
    country?: string;
    contact_person?: string;
    communication_manager?: string;
    phone?: string;
    whatsapp?: string;
    email?: string;
    notes?: string;
    [key: string]: any;
  }
): Promise<any> {
  return await requestV2(
    "/api/method/agency_tracking.api.contractor.write?op=update_contractor",
    {
      method: "POST",
      body: {
        name,
        contractor_name: payload.contractor_name || payload.company_name,
        country: payload.country,
        ...(payload.contact_person !== undefined ? { contact_person: payload.contact_person.trim() } : {}),
        ...(payload.communication_manager !== undefined ? { communication_manager: payload.communication_manager } : {}),
        ...(payload.phone !== undefined ? { phone: payload.phone } : {}),
        ...(payload.whatsapp !== undefined ? { whatsapp: payload.whatsapp.trim() } : {}),
        ...(payload.email !== undefined ? { email: payload.email.trim().toLowerCase() } : {}),
        // Staff notes (blank clears them).
        ...(payload.notes !== undefined ? { notes: payload.notes ?? "" } : {}),
        ...(payload.batch_mode !== undefined ? { batch_mode: payload.batch_mode } : {}),
        ...(payload.batch_threshold !== undefined ? { batch_threshold: payload.batch_threshold } : {}),
      },
    }
  );
}

/**
 * Fetches a single Contractor record by name via authoritative contractor_api.get_contractor.
 * Authoritative Backend Endpoint: contractor_api.get_contractor (New 2026-10-12)
 */
export async function getContractorV2(name: string): Promise<V2ContractorRecord | null> {
  const result = await requestV2<any>(
    "/api/method/agency_tracking.api.contractor.read?op=get_contractor",
    {
      method: "POST",
      body: {
        name,
      },
    }
  );
  return result?.message || result || null;
}

/**
 * Updates Contractor batch configuration (batch_mode, batch_threshold) and default commission rates
 * via authoritative contractor_api.update_contractor and contractor_api.set_commission_rates.
 */
export async function updateContractorBatchConfigV2(
  contractorName: string,
  config: {
    batch_mode?: "Manual Only" | "Auto-Threshold" | string;
    batch_threshold?: number;
    default_commission_rates?: Array<{
      destination_country: string;
      rate: number;
      currency: string;
      gender?: "Both" | "Male" | "Female" | string;
      entry_track?: "Standard" | "Muayena" | string;
    }>;
  }
): Promise<any> {
  const body: Record<string, any> = {
    name: contractorName,
  };
  if (config.batch_mode !== undefined) {
    body.batch_mode = config.batch_mode;
  }
  if (config.batch_threshold !== undefined) {
    body.batch_threshold = Math.max(1, parseInt(String(config.batch_threshold), 10) || 10);
  }

  const res = await requestV2(
    "/api/method/agency_tracking.api.contractor.write?op=update_contractor",
    {
      method: "POST",
      body,
    }
  );

  if (config.default_commission_rates && config.default_commission_rates.length > 0) {
    await setCommissionRatesV2(contractorName, config.default_commission_rates as any);
  }

  return res;
}

/**
 * Reads a Contractor's configured default commission rate table.
 * Authoritative Backend Endpoint: contractor_api.get_commission_rates
 * Roles: Manager, Admin, Finance Manager, Registrar, System Manager
 * Falls back to reading Contractor.default_commission_rates cleanly without noisy warnings.
 */
export async function getCommissionRatesV2(
  contractor: string
): Promise<V2ContractorCommissionRate[]> {
  try {
    const result = await requestV2<V2ContractorCommissionRate[] | { message: V2ContractorCommissionRate[] }>(
      "/api/method/agency_tracking.api.contractor.read?op=get_commission_rates",
      {
        method: "POST",
        body: { contractor },
      }
    );

    if (Array.isArray(result)) return result;
    if (result && Array.isArray((result as any).message)) return (result as any).message;
  } catch {
    // Quietly continue to read from Contractor record
  }

  try {
    const contractorDoc = await getContractorV2(contractor);
    if (contractorDoc && Array.isArray(contractorDoc.default_commission_rates)) {
      return contractorDoc.default_commission_rates.map((r: any) => ({
        destination_country: r.destination_country || "Saudi Arabia",
        entry_track: (r.entry_track || "Standard") as "Standard" | "Muayena",
        gender: (r.gender || "Female") as "Female" | "Male" | "Both",
        rate: Number(r.rate) || 0,
        currency: r.currency || "Country Currency",
      }));
    }
  } catch {
    // Return empty array if not configured
  }

  return [];
}

/**
 * Replaces (full overwrite) an agency's default commission rate table.
 * Authoritative Backend Endpoint: contractor_api.set_commission_rates
 * Roles: Manager, Admin, Finance Manager, Registrar, System Manager
 * Note: This is a full replacement, not a merge. Always send the complete desired table.
 */
function normalizeRateCurrency(currency: string | undefined, country: string): string {
  const allowed = ["SAR", "KWD", "USD", "ETB", "AED", "QAR"];
  if (currency && allowed.includes(currency)) return currency;
  switch (country) {
    case "Saudi Arabia":
      return "SAR";
    case "Kuwait":
      return "KWD";
    case "United Arab Emirates":
      return "AED";
    case "Qatar":
      return "QAR";
    default:
      return "USD";
  }
}

function normalizeEntryTrack(track: string | undefined): "Standard" | "Muayena" {
  if (track === "Muayena") return "Muayena";
  return "Standard";
}

function normalizeRateGender(gender: string | undefined): "Female" | "Male" {
  if (gender === "Male") return "Male";
  return "Female";
}

export async function setCommissionRatesV2(
  contractor: string,
  rates: V2ContractorCommissionRate[]
): Promise<V2ContractorCommissionRate[]> {
  const cleanedRates = rates.map((r) => ({
    destination_country: r.destination_country,
    entry_track: normalizeEntryTrack(r.entry_track),
    gender: normalizeRateGender(r.gender),
    rate: Number(r.rate) || 0,
    currency: normalizeRateCurrency(r.currency, r.destination_country),
  }));

  try {
    const result = await requestV2<V2ContractorCommissionRate[] | { message: V2ContractorCommissionRate[] }>(
      "/api/method/agency_tracking.api.contractor.write?op=set_commission_rates",
      {
        method: "POST",
        body: {
          contractor,
          rates: cleanedRates,
        },
      }
    );

    if (Array.isArray(result)) return result;
    if (result && Array.isArray((result as any).message)) return (result as any).message;
    return cleanedRates;
  } catch (err: any) {
    throw err;
  }
}


