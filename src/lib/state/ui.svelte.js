// Transient interface state: toasts, live-region announcements, the sample drawer, the export dialog
// and the file drop target.

const MAX_TOASTS = 4;

class UiState {
  toasts = $state([]);
  announcement = $state(""); // polite live region of the page
  dialogMessage = $state(""); // the same for the open dialog, which makes the page around it inert
  drawerOpen = $state(false); // the sample list on narrow screens
  exportOpen = $state(false);
  dropTarget = $state(null); // null | "dropzone" | "veil" while files are dragged over the page
}

export const ui = new UiState();

// Clears the region first, so a repeated message is read out again.
export function announce(message) {
  const say = (text) => {
    ui.announcement = text;
    if (ui.exportOpen) ui.dialogMessage = text;
  };
  say("");
  setTimeout(say, 50, message);
}

let nextToastId = 1;

export function toast(message, kind = "info") {
  const id = nextToastId++;
  ui.toasts.push({ id, message, kind, leaving: false });
  if (ui.toasts.length > MAX_TOASTS) ui.toasts.shift();
  if (ui.exportOpen) ui.dialogMessage = message;
  setTimeout(() => {
    const entry = ui.toasts.find((item) => item.id === id);
    if (!entry) return;
    entry.leaving = true;
    setTimeout(() => { ui.toasts = ui.toasts.filter((item) => item.id !== id); }, 230);
  }, 4200);
}
