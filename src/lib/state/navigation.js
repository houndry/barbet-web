// Navigation and focus. Views are addressed by the URL hash on a single route, so history entries are
// shallow-routing entries that also remember the view they were opened from.

import { flushSync } from "svelte";
import { pushState, replaceState } from "$app/navigation";
import { page } from "$app/state";
import { app, HASH } from "./app.svelte.js";
import { list } from "./sample-list.svelte.js";
import { ui } from "./ui.svelte.js";

export const narrow = matchMedia("(max-width: 1099px)"); // matches the drawer breakpoint in app.css

const $ = (id) => document.getElementById(id);

export const focusById = (id) => $(id)?.focus();
export const focusMain = () => $("main")?.focus({ preventScroll: true });
// Overview has no #view-title heading; fall back to <main> so focus never throws from a view swap.
export const focusTitle = () => ($("view-title") || $("main"))?.focus({ preventScroll: true });

export function focusList() {
  const target = $("sample-list");
  (target.hidden || (narrow.matches && !ui.drawerOpen) ? $("main") : target).focus({ preventScroll: true });
}

export function setDrawer(open) {
  if (open === ui.drawerOpen) return;
  const heldFocus = $("side").contains(document.activeElement);
  ui.drawerOpen = open;
  flushSync();
  // Focus stays between the drawer and the button that closes it.
  if (open) ($("sample-list").hidden ? $("side-empty").querySelector("button") : $("sample-list")).focus();
  else if (heldFocus) $("side-toggle").focus();
}

function setHash(hash, { replace = false } = {}) {
  if (hash === location.hash) return;
  const url = hash || location.pathname + location.search;
  if (replace) replaceState(url, {});
  else pushState(url, { at: hash, from: location.hash });
  app.hash = hash;
}

// Shows the view for the current hash from its top, with focus on its heading.
export function showView() {
  app.hash = location.hash;
  ui.exportOpen = false;
  setDrawer(false);
  flushSync();
  $("main").scrollTop = 0;
  focusTitle();
}

export function go(hash, options) {
  setHash(hash, options);
  showView();
}

export function selectSample(id) {
  app.selectedId = id;
  setHash("");
  flushSync();
  $("main").scrollTop = 0;
  $(`opt-${id}`)?.scrollIntoView({ block: "nearest" });
}

export function openOverview() {
  setDrawer(false);
  selectSample(null);
}

export function openModel(id) {
  app.modelPageId = id;
  if (app.view !== "model") go(HASH.model);
}

// Settings / Model -> the view before it; Files (with samples) -> the view before it; sample -> overview.
export function goBack() {
  if (app.view === "settings" || app.view === "model" || (app.view === "files" && app.samples.length)) {
    // `at` guards against state left over from another entry after the hash was edited by hand.
    const { at, from } = page.state;
    if (at === location.hash && typeof from === "string") history.back(); // shown by hashchange
    else go("", { replace: true });
  } else if (app.view === "workbench" && app.selectedId !== null) {
    const inList = $("side").contains(document.activeElement);
    selectSample(null);
    if (!inList) focusTitle();
  }
}

export function toggleSettings() {
  if (app.view === "settings") goBack();
  else go(HASH.settings);
}

export function moveSelection(step) {
  const { visible } = list;
  if (!visible.length) return;
  const at = visible.findIndex((sample) => sample.id === app.selectedId);
  const from = at < 0 && step > 0 ? -1 : at < 0 ? visible.length : at;
  const next = visible[Math.min(visible.length - 1, Math.max(0, from + step))];
  if (next.id !== app.selectedId || app.view === "settings" || app.view === "files") selectSample(next.id);
}
