/**
 * Ethio-LMIS Contracts Collector — Service Worker
 *
 * Responsibilities:
 * - Keeps extension badge clean; does not run background scraping or autofill.
 * - Handles explicit user-initiated delivery of an extracted LMIS package to an open
 *   (or newly opened) Travel Agency System Follow-up import tab without creating
 *   persistent backend drafts.
 */

import { isApprovedAgencyOrigin } from "../lib/extensionAuth";

const chromeExt = (globalThis as any).chrome;

const HANDOFF_STORAGE_KEY = "lmis_extension_import_handoff_v1";
const HANDOFF_EVENT_NAME = "LMIS_EXTENSION_IMPORT_PACKAGE";

chromeExt?.runtime?.onInstalled?.addListener(() => {
  try {
    chromeExt?.action?.setBadgeText?.({ text: "" });
  } catch {
    // Ignore badge init errors in headless contexts
  }
});

function waitForTabComplete(tabId: number, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      chromeExt.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Timed out waiting for the agency page to load."));
    }, timeoutMs);

    const onUpdated = (updatedTabId: number, changeInfo: any) => {
      if (updatedTabId === tabId && changeInfo?.status === "complete") {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        chromeExt.tabs.onUpdated.removeListener(onUpdated);
        // Allow Next.js client hydration a brief moment before delivering the event
        setTimeout(() => resolve(), 350);
      }
    };

    chromeExt.tabs.onUpdated.addListener(onUpdated);

    // Handle case where tab already finished loading right before listener attached
    chromeExt.tabs.get(tabId).then((tab: any) => {
      if (!settled && tab?.status === "complete") {
        settled = true;
        clearTimeout(timer);
        chromeExt.tabs.onUpdated.removeListener(onUpdated);
        setTimeout(() => resolve(), 250);
      }
    }).catch(() => {});
  });
}

/** Runs inside the approved Travel Agency System tab ONLY (never on LMIS tabs). */
function injectTemporaryHandoffPayload(
  payloadJson: string,
  storageKey: string,
  eventName: string
) {
  try {
    window.sessionStorage.setItem(storageKey, payloadJson);
    window.dispatchEvent(new CustomEvent(eventName, { detail: payloadJson }));
    return true;
  } catch {
    return false;
  }
}

async function deliverPackageToApprovedTab(params: {
  agencyOrigin: string;
  payloadJson: string;
}): Promise<{ ok: boolean; targetUrl?: string; reusedTab?: boolean; message: string }> {
  const { agencyOrigin, payloadJson } = params;
  if (!isApprovedAgencyOrigin(agencyOrigin)) {
    return { ok: false, message: "Unapproved Travel Agency System origin." };
  }

  const targetUrl = `${agencyOrigin}/applicants?tab=follow_up&lmis_import=1`;
  const existingTabs: any[] =
    (await chromeExt?.tabs?.query?.({ url: [`${agencyOrigin}/*`] })) || [];

  const preferredTab =
    existingTabs.find((t) => String(t?.url || "").includes("/applicants")) ||
    existingTabs[0] ||
    null;

  let targetTabId: number | undefined;
  let reusedTab = false;
  let needsNavigation = true;

  if (preferredTab?.id) {
    targetTabId = preferredTab.id;
    reusedTab = true;
    const currentUrl = String(preferredTab.url || "");
    const alreadyFollowUp =
      currentUrl.includes("/applicants") && currentUrl.includes("tab=follow_up");

    await chromeExt.tabs.update(targetTabId, {
      active: true,
      ...(alreadyFollowUp ? {} : { url: targetUrl }),
    });
    if (preferredTab.windowId) {
      await chromeExt.windows?.update?.(preferredTab.windowId, { focused: true }).catch(() => {});
    }
    needsNavigation = !alreadyFollowUp;
    if (needsNavigation && targetTabId !== undefined) {
      await waitForTabComplete(targetTabId);
    }
  } else {
    const created = await chromeExt.tabs.create({ url: targetUrl, active: true });
    targetTabId = created?.id;
    if (targetTabId === undefined) {
      return { ok: false, message: "Failed to open Travel Agency System tab." };
    }
    await waitForTabComplete(targetTabId);
  }

  const results = await chromeExt.scripting.executeScript({
    target: { tabId: targetTabId },
    func: injectTemporaryHandoffPayload,
    args: [payloadJson, HANDOFF_STORAGE_KEY, HANDOFF_EVENT_NAME],
  });

  if (!results?.[0]?.result) {
    return {
      ok: false,
      targetUrl,
      reusedTab,
      message: "Tab opened, but direct handoff was blocked. Please click 'Paste Records'.",
    };
  }

  return {
    ok: true,
    targetUrl,
    reusedTab,
    message: "Opened Travel Agency Follow-up import preview.",
  };
}

chromeExt?.runtime?.onMessage?.addListener(
  (message: unknown, sender: any, sendResponse: (res: unknown) => void) => {
    // Accept only messages from our own extension contexts (e.g. popup)
    if (sender?.id && sender.id !== chromeExt.runtime.id) {
      return false;
    }

    if (
      message &&
      typeof message === "object" &&
      (message as Record<string, unknown>).type === "OPEN_AND_DELIVER_LMIS_IMPORT"
    ) {
      const msg = message as { agencyOrigin?: string; payloadJson?: string };
      deliverPackageToApprovedTab({
        agencyOrigin: String(msg.agencyOrigin || ""),
        payloadJson: String(msg.payloadJson || ""),
      })
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            message: err?.message || "Failed to transfer extracted LMIS package.",
          })
        );
      return true;
    }

    return false;
  }
);
