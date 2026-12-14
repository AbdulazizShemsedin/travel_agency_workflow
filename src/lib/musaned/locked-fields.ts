/**
 * Musaned is the source of truth: once a Musaned report has filled a case, the values it covers
 * cannot be edited on the applicant. A value that is still empty stays editable, so a field the
 * report did not carry can be completed by hand.
 */

/** Each form field, with every payload key that writes it. */
const MUSANED_FIELD_KEYS: Record<string, string[]> = {
  full_name: ["full_name", "first_name", "middle_name", "last_name"],
  passport_number: ["passport_number"],
  date_of_birth: ["date_of_birth"],
  place_of_birth: ["place_of_birth"],
  passport_issue_date: ["passport_issue_date"],
  passport_expiry: ["passport_expiry", "passport_expiry_date"],
  place_of_issue: ["place_of_issue", "passport_issue_place"],
  phone_number: ["phone_number", "phone"],
  gender: ["gender"],
  nationality: ["nationality"],
  national_id: ["national_id"],
  labor_id: ["labor_id", "labour_id"],
  job_applied: ["job_applied", "target_job", "occupation"],
  salary_amount: ["salary_amount", "salary", "monthly_salary", "salary_currency"],
  visa_number: ["visa_number"],
  contract_number: ["contract_number"],
  sponsor_name: ["sponsor_name"],
  sponsor_id: ["sponsor_id"],
  sponsor_phone: ["sponsor_phone"],
  sponsor_address: ["sponsor_address"],
  agent: ["agent"],
};

export function isMusanedImported(placement?: object | null): boolean {
  const record = (placement || {}) as Record<string, unknown>;
  return ["musaned_imported_on", "musaned_file", "musaned_contract_number"].some((key) =>
    String(record[key] || "").trim()
  );
}

export function getMusanedLockedFields(record?: object | null): Set<string> {
  const values = (record || {}) as Record<string, unknown>;
  return new Set(
    Object.entries(MUSANED_FIELD_KEYS)
      .filter(([, keys]) => keys.some((key) => String(values[key] ?? "").trim()))
      .map(([field]) => field)
  );
}

/** Removes locked values from a save payload, so the saved record keeps what Musaned provided. */
export function stripMusanedLockedFields<T extends Record<string, unknown>>(payload: T, locked: Set<string>): T {
  const result: Record<string, unknown> = { ...payload };
  for (const field of locked) {
    for (const key of MUSANED_FIELD_KEYS[field] || []) delete result[key];
  }
  return result as T;
}
