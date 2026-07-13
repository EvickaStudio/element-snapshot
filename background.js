let pendingSnapshot = null;
browser.storage.local.remove("elementSnapshot").catch(() => {});

browser.runtime.onMessage.addListener(async (message) => {
  if (message?.type === "element-snapshot-ready") {
    pendingSnapshot = message.snapshot;
    try {
      return await browser.tabs.create({ url: browser.runtime.getURL("preview/preview.html") });
    } catch (error) {
      pendingSnapshot = null;
      throw error;
    }
  }
  if (message?.type === "element-snapshot-take") {
    const snapshot = pendingSnapshot;
    pendingSnapshot = null;
    return snapshot;
  }
});
