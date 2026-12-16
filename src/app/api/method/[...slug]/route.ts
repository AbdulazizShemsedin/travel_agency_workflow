import { NextRequest, NextResponse } from "next/server";
import { toV1Url } from "@/lib/api/v2/v1";

// The operation a request runs: `op` on a grouped endpoint, otherwise the method's own name.
function operationName(methodPath: string, op?: string | null) {
  return op || methodPath.split(".").pop() || methodPath;
}

// Whether the backend has the /v1 API: its /v1/me answers problem+json (401 without a session);
// a backend without /v1 answers a plain 404. Checked at most once a minute.
let v1Probe: { at: number; ok: boolean } | null = null;
async function backendServesV1(): Promise<boolean> {
  if (v1Probe && Date.now() - v1Probe.at < 60000) return v1Probe.ok;
  const base = (process.env.BACKEND_URL || process.env.GO_BACKEND_URL || process.env.FRAPPE_BASE_URL || process.env.NEXT_PUBLIC_FRAPPE_URL || "").replace(/\/$/, "");
  let ok = false;
  if (base) {
    try {
      const res = await fetch(`${base}/v1/me`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      ok = (res.headers.get("content-type") || "").includes("problem+json") || res.ok;
    } catch {
      ok = false;
    }
  }
  v1Probe = { at: Date.now(), ok };
  return ok;
}

function opFromBody(bodyText: string): string | null {
  try {
    const parsed = JSON.parse(bodyText || "{}");
    return typeof parsed?.op === "string" ? parsed.op : null;
  } catch {
    return null;
  }
}

function getFrappeConfig(req: NextRequest, methodPath = "") {
  const url =
    process.env.BACKEND_URL ||
    process.env.GO_BACKEND_URL ||
    process.env.FRAPPE_BASE_URL ||
    process.env.NEXT_PUBLIC_FRAPPE_URL;

  if (!url) {
    return null;
  }

  const clientAccept = req.headers.get("accept");
  const headers: Record<string, string> = {
    Accept: clientAccept || "application/json",
  };

  // Skip ngrok browser warning interstitial page when using temporary ngrok tunnel
  if (url.includes("ngrok")) {
    headers["ngrok-skip-browser-warning"] = "true";
  }

  const cookie = req.headers.get("cookie");
  const authHeader = req.headers.get("authorization");
  const csrfToken = req.headers.get("x-frappe-csrf-token");

  const isAuthOrCsrf =
    methodPath === "login" ||
    methodPath.endsWith("/login") ||
    operationName(methodPath, req.nextUrl.searchParams.get("op")) === "get_csrf_token";

  // Forward CSRF token for state-changing operations including logout (never on login or token retrieval)
  if (csrfToken && !isAuthOrCsrf) {
    headers["X-Frappe-CSRF-Token"] = csrfToken;
  }

  // Forward user session credentials transparently
  if (cookie) {
    headers["Cookie"] = cookie;
  }
  if (authHeader) {
    headers["Authorization"] = authHeader;
  }

  return {
    url: url.replace(/\/$/, ""),
    headers,
  };
}

async function fetchWithRetry(url: string, init: RequestInit, maxRetries = 2, timeoutMs = 45000): Promise<Response> {
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      return res;
    } catch (err: any) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (lastError?.name === "AbortError") {
    lastError = new Error("The server took too long to respond. Please try again in a moment.");
  }
  throw lastError;
}

async function parseJsonOrFriendlyMessage(res: Response) {
  if (res.status === 413) {
    return {
      message: "The uploaded file exceeds the server payload size limit. Please compress or optimize the file before uploading (recommended under 20MB).",
      error: "Request Entity Too Large",
      status_code: 413,
    };
  }

  const isUpstreamError = !res.ok && res.status >= 500;
  const fallbackMessage = isUpstreamError
    ? "The server is temporarily busy or timed out processing the file. Please try again with a compressed or smaller file."
    : "Could not complete this request right now. Please try again in a moment.";

  try {
    const rawText = await res.text();
    if (!rawText || !rawText.trim()) {
      return { message: fallbackMessage };
    }
    try {
      const parsed = JSON.parse(rawText);
      if (
        res.status === 404 &&
        (parsed?.message === "Application not found" || (parsed?.status === "error" && parsed?.message === "Application not found"))
      ) {
        return {
          exc_type: "BackendConnectionError",
          message: "Cannot connect to backend server: Application not found at configured host. Please ensure the backend is deployed and running.",
          status_code: 502,
          isBackendNotFound: true,
          original_error: parsed,
        };
      }
      return parsed;
    } catch {
      // Non-JSON response (e.g. Werkzeug or Nginx HTML error page)
      if (
        res.status === 413 ||
        rawText.includes("413 Request Entity Too Large") ||
        rawText.includes("Request Entity Too Large") ||
        rawText.includes("The file is too large")
      ) {
        return {
          message: "The uploaded file exceeds the server payload size limit. Please compress or optimize the file before uploading (recommended under 20MB).",
          error: "Request Entity Too Large",
          status_code: 413,
        };
      }
      if (res.status === 404 && rawText.includes("Application not found")) {
        return {
          exc_type: "BackendConnectionError",
          message: "Cannot connect to backend server: Application not found at configured host. Please ensure the backend is deployed and running.",
          status_code: 502,
          isBackendNotFound: true,
        };
      }
      const cleanSnippet = rawText
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);
      return {
        message: cleanSnippet ? `${fallbackMessage} (${cleanSnippet})` : fallbackMessage,
        raw_error: cleanSnippet || undefined,
        status_code: res.status,
      };
    }
  } catch {
    return { message: fallbackMessage };
  }
}

function forwardSetCookieHeaders(req: NextRequest, sourceRes: Response, targetRes: NextResponse | Response) {
  const isHttps =
    req.headers.get("x-forwarded-proto") === "https" ||
    req.nextUrl.protocol === "https:";

  const sanitizeCookie = (cookie: string) => {
    // Keep removing Domain; keep SameSite (use Lax when backend sent none); add Secure when browser is on HTTPS
    let cleaned = cookie.replace(/;\s*Domain=[^;]+/gi, "");

    if (!/;\s*SameSite=/i.test(cleaned)) {
      cleaned += "; SameSite=Lax";
    } else if (!isHttps && /;\s*SameSite=None/i.test(cleaned)) {
      // Browsers reject SameSite=None cookies on plain HTTP (e.g. localhost) when Secure is stripped
      cleaned = cleaned.replace(/;\s*SameSite=None/gi, "; SameSite=Lax");
    }

    if (isHttps) {
      if (!/;\s*Secure/i.test(cleaned)) {
        cleaned += "; Secure";
      }
    } else {
      cleaned = cleaned.replace(/;\s*Secure/gi, "");
    }

    return cleaned;
  };

  if (typeof (sourceRes.headers as any).getSetCookie === "function") {
    const cookies: string[] = (sourceRes.headers as any).getSetCookie();
    for (const cookie of cookies) {
      targetRes.headers.append("set-cookie", sanitizeCookie(cookie));
    }
  } else {
    const setCookie = sourceRes.headers.get("set-cookie");
    if (setCookie) {
      targetRes.headers.set("set-cookie", sanitizeCookie(setCookie));
    }
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await params;
  const methodPath = slug.join("/");
  const config = getFrappeConfig(req, methodPath);
  if (!config) {
    return NextResponse.json(
      { message: "Backend address not configured" },
      { status: 503 }
    );
  }

  try {
    const contentType = req.headers.get("content-type") || "";

    // Handle multipart file upload transparently
    if (contentType.includes("multipart/form-data") || methodPath === "upload_file") {
      const formData = await req.formData();
      const res = await fetchWithRetry(
        `${config.url}/api/method/${methodPath}${req.nextUrl.search}`,
        {
          method: "POST",
          headers: config.headers,
          body: formData,
        },
        0,
        300000
      );

      const data = await parseJsonOrFriendlyMessage(res);
      const response = NextResponse.json(data, { status: res.status });
      forwardSetCookieHeaders(req, res, response);
      return response;
    }

    // JSON / standard payload
    let bodyText = "";
    try {
      bodyText = await req.text();
    } catch {
      bodyText = "{}";
    }

    const forwardHeaders: Record<string, string> = {
      ...config.headers,
      "Content-Type": "application/json",
    };

    const op = operationName(methodPath, req.nextUrl.searchParams.get("op") || opFromBody(bodyText));
    const isHeavyCvOrPdf = op === "generate_cv" || op === "render_cv_pdf";
    const isLoginMethod = methodPath === "login" || methodPath.endsWith("/login");
    const postMaxRetries = isHeavyCvOrPdf || isLoginMethod ? 0 : 2;
    const postTimeoutMs = isHeavyCvOrPdf ? 180000 : isLoginMethod ? 90000 : 45000;

    let effectiveBodyText = bodyText || "{}";
    const queryOp = req.nextUrl.searchParams.get("op");
    if (queryOp) {
      try {
        const parsed = JSON.parse(effectiveBodyText);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && !parsed.op) {
          parsed.op = queryOp;
          effectiveBodyText = JSON.stringify(parsed);
        }
      } catch {
        // Leave bodyText as is
      }
    }

    let res = await fetchWithRetry(
      `${config.url}/api/method/${methodPath}${req.nextUrl.search}`,
      {
        method: "POST",
        headers: forwardHeaders,
        body: effectiveBodyText,
      },
      postMaxRetries,
      postTimeoutMs
    );

    // If login returned 417 (TimestampMismatchError: User document was modified concurrently),
    // wait briefly for the concurrent transaction to commit, then retry once with the latest document state.
    if (isLoginMethod && res.status === 417) {
      console.warn("[PROXY LOGIN] Received 417 TimestampMismatchError on login. Retrying once after 600ms...");
      await new Promise((resolve) => setTimeout(resolve, 600));
      res = await fetchWithRetry(
        `${config.url}/api/method/${methodPath}${req.nextUrl.search}`,
        {
          method: "POST",
          headers: forwardHeaders,
          body: effectiveBodyText,
        },
        0,
        45000
      );
    }

    // Special handler for get_thread_messages: enrich with thread participants presence & read receipts
    if (op === "get_thread_messages") {
      if (res.ok) {
        const rawData = await res.json().catch(() => ({ message: [] }));
        const messagesList: any[] = Array.isArray(rawData.message)
          ? rawData.message
          : Array.isArray(rawData)
          ? rawData
          : [];

        let participants: any[] = [];
        try {
          const parsed = JSON.parse(bodyText || "{}");
          const targetThreadName = parsed.thread_name;
          if (targetThreadName) {
            const threadDocRes = await fetchWithRetry(
              `${config.url}/api/method/agency_tracking.api.chat.read`,
              {
                method: "POST",
                headers: forwardHeaders,
                body: JSON.stringify({ op: "get_thread_participants", thread_name: targetThreadName }),
              }
            );
            if (threadDocRes.ok) {
              const partData = await threadDocRes.json().catch(() => ({}));
              participants = Array.isArray(partData.message)
                ? partData.message
                : Array.isArray(partData.participants)
                ? partData.participants
                : Array.isArray(partData)
                ? partData
                : [];
            }
          }
        } catch (err) {
          console.warn("[PROXY CHAT] Error fetching participants for thread:", err);
        }

        const response = NextResponse.json({ message: messagesList, participants }, { status: 200 });
        forwardSetCookieHeaders(req, res, response);
        return response;
      }
    }

    const resContentType = res.headers.get("content-type") || "";
    const contentDisposition = res.headers.get("content-disposition") || "";
    const isBinary =
      resContentType.startsWith("image/") ||
      resContentType.startsWith("video/") ||
      resContentType.startsWith("audio/") ||
      resContentType.includes("application/pdf") ||
      resContentType.includes("application/vnd.openxmlformats") ||
      resContentType.includes("application/vnd.ms-excel") ||
      resContentType.includes("text/csv") ||
      resContentType.includes("application/octet-stream") ||
      resContentType.includes("binary/octet-stream") ||
      contentDisposition.includes("attachment");

    if (isBinary && res.ok) {
      const buffer = await res.arrayBuffer();
      const headers = new Headers();
      headers.set("Content-Type", resContentType);
      const contentDisposition = res.headers.get("content-disposition");
      if (contentDisposition) headers.set("Content-Disposition", contentDisposition);
      headers.set("Access-Control-Expose-Headers", "Content-Disposition, Content-Type");
      const binaryResponse = new Response(buffer, { status: res.status, headers });
      forwardSetCookieHeaders(req, res, binaryResponse);
      return binaryResponse;
    }

    const data = await parseJsonOrFriendlyMessage(res);

    if (data?.isBackendNotFound) {
      console.error(
        `[PROXY BACKEND OFFLINE] POST ${methodPath} (502): Upstream backend host at '${config.url}' returned 404 'Application not found'. The Railway deployment is offline, paused, or missing.`
      );
      return NextResponse.json(data, { status: 502 });
    }

    if (!res.ok) {
      const isExpectedAuthChallenge = (res.status === 401 || (res.status === 417 && isLoginMethod)) && (
        methodPath.includes("login") ||
        methodPath.includes("logout") ||
        op === "get_current_user" ||
        methodPath.includes("get_logged_user")
      );
      const isPermissionError = res.status === 403 && (
        data?.exc_type === "PermissionError" ||
        String(data?.exception || "").includes("PermissionError") ||
        String(data?._error_message || "").includes("No permission")
      );
      if (!isExpectedAuthChallenge && !isPermissionError) {
        const cleanMsg =
          data?._server_messages
            ? (() => {
                try {
                  const parsed = JSON.parse(data._server_messages);
                  return JSON.parse(parsed[0])?.message || data.exception;
                } catch {
                  return data?.exception;
                }
              })()
            : data?.exception || data?.message || data?._error_message || "Backend Error";
        console.error(`[PROXY ERROR POST] ${methodPath} ${res.status}:`, cleanMsg);
      } else if (isPermissionError) {
        console.warn(`[PROXY 403 FORBIDDEN] ${methodPath}:`, data?._error_message || "Permission Denied");
      }
    }

    // For logout requests: forward backend response and clear cookies only after backend invalidates session
    const isLogoutMethod = methodPath === "logout" || methodPath.endsWith("/logout");
    if (isLogoutMethod) {
      if (res.ok) {
        const logoutResponse = NextResponse.json(
          data || { message: "Logged out", home_page: "/login", full_name: "Guest" },
          { status: 200 }
        );
        forwardSetCookieHeaders(req, res, logoutResponse);
        const expiredDate = "Thu, 01 Jan 1970 00:00:00 GMT";
        const isHttps =
          req.headers.get("x-forwarded-proto") === "https" ||
          req.nextUrl.protocol === "https:";
        const sec = isHttps ? "; Secure" : "";
        ["sid", "system_user", "full_name", "user_id", "user_image"].forEach((cookieName) => {
          logoutResponse.headers.append(
            "set-cookie",
            `${cookieName}=; Path=/; Expires=${expiredDate}; Max-Age=0; HttpOnly; SameSite=Lax${sec}`
          );
        });
        return logoutResponse;
      }
      const errorResponse = NextResponse.json(data, { status: res.status });
      forwardSetCookieHeaders(req, res, errorResponse);
      return errorResponse;
    }

    const response = NextResponse.json(data, { status: res.status });
    forwardSetCookieHeaders(req, res, response);
    return response;
  } catch (err: any) {
    console.error("[PROXY CATCH POST]", methodPath, err);
    const detail =
      typeof err?.message === "string" && err.message.length > 0
        ? err.message
        : "Unable to connect to the server. Please check your network connection and try again.";
    return NextResponse.json(
      {
        exc_type: "BackendConnectionError",
        message: detail.includes("took too long")
          ? detail
          : "Unable to connect to the server. Please check your network connection and try again.",
      },
      { status: 502 }
    );
  }
}


export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await params;
  const methodPath = slug.join("/");

  // A GET link to an old route (an <img src>, a download, a media link the backend wrote) goes to
  // its /v1 route when the backend serves /v1 (it may serve /v1 only).
  const v1Link = toV1Url(`/api/method/${methodPath}${req.nextUrl.search}`);
  if (v1Link.startsWith("/v1/") && (await backendServesV1())) {
    // Relative Location: behind a proxy req.nextUrl.origin can be the internal host.
    return new Response(null, { status: 307, headers: { Location: v1Link } });
  }

  const config = getFrappeConfig(req, methodPath);
  if (!config) {
    return NextResponse.json(
      { message: "Backend address not configured" },
      { status: 503 }
    );
  }

  try {
    const op = operationName(methodPath, req.nextUrl.searchParams.get("op"));
    const isHeavyCvOrPdf = op === "render_cv_pdf" || op === "get_batch_invoice_pdf";
    const getMaxRetries = isHeavyCvOrPdf ? 0 : 2;
    const getTimeoutMs = isHeavyCvOrPdf ? 180000 : 45000;

    const res = await fetchWithRetry(
      `${config.url}/api/method/${methodPath}${req.nextUrl.search}`,
      {
        method: "GET",
        headers: config.headers,
        cache: "no-store",
      },
      getMaxRetries,
      getTimeoutMs
    );

    const resContentType = res.headers.get("content-type") || "";
    const contentDisposition = res.headers.get("content-disposition") || "";
    const isBinary =
      resContentType.startsWith("image/") ||
      resContentType.startsWith("video/") ||
      resContentType.startsWith("audio/") ||
      resContentType.includes("application/pdf") ||
      resContentType.includes("application/vnd.openxmlformats") ||
      resContentType.includes("application/vnd.ms-excel") ||
      resContentType.includes("text/csv") ||
      resContentType.includes("application/octet-stream") ||
      resContentType.includes("binary/octet-stream") ||
      contentDisposition.includes("attachment");

    if (isBinary && res.ok) {
      const buffer = await res.arrayBuffer();
      const headers = new Headers();
      headers.set("Content-Type", resContentType);
      const contentDisposition = res.headers.get("content-disposition");
      if (contentDisposition) headers.set("Content-Disposition", contentDisposition);
      headers.set("Access-Control-Expose-Headers", "Content-Disposition, Content-Type");
      const binaryResponse = new Response(buffer, { status: res.status, headers });
      forwardSetCookieHeaders(req, res, binaryResponse);
      return binaryResponse;
    }

    const data = await parseJsonOrFriendlyMessage(res);

    if (data?.isBackendNotFound) {
      console.error(
        `[PROXY BACKEND OFFLINE] GET ${methodPath} (502): Upstream backend host at '${config.url}' returned 404 'Application not found'. The Railway deployment is offline, paused, or missing.`
      );
      return NextResponse.json(data, { status: 502 });
    }
    if (!res.ok) {
      const isExpectedAuthChallenge = res.status === 401 && (
        methodPath.includes("login") ||
        methodPath.includes("logout") ||
        op === "get_current_user" ||
        methodPath.includes("get_logged_user")
      );
      const isPermissionError = res.status === 403 && (
        data?.exc_type === "PermissionError" ||
        String(data?.exception || "").includes("PermissionError") ||
        String(data?._error_message || "").includes("No permission")
      );
      const isPhotoNotFoundError = res.status === 404 && op === "get_candidate_photo";
      if (!isExpectedAuthChallenge && !isPermissionError && !isPhotoNotFoundError) {
        console.error("[PROXY ERROR GET]", methodPath, res.status, data);
      } else if (isPermissionError) {
        console.warn(`[PROXY 403 FORBIDDEN] ${methodPath}:`, data?._error_message || "Permission Denied");
      }
    }
    // For logout requests, forward backend response and clear cookies only after backend invalidates session
    const isLogoutMethod = methodPath === "logout" || methodPath.endsWith("/logout");
    if (isLogoutMethod) {
      if (res.ok) {
        const logoutResponse = NextResponse.json(
          data || { message: "Logged out", home_page: "/login", full_name: "Guest" },
          { status: 200 }
        );
        forwardSetCookieHeaders(req, res, logoutResponse);
        const expiredDate = "Thu, 01 Jan 1970 00:00:00 GMT";
        const isHttps =
          req.headers.get("x-forwarded-proto") === "https" ||
          req.nextUrl.protocol === "https:";
        const sec = isHttps ? "; Secure" : "";
        ["sid", "system_user", "full_name", "user_id", "user_image"].forEach((cookieName) => {
          logoutResponse.headers.append(
            "set-cookie",
            `${cookieName}=; Path=/; Expires=${expiredDate}; Max-Age=0; HttpOnly; SameSite=Lax${sec}`
          );
        });
        return logoutResponse;
      }
      const errorResponse = NextResponse.json(data, { status: res.status });
      forwardSetCookieHeaders(req, res, errorResponse);
      return errorResponse;
    }

    // If photo is not found on backend (404), return a 1x1 transparent GIF with 200 OK
    // so browser <img> tags render cleanly without broken image icons or terminal 404 noise
    const isPhotoNotFound = res.status === 404 && op === "get_candidate_photo";
    if (isPhotoNotFound) {
      const transparentGif = Buffer.from(
        "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        "base64"
      );
      return new NextResponse(transparentGif, {
        status: 200,
        headers: {
          "Content-Type": "image/gif",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    const response = NextResponse.json(data, { status: res.status });
    forwardSetCookieHeaders(req, res, response);
    return response;
  } catch (err: any) {
    console.error("[PROXY CATCH GET]", methodPath, err);
    const detail =
      typeof err?.message === "string" && err.message.length > 0
        ? err.message
        : "Unable to connect to the server. Please check your network connection and try again.";
    return NextResponse.json(
      {
        exc_type: "BackendConnectionError",
        message: detail.includes("took too long")
          ? detail
          : "Unable to connect to the server. Please check your network connection and try again.",
      },
      { status: 502 }
    );
  }
}
