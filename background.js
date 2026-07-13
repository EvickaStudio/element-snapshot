browser.runtime.onMessage.addListener((message) => {
  if (message?.type === "element-snapshot-ready") {
    return browser.tabs.create({ url: browser.runtime.getURL("preview/preview.html") });
  }
});
