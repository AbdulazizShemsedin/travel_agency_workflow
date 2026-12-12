/**
 * Approved Ethiopian LMIS portal domains & remembered grid column layouts.
 * Strictly isolated from any other browser extensions.
 */

export const APPROVED_PORTAL_DEFAULTS: readonly string[] = [
  "lmis.gov.et",
  "elmis.gov.et",
  "molsa.gov.et",
  "mols.gov.et",
];

const STORAGE_KEY_PORTAL_HOSTS = "ethio_lmis_collector_hosts";
const STORAGE_KEY_LAYOUT_MAPS = "ethio_lmis_collector_layouts";

export type ContractColumnKey =
  | "laborName"
  | "laborId"
  | "jobPosition"
  | "passportNo"
  | "returnStatus";

export type ContractColumnMap = Partial<Record<ContractColumnKey, number>>;

export interface SavedPortalLayoutMap {
  domain: string;
  headerSignature: string;
  headers: string[];
  mapping: ContractColumnMap;
  confirmedAt: string;
}

function getChromeRuntime(): any {
  return (globalThis as any).chrome;
}

export function extractPortalHostname(urlString?: string | null): string {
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

export function sanitizeDomainPattern(input: string): string {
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

export function buildOriginPermissionPattern(urlString: string): string | null {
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

export function matchesDomainAllowlist(
  hostname: string,
  allowlist: readonly string[]
): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  return allowlist.some((patternRaw) => {
    const pattern = sanitizeDomainPattern(patternRaw);
    if (!pattern) return false;
    return host === pattern || host.endsWith(`.${pattern}`);
  });
}

export function isAuthorizedPortalDomain(
  urlOrHost: string,
  customDomains: readonly string[] = []
): boolean {
  const hostname = urlOrHost.includes("://")
    ? extractPortalHostname(urlOrHost)
    : sanitizeDomainPattern(urlOrHost);
  if (!hostname) return false;
  return matchesDomainAllowlist(hostname, [
    ...APPROVED_PORTAL_DEFAULTS,
    ...customDomains,
  ]);
}

export async function getAuthorizedCustomDomains(): Promise<string[]> {
  return new Promise((resolve) => {
    const c = getChromeRuntime();
    if (!c?.storage?.local) return resolve([]);
    c.storage.local.get([STORAGE_KEY_PORTAL_HOSTS], (res: any) => {
      const list = res?.[STORAGE_KEY_PORTAL_HOSTS];
      resolve(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
    });
  });
}

export async function authorizeCustomPortalDomain(domainInput: string): Promise<string[]> {
  const normalized = sanitizeDomainPattern(domainInput);
  if (!normalized) {
    throw new Error("Invalid domain name.");
  }
  const existing = await getAuthorizedCustomDomains();
  if (existing.includes(normalized) || APPROVED_PORTAL_DEFAULTS.includes(normalized)) {
    return existing;
  }
  const next = [...existing, normalized];
  const c = getChromeRuntime();
  if (!c?.storage?.local) return next;
  return new Promise((resolve, reject) => {
    c.storage.local.set({ [STORAGE_KEY_PORTAL_HOSTS]: next }, () => {
      if (c.runtime?.lastError) {
        return reject(new Error(c.runtime.lastError.message));
      }
      resolve(next);
    });
  });
}

export async function revokeCustomPortalDomain(domainInput: string): Promise<string[]> {
  const normalized = sanitizeDomainPattern(domainInput);
  const existing = await getAuthorizedCustomDomains();
  const next = existing.filter((d) => d !== normalized);
  const c = getChromeRuntime();
  if (!c?.storage?.local) return next;
  return new Promise((resolve, reject) => {
    c.storage.local.set({ [STORAGE_KEY_PORTAL_HOSTS]: next }, () => {
      if (c.runtime?.lastError) {
        return reject(new Error(c.runtime.lastError.message));
      }
      resolve(next);
    });
  });
}

export async function getRememberedLayoutsForDomain(
  hostname: string
): Promise<Record<string, ContractColumnMap>> {
  const domain = sanitizeDomainPattern(hostname);
  if (!domain) return {};
  return new Promise((resolve) => {
    const c = getChromeRuntime();
    if (!c?.storage?.local) return resolve({});
    c.storage.local.get([STORAGE_KEY_LAYOUT_MAPS], (res: any) => {
      const all = (res?.[STORAGE_KEY_LAYOUT_MAPS] || {}) as Record<
        string,
        SavedPortalLayoutMap
      >;
      const matched: Record<string, ContractColumnMap> = {};
      for (const entry of Object.values(all)) {
        if (entry && entry.domain === domain && entry.headerSignature && entry.mapping) {
          matched[entry.headerSignature] = entry.mapping;
        }
      }
      resolve(matched);
    });
  });
}

export async function savePortalLayoutMap(
  entry: Omit<SavedPortalLayoutMap, "confirmedAt">
): Promise<void> {
  const domain = sanitizeDomainPattern(entry.domain);
  if (!domain || !entry.headerSignature) return;
  const key = `${domain}|${entry.headerSignature}`;
  const c = getChromeRuntime();
  if (!c?.storage?.local) return;

  return new Promise((resolve, reject) => {
    c.storage.local.get([STORAGE_KEY_LAYOUT_MAPS], (res: any) => {
      const existing = (res?.[STORAGE_KEY_LAYOUT_MAPS] || {}) as Record<
        string,
        SavedPortalLayoutMap
      >;
      const next: Record<string, SavedPortalLayoutMap> = {
        ...existing,
        [key]: {
          ...entry,
          domain,
          confirmedAt: new Date().toISOString(),
        },
      };
      c.storage.local.set({ [STORAGE_KEY_LAYOUT_MAPS]: next }, () => {
        if (c.runtime?.lastError) {
          return reject(new Error(c.runtime.lastError.message));
        }
        resolve();
      });
    });
  });
}
