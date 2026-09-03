const selectButton = document.querySelector("#select");
const pageButton = document.querySelector("#page");
const captureButtons = [selectButton, pageButton];
const status = document.querySelector("#status");
const optionInputs = [...document.querySelectorAll("fieldset input")];
const delayInputs = [...document.querySelectorAll('input[name="delay"]')];

const defaultOptions = {
  removeHidden: true,
  capturePseudo: true,
  stripPageMetadata: false,
  captureAnimations: false,
  captureDelay: 0
};

const updateSelectButtonLabel = (delay) => {
  const labelSpan = selectButton.querySelector("span");
  const kbd = selectButton.querySelector("kbd");
  if (delay > 0) {
    if (labelSpan) labelSpan.textContent = `Select after ${delay}s`;
    if (kbd) kbd.textContent = `⏱ ${delay}s`;
  } else {
    if (labelSpan) labelSpan.textContent = "Select an element";
    if (kbd) kbd.textContent = "Esc";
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

const saveOptions = async (captureMode = null) => {
  const options = Object.fromEntries(optionInputs.map((input) => [input.id, input.checked]));
  const activeDelayInput = delayInputs.find((input) => input.checked);
  options.captureDelay = Number(activeDelayInput?.value || 0);
  const values = { elementSnapshotOptions: options };
  if (typeof captureMode === "string") values.elementSnapshotCaptureMode = captureMode;
  await browser.storage.local.set(values);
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
    status.textContent = "Capturing whole page…";
  } else if (activeDelay > 0) {
    status.textContent = `Starting ${activeDelay}s countdown…`;
  } else {
    status.textContent = "Starting selector…";
  }
  try {
    await saveOptions(captureMode);
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    await browser.tabs.executeScript(tab.id, { file: "/content/capture.js" });
    await browser.tabs.executeScript(tab.id, { file: "/content/select.js" });
    window.close();
  } catch (error) {
    await browser.storage.local.remove("elementSnapshotCaptureMode");
    status.textContent = error.message || "This page cannot be inspected.";
    captureButtons.forEach((button) => { button.disabled = false; });
  }
};

selectButton.addEventListener("click", () => startCapture("element"));
pageButton.addEventListener("click", () => startCapture("page"));

restoreOptions().catch(() => {});
