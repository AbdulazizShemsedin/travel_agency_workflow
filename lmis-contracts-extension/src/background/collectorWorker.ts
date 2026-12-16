/**
 * Ethio-LMIS Contracts Collector — Service Worker
 *
 * Keeps extension badge clean; does not run background scraping, autofill,
 * or tab/storage record transport (all imports submit directly from the
 * popup via HTTPS POST to the Travel Agency backend).
 */

const chromeExt = (globalThis as any).chrome;

chromeExt?.runtime?.onInstalled?.addListener(() => {
  try {
    chromeExt?.action?.setBadgeText?.({ text: "" });
  } catch {
    // Ignore badge init errors in headless contexts
  }
});
