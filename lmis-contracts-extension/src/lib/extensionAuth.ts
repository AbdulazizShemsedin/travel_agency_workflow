/**
 * Extension Authentication — Standard Agency Session & Login
 *
 * Uses the Travel Agency System's normal session endpoints:
 * - GET  /api/method/agency_tracking.api.auth.read?op=get_current_user (reuses existing browser session)
 * - GET  /api/method/agency_tracking.api.auth.read?op=get_csrf_token
 * - POST /api/method/login  ({ usr, pwd })
 * - POST /api/method/logout
 *
 * Security invariants:
 * - Zero separate extension accounts, one-time codes, or custom tokens.
 * - Passwords are never saved to chrome.storage, localStorage, or global state.
 * - Session cookies remain managed exclusively by the browser for approved agency origins.
 */

export const DEFAULT_AGENCY_ORIGIN = "https://travel-agency-workflow-8n47.vercel.app";

export const APPROVED_AGENCY_ORIGINS: readonly string[] = [
  "https://travel-agency-workflow-8n47.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

const AGENCY_ORIGIN_PREF_KEY = "lmis_collector_agency_origin_v1";

export type ExtensionAuthStateKind =
  | "authenticated"
  | "sign_in_required"
  | "unauthorized"
  | "invalid_request"
  | "service_unavailable";

export interface ExtensionUserIdentity {
  email: string;
  fullName: string;
  roles: string[];
}

export interface ExtensionAuthSession {
  agencyOrigin: string;
  user: ExtensionUserIdentity;
  /** Ephemeral in-memory CSRF token used for logout; never persisted. */
  csrfToken?: string;
}

export interface ExtensionAuthResult {
  state: ExtensionAuthStateKind;
  session: ExtensionAuthSession | null;
  message: string;
  reusedExistingSession?: boolean;
}

export type AuthDiagnosticStage =
  | "session_check"
  | "csrf_fetch"
  | "login"
  | "user_verify"
  | "protected_write"
  | "logout";

export interface AuthDiagnosticEvent {
  timestamp: string;
  stage: AuthDiagnosticStage;
  environment: string;
  method: string;
  path: string;
  status: number;
  contentType: string | null;
  errorType: string | null;
  redirectedPath: string | null;
  credentialsIncluded: boolean;
  csrfHeaderSent: boolean;
  tokenRefreshAttempted: boolean;
  userState: "authenticated" | "guest" | "unknown";
  source: "proxy" | "backend" | "network";
}

const MAX_DIAGNOSTIC_EVENTS = 20;
const authDiagnosticsBuffer: AuthDiagnosticEvent[] = [];

export function getAuthDiagnostics(): AuthDiagnosticEvent[] {
  return [...authDiagnosticsBuffer];
}

export function clearAuthDiagnostics(): void {
  authDiagnosticsBuffer.length = 0;
}

function environmentLabelForOrigin(origin: string): string {
  const norm = normalizeAgencyOrigin(origin);
  if (norm === DEFAULT_AGENCY_ORIGIN) return "Production";
  if (norm.includes("localhost") || norm.includes("127.0.0.1")) return "Local Dev";
  return norm || "Unknown";
}

function sanitizePathForDiagnostic(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const op = parsed.searchParams.get("op");
    return op ? `${parsed.pathname}?op=${op}` : parsed.pathname;
  } catch {
    return rawUrl.split("?")[0] || rawUrl;
  }
}

export function recordAuthDiagnostic(
  evt: Omit<AuthDiagnosticEvent, "timestamp" | "environment" | "path"> & {
    origin: string;
    rawUrl: string;
  }
): void {
  const entry: AuthDiagnosticEvent = {
    timestamp: new Date().toISOString(),
    stage: evt.stage,
    environment: environmentLabelForOrigin(evt.origin),
    method: evt.method,
    path: sanitizePathForDiagnostic(evt.rawUrl),
    status: evt.status,
    contentType: evt.contentType,
    errorType: evt.errorType,
    redirectedPath: evt.redirectedPath,
    credentialsIncluded: evt.credentialsIncluded,
    csrfHeaderSent: evt.csrfHeaderSent,
    tokenRefreshAttempted: evt.tokenRefreshAttempted,
    userState: evt.userState,
    source: evt.source,
  };
  authDiagnosticsBuffer.push(entry);
  if (authDiagnosticsBuffer.length > MAX_DIAGNOSTIC_EVENTS) {
    authDiagnosticsBuffer.shift();
  }
}

function getChromeApi(): any {
  return (globalThis as any).chrome;
}

export function normalizeAgencyOrigin(input?: string | null): string {
  const raw = String(input || "").trim();
  if (!raw) return DEFAULT_AGENCY_ORIGIN;
  try {
    const parsed = new URL(raw);
    const origin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
    return origin;
  } catch {
    return "";
  }
}

export function isApprovedAgencyOrigin(origin: string): boolean {
  const norm = normalizeAgencyOrigin(origin);
  return Boolean(norm && APPROVED_AGENCY_ORIGINS.includes(norm));
}

async function readLocalPref(key: string): Promise<string | null> {
  const chrome = getChromeApi();
  if (chrome?.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (res: any) => {
        const v = res?.[key];
        resolve(typeof v === "string" ? v : null);
      });
    });
  }
  return null;
}

async function writeLocalPref(key: string, val: string): Promise<void> {
  const chrome = getChromeApi();
  if (chrome?.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: val }, () => resolve());
    });
  }
}

export async function getConfiguredAgencyOrigin(): Promise<string> {
  const saved = await readLocalPref(AGENCY_ORIGIN_PREF_KEY);
  if (saved && isApprovedAgencyOrigin(saved)) {
    return normalizeAgencyOrigin(saved);
  }
  return DEFAULT_AGENCY_ORIGIN;
}

export async function setConfiguredAgencyOrigin(originInput: string): Promise<string> {
  const norm = normalizeAgencyOrigin(originInput);
  if (!isApprovedAgencyOrigin(norm)) {
    throw new Error("Only approved Travel Agency System HTTPS/localhost origins are permitted.");
  }
  await writeLocalPref(AGENCY_ORIGIN_PREF_KEY, norm);
  return norm;
}

/**
 * Checks open browser tabs matching approved agency origins so local testing (`localhost:3000`)
 * or production (`vercel.app`) automatically aligns with the user's open web app tab.
 */
async function findOpenApprovedOrigins(): Promise<string[]> {
  const chrome = getChromeApi();
  if (!chrome?.tabs?.query) return [];
  const found: string[] = [];
  for (const origin of APPROVED_AGENCY_ORIGINS) {
    try {
      const tabs: any[] = await chrome.tabs.query({ url: [`${origin}/*`] });
      if (Array.isArray(tabs) && tabs.length > 0) {
        found.push(origin);
      }
    } catch {
      // Ignore host query errors
    }
  }
  return found;
}

async function fetchJsonWithSession(
  url: string,
  init: RequestInit = {}
): Promise<{
  ok: boolean;
  status: number;
  contentType: string | null;
  redirectedPath: string | null;
  data: Record<string, any> | null;
}> {
  try {
    const res = await fetch(url, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(init.headers || {}),
      },
    });
    const text = await res.text();
    let parsed: Record<string, any> | null = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw_error: text.slice(0, 160) };
    }
    let redirectedPath: string | null = null;
    if (res.redirected && res.url) {
      redirectedPath = sanitizePathForDiagnostic(res.url);
    }
    return {
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get("content-type"),
      redirectedPath,
      data: parsed,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      contentType: null,
      redirectedPath: null,
      data: null,
    };
  }
}

function unwrapCurrentUser(data: Record<string, any> | null): ExtensionUserIdentity | null {
  if (!data || typeof data !== "object") return null;
  const payload =
    data.message && typeof data.message === "object" && !Array.isArray(data.message)
      ? (data.message as Record<string, any>)
      : data;

  const user = String(payload.user || payload.email || "").trim();
  if (!user || user === "Guest") {
    return null;
  }

  return {
    email: user,
    fullName: String(payload.full_name || payload.fullName || user).trim(),
    roles: Array.isArray(payload.roles)
      ? payload.roles.map((r: unknown) => String(r)).filter(Boolean)
      : [],
  };
}

async function fetchSessionCsrfToken(
  agencyOrigin: string,
  tokenRefreshAttempted = false
): Promise<string | undefined> {
  // Read endpoints use GET (?op in query) so Frappe never triggers CSRFTokenError on the token fetch itself.
  const getUrl = `${agencyOrigin}/api/method/agency_tracking.api.auth.read?op=get_csrf_token`;
  let methodUsed = "GET";
  let requestUrl = getUrl;
  let res = await fetchJsonWithSession(getUrl, { method: "GET" });

  // Fallback for proxies redirecting GET to an unimplemented /v1 route: POST with op in JSON body only.
  if (res.status === 404) {
    recordAuthDiagnostic({
      stage: "csrf_fetch",
      origin: agencyOrigin,
      rawUrl: getUrl,
      method: "GET",
      status: res.status,
      contentType: res.contentType,
      errorType: res.redirectedPath ? "ProxyV1Redirect404" : "EndpointNotFound",
      redirectedPath: res.redirectedPath,
      credentialsIncluded: true,
      csrfHeaderSent: false,
      tokenRefreshAttempted,
      userState: "unknown",
      source: "proxy",
    });

    methodUsed = "POST";
    requestUrl = `${agencyOrigin}/api/method/agency_tracking.api.auth.read`;
    res = await fetchJsonWithSession(requestUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "get_csrf_token" }),
    });
  }

  const msg = res.data?.message;
  const token =
    res.ok && res.data
      ? String(
          (typeof msg === "string" ? msg : null) ||
            (msg && typeof msg === "object" ? msg.csrf_token || "" : "") ||
            res.data.csrf_token ||
            ""
        ).trim()
      : "";

  const serverMsg = extractFriendlyMessage(res.data);
  const errorType = res.ok
    ? null
    : res.status === 400 &&
      (res.data?.exc_type === "CSRFTokenError" ||
        serverMsg.toLowerCase().includes("invalid request"))
    ? "CSRFTokenError"
    : res.data?.exc_type || (res.status === 0 ? "NetworkError" : `HTTP_${res.status}`);

  recordAuthDiagnostic({
    stage: "csrf_fetch",
    origin: agencyOrigin,
    rawUrl: requestUrl,
    method: methodUsed,
    status: res.status,
    contentType: res.contentType,
    errorType,
    redirectedPath: res.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: false,
    tokenRefreshAttempted,
    userState: "unknown",
    source: res.status === 0 ? "network" : res.redirectedPath ? "proxy" : "backend",
  });

  return token || undefined;
}

function isCsrfFailure(status: number, data: Record<string, any> | null): boolean {
  if (status !== 400) return false;
  const serverMsg = extractFriendlyMessage(data).toLowerCase();
  return data?.exc_type === "CSRFTokenError" || serverMsg.includes("invalid request");
}

function classifyFailure(
  status: number,
  data: Record<string, any> | null,
  context: { isLoginAttempt?: boolean } = {}
): ExtensionAuthResult {
  const serverMsg = extractFriendlyMessage(data);

  if (status === 403) {
    return {
      state: "unauthorized",
      session: null,
      message: "Your account does not have permission to use this feature.",
    };
  }
  if (status === 401) {
    return {
      state: "sign_in_required",
      session: null,
      message: context.isLoginAttempt
        ? "The email or password is incorrect."
        : "Your sign-in session has expired. Please sign in again.",
    };
  }
  if (isCsrfFailure(status, data)) {
    return {
      state: "invalid_request",
      session: null,
      message: "We could not verify your session. Please sign in again.",
    };
  }
  if (status === 400 || status === 417 || status === 422) {
    return {
      state: "invalid_request",
      session: null,
      message: serverMsg || "We could not complete sign-in. Please try again or contact your administrator.",
    };
  }
  if (status === 404 || status >= 500) {
    return {
      state: "service_unavailable",
      session: null,
      message: "The agency service is temporarily unavailable.",
    };
  }
  if (status === 0) {
    return {
      state: "service_unavailable",
      session: null,
      message: "Unable to connect to your agency account. Check your connection and try again.",
    };
  }
  return {
    state: "invalid_request",
    session: null,
    message: "We could not complete sign-in. Please try again or contact your administrator.",
  };
}

function extractFriendlyMessage(data: Record<string, any> | null): string {
  if (!data) return "";
  if (typeof data._server_messages === "string") {
    try {
      const arr = JSON.parse(data._server_messages);
      if (Array.isArray(arr) && arr.length > 0) {
        const first = typeof arr[0] === "string" ? JSON.parse(arr[0]) : arr[0];
        if (first?.message) return String(first.message).replace(/<[^>]*>/g, " ").trim();
      }
    } catch {
      // Fallback below
    }
  }
  const candidate = data.message || data.detail || data.exception || "";
  return typeof candidate === "string" ? candidate.replace(/<[^>]*>/g, " ").trim() : "";
}

async function probeOriginSession(
  origin: string,
  stage: AuthDiagnosticStage = "session_check"
): Promise<ExtensionAuthResult> {
  // Primary check uses GET (?op in query) so an active session cookie never hits Frappe's POST CSRF gate.
  const getUrl = `${origin}/api/method/agency_tracking.api.auth.read?op=get_current_user`;
  let methodUsed = "GET";
  let requestUrl = getUrl;
  let res = await fetchJsonWithSession(getUrl, { method: "GET" });

  // Fallback ONLY if GET hits 404 (e.g., an older proxy redirecting GET to /v1/me): POST with op in JSON body only.
  if (res.status === 404) {
    recordAuthDiagnostic({
      stage,
      origin,
      rawUrl: getUrl,
      method: "GET",
      status: res.status,
      contentType: res.contentType,
      errorType: res.redirectedPath ? "ProxyV1Redirect404" : "EndpointNotFound",
      redirectedPath: res.redirectedPath,
      credentialsIncluded: true,
      csrfHeaderSent: false,
      tokenRefreshAttempted: false,
      userState: "unknown",
      source: "proxy",
    });

    methodUsed = "POST";
    requestUrl = `${origin}/api/method/agency_tracking.api.auth.read`;
    res = await fetchJsonWithSession(requestUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "get_current_user" }),
    });
  }

  if (res.ok) {
    const identity = unwrapCurrentUser(res.data);
    recordAuthDiagnostic({
      stage,
      origin,
      rawUrl: requestUrl,
      method: methodUsed,
      status: res.status,
      contentType: res.contentType,
      errorType: null,
      redirectedPath: res.redirectedPath,
      credentialsIncluded: true,
      csrfHeaderSent: false,
      tokenRefreshAttempted: false,
      userState: identity ? "authenticated" : "guest",
      source: "backend",
    });

    if (identity) {
      const csrfToken = await fetchSessionCsrfToken(origin, false);
      await writeLocalPref(AGENCY_ORIGIN_PREF_KEY, origin);
      return {
        state: "authenticated",
        session: {
          agencyOrigin: origin,
          user: identity,
          csrfToken,
        },
        reusedExistingSession: true,
        message: `Signed in as ${identity.fullName || identity.email}.`,
      };
    }
    return {
      state: "sign_in_required",
      session: null,
      message: "Sign in with your Travel Agency staff email and password.",
    };
  }

  recordAuthDiagnostic({
    stage,
    origin,
    rawUrl: requestUrl,
    method: methodUsed,
    status: res.status,
    contentType: res.contentType,
    errorType: isCsrfFailure(res.status, res.data)
      ? "CSRFTokenError"
      : res.data?.exc_type || (res.status === 0 ? "NetworkError" : `HTTP_${res.status}`),
    redirectedPath: res.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: false,
    tokenRefreshAttempted: false,
    userState: "unknown",
    source: res.status === 0 ? "network" : res.redirectedPath ? "proxy" : "backend",
  });

  return classifyFailure(res.status, res.data);
}

/**
 * Checks if the browser profile already has a valid authenticated session for the
 * Travel Agency System and reuses it automatically via browser session cookies.
 */
export async function detectExistingSession(
  originOverride?: string
): Promise<ExtensionAuthResult> {
  if (originOverride) {
    const target = normalizeAgencyOrigin(originOverride);
    if (!isApprovedAgencyOrigin(target)) {
      return {
        state: "invalid_request",
        session: null,
        message: "Selected Travel Agency System URL is not an approved origin.",
      };
    }
    return probeOriginSession(target, "session_check");
  }

  // Always check the configured/selected environment first so another tab's error never masks it.
  const configured = await getConfiguredAgencyOrigin();
  const primaryResult = await probeOriginSession(configured, "session_check");
  if (primaryResult.state === "authenticated") {
    return primaryResult;
  }

  // If not signed in on the configured environment, adopt an open browser tab ONLY if it is authenticated.
  const openOrigins = await findOpenApprovedOrigins();
  for (const openOrigin of openOrigins) {
    if (openOrigin === configured) continue;
    const tabResult = await probeOriginSession(openOrigin, "session_check");
    if (tabResult.state === "authenticated") {
      return tabResult;
    }
  }

  return primaryResult;
}

/**
 * Signs in using the standard `/api/method/login` endpoint (`{ usr, pwd }`) with `credentials: "include"`.
 * Retries once on 417 TimestampMismatchError, matching `src/lib/api/v2/auth.ts`.
 * Never persists passwords or raw cookie values.
 */
export async function signInExtensionWithCredentials(params: {
  agencyOrigin: string;
  email: string;
  password: string;
}): Promise<ExtensionAuthResult> {
  const origin = normalizeAgencyOrigin(params.agencyOrigin);
  if (!isApprovedAgencyOrigin(origin)) {
    return {
      state: "service_unavailable",
      session: null,
      message: "Selected Travel Agency System URL is not an approved origin.",
    };
  }

  const usr = params.email.trim();
  const pwd = params.password;
  if (!usr || !pwd) {
    return {
      state: "sign_in_required",
      session: null,
      message: "Enter both your staff email address and password.",
    };
  }

  const loginUrl = `${origin}/api/method/login`;
  const doLogin = () =>
    fetchJsonWithSession(loginUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usr, pwd }),
    });

  let loginRes = await doLogin();

  if (!loginRes.ok && loginRes.status === 417) {
    const bodyMsg = extractFriendlyMessage(loginRes.data);
    if (
      bodyMsg.includes("Document has been modified") ||
      loginRes.data?.exc_type === "TimestampMismatchError"
    ) {
      await new Promise((r) => setTimeout(r, 600));
      loginRes = await doLogin();
    }
  }

  recordAuthDiagnostic({
    stage: "login",
    origin,
    rawUrl: loginUrl,
    method: "POST",
    status: loginRes.status,
    contentType: loginRes.contentType,
    errorType: loginRes.ok
      ? null
      : isCsrfFailure(loginRes.status, loginRes.data)
      ? "CSRFTokenError"
      : loginRes.data?.exc_type || (loginRes.status === 0 ? "NetworkError" : `HTTP_${loginRes.status}`),
    redirectedPath: loginRes.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: false,
    tokenRefreshAttempted: false,
    userState: "unknown",
    source: loginRes.status === 0 ? "network" : "backend",
  });

  if (!loginRes.ok) {
    return classifyFailure(loginRes.status, loginRes.data, { isLoginAttempt: true });
  }

  // Verify the session cookie took effect via get_current_user & fetch CSRF token
  const verified = await probeOriginSession(origin, "user_verify");
  if (verified.state === "authenticated" && verified.session) {
    const returnedEmail = verified.session.user.email.trim().toLowerCase();
    const submittedUser = usr.toLowerCase();
    if (
      submittedUser.includes("@") &&
      returnedEmail.includes("@") &&
      returnedEmail !== submittedUser
    ) {
      return {
        state: "invalid_request",
        session: null,
        message: "We could not verify your session. Please sign in again.",
      };
    }

    await setConfiguredAgencyOrigin(origin);
    return {
      ...verified,
      reusedExistingSession: false,
      message: `Signed in as ${verified.session.user.fullName || verified.session.user.email}.`,
    };
  }

  return {
    state: verified.state,
    session: null,
    message:
      verified.state === "sign_in_required"
        ? "We could not verify your session. Please sign in again."
        : verified.message,
  };
}

/**
 * Signs out the shared browser session using standard `/api/method/logout` + CSRF token.
 */
export async function signOutExtensionSession(
  session: ExtensionAuthSession | null
): Promise<{ ok: boolean; message: string }> {
  if (!session || !isApprovedAgencyOrigin(session.agencyOrigin)) {
    return { ok: true, message: "Signed out." };
  }

  const csrfToken = session.csrfToken || (await fetchSessionCsrfToken(session.agencyOrigin, true));
  const headers: Record<string, string> = {};
  if (csrfToken) {
    headers["X-Frappe-CSRF-Token"] = csrfToken;
  }

  const logoutUrl = `${session.agencyOrigin}/api/method/logout`;
  const res = await fetchJsonWithSession(logoutUrl, {
    method: "POST",
    headers,
  });

  recordAuthDiagnostic({
    stage: "logout",
    origin: session.agencyOrigin,
    rawUrl: logoutUrl,
    method: "POST",
    status: res.status,
    contentType: res.contentType,
    errorType: res.ok ? null : res.data?.exc_type || `HTTP_${res.status}`,
    redirectedPath: res.redirectedPath,
    credentialsIncluded: true,
    csrfHeaderSent: Boolean(csrfToken),
    tokenRefreshAttempted: false,
    userState: res.ok ? "guest" : "unknown",
    source: res.status === 0 ? "network" : "backend",
  });

  return { ok: true, message: "Signed out of your Travel Agency System session." };
}

export async function ensureSessionCsrfToken(
  session: ExtensionAuthSession,
  forceRefresh = false
): Promise<string | undefined> {
  if (!forceRefresh && session.csrfToken) return session.csrfToken;
  const fresh = await fetchSessionCsrfToken(session.agencyOrigin, forceRefresh);
  if (fresh) {
    session.csrfToken = fresh;
  } else if (forceRefresh) {
    session.csrfToken = undefined;
  }
  return fresh;
}

export function extractBackendErrorMessage(
  data: Record<string, any> | null,
  fallback = "Request failed."
): string {
  return extractFriendlyMessage(data) || fallback;
}
