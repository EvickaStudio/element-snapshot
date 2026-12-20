const previewUrl = browser.runtime.getURL("preview/preview.html");
const pendingSnapshots = new Map();
browser.storage.local.remove("elementSnapshot").catch(() => {});

browser.tabs.onRemoved.addListener((tabId) => pendingSnapshots.delete(tabId));

browser.runtime.onMessage.addListener(async (message, sender) => {
  if (message?.type === "element-snapshot-ready") {
    const { windowId, incognito } = sender.tab;
    const preview = await browser.tabs.create({ windowId, url: previewUrl });
    if (preview.incognito !== incognito) throw new Error(browser.i18n.getMessage("errorPreviewPrivacyMismatch"));
    pendingSnapshots.set(preview.id, message.snapshot);
    return preview;
  }
  if (message?.type === "element-snapshot-take") {
    if (sender.url !== previewUrl || !sender.tab) return null;
    const snapshot = pendingSnapshots.get(sender.tab.id) ?? null;
    pendingSnapshots.delete(sender.tab.id);
    return snapshot;
  }
});
