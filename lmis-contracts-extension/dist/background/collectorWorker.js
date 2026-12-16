// src/lib/extensionAuth.ts
var DEFAULT_AGENCY_ORIGIN = "https://travel-agency-workflow-c9cp.vercel.app";
var APPROVED_AGENCY_ORIGINS = [
  "https://travel-agency-workflow-c9cp.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
];
function normalizeAgencyOrigin(input) {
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
function isApprovedAgencyOrigin(origin) {
  const norm = normalizeAgencyOrigin(origin);
  return Boolean(norm && APPROVED_AGENCY_ORIGINS.includes(norm));
}

// src/background/collectorWorker.ts
var chromeExt = globalThis.chrome;
var HANDOFF_STORAGE_KEY = "lmis_extension_import_handoff_v1";
var HANDOFF_EVENT_NAME = "LMIS_EXTENSION_IMPORT_PACKAGE";
chromeExt?.runtime?.onInstalled?.addListener(() => {
  try {
    chromeExt?.action?.setBadgeText?.({ text: "" });
  } catch {
  }
});
function waitForTabComplete(tabId, timeoutMs = 15e3) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      chromeExt.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Timed out waiting for the agency page to load."));
    }, timeoutMs);
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo?.status === "complete") {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        chromeExt.tabs.onUpdated.removeListener(onUpdated);
        setTimeout(() => resolve(), 350);
      }
    };
    chromeExt.tabs.onUpdated.addListener(onUpdated);
    chromeExt.tabs.get(tabId).then((tab) => {
      if (!settled && tab?.status === "complete") {
        settled = true;
        clearTimeout(timer);
        chromeExt.tabs.onUpdated.removeListener(onUpdated);
        setTimeout(() => resolve(), 250);
      }
    }).catch(() => {
    });
  });
}
function injectTemporaryHandoffPayload(payloadJson, storageKey, eventName) {
  try {
    window.sessionStorage.setItem(storageKey, payloadJson);
    window.dispatchEvent(new CustomEvent(eventName, { detail: payloadJson }));
    return true;
  } catch {
    return false;
  }
}
async function deliverPackageToApprovedTab(params) {
  const { agencyOrigin, payloadJson } = params;
  if (!isApprovedAgencyOrigin(agencyOrigin)) {
    return { ok: false, message: "Unapproved Travel Agency System origin." };
  }
  const targetUrl = `${agencyOrigin}/applicants?tab=follow_up&lmis_import=1`;
  const existingTabs = await chromeExt?.tabs?.query?.({ url: [`${agencyOrigin}/*`] }) || [];
  const preferredTab = existingTabs.find((t) => String(t?.url || "").includes("/applicants")) || existingTabs[0] || null;
  let targetTabId;
  let reusedTab = false;
  let needsNavigation = true;
  if (preferredTab?.id) {
    targetTabId = preferredTab.id;
    reusedTab = true;
    const currentUrl = String(preferredTab.url || "");
    const alreadyFollowUp = currentUrl.includes("/applicants") && currentUrl.includes("tab=follow_up");
    await chromeExt.tabs.update(targetTabId, {
      active: true,
      ...alreadyFollowUp ? {} : { url: targetUrl }
    });
    if (preferredTab.windowId) {
      await chromeExt.windows?.update?.(preferredTab.windowId, { focused: true }).catch(() => {
      });
    }
    needsNavigation = !alreadyFollowUp;
    if (needsNavigation && targetTabId !== void 0) {
      await waitForTabComplete(targetTabId);
    }
  } else {
    const created = await chromeExt.tabs.create({ url: targetUrl, active: true });
    targetTabId = created?.id;
    if (targetTabId === void 0) {
      return { ok: false, message: "Failed to open Travel Agency System tab." };
    }
    await waitForTabComplete(targetTabId);
  }
  const results = await chromeExt.scripting.executeScript({
    target: { tabId: targetTabId },
    func: injectTemporaryHandoffPayload,
    args: [payloadJson, HANDOFF_STORAGE_KEY, HANDOFF_EVENT_NAME]
  });
  if (!results?.[0]?.result) {
    return {
      ok: false,
      targetUrl,
      reusedTab,
      message: "Tab opened, but direct handoff was blocked. Please click 'Paste Records'."
    };
  }
  return {
    ok: true,
    targetUrl,
    reusedTab,
    message: "Opened Travel Agency Follow-up import preview."
  };
}
chromeExt?.runtime?.onMessage?.addListener(
  (message, sender, sendResponse) => {
    if (sender?.id && sender.id !== chromeExt.runtime.id) {
      return false;
    }
    if (message && typeof message === "object" && message.type === "OPEN_AND_DELIVER_LMIS_IMPORT") {
      const msg = message;
      deliverPackageToApprovedTab({
        agencyOrigin: String(msg.agencyOrigin || ""),
        payloadJson: String(msg.payloadJson || "")
      }).then((res) => sendResponse(res)).catch(
        (err) => sendResponse({
          ok: false,
          message: err?.message || "Failed to transfer extracted LMIS package."
        })
      );
      return true;
    }
    return false;
  }
);
//# sourceMappingURL=collectorWorker.js.map
