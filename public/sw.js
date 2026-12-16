// public/sw.js - Web Push Notification Service Worker for Travel Agency Workflow
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

function resolvePushUrl(payload) {
  const raw = payload && (payload.url || payload.action_url);
  if (typeof raw === "string" && raw.trim().startsWith("/") && !raw.trim().startsWith("//")) {
    return raw.trim();
  }
  const type = String((payload && payload.type) || "").toLowerCase();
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
    return "/workspaces?tab=lms";
  }
  if (type.includes("cv_contract") || type.includes("cv_to_contract") || type.includes("cv_30") || type.includes("contract_followup")) {
    return "/workspaces?tab=follow_up";
  }
  if (type.includes("lmis_status") || type.includes("lmis_import") || type.includes("lmis_issued") || type.includes("lmis_rejected") || type.includes("lmis")) {
    return "/applicants?tab=follow_up";
  }
  if (type.includes("passport_expiry") || type.includes("contract_end") || (type.includes("passport") && combined.includes("expir"))) {
    return "/notifications";
  }
  return "/notifications";
}

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = payload.title || "Applicant Processing Alert";
  const targetUrl = resolvePushUrl(payload);
  const tag = payload.tag || payload.alert_key || undefined;

  const options = {
    body: payload.body || "New notification from Applicant Processing System.",
    icon: payload.icon || "/favicon.ico",
    badge: payload.badge || "/favicon.ico",
    ...(tag ? { tag } : {}),
    data: {
      url: targetUrl,
      type: payload.type || "",
      tag: tag || "",
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const urlToOpen = event.notification.data?.url || "/notifications";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      const targetFullUrl = new URL(urlToOpen, self.location.origin).href;
      for (const client of clientList) {
        if ((client.url === targetFullUrl || client.url.includes(urlToOpen)) && "focus" in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});
