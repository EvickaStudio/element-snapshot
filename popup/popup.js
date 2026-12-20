const { t, applyI18n } = window.ElementSnapshotI18n;
applyI18n(document);

const selectButton = document.querySelector("#select");
const pageButton = document.querySelector("#page");
const captureButtons = [selectButton, pageButton];
const status = document.querySelector("#status");
const includePasswords = document.querySelector("#includePasswords");
const delayInputs = [...document.querySelectorAll('input[name="delay"]')];

const defaultOptions = {
  removeHidden: true,
  capturePseudo: true,
  stripPageMetadata: false,
  captureAnimations: false,
  omitAssetData: false,
  captureDelay: 0
};
const optionInputs = [...document.querySelectorAll("fieldset input")].filter((input) => input !== includePasswords);

const updateSelectButtonLabel = (delay) => {
  const labelSpan = selectButton.querySelector("span");
  const kbd = selectButton.querySelector("kbd");
  if (delay > 0) {
    if (labelSpan) labelSpan.textContent = t("popupSelectAfterDelay", [delay], "Select after $1s");
    if (kbd) kbd.textContent = t("popupDelayBadge", [delay], "⏱ $1s");
  } else {
    if (labelSpan) labelSpan.textContent = t("popupSelectElement", undefined, "Select an element");
    if (kbd) kbd.textContent = t("popupKeyEsc", undefined, "Esc");
  }
};

const restoreOptions = async () => {
  const { elementSnapshotOptions = defaultOptions } = await browser.storage.local.get("elementSnapshotOptions");
  optionInputs.forEach((input) => {
    input.checked = elementSnapshotOptions[input.id] ?? defaultOptions[input.id];
  });
  const delay = Number(elementSnapshotOptions.captureDelay ?? defaultOptions.captureDelay) || 0;
  const matchingRadio = delayInputs.find((input) => Number(input.value) === delay) || delayInputs[0];
  if (matchingRadio) matchingRadio.checked = true;
  updateSelectButtonLabel(delay);
};

const saveOptions = async () => {
  const options = Object.fromEntries(optionInputs.map((input) => [input.id, input.checked]));
  const activeDelayInput = delayInputs.find((input) => input.checked);
  options.captureDelay = Number(activeDelayInput?.value || 0);
  await browser.storage.local.set({ elementSnapshotOptions: options });
  return options;
};

optionInputs.forEach((input) => input.addEventListener("change", () => saveOptions()));
delayInputs.forEach((input) => input.addEventListener("change", () => {
  updateSelectButtonLabel(Number(input.value) || 0);
  saveOptions();
}));

const startCapture = async (captureMode) => {
  captureButtons.forEach((button) => { button.disabled = true; });
  const activeDelay = Number(delayInputs.find((input) => input.checked)?.value || 0);
  if (captureMode === "page") {
    status.textContent = t("popupStatusCapturingPage", undefined, "Capturing whole page…");
  } else if (activeDelay > 0) {
    status.textContent = t("popupStatusStartingCountdown", [activeDelay], "Starting $1s countdown…");
  } else {
    status.textContent = t("popupStatusStartingSelector", undefined, "Starting selector…");
  }
  try {
    const options = await saveOptions();
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    await browser.tabs.executeScript(tab.id, { file: "/shared/i18n.js" });
    await browser.tabs.executeScript(tab.id, { file: "/content/capture.js" });
    await browser.tabs.executeScript(tab.id, { file: "/content/select.js" });
    await browser.tabs.sendMessage(tab.id, {
      type: "element-snapshot-start", captureMode, options: { ...options, includePasswords: includePasswords.checked }
    }, { frameId: 0 });
    window.close();
  } catch (error) {
    status.textContent = error.message || t("popupErrorCannotInspect", undefined, "This page cannot be inspected.");
    captureButtons.forEach((button) => { button.disabled = false; });
  }
};

selectButton.addEventListener("click", () => startCapture("element"));
pageButton.addEventListener("click", () => startCapture("page"));

restoreOptions().catch((error) => { status.textContent = error.message; });
