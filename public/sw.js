// public/sw.js - Web Push Notification Service Worker for Travel Agency Workflow
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

function sanitizeDestinationUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin === self.location.origin) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || "/";
    }
  } catch {
    // Reject malformed or non-relative URLs
  }
  return null;
}

function resolvePushUrl(payload) {
  const explicit = sanitizeDestinationUrl(payload && (payload.url || payload.action_url));
  if (explicit) {
    return explicit;
  }
  const type = String((payload && (payload.type || payload.category)) || "").toLowerCase();
  const title = String((payload && payload.title) || "").toLowerCase();
  const combined = `${type} ${title}`;

  if (type.startsWith("flight") || /\bflight\b.*\b(today|tomorrow|days?|depart)\b/.test(combined)) {
    return "/workspaces?tab=departure";
  }
  if (type.includes("visa_deadline") || type.includes("visa")) {
    return "/workspaces?tab=embassy";
  }
  if (type.includes("medical") || type.includes("unfit")) {
    return "/workspaces?tab=medical";
  }
  if (type.includes("injaz") || type.includes("taeshir")) {
    return "/workspaces?tab=injaz";
  }
  if (type.includes("wakala")) {
    return "/workspaces?tab=embassy";
  }
  if (type.includes("police_ashara") || type.includes("appointment") || type.includes("ashara")) {
    return "/workspaces?tab=lmis";
  }
  if (
    type.includes("cv_contract") ||
    type.includes("cv_to_contract") ||
    type.includes("cv_30") ||
    type.includes("cv_not_selected") ||
    type.includes("contract_followup")
  ) {
    return "/applicants";
  }
  if (
    type.includes("lmis_status") ||
    type.includes("lmis_import") ||
    type.includes("lmis_issued") ||
    type.includes("lmis_rejected") ||
    type.includes("lmis")
  ) {
    return "/applicants?tab=follow_up";
  }
  if (type.includes("passport_expiry") || type.includes("contract_end") || (type.includes("passport") && combined.includes("expir"))) {
    return "/notifications";
  }
  return "/notifications";
}

function parsePushPayload(event) {
  if (!event || !event.data) return {};
  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return { body: String(parsed ?? "") };
  } catch {
    try {
      const text = typeof event.data.text === "function" ? event.data.text() : "";
      return text ? { body: String(text) } : {};
    } catch {
      return {};
    }
  }
}

self.addEventListener("push", (event) => {
  const payload = parsePushPayload(event);
  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title.trim()
      : "Travel Agency Alert";
  const body =
    typeof payload.body === "string" && payload.body.trim()
      ? payload.body.trim()
      : "New notification from Travel Agency System.";
  const targetUrl = resolvePushUrl(payload);
  const rawTag = String(payload.tag || payload.alert_key || "").trim();
  const tag = rawTag || `push:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const alertKey = String(payload.alert_key || rawTag || tag).trim();

  const alertMessage = {
    alert_key: alertKey,
    tag,
    title,
    body,
    url: targetUrl,
    type: String(payload.type || payload.category || ""),
    category: String(payload.category || ""),
    priority: String(payload.priority || payload.severity || ""),
    applicant_name: String(payload.applicant_name || ""),
    passport_number: String(payload.passport_number || ""),
  };

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
        const sameOriginClients = (Array.isArray(clientList) ? clientList : []).filter(
          (client) =>
            client &&
            typeof client.url === "string" &&
            client.url.startsWith(self.location.origin)
        );
        const focusedClients = sameOriginClients.filter(
          (client) => client.visibilityState === "visible" && client.focused === true
        );

        if (focusedClients.length > 0) {
          // User is actively viewing the agency app: show one in-app toast cleanly without OS push popup.
          focusedClients[0].postMessage({
            type: "PUSH_FOREGROUND_ALERT",
            alert: alertMessage,
          });
          for (let i = 1; i < sameOriginClients.length; i += 1) {
            if (sameOriginClients[i] !== focusedClients[0]) {
              sameOriginClients[i].postMessage({
                type: "PUSH_BACKGROUND_DELIVERED",
                alert_key: alertKey,
                url: targetUrl,
              });
            }
          }
          return;
        }

        // App is backgrounded, minimized, or closed: display OS desktop notification.
        for (const client of sameOriginClients) {
          client.postMessage({
            type: "PUSH_BACKGROUND_DELIVERED",
            alert_key: alertKey,
            url: targetUrl,
          });
        }

        const options = {
          body: body,
          icon: payload.icon || "/favicon.ico",
          badge: payload.badge || "/favicon.ico",
          tag: tag,
          renotify: Boolean(rawTag),
          data: {
            url: targetUrl,
            type: String((payload && payload.type) || ""),
            tag: tag,
            alert_key: alertKey,
          },
        };

        await self.registration.showNotification(title, options);
      })
  );
});

self.addEventListener("notificationclick", (event) => {
  if (event.notification && typeof event.notification.close === "function") {
    event.notification.close();
  }
  const urlToOpen = sanitizeDestinationUrl(event.notification?.data?.url) || "/notifications";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clientList) => {
      const targetFullUrl = new URL(urlToOpen, self.location.origin).href;
      const list = Array.isArray(clientList) ? clientList : [];

      for (const client of list) {
        if (client.url === targetFullUrl && "focus" in client) {
          return client.focus();
        }
      }

      for (const client of list) {
        if (
          typeof client.url === "string" &&
          client.url.startsWith(self.location.origin) &&
          "focus" in client
        ) {
          if (typeof client.navigate === "function") {
            try {
              const navigated = await client.navigate(targetFullUrl);
              if (navigated && "focus" in navigated) {
                return navigated.focus();
              }
            } catch {
              // Fall back to focusing existing client or opening new window below
            }
          }
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetFullUrl);
      }
    })
  );
});
