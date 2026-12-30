// Application state. Components read it; the action modules next to it (navigation, intake, settings,
// queue, taxonomy, browser-cache) change it.

import { SvelteSet } from "svelte/reactivity";
import { classifyConfidence, confidenceDraftFrom, loadConfidence, validateConfidenceDraft } from "../confidence.js";
import { formatInt } from "../format.js";
import { draftErrors, draftFrom, loadCacheLimit, loadDefaults } from "../run-settings.js";
import { rankCountsFromTree } from "../taxonomy.js";

export const HASH = { files: "#/new", settings: "#/settings", model: "#/model" };

const savedDefaults = loadDefaults();
const savedConfidence = loadConfidence();

class AppState {
  // The URL hash decides the view: files | settings | model | workbench. Without samples the
  // workbench has nothing to show, so its address shows the Files view.
  hash = $state(location.hash);
  view = $derived.by(() => {
    if (this.hash === HASH.settings) return "settings";
    if (this.hash === HASH.model) return "model";
    // Old #/new/configure links land on the Files view (settings moved to the footer / Settings).
    return this.hash === HASH.files || this.hash === "#/new/configure" || !this.samples.length ? "files" : "workbench";
  });

  samples = $state([]);
  processing = $state(false);
  unexported = false; // a result has arrived since the last export
  now = $state(performance.now()); // ticks while samples run, see queue.js
  selectedId = $state(null); // null shows the overview
  selected = $derived(this.samples.find((sample) => sample.id === this.selectedId) ?? null);

  // sample list
  filter = $state({ confidence: "all", taxon: "", query: "" });
  group = $state("species");
  collapsedGroups = new SvelteSet();
  tableSort = $state({ key: "sample", dir: "asc" });

  // Files view; kept when the view is left
  staged = $state([]); // accepted files waiting to run
  rejected = $state([]); // files refused or skipped by the latest add, with the reason
  checking = $state(0); // files still being validated

  // run settings: the draft as typed, and the saved defaults it updates while valid
  draft = $state(draftFrom(savedDefaults));
  draftErrors = $derived(draftErrors(this.draft));
  draftValid = $derived(!Object.keys(this.draftErrors).length);
  canRun = $derived(this.staged.length > 0 && !this.checking && this.draftValid);
  defaults = $state(savedDefaults);
  cacheLimit = $state(loadCacheLimit());

  // confidence cutoffs in force, and the form as typed
  confidence = $state(savedConfidence);
  confidenceDraft = $state(confidenceDraftFrom(savedConfidence));
  confidenceCheck = $derived(validateConfidenceDraft(this.confidenceDraft));

  // taxonomy tree
  tree = $state.raw(null);
  treeStatus = $state("loading"); // loading | ready | error
  treeError = $state("");
  treeRanks = $derived(this.tree && rankCountsFromTree(this.tree));

  modelPageId = $state(null); // which model card the Model page shows
  speciesQuery = $state("");
  flowK = $state(8);
}

export const app = new AppState();

export const confidenceOf = (sample) => classifyConfidence(sample, app.confidence);
export const confidenceStateOf = (sample) => (sample.active ? sample.status : confidenceOf(sample));

export function treeStatusText() {
  if (app.treeStatus === "ready") return `Taxonomy tree ready · ${formatInt(app.tree.nodes.length)} nodes`;
  return app.treeStatus === "error" ? `Taxonomy tree failed to load: ${app.treeError}` : "Loading taxonomy tree…";
}

export function taxaSummaryText() {
  const ranks = app.treeRanks;
  if (!ranks) return app.treeStatus === "error" ? "Taxonomy tree unavailable" : "Loading taxonomy…";
  return `${formatInt(ranks[6])} species · ${formatInt(ranks[5])} genera · ${formatInt(ranks[4])} families · ${formatInt(ranks[3])} orders · ${formatInt(ranks[2])} classes · ${formatInt(ranks[1])} phyla`;
}

export function speciesCanPredictText() {
  if (app.treeStatus === "error") return "Unavailable";
  return app.treeRanks ? `${formatInt(app.treeRanks[6])} species` : "Loading taxonomy…";
}
