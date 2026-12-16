// src/background/collectorWorker.ts
var chromeExt = globalThis.chrome;
chromeExt?.runtime?.onInstalled?.addListener(() => {
  try {
    chromeExt?.action?.setBadgeText?.({ text: "" });
  } catch {
  }
});
//# sourceMappingURL=collectorWorker.js.map
