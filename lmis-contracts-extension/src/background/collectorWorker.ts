/**
 * Ethio-LMIS Contracts Collector — Service Worker
 * Keeps extension badge clean; does not run background scraping or candidate autofill.
 */

const chromeExt = (globalThis as any).chrome;

chromeExt?.runtime?.onInstalled?.addListener(() => {
  try {
    chromeExt?.action?.setBadgeText?.({ text: "" });
  } catch {
    // Ignore badge init errors in headless contexts
  }
});
