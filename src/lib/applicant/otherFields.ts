export const PREDEFINED_OCCUPATIONS = [
  "HOUSE WORKER",
  "DOMESTIC WORKER",
  "DRIVER",
  "COOK",
  "GENERAL CAREGIVER",
  "CLEANER",
  "BABYSITTER",
] as const;

export const PLACE_OF_BIRTH_OPTIONS = [
  "AMHARA",
  "OROMO",
  "TIGRAY",
  "SOMALIA",
  "AFAR",
  "GUMUZ",
  "GURAGE",
  "SILTE",
  "DEBUB",
  "GAMBELLA",
] as const;

export const PREDEFINED_EXPERIENCE_COUNTRIES = [
  "Saudi Arabia",
  "Kuwait",
  "United Arab Emirates",
  "Qatar",
  "Oman",
  "Jordan",
  "Lebanon",
  "Bahrain",
] as const;

export const PREDEFINED_RELATIVE_KINSHIPS = [
  "Mother",
  "Father",
  "Spouse",
  "Brother",
  "Sister",
  "Uncle",
  "Aunt",
  "Child",
] as const;

export const PREDEFINED_VISA_TYPES = [
  "Work",
  "Visit",
  "Tourist",
  "Business",
] as const;

export interface HydratedOtherSelection {
  selectValue: string;
  customValue: string;
  isOther: boolean;
}

/**
 * Resolves a stored value against a predefined list of options (case-insensitive).
 * Unknown non-empty values hydrate to the "Other" sentinel + preserved custom text
 * so edit mode never hides or wipes existing custom free-text entries.
 */
export function hydrateOtherSelectable(
  storedValue: string | null | undefined,
  predefinedOptions: readonly string[],
  otherSentinel: string = "Other",
  emptyValues: readonly string[] = ["", "None", "None / First Time"]
): HydratedOtherSelection {
  const trimmed = String(storedValue || "").trim();
  if (!trimmed || emptyValues.some((e) => e.toLowerCase() === trimmed.toLowerCase())) {
    return { selectValue: "", customValue: "", isOther: false };
  }

  if (trimmed.toLowerCase() === otherSentinel.toLowerCase()) {
    return { selectValue: otherSentinel, customValue: "", isOther: true };
  }

  const matched = predefinedOptions.find(
    (opt) => opt.toLowerCase() === trimmed.toLowerCase()
  );
  if (matched) {
    return { selectValue: matched, customValue: "", isOther: false };
  }

  return { selectValue: otherSentinel, customValue: trimmed, isOther: true };
}

/**
 * Resolves final trimmed payload value for a Data/free-text selectable field.
 * When a predefined option is active, customText is ignored so stale "Other" input
 * cannot leak into submitted payloads.
 */
export function resolveOtherSelectablePayload(
  selectValue: string | null | undefined,
  customText: string | null | undefined,
  otherSentinel: string = "Other"
): string {
  const selected = String(selectValue || "").trim();
  if (!selected) return "";
  if (selected.toLowerCase() === otherSentinel.toLowerCase()) {
    return String(customText || "").trim();
  }
  return selected;
}

export function validateOtherSelectable(params: {
  label: string;
  selectValue: string | null | undefined;
  customText: string | null | undefined;
  required?: boolean;
  otherSentinel?: string;
}): string | null {
  const {
    label,
    selectValue,
    customText,
    required = false,
    otherSentinel = "Other",
  } = params;
  const selected = String(selectValue || "").trim();
  if (!selected) {
    return required ? `${label} is required.` : null;
  }
  if (selected.toLowerCase() === otherSentinel.toLowerCase()) {
    const cleaned = String(customText || "").trim();
    if (!cleaned) {
      return `Please specify a custom ${label.toLowerCase()}.`;
    }
    if (cleaned.toLowerCase() === otherSentinel.toLowerCase()) {
      return `Please enter a specific ${label.toLowerCase()} instead of "${otherSentinel}".`;
    }
  }
  return null;
}

export function validateInlineOtherText(
  rawCustom: string,
  otherOptionValue: string = "Other"
): { valid: boolean; value: string; error: string | null } {
  const trimmed = String(rawCustom || "").trim();
  if (!trimmed) {
    return { valid: false, value: "", error: "Please enter a custom value." };
  }
  if (trimmed.toLowerCase() === otherOptionValue.trim().toLowerCase()) {
    return {
      valid: false,
      value: "",
      error: `Please enter a specific value instead of "${otherOptionValue}".`,
    };
  }
  return { valid: true, value: trimmed, error: null };
}

export function deriveCurrencyForCountry(country?: string | null): "SAR" | "KWD" | "AED" | "QAR" | "USD" | "ETB" {
  const lower = String(country || "").trim().toLowerCase();
  if (lower.includes("kuwait")) return "KWD";
  if (lower.includes("emirates") || lower === "uae") return "AED";
  if (lower.includes("qatar")) return "QAR";
  return "SAR";
}
