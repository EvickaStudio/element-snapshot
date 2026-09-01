const selectButton = document.querySelector("#select");
const pageButton = document.querySelector("#page");
const captureButtons = [selectButton, pageButton];
const status = document.querySelector("#status");
const optionInputs = [...document.querySelectorAll("fieldset input")];

const defaultOptions = {
  removeHidden: true,
  capturePseudo: true,
  stripPageMetadata: false,
  captureAnimations: false
};

const restoreOptions = async () => {
  const { elementSnapshotOptions = defaultOptions } = await browser.storage.local.get("elementSnapshotOptions");
  optionInputs.forEach((input) => {
    input.checked = elementSnapshotOptions[input.id] ?? defaultOptions[input.id];
  });
};

const saveOptions = async (captureMode = null) => {
  const options = Object.fromEntries(optionInputs.map((input) => [input.id, input.checked]));
  const values = { elementSnapshotOptions: options };
  if (typeof captureMode === "string") values.elementSnapshotCaptureMode = captureMode;
  await browser.storage.local.set(values);
};

optionInputs.forEach((input) => input.addEventListener("change", () => saveOptions()));

const startCapture = async (captureMode) => {
  captureButtons.forEach((button) => { button.disabled = true; });
  status.textContent = captureMode === "page" ? "Capturing whole page…" : "Starting selector…";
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
