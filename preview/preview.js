const { t, applyI18n, formatNumber } = window.ElementSnapshotI18n;
applyI18n(document);

let snapshot;
let toastTimer;
const previewBackgroundKey = "elementSnapshotPreviewBackground";

const $ = (selector) => document.querySelector(selector);

function applyPreviewBackground(color) {
  const normalized = color === "#000000" ? "#000000" : "#ffffff";
  const frame = $("#preview");
  frame.style.backgroundColor = normalized;
  if (snapshot?.capturesWholePage) return;
  const previewDocument = frame.contentDocument;
  if (!previewDocument) return;
  previewDocument.documentElement?.style.setProperty("background-color", normalized, "important");
  previewDocument.body?.style.setProperty("background-color", normalized, "important");
}

function setPreviewBackground(color) {
  const isBlack = color === "#000000";
  const toggle = $("#previewBackground");
  toggle.dataset.background = isBlack ? "black" : "white";
  toggle.setAttribute("aria-pressed", String(isBlack));
  toggle.setAttribute(
    "aria-label",
    isBlack
      ? t("previewSwitchBgToWhite", undefined, "Switch preview background to white")
      : t("previewSwitchBgToBlack", undefined, "Switch preview background to black")
  );
  applyPreviewBackground(isBlack ? "#000000" : "#ffffff");
}

function currentPreviewBackground() {
  return $("#previewBackground").dataset.background === "black" ? "#000000" : "#ffffff";
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${formatNumber(bytes)} B`;
  if (bytes < 1048576) return `${formatNumber(bytes / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`;
  return `${formatNumber(bytes / 1048576, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

function filename(extension) {
  const base = (snapshot.title || "element-snapshot").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "element-snapshot";
  return `${base}-${new Date(snapshot.createdAt || Date.now()).toISOString().slice(0, 10)}.${extension}`;
}

function notify(message, tone = "normal", duration = 3500) {
  const toast = $("#toast");
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.dataset.tone = tone;
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), duration);
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function initialize() {
  const stored = await browser.storage.local.get(previewBackgroundKey);
  snapshot = await browser.runtime.sendMessage({ type: "element-snapshot-take" });
  const previewBackground = stored[previewBackgroundKey] === "#000000" ? "#000000" : "#ffffff";
  setPreviewBackground(previewBackground);
  if (!snapshot) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = t("previewEmptyState", undefined, "No snapshot found. Select an element from the extension menu first.");
    $("main").replaceChildren(empty);
    document.querySelectorAll("header button").forEach((button) => { button.disabled = true; });
    return;
  }
  const frame = $("#preview");
  frame.setAttribute("sandbox", "allow-same-origin");
  if (Number.isFinite(snapshot.width) && snapshot.width > 0) frame.style.minWidth = `${Math.ceil(snapshot.width)}px`;
  frame.srcdoc = snapshot.html;
  $("#code").value = snapshot.html;
  $("#meta").textContent = `${snapshot.selector} · ${snapshot.sourceUrl}`;
  $("#nodes").textContent = formatNumber(snapshot.nodeCount || 0);
  $("#size").textContent = formatBytes(snapshot.byteCount || new TextEncoder().encode(snapshot.html).length);
  $("#dimensions").textContent = `${formatNumber(Math.round(snapshot.width))} × ${formatNumber(Math.round(snapshot.height))}`;
  $("#tokens").textContent = formatNumber(window.ElementSnapshotTokens.countQuadTokens(snapshot.html));
}

$("#copy").addEventListener("click", async () => {
  if (!snapshot) return;
  await navigator.clipboard.writeText(snapshot.html);
  notify(t("previewToastCopied", undefined, "HTML copied to clipboard"));
});

$("#download").addEventListener("click", () => {
  if (!snapshot) return;
  downloadBlob(new Blob([snapshot.html], { type: "text/html;charset=utf-8" }), filename("html"));
  notify(t("previewToastHtmlSaved", undefined, "Standalone HTML saved"));
});

$("#refresh").addEventListener("click", () => {
  if (!snapshot) return;
  $("#preview").srcdoc = snapshot.html;
  notify(t("previewToastRefreshed", undefined, "Preview refreshed"));
});

$("#previewBackground").addEventListener("click", async () => {
  const nextColor = currentPreviewBackground() === "#000000" ? "#ffffff" : "#000000";
  setPreviewBackground(nextColor);
  await browser.storage.local.set({ [previewBackgroundKey]: nextColor });
});

$("#preview").addEventListener("load", () => {
  applyPreviewBackground(currentPreviewBackground());
});

$("#bundle").addEventListener("click", async (event) => {
  if (!snapshot) return;
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = t("previewBundlePreparing", undefined, "Preparing…");
  try {
    const result = await window.ElementSnapshotExport.bundleSnapshot(snapshot.html, {
      extractEmbedded: $("#extractEmbedded").checked,
      extractSvg: $("#extractSvg").checked
    }, ({ phase, assetCount }) => {
      if (phase === "assets") button.textContent = t("previewBundlePacking", [formatNumber(assetCount)], "Packing $1…");
    });
    downloadBlob(result.blob, filename("zip"));
    const assetCountLabel = result.assetCount === 1
      ? t("previewAssetCountSingle", [formatNumber(result.assetCount)], "$1 asset")
      : t("previewAssetCountPlural", [formatNumber(result.assetCount)], "$1 assets");
    const summary = `${assetCountLabel} · ${formatBytes(result.totalAssetBytes)}`;
    const warningCount = result.warnings.length;
    const message = warningCount
      ? (warningCount === 1
        ? t("previewToastZipSavedWithWarningSingle", [summary, formatNumber(warningCount)], "ZIP saved ($1); $2 unsafe or remote reference removed")
        : t("previewToastZipSavedWithWarningPlural", [summary, formatNumber(warningCount)], "ZIP saved ($1); $2 unsafe or remote references removed"))
      : t("previewToastZipSaved", [summary], "ZIP saved · $1");
    notify(message, warningCount ? "warning" : "normal", 6000);
  } catch (error) {
    console.error("Bundle export failed", error);
    notify(t("previewToastExportFailed", [error.message], "Export failed: $1"), "error", 7000);
  } finally {
    button.disabled = false;
    button.textContent = t("previewActionExportZip", undefined, "Export ZIP");
  }
});

initialize().catch((error) => notify(t("previewToastLoadFailed", [error.message], "Could not load snapshot: $1"), "error"));
