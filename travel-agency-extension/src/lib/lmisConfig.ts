/**
 * Approved Ethiopian LMIS hosts & remembered table layout mappings.
 * Never requests or permits silent access to arbitrary websites.
 */

export const DEFAULT_APPROVED_LMIS_HOSTS: readonly string[] = [
  "lmis.gov.et",
  "elmis.gov.et",
  "molsa.gov.et",
  "mols.gov.et",
];

const STORAGE_KEY_APPROVED_HOSTS = "travel_agency_approved_lmis_hosts";
const STORAGE_KEY_SAVED_MAPPINGS = "travel_agency_lmis_column_mappings";

export type LmisContractFieldKey =
  | "laborName"
  | "laborId"
  | "jobPosition"
  | "passportNo"
  | "returnStatus";

export type LmisColumnMapping = Partial<Record<LmisContractFieldKey, number>>;

export interface SavedLmisLayoutMapping {
  host: string;
  headerSignature: string;
  headers: string[];
  mapping: LmisColumnMapping;
  confirmedAt: string;
}

export function extractHostname(urlString?: string | null): string {
  if (!urlString) return "";
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function normalizeHostPattern(input: string): string {
  let raw = input.trim().toLowerCase();
  if (!raw) return "";
  if (raw.includes("://")) {
    try {
      raw = new URL(raw).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  raw = raw.replace(/^\*\./, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  if (!raw || !/^[a-z0-9.-]+$/.test(raw)) return "";
  return raw;
}

export function toOriginPermissionPattern(urlString: string): string | null {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}

export function isHostInAllowlist(hostname: string, allowlist: readonly string[]): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  return allowlist.some((patternRaw) => {
    const pattern = normalizeHostPattern(patternRaw);
    if (!pattern) return false;
    return host === pattern || host.endsWith(`.${pattern}`);
  });
}

export function isApprovedLmisHost(
  urlOrHost: string,
  customHosts: readonly string[] = []
): boolean {
  const hostname = urlOrHost.includes("://")
    ? extractHostname(urlOrHost)
    : normalizeHostPattern(urlOrHost);
  if (!hostname) return false;
  return isHostInAllowlist(hostname, [...DEFAULT_APPROVED_LMIS_HOSTS, ...customHosts]);
}

function getChromeApi(): any {
  return (globalThis as any).chrome;
}

export async function getApprovedCustomLmisHosts(): Promise<string[]> {
  return new Promise((resolve) => {
    const c = getChromeApi();
    if (!c?.storage?.local) {
      return resolve([]);
    }
    c.storage.local.get([STORAGE_KEY_APPROVED_HOSTS], (res: any) => {
      const list = res?.[STORAGE_KEY_APPROVED_HOSTS];
      resolve(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
    });
  });
}

export async function addApprovedCustomLmisHost(hostInput: string): Promise<string[]> {
  const normalized = normalizeHostPattern(hostInput);
  if (!normalized) {
    throw new Error("Invalid host name.");
  }
  const existing = await getApprovedCustomLmisHosts();
  if (existing.includes(normalized) || DEFAULT_APPROVED_LMIS_HOSTS.includes(normalized)) {
    return existing;
  }
  const next = [...existing, normalized];
  const c = getChromeApi();
  if (!c?.storage?.local) return next;
  return new Promise((resolve, reject) => {
    c.storage.local.set({ [STORAGE_KEY_APPROVED_HOSTS]: next }, () => {
      if (c.runtime?.lastError) {
        return reject(new Error(c.runtime.lastError.message));
      }
      resolve(next);
    });
  });
}

export async function removeApprovedCustomLmisHost(hostInput: string): Promise<string[]> {
  const normalized = normalizeHostPattern(hostInput);
  const existing = await getApprovedCustomLmisHosts();
  const next = existing.filter((h) => h !== normalized);
  const c = getChromeApi();
  if (!c?.storage?.local) return next;
  return new Promise((resolve, reject) => {
    c.storage.local.set({ [STORAGE_KEY_APPROVED_HOSTS]: next }, () => {
      if (c.runtime?.lastError) {
        return reject(new Error(c.runtime.lastError.message));
      }
      resolve(next);
    });
  });
}

export async function getSavedLmisMappingsForHost(
  hostname: string
): Promise<Record<string, LmisColumnMapping>> {
  const host = normalizeHostPattern(hostname);
  if (!host) return {};
  return new Promise((resolve) => {
    const c = getChromeApi();
    if (!c?.storage?.local) {
      return resolve({});
    }
    c.storage.local.get([STORAGE_KEY_SAVED_MAPPINGS], (res: any) => {
      const all = (res?.[STORAGE_KEY_SAVED_MAPPINGS] || {}) as Record<
        string,
        SavedLmisLayoutMapping
      >;
      const matched: Record<string, LmisColumnMapping> = {};
      for (const entry of Object.values(all)) {
        if (entry && entry.host === host && entry.headerSignature && entry.mapping) {
          matched[entry.headerSignature] = entry.mapping;
        }
      }
      resolve(matched);
    });
  });
}

export async function saveLmisLayoutMapping(
  entry: Omit<SavedLmisLayoutMapping, "confirmedAt">
): Promise<void> {
  const host = normalizeHostPattern(entry.host);
  if (!host || !entry.headerSignature) return;
  const key = `${host}|${entry.headerSignature}`;
  const c = getChromeApi();
  if (!c?.storage?.local) return;

  return new Promise((resolve, reject) => {
    c.storage.local.get([STORAGE_KEY_SAVED_MAPPINGS], (res: any) => {
      const existing = (res?.[STORAGE_KEY_SAVED_MAPPINGS] || {}) as Record<
        string,
        SavedLmisLayoutMapping
      >;
      const next: Record<string, SavedLmisLayoutMapping> = {
        ...existing,
        [key]: {
          ...entry,
          host,
          confirmedAt: new Date().toISOString(),
        },
      };
      c.storage.local.set({ [STORAGE_KEY_SAVED_MAPPINGS]: next }, () => {
        if (c.runtime?.lastError) {
          return reject(new Error(c.runtime.lastError.message));
        }
        resolve();
      });
    });
  });
}
