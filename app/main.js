// BarbetWeb workbench — intake (Files with footer run settings), sample queue, filterable sample list,
// results pane, Export dialog and Settings (full run settings + about). Engine and taxonomy-flow
// modules are kept separate; this module owns only the UI shell.

import { MODELS, IS_MOBILE, SAMPLE_SEED, setCpuBudget, resourceBudget, runSample, isNucleotideFasta, loadTree, clearRuntimeCache } from "./engine.js?v=__BUILD_VERSION__";
import { setFlowTree, renderSampleFlow } from "./flow.js?v=__BUILD_VERSION__";

const RANK_NAMES = ["Domain", "Phylum", "Class", "Order", "Family", "Genus", "Species"];
// `downloadTitle` / the "Downloading…" label apply while the stage's own asset is streaming in
// (classifier weights for Classifying, ESM2 weights for Embedding markers, pressed DBs for Finding
// markers); the label returns to the stage name as soon as that stage's work starts.
const DOWNLOAD_LABEL = "Downloading…";
const STAGES = [
  { key: "prodigal", label: "Predicting genes", title: "Predicting genes", hint: "calling genes" },
  { key: "hmm", label: "Finding markers", title: "Finding marker genes", hint: "scanning genes", downloadTitle: "Downloading marker databases" },
  { key: "esm", label: "Embedding markers", title: "Embedding markers", hint: "embedding markers", downloadTitle: "Downloading the embedding model" },
  { key: "resample", label: "Drawing stacks", title: "Drawing marker stacks" },
  { key: "classify", label: "Classifying", title: "Classifying stacks", downloadTitle: "Downloading the model" },
];

// CPU thread budget default = reported hardware concurrency; memory budget is derived in the engine
// (~half of reported RAM, floor 4 GB desktop, 2 GB phones).
function autoCpuBudget() {
  return Math.max(1, Math.min(32, Math.trunc((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4)));
}
const DEFAULT_CONFIG = { markers: 64, repeats: 2, cpuBudget: autoCpuBudget(), model: "rank1024_int8" };
const CONFIG_RANGE = { markers: { min: 32, max: 120 }, repeats: { min: 1, max: 10 }, cpuBudget: { min: 1, max: 32 } };
const PRESETS = {
  markers: [[32, "Fast"], [64, "Standard"], [96, "Deep"], [120, "Full"]],
  repeats: [[1, "Single"], [2, "Standard"], [4, "Vote"], [8, "Tight"]],
  cpuBudget: [[2, "Low"], [4, "Half"], [8, "High"], [16, "Max"]],
};
const MODEL_COPY = {
  rank1024_int8: { name: "Distilled", size: "73 MB", species: "94.9%", genus: "98.6%", trait: "Fast" },
  nbits4_asym: { name: "Full 4-bit", size: "233 MB", species: "95.7%", genus: "98.5%", trait: "More accurate" },
  full_dynint8: { name: "Full int8", size: "436 MB", species: "97.7%", genus: "99.5%", trait: "Most accurate" },
  full_nbits8_asym: { name: "Full 8-bit", size: "469 MB", species: "96.9%", genus: "98.8%", trait: "Higher accuracy" },
};
const ACCURACY_NOTE = "Accuracy on 1,000 validation genomes";

function modelOptionText(id) {
  const copy = MODEL_COPY[id];
  if (!copy) return id;
  return `${copy.name} (${copy.trait.toLowerCase()}, ${copy.size})`;
}

function modelMetaText(id, isDefault) {
  return MODEL_COPY[id] && isDefault ? "Default" : "";
}
const TAXONOMY = "r232-nosingletons"; // machine id (export)
const TAXONOMY_NAME = "GTDB r232 (no singletons)"; // display label
const GTDB_TREE_URL = "https://gtdb.ecogenomic.org/tree?r=";

const PROTEIN_ERROR = "Contains protein sequence. Add the genome assembly instead.";
const SETTINGS_KEY = "barbet.settings.v1";
const CACHE_PREFS_KEY = "barbet.cache.v1";
const CACHE_LIMIT_OPTIONS = [0, 4, 8, 16, 32, 64, 100, 200, 500];
const DEFAULT_CACHE_PREFS = { pipelineLimit: 100 };
const HASH = { files: "#/new", settings: "#/settings", model: "#/model" };
const RUN_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const STACK_SIZE = 32;
const CONFIDENCE_STORAGE_KEY = "barbet.confidence.v1";
const LEGACY_QC_STORAGE_KEY = "barbet.qc.v1";
const DEFAULT_CONFIDENCE = { highP: 0.70, highMarkers: 32, lowP: 0.50, lowMarkers: 16, agreeMin: 0.75 };
const SNIFF_BYTES = 256 * 1024; // enough sequence to tell a genome from a protein file
const MAX_TOASTS = 4;

const CONFIDENCE_LABEL = { high: "High", medium: "Medium", low: "Low", running: "Running", queued: "Queued" };
const CONFIDENCE_LONG_LABEL = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };
const ATTENTION_ORDER = { running: 0, low: 1, medium: 2, queued: 3, high: 4 };

const savedDefaults = loadDefaults();
const savedConfidence = loadConfidence();
const savedCachePrefs = loadCachePrefs();

const state = {
  samples: [],
  nextSampleId: 1,
  processing: false,
  selectedId: null, // null shows the overview
  filter: { confidence: "all", taxon: "", query: "" },
  group: "species",
  collapsedGroups: new Set(),
  tableSort: { key: "sample", dir: "asc" },
  intake: {
    open: false, // open follows the URL hash, see syncRoute
    files: [], // accepted files waiting to run; kept when the intake is left
    rejected: [], // files refused or skipped by the latest add, with the reason
    checking: 0, // files still being validated
    draft: draftFrom(savedDefaults), // settings as typed, so a value can be out of range
  },
  nextFileId: 1,
  defaults: savedDefaults,
  cachePrefs: savedCachePrefs,
  confidence: { ...savedConfidence }, // confidence cutoffs: High / Medium / Low
  confidenceDraft: confidenceDraftFrom(savedConfidence),
  confidenceError: "",
  confidenceErrors: {},
  unexported: false, // a result has arrived since the last export
  treeStatus: "loading", // loading | ready | error
  treeError: "",
  treeNodes: 0,
  treeRanks: null, // node count per rank, from tree.json.gz
  tree: null, // loaded taxonomy tree (for the model species explorer)
  speciesIndex: null, // lazily built sorted list of predictable species
  speciesQuery: "",
  modelPageId: null, // which model card the Model page shows (set by open-model links)
  flowK: 8,
};

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ helpers

function escHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

function clampSetting(key, value) {
  const n = String(value ?? "").trim() === "" ? NaN : Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_CONFIG[key];
  const { min, max } = CONFIG_RANGE[key];
  return Math.min(max, Math.max(min, n));
}

function normalizeModel(name) {
  // Phones cannot run the full models: their ORT heap grows to ~2.3 GB and iOS Safari
  // reloads the tab before classification finishes. Always fall back to the Distilled model there.
  if (IS_MOBILE && name !== "rank1024_int8") return "rank1024_int8";
  return Object.hasOwn(MODELS, name) ? name : DEFAULT_CONFIG.model;
}

// Legacy saved settings used `parallel` (1–4 sample slots); they normalize to the CPU budget default.
function normalizeConfig(config) {
  return {
    markers: clampSetting("markers", config?.markers),
    repeats: clampSetting("repeats", config?.repeats),
    cpuBudget: clampSetting("cpuBudget", config?.cpuBudget),
    model: normalizeModel(config?.model),
  };
}

function loadDefaults() {
  try {
    return normalizeConfig(JSON.parse(localStorage.getItem(SETTINGS_KEY)));
  } catch {
    return normalizeConfig({ ...DEFAULT_CONFIG }); // storage blocked or invalid JSON; phones normalize to Distilled
  }
}

function normalizeCachePrefs(raw) {
  const n = Number(raw?.pipelineLimit);
  return { pipelineLimit: CACHE_LIMIT_OPTIONS.includes(n) ? n : DEFAULT_CACHE_PREFS.pipelineLimit };
}

function loadCachePrefs() {
  try {
    return normalizeCachePrefs(JSON.parse(localStorage.getItem(CACHE_PREFS_KEY)));
  } catch {
    return { ...DEFAULT_CACHE_PREFS };
  }
}

function saveCachePrefs() {
  try {
    localStorage.setItem(CACHE_PREFS_KEY, JSON.stringify({ pipelineLimit: state.cachePrefs.pipelineLimit }));
  } catch { /* storage blocked */ }
}

function confidenceDraftFrom(conf) {
  return {
    highP: String(conf.highP), highMarkers: String(conf.highMarkers),
    lowP: String(conf.lowP), lowMarkers: String(conf.lowMarkers),
    agreeMin: String(conf.agreeMin),
  };
}
function validateConfidenceDraft(draft) {
  const errors = {};
  const num = (v) => (String(v ?? "").trim() === "" ? NaN : Number(v));
  const highP = num(draft.highP), lowP = num(draft.lowP);
  const highMarkers = num(draft.highMarkers), lowMarkers = num(draft.lowMarkers);
  const agreeMin = num(draft.agreeMin);
  if (!Number.isFinite(highP) || highP < 0 || highP > 1) errors.highP = "High-confidence p cutoff must be between 0 and 1.";
  if (!Number.isFinite(lowP) || lowP < 0 || lowP > 1) errors.lowP = "Low-confidence p cutoff must be between 0 and 1.";
  if (!Number.isInteger(highMarkers) || highMarkers < 1 || highMarkers > 120) errors.highMarkers = "High-confidence markers cutoff must be a whole number from 1 to 120.";
  if (!Number.isInteger(lowMarkers) || lowMarkers < 0 || lowMarkers > 120) errors.lowMarkers = "Low-confidence markers cutoff must be a whole number from 0 to 120.";
  if (!Number.isFinite(agreeMin) || agreeMin < 0 || agreeMin > 1) errors.agreeMin = "Agreement cutoff must be between 0 and 1.";
  if (!errors.highP && !errors.lowP && lowP >= highP) errors.lowP = "Low-confidence p cutoff must be below the high-confidence p cutoff.";
  if (!errors.highMarkers && !errors.lowMarkers && lowMarkers >= highMarkers) errors.lowMarkers = "Low-confidence markers cutoff must be below the high-confidence markers cutoff.";
  const message = errors.highP || errors.lowP || errors.highMarkers || errors.lowMarkers || errors.agreeMin || "";
  return { ok: !message, errors, message, confidence: { highP, highMarkers, lowP, lowMarkers, agreeMin } };
}
function loadConfidence() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIDENCE_STORAGE_KEY));
    if (raw && typeof raw === "object") {
      const parsed = validateConfidenceDraft(confidenceDraftFrom({ ...DEFAULT_CONFIDENCE, ...raw }));
      if (parsed.ok) return parsed.confidence;
    }
  } catch { /* storage blocked or invalid JSON */ }
  // Migrate the pre-confidence cutoff storage (barbet.qc.v1, warnP/failP keys).
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_QC_STORAGE_KEY));
    if (legacy && typeof legacy === "object") {
      const converted = {
        highP: legacy.highP ?? legacy.warnP,
        highMarkers: legacy.highMarkers ?? legacy.warnMarkers,
        lowP: legacy.lowP ?? legacy.failP,
        lowMarkers: legacy.lowMarkers ?? legacy.failMarkers,
        agreeMin: legacy.agreeMin,
      };
      const parsed = validateConfidenceDraft(confidenceDraftFrom({ ...DEFAULT_CONFIDENCE, ...converted }));
      if (parsed.ok) {
        try {
          localStorage.setItem(CONFIDENCE_STORAGE_KEY, JSON.stringify(parsed.confidence));
          localStorage.removeItem(LEGACY_QC_STORAGE_KEY);
        } catch { /* storage blocked */ }
        return parsed.confidence;
      }
    }
  } catch { /* ignore legacy */ }
  return { ...DEFAULT_CONFIDENCE };
}
function saveConfidence(conf) {
  try { localStorage.setItem(CONFIDENCE_STORAGE_KEY, JSON.stringify(conf)); } catch { /* storage blocked */ }
}

// The intake keeps numbers as strings, exactly as typed.
function draftFrom(config) {
  return {
    markers: String(config.markers),
    repeats: String(config.repeats),
    cpuBudget: String(config.cpuBudget),
    model: normalizeModel(config.model),
  };
}

const formatInt = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "—");
const plural = (n, word, many = `${word}s`) => `${formatInt(n)} ${n === 1 ? word : many}`;

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatBpShort(bp) {
  if (!Number.isFinite(bp)) return "";
  if (bp >= 1e6) return `${(bp / 1e6).toFixed(2)} Mb`;
  if (bp >= 1e3) return `${(bp / 1e3).toFixed(1)} kb`;
  return `${bp} bp`;
}

function formatMs(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)} s`;
  return formatClock(ms);
}

// Whole seconds, for values that tick while a sample runs.
function formatClock(ms) {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

function formatP(p) {
  if (typeof p !== "number" || !Number.isFinite(p)) return "—";
  if (p <= 0) return "0.0000";
  if (p < 0.0001) return p.toExponential(2);
  return p.toFixed(4);
}

function lastPath(path) {
  return Array.isArray(path) && path.length ? path[path.length - 1] : "";
}

// "s__Escherichia coli" -> "Escherichia coli"
const taxonName = (name) => String(name || "").replace(/^[a-z]__/, "");
const gtdbUrl = (taxon) => GTDB_TREE_URL + encodeURIComponent(String(taxon || "").trim());
function gtdbLink(taxon, label, cls = "") {
  const raw = String(taxon || "").trim();
  if (!raw) return "—";
  const text = label ?? taxonName(raw);
  return `<a class="gtdb-link${cls ? " " + cls : ""}" href="${escHtml(gtdbUrl(raw))}" target="_blank" rel="noopener noreferrer" title="Open ${escHtml(text)} in GTDB">${escHtml(text)}</a>`;
}
function rankCountsFromTree(tree) {
  const counts = new Array(RANK_NAMES.length).fill(0);
  const stack = [[tree.root, 0]];
  while (stack.length) {
    const [i, depth] = stack.pop();
    if (depth < counts.length) counts[depth]++;
    const kids = tree.nodes[i]?.c;
    if (kids) for (const k of kids) stack.push([k, depth + 1]);
  }
  return counts;
}
function taxaSummaryText() {
  const ranks = state.treeRanks;
  if (!ranks) return state.treeStatus === "error" ? "Taxonomy tree unavailable" : "Loading taxonomy…";
  return `${formatInt(ranks[6])} species · ${formatInt(ranks[5])} genera · ${formatInt(ranks[4])} families · ${formatInt(ranks[3])} orders · ${formatInt(ranks[2])} classes · ${formatInt(ranks[1])} phyla`;
}
function speciesCanPredictText() {
  if (state.treeStatus === "error") return "Unavailable";
  return state.treeRanks ? `${formatInt(state.treeRanks[6])} species` : "Loading taxonomy…";
}

function errorMessage(err) {
  if (err && typeof err.message === "string" && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return "Unknown error";
}

// First line only, starting with a capital: errors are shown as titles.
function errorTitle(message) {
  const line = message.split("\n", 1)[0].trim();
  return line.charAt(0).toUpperCase() + line.slice(1);
}

function tsvCell(value) {
  const text = String(value ?? "").replace(/[\t\r\n]+/g, " ").trim();
  // Spreadsheets evaluate cells starting with these characters as formulas.
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

// ------------------------------------------------------------------ DOM helpers

// Rewriting identical text would make a live region announce it again.
function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

// Clears the region first, so a repeated message is read out again.
function announce(message) {
  const targets = [$("announce"), ...document.querySelectorAll("dialog[open] [data-dialog-live]")].filter(Boolean);
  for (const el of targets) {
    el.textContent = "";
    setTimeout(() => { el.textContent = message; }, 50);
  }
}

function setCurrent(el, on) {
  if (on) el.setAttribute("aria-current", "page");
  else el.removeAttribute("aria-current");
}

const painted = new WeakMap();

// Replaces a region only when its markup changed, keeping keyboard focus on the control with the
// same data-fk. Returns whether the region was replaced.
function paint(el, html) {
  if (painted.get(el) === html) return false;
  const active = document.activeElement;
  const hadFocus = active !== el && el.contains(active);
  const key = hadFocus ? active.dataset.fk : "";
  painted.set(el, html);
  el.innerHTML = html;
  if (hadFocus) {
    const again = key && el.querySelector(`[data-fk="${CSS.escape(key)}"]`);
    (again || el).focus({ preventScroll: true });
  }
  return true;
}

function toast(message, kind = "info") {
  const host = $("toasts");
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  host.appendChild(el);
  while (host.children.length > MAX_TOASTS) host.firstChild.remove();
  // Re-showing the popover lifts the stack above a dialog opened since the last toast.
  host.togglePopover?.(false);
  host.togglePopover?.(true);
  // A modal dialog makes the rest of the page inert, live regions included.
  setText(document.querySelector("dialog[open] [data-dialog-live]"), message);
  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 230);
  }, 4200);
}

// ------------------------------------------------------------------ samples: status, confidence, filtering

const isActive = (sample) => sample.status === "queued" || sample.status === "running";
const findSample = (id) => state.samples.find((sample) => sample.id === id) || null;

function confidenceOf(sample) {
  if (sample.status === "error") return "low";
  if (sample.status !== "done") return "pending";
  const r = sample.result;
  const conf = state.confidence;
  // Two cutoffs: Low when below lowP/lowMarkers; Medium when below a High cutoff (highP,
  // highMarkers or stack agreement); otherwise High. Agreement is skipped with only one stack.
  if (r.dec.p < conf.lowP || r.markersEmbedded < conf.lowMarkers) return "low";
  const disagree = r.nStacks > 1 && (r.agreement / r.nStacks) < conf.agreeMin;
  if (r.dec.p < conf.highP || r.markersEmbedded < conf.highMarkers || disagree) return "medium";
  return "high";
}

const confidenceStateOf = (sample) => (isActive(sample) ? sample.status : confidenceOf(sample));

const reasonList = (result, pCut, mCut) => {
  const reasons = [];
  if (result.dec.p < pCut) reasons.push(`species probability is below ${pCut.toFixed(2)}`);
  if (result.markersEmbedded < mCut) {
    reasons.push(`only ${plural(result.markersEmbedded, "marker")} embedded, ${mCut} needed`);
  }
  return reasons.join("; ");
};
const mediumReasons = (result) => {
  const reasons = [];
  const base = reasonList(result, state.confidence.highP, state.confidence.highMarkers);
  if (base) reasons.push(base);
  if (result.nStacks > 1 && (result.agreement / result.nStacks) < state.confidence.agreeMin) {
    reasons.push(`stack agreement ${result.agreement}/${result.nStacks} is below ${state.confidence.agreeMin}`);
  }
  return reasons.join("; ");
};
const lowReasons = (result) => reasonList(result, state.confidence.lowP, state.confidence.lowMarkers);

function errorGuidance(message) {
  if (/no available backend/i.test(message)) return IS_MOBILE
    ? "The model could not start — this device ran out of memory. Export your results, reload the page and choose the Distilled model."
    : "A model could not start because the browser ran out of memory. Export your results, then reload the page.";
  if (/decompress|gzip|compressed/i.test(message)) return "The compressed file could not be unpacked. Check that it is valid gzip or bgzip, or decompress it first.";
  if (/BAC120|marker/i.test(message)) return "Short fragments, plasmids and phages usually have none.";
  if (/protein sequence/i.test(message)) return "Barbet predicts the proteins itself from nucleotide sequence.";
  if (/empty|no FASTA sequence/i.test(message)) return "Check that the file holds sequence lines below its “>” headers.";
  if (/could not read/i.test(message)) return "The file may have been moved or changed since you added it. Use Add samples to add it again.";
  if (/no proteins|no genes/i.test(message)) return "No genes were predicted. Check that the input is a complete genome assembly.";
  if (/memory|allocat|bad_alloc|OOM/i.test(message)) return IS_MOBILE
    ? "The browser ran out of memory. Close other tabs and choose the Distilled model; the full models need about 2.3 GB."
    : "The browser ran out of memory. Close other tabs, then add the file again with Add samples.";
  if (/fetch|HTTP|network/i.test(message)) return "A model or database file did not load. Check the connection to the server, then reload the page.";
  return "Add the file again with Add samples to retry.";
}

function confidenceBadge(sample) {
  const level = confidenceStateOf(sample);
  const cls = isActive(sample) ? "neutral" : level;
  return `<span class="badge badge-${cls}">${CONFIDENCE_LABEL[level]}</span>`;
}

// Same status glyph the sample list uses: high circle, medium triangle, low diamond, queued ring,
// running spinner (shapes paired with colour).
function statusGlyph(sample) {
  if (sample.status === "running") return `<span class="spinner" aria-hidden="true"></span>`;
  return `<span class="mark" aria-hidden="true"></span>`;
}

function confidenceCounts() {
  const counts = { all: state.samples.length, high: 0, medium: 0, low: 0, running: 0, queued: 0 };
  for (const sample of state.samples) counts[confidenceStateOf(sample)] += 1;
  counts.active = counts.running + counts.queued;
  return counts;
}

const elapsedOf = (sample) => sample.elapsedMs ?? (sample.startedAt === null ? 0 : performance.now() - sample.startedAt);
// Wall-clock time spent processing the listed samples: the union of each sample's [start, end]
// interval. Parallel samples overlap and count once; idle gaps between separate runs are excluded.
const totalElapsed = () => {
  const now = performance.now();
  const intervals = state.samples
    .filter((sample) => sample.startedAt !== null)
    .map((sample) => [sample.startedAt, sample.elapsedMs !== null ? sample.startedAt + sample.elapsedMs : now]);
  if (!intervals.length) return 0;
  intervals.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [curStart, curEnd] = intervals[0];
  for (let i = 1; i < intervals.length; i++) {
    const [start, end] = intervals[i];
    if (start <= curEnd) curEnd = Math.max(curEnd, end);
    else { total += curEnd - curStart; curStart = start; curEnd = end; }
  }
  return total + (curEnd - curStart);
};

function filteredSamples() {
  const { confidence, taxon } = state.filter;
  const query = state.filter.query.trim().toLowerCase();
  return state.samples.filter((sample) => {
    if (confidence !== "all" && confidenceOf(sample) !== confidence) return false;
    const path = sample.result ? sample.result.dec.path : [];
    if (taxon && !path.includes(taxon)) return false;
    return !query || sample.displayName.toLowerCase().includes(query) || path.some((name) => name.toLowerCase().includes(query));
  });
}

const SAMPLE_GROUPS = {
  species: {
    label: "Species",
    group(sample) {
      const path = sample.result ? sample.result.dec.path : null;
      if (path && path.length) {
        const raw = lastPath(path);
        return { key: raw, label: taxonName(raw) };
      }
      if (sample.status === "error") return { key: "__error", label: "Error / no call" };
      return { key: "__pending", label: "No species call yet" };
    },
  },
  sequence: {
    label: "Sequence hash",
    group(sample) {
      if (!sample.sequenceKey) return { key: "__pending", label: "Sequence pending" };
      const shortHash = sample.sequenceKey.replace(/^s1f?:/, "").slice(0, 8);
      const r = sample.result;
      const size = r ? formatBpShort(r.genomeBp) : "";
      return {
        key: sample.sequenceKey,
        label: size ? `Sequence ${shortHash} · ${size}` : `Sequence ${shortHash}`,
        title: sample.sequenceKey,
      };
    },
  },
  confidence: {
    label: "Confidence",
    group(sample) {
      const level = confidenceStateOf(sample);
      return { key: level, label: CONFIDENCE_LABEL[level] };
    },
  },
  settings: {
    label: "Run settings",
    group(sample) {
      const label = `${MODELS[sample.model]?.label || sample.model} · ${sample.markers} markers × ${sample.repeats}`;
      return { key: `${sample.model}|${sample.markers}|${sample.repeats}`, label };
    },
  },
  none: {
    label: "None",
  },
};

// Groups and samples within each group follow the Overview table's current sort order:
// groups appear in order of their first sorted sample; ungrouped (None) is one ordered list.
function groupSamples(samples) {
  const ordered = sortedTableSamples(samples);
  if (state.group === "none") return [{ key: "__all", label: "", title: "", samples: ordered }];
  const def = SAMPLE_GROUPS[state.group] || SAMPLE_GROUPS.species;
  const groups = new Map();
  for (const sample of ordered) {
    const info = def.group(sample);
    let bucket = groups.get(info.key);
    if (!bucket) {
      bucket = { key: info.key, label: info.label, title: info.title || info.label, samples: [] };
      groups.set(info.key, bucket);
    }
    bucket.samples.push(sample);
  }
  return [...groups.values()];
}

const collapseKeyOf = (group) => `${state.group}|${group.key}`;
const isGroupCollapsed = (group) => state.collapsedGroups.has(collapseKeyOf(group));

// Sidebar order follows the Overview table sort (expanded groups) and is also the keyboard order.
function visibleSamples() {
  if (state.group === "none") return sortedTableSamples(filteredSamples());
  return groupSamples(filteredSamples())
    .filter((g) => !isGroupCollapsed(g))
    .flatMap((g) => g.samples);
}

// ------------------------------------------------------------------ overview table sort

function tableSortValue(sample, key) {
  const r = sample.result;
  switch (key) {
    case "sample": return sample.displayName;
    case "confidence": return ATTENTION_ORDER[confidenceStateOf(sample)] ?? 9;
    case "settings": return `${MODELS[sample.model]?.label || sample.model} · ${sample.markers} · ${sample.repeats}`;
    case "species": return r ? taxonName(lastPath(r.dec.path)) : null;
    case "p": return r ? r.dec.p : null;
    case "agreement": return r && r.nStacks ? r.agreement / r.nStacks : null;
    case "markers": return r ? r.markersEmbedded : null;
    case "time": return r ? r.timings.totalMs : (sample.elapsedMs ?? null);
    default: return null;
  }
}

function effectiveTableSort() {
  const allowed = ["sample", "confidence", "settings", "species", "p", "agreement", "markers", "time"];
  if (!allowed.includes(state.tableSort.key) || (state.tableSort.key === "settings" && !hasMixedConfigs())) {
    return { key: "sample", dir: "asc" };
  }
  return state.tableSort;
}

function sortedTableSamples(samples) {
  const { key, dir } = effectiveTableSort();
  return samples.slice().sort((a, b) => {
    const av = tableSortValue(a, key);
    const bv = tableSortValue(b, key);
    const aMissing = av === null || av === undefined || (typeof av === "number" && Number.isNaN(av));
    const bMissing = bv === null || bv === undefined || (typeof bv === "number" && Number.isNaN(bv));
    if (aMissing || bMissing) {
      if (aMissing && bMissing) return b.id - a.id;
      return aMissing ? 1 : -1; // missing values stay last in both directions
    }
    let cmp;
    if (typeof av === "number" && typeof bv === "number") cmp = av - bv;
    else cmp = String(av).localeCompare(String(bv), undefined, { numeric: true });
    if (cmp === 0) cmp = b.id - a.id;
    return dir === "desc" ? -cmp : cmp;
  });
}

function toggleTableSort(key) {
  const current = effectiveTableSort();
  const defaultDir = ["p", "agreement", "markers", "time"].includes(key) ? "desc" : "asc";
  state.tableSort = current.key === key
    ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
    : { key, dir: defaultDir };
  render();
}

function isFiltered() {
  const { confidence, taxon, query } = state.filter;
  return confidence !== "all" || taxon !== "" || query.trim() !== "";
}

const shownText = (shown) => `${formatInt(shown)} of ${formatInt(state.samples.length)} shown`;

function hasMixedConfigs() {
  const [first, ...rest] = state.samples;
  return rest.some(({ model, markers, repeats }) => model !== first.model || markers !== first.markers || repeats !== first.repeats);
}

function clearFilters() {
  state.filter = { confidence: "all", taxon: "", query: "" };
  $("search").value = "";
}

function liveStageText(sample) {
  const stage = STAGES[sample.stageIndex];
  if (!stage) return sample.progressMsg;
  const label = sample.stageDownloads?.[stage.key] ? DOWNLOAD_LABEL : stage.label;
  const note = sample.stageNotes[stage.key];
  return note ? `${label}: ${note}` : `${label}…`;
}

// ------------------------------------------------------------------ shell

function shellHtml() {
  const groupOptions = Object.entries(SAMPLE_GROUPS).map(([key, { label }]) => `<option value="${key}"${key === state.group ? " selected" : ""}>${label}</option>`).join("");
  return `
    <div class="shell" id="shell">
      <header class="bar">
        <button type="button" class="bar-btn side-toggle" id="side-toggle" data-act="toggle-side" aria-controls="side" aria-expanded="false">Samples</button>
        <button type="button" class="brand" data-act="overview" data-behind-drawer aria-label="BarbetWeb: home">
          <span class="brand-mark" aria-hidden="true"></span>
          <span class="brand-title">BarbetWeb</span>
        </button>
        <span class="run-indicator num" id="run-indicator" hidden><span class="spinner" aria-hidden="true"></span><span id="run-indicator-text"></span></span>
        <span class="bar-tree" id="bar-tree" data-behind-drawer>
          <span class="tree-status" data-tree-status role="status"></span>
          <button type="button" class="bar-btn" id="tree-retry" data-act="retry-tree" aria-label="Retry loading the taxonomy tree" hidden>Retry</button>
        </span>
        <div class="bar-actions" data-behind-drawer>
          <button type="button" class="bar-btn bar-primary" id="add-samples-btn" data-act="add-samples" aria-label="Add samples"><span id="add-samples-plus" aria-hidden="true">＋</span><span id="add-samples-text">Add samples</span></button>
          <button type="button" class="bar-btn" id="export-btn" data-act="export" aria-haspopup="dialog">Export</button>
          <button type="button" class="bar-btn" id="settings-btn" data-act="settings">Settings</button>
        </div>
      </header>

      <aside class="side" id="side" aria-label="Samples">
        <h2 class="side-head">Samples <span class="count num" id="side-count"></span></h2>
        <div class="toolbar" id="toolbar" role="search">
          <input class="input" type="search" id="search" placeholder="Search file or taxon" aria-label="Search samples by file name or taxon" autocomplete="off" spellcheck="false">
          <label class="sort"><span>Group by</span><select class="input select" id="group">${groupOptions}</select></label>
          <div class="filters" id="filters" hidden></div>
        </div>
        <div class="sample-list" id="sample-list" role="listbox" tabindex="0" aria-label="Samples"></div>
        <div class="side-empty" id="side-empty"></div>
      </aside>

      <main class="main" id="main" tabindex="-1" data-behind-drawer></main>
      <div class="scrim" data-act="toggle-side"></div>

      <p class="visually-hidden" id="announce" aria-live="polite"></p>
      <input type="file" id="file-input" class="visually-hidden" multiple accept=".fa,.fasta,.fna,.ffn,.txt,.gz" tabindex="-1" aria-hidden="true">
    </div>

    <dialog class="export" id="export" aria-labelledby="export-title">
      <header class="dlg-head">
        <h2 id="export-title">Export results</h2>
        <button type="button" class="icon-btn" data-act="close-dialog" aria-label="Close export">×</button>
      </header>
      <div class="export-body" id="export-body"></div>
      <p class="visually-hidden" role="status" data-dialog-live></p>
    </dialog>

    <div class="veil" id="veil" popover="manual" hidden><strong>Drop to add genomes</strong></div>`;
}

// ------------------------------------------------------------------ rendering: bars and sample list

function render() {
  syncRoute();
  const visible = filteredSamples();
  const counts = confidenceCounts();
  renderBars(counts);
  renderSide(visible, counts);
  renderMain(visible, counts);
  if ($("export").open) renderExport();
}

function renderBars(counts) {
  // Without samples there is only the intake, so the workbench chrome stays out of the way.
  const bare = !counts.all;
  $("shell").classList.toggle("is-bare", bare);
  for (const id of ["side", "side-toggle", "export-btn"]) $(id).hidden = bare;
  // The top-bar Add samples button is redundant while already on the Add samples (Files) page.
  $("add-samples-btn").hidden = bare || state.intake.open;

  $("run-indicator").hidden = !counts.running;
  setText($("run-indicator-text"), `${counts.running} running`);
  const waiting = state.intake.files.length;
  $("add-samples-plus").hidden = waiting > 0;
  setText($("add-samples-text"), waiting ? `Add samples · ${waiting}` : "Add samples");
  setCurrent($("settings-btn"), settingsOpen());
}

function renderTreeStatus() {
  const { treeStatus, treeError, treeNodes } = state;
  const text = treeStatus === "ready"
    ? `Taxonomy tree ready · ${formatInt(treeNodes)} nodes`
    : treeStatus === "error" ? `Taxonomy tree failed to load: ${treeError}` : "Loading taxonomy tree…";
  document.querySelectorAll("[data-tree-status]").forEach((el) => {
    el.classList.remove("is-loading", "is-ready", "is-error");
    el.classList.add(`is-${treeStatus}`);
    setText(el, text);
    el.title = text;
  });
  const retry = $("tree-retry");
  if (treeStatus !== "error" && document.activeElement === retry) $("main").focus();
  retry.hidden = treeStatus !== "error";
  $("bar-tree").hidden = treeStatus === "ready";
  setText($("about-tree"), treeStatus === "ready" ? `${formatInt(treeNodes)} nodes` : text);
}

function meterHtml(p) {
  const threshold = state.confidence.highP;
  return `<span class="meter" title="High-confidence threshold ${threshold.toFixed(2)}" aria-hidden="true"><i style="width:${(p * 100).toFixed(2)}%"></i><b style="left:${threshold * 100}%"></b></span>`;
}

function rowHtml(sample, openId) {
  const r = sample.result;
  const level = confidenceStateOf(sample);
  let sub = `Queued · ${formatBytes(sample.size)}`;
  if (r) sub = `<span class="taxon">${escHtml(taxonName(lastPath(r.dec.path)))}</span>`;
  else if (sample.status === "running") sub = escHtml(liveStageText(sample));
  else if (sample.status === "error") sub = escHtml(sample.error);
  return `
    <div class="row is-${level}" role="option" id="opt-${sample.id}" data-act="select" data-id="${sample.id}" aria-selected="${sample.id === openId}">
      ${statusGlyph(sample)}
      <span class="row-name" title="${escHtml(sample.displayName)}">${escHtml(sample.displayName)}</span>
      <span class="row-bp num">${r ? formatBpShort(r.genomeBp) : ""}</span>
      <span class="row-sub num"${sample.error ? ` title="${escHtml(sample.error)}"` : ""}>${sub}</span>
      ${isActive(sample) ? "" : confidenceBadge(sample)}
      ${r ? `${meterHtml(r.dec.p)}<span class="row-p num"><span class="visually-hidden">p </span>${formatP(r.dec.p)}</span>` : ""}
    </div>`;
}

function renderSide(visible, counts) {
  const { confidence, taxon } = state.filter;
  const list = $("sample-list");
  const openId = state.intake.open || settingsOpen() ? null : state.selectedId;
  setText($("side-count"), String(counts.all));

  const pill = (attrs, label) => `<button type="button" class="chip" ${attrs} aria-label="Remove filter: ${escHtml(label)}">${escHtml(label)} <span aria-hidden="true">×</span></button>`;
  $("filters").hidden = !isFiltered();
  paint($("filters"), `
    ${confidence === "all" ? "" : pill(`data-act="filter-confidence" data-confidence="${confidence}"`, `${CONFIDENCE_LONG_LABEL[confidence] || CONFIDENCE_LABEL[confidence]} only`)}
    ${taxon ? pill(`data-act="filter-taxon" data-taxon="${escHtml(taxon)}"`, taxonName(taxon)) : ""}
    <span class="help num">${shownText(visible.length)}</span>`);

  const groups = groupSamples(visible);
  const shown = [];
  if (state.group === "none") {
    const rows = groups[0]?.samples || [];
    shown.push(...rows);
    paint(list, rows.map((sample) => rowHtml(sample, openId)).join(""));
  } else {
    paint(list, groups.map((group, index) => {
    const headingId = `side-group-${index}`;
    const rowsId = `side-group-rows-${index}`;
    const collapseKey = collapseKeyOf(group);
    const collapsed = state.collapsedGroups.has(collapseKey);
    if (!collapsed) shown.push(...group.samples);
    const rows = collapsed ? "" : group.samples.map((sample) => rowHtml(sample, openId)).join("");
    return `<div class="sample-group" role="presentation">
      <button type="button" class="group-head" id="${headingId}" data-act="toggle-group" data-group="${escHtml(collapseKey)}" data-fk="group-${index}" aria-expanded="${!collapsed}" aria-controls="${rowsId}">
        <span class="group-label" title="${escHtml(group.title)}">${escHtml(group.label)}</span>
        <span class="group-count num">${group.samples.length}</span>
        <span class="group-chevron" aria-hidden="true"></span>
      </button>
      <div class="group-rows" id="${rowsId}" role="group" aria-labelledby="${headingId}"${collapsed ? " hidden" : ""}>${rows}</div>
    </div>`;
  }).join(""));
  }
  list.hidden = !visible.length;
  if (shown.some((sample) => sample.id === openId)) list.setAttribute("aria-activedescendant", `opt-${openId}`);
  else list.removeAttribute("aria-activedescendant");

  $("side-empty").hidden = visible.length > 0;
  paint($("side-empty"), `<p>No samples match</p><button type="button" class="btn btn-small" data-act="clear-filters">Clear filter</button>`);
}

// ------------------------------------------------------------------ rendering: centre pane

// ------------------------------------------------------------------ model card page

function buildSpeciesIndex(tree) {
  const out = [];
  const walk = (idx, lineage) => {
    const node = tree.nodes[idx];
    const raw = String(node?.n || "").trim();
    const path = raw ? lineage.concat(raw) : lineage;
    if (path.length >= RANK_NAMES.length) {
      if (path.length === RANK_NAMES.length && raw) {
        const display = taxonName(raw);
        const lineageNames = path.slice(1, 6).reverse().map(taxonName);
        out.push({
          display,
          lineage: lineageNames.join(" · "),
          search: path.map(taxonName).join(" ").toLowerCase(),
        });
      }
      return;
    }
    for (const k of node?.c || []) walk(k, path);
  };
  walk(tree.root, []);
  out.sort((a, b) => a.display.localeCompare(b.display));
  return out;
}

function getSpeciesIndex() {
  if (!state.tree) return null;
  if (!state.speciesIndex) state.speciesIndex = buildSpeciesIndex(state.tree);
  return state.speciesIndex;
}

function modelPageHtml() {
  const id = state.modelPageId && Object.hasOwn(MODEL_COPY, state.modelPageId)
    ? state.modelPageId : Object.keys(MODEL_COPY)[0];
  const copy = MODEL_COPY[id];
  const speciesTotal = state.treeRanks ? `${formatInt(state.treeRanks[6])} species` : speciesCanPredictText();
  return `
    <div class="pane model-page">
      <button type="button" class="back-link" data-act="back">← Back</button>
      <h1 ${titleAttrs}>Model</h1>
      <div class="model-card-head">
        <div>
          <h2>${escHtml(modelOptionText(id))}</h2>
          <p class="model-id mono">${escHtml(MODELS[id].label)}</p>
        </div>
        <span class="badge badge-neutral">${escHtml(copy.trait)}</span>
      </div>
      <dl class="sheet ledger model-panel">
        <div><dt>Model</dt><dd>${escHtml(modelOptionText(id))} <span class="model-id mono">${escHtml(MODELS[id].label)}</span></dd></div>
        <div><dt>Accuracy</dt><dd>Species ${escHtml(copy.species)} · Genus ${escHtml(copy.genus)} <span class="help">${escHtml(ACCURACY_NOTE)}</span></dd></div>
        <div><dt>Taxonomy</dt><dd>${escHtml(TAXONOMY_NAME)}</dd></div>
        <div><dt>Can predict</dt><dd>${escHtml(taxaSummaryText())}</dd></div>
        <div><dt>Input</dt><dd>120 BAC120 marker proteins → 320-d protein embeddings</dd></div>
      </dl>
      <section aria-labelledby="species-explorer-title">
        <div class="section-head">
          <h2 id="species-explorer-title">Predictable species</h2>
          <span class="section-meta num">${escHtml(speciesTotal)}</span>
        </div>
        <p class="help">Search the species this model can predict to check whether a species is included.</p>
        <label class="species-search">
          <span class="visually-hidden">Search predictable species</span>
          <input class="input" type="search" id="species-search" placeholder="Search species or genus, e.g. Escherichia coli" autocomplete="off" spellcheck="false" value="${escHtml(state.speciesQuery)}" aria-controls="species-results" aria-describedby="species-search-status">
        </label>
        <p class="help num species-status" id="species-search-status" role="status"></p>
        <div class="sheet species-list" id="species-results" role="list" aria-label="Predictable species"></div>
      </section>
    </div>`;
}

function renderModelSpecies() {
  const host = $("species-results");
  const status = $("species-search-status");
  if (!host || !status) return;
  const index = getSpeciesIndex();
  if (!index) {
    setText(status, state.treeStatus === "error" ? "Taxonomy tree unavailable." : "Loading taxonomy…");
    host.innerHTML = `<p class="species-empty">${state.treeStatus === "error" ? "The taxonomy tree failed to load." : "Loading species…"}</p>`;
    return;
  }
  const rawQuery = state.speciesQuery.trim();
  const tokens = rawQuery.toLowerCase().replace(/[a-z]__/g, "").replace(/_/g, " ").split(/\s+/).filter(Boolean);
  const matches = tokens.length ? index.filter((sp) => tokens.every((t) => sp.search.includes(t))) : index;
  const limit = 200;
  const shown = matches.slice(0, limit);
  if (!matches.length) {
    setText(status, `No predictable species match “${rawQuery}”.`);
    host.innerHTML = `<p class="species-empty">No species match “${escHtml(rawQuery)}”. Try a genus or species name without rank prefixes.</p>`;
    return;
  }
  setText(status, tokens.length
    ? `${formatInt(matches.length)} matching species${matches.length > limit ? ` · showing first ${limit}` : ""}`
    : `${formatInt(index.length)} predictable species · showing first ${Math.min(limit, index.length)} — search to narrow`);
  host.innerHTML = shown.map((sp) => `
    <div class="species-row" role="listitem">
      <span class="species-name taxon">${escHtml(sp.display)}</span>
      <span class="species-lineage">${escHtml(sp.lineage)}</span>
    </div>`).join("");
}

// Every view has one main heading. It takes focus when the view opens.
const titleAttrs = `id="view-title" tabindex="-1" data-fk="title"`;

// The markup of a finished or running sample leaves out what changes on its own (flow plot, slider
// value, live progress). paint() can then skip it when another sample moves on.
function renderMain(visible, counts) {
  const main = $("main");
  if (modelOpen()) {
    paint(main, modelPageHtml());
    renderModelSpecies();
    return;
  }
  if (settingsOpen()) {
    if (paint(main, settingsHtml())) renderTreeStatus();
    patchConfigure();
    void renderCacheInfo();
    return;
  }
  if (state.intake.open) {
    paint(main, filesHtml());
    patchConfigure();
    return;
  }
  const sample = findSample(state.selectedId);
  if (!sample) {
    paint(main, overviewHtml(visible, counts));
    return;
  }
  if (!paint(main, sampleHtml(sample))) return;
  if (sample.status === "running") {
    renderLive(sample);
  } else if (sample.status === "done") {
    const slider = $("flow-k");
    slider.value = String(state.flowK);
    syncFlowLabel(slider);
    renderFlow(sample);
  }
}

// Takes raw strings; escaping happens here.
function kpiHtml(label, value, sub = "") {
  return `
    <div class="kpi">
      <span class="kpi-label">${escHtml(label)}</span>
      <span class="kpi-value num">${escHtml(value)}</span>
      ${sub ? `<span class="kpi-sub">${escHtml(sub)}</span>` : ""}
    </div>`;
}

// Mission-style overview strip: one ruled bar of run summary cells. Samples / High / Medium / Low
// confidence are buttons that filter the sample list (click again to clear); mean species p shows a
// tick per call against the High-confidence threshold; elapsed ticks.
function overviewStripHtml(counts) {
  const done = state.samples.filter((sample) => sample.result);
  const ps = done.map((sample) => sample.result.dec.p);
  const meanP = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : NaN;
  const current = state.filter.confidence;
  const { highP, highMarkers, lowP, lowMarkers, agreeMin } = state.confidence;
  const cell = (q, label, value, sub = "") => `
    <button type="button" class="kpi v-${q}${value ? "" : " is-zero"}" data-act="filter-confidence" data-confidence="${q}" data-fk="strip-${q}" aria-pressed="${current === q}" title="Filter samples: ${escHtml(label)}">
      <span class="kpi-label">${label}</span>
      <span class="kpi-value num">${value}</span>
      ${sub ? `<span class="kpi-sub">${escHtml(sub)}</span>` : ""}
    </button>`;
  const ticks = ps.map((p) => `<path d="M${(Math.max(0, Math.min(1, p)) * 100).toFixed(2)} 7V25" stroke="var(--accent)" stroke-width="3" vector-effect="non-scaling-stroke"/>`).join("");
  return `<section class="kpi-strip" aria-label="Run summary and quick filters">
    ${cell("all", "Samples", counts.all, counts.active ? `${counts.active} in progress` : "")}
    ${cell("high", "High confidence", counts.high, `p ≥ ${highP.toFixed(2)}, ≥${highMarkers} markers, agreement ≥${agreeMin}`)}
    ${cell("medium", "Medium confidence", counts.medium, `between High and Low cutoffs`)}
    ${cell("low", "Low confidence", counts.low, `p < ${lowP.toFixed(2)}, <${lowMarkers} markers, or error`)}
    <div class="kpi kpi-mean">
      <span class="kpi-label">Mean species p</span>
      <span class="kpi-value num">${done.length ? meanP.toFixed(3) : "–"}</span>
      <span class="rug-box">
        <svg class="rug" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 25.5H100" stroke="var(--rule-strong)" vector-effect="non-scaling-stroke"/>
          <path d="M${(highP * 100).toFixed(1)} 0V26" stroke="var(--ink-2)" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>
          ${ticks}
        </svg>
        <span class="kpi-sub rug-note" style="left:${(highP * 100).toFixed(1)}%">High at ${highP.toFixed(2)}</span>
      </span>
    </div>
    <div class="kpi kpi-time">
      <span class="kpi-label">Elapsed</span>
      <span class="kpi-value num" data-elapsed="all">${formatClock(totalElapsed())}</span>
    </div>
  </section>`;
}

function overviewHtml(visible, counts) {
  const rows = sortedTableSamples(visible);
  return `
    <div class="pane">
      <h1 ${titleAttrs}>Overview</h1>
      ${overviewStripHtml(counts)}
      ${rows.length ? overviewTableHtml(rows) : `
        <section class="empty-state">
          <h2>No samples match</h2>
          <button type="button" class="btn" data-act="clear-filters">Clear filter</button>
        </section>`}
    </div>`;
}

function overviewSortHeader(key, label, right = false) {
  const { key: activeKey, dir } = effectiveTableSort();
  const active = activeKey === key;
  const ariaSort = active ? (dir === "asc" ? "ascending" : "descending") : "none";
  const indicator = active ? (dir === "asc" ? "▲" : "▼") : "↕";
  return `<th scope="col" class="sort-th${right ? " r" : ""}" aria-sort="${ariaSort}"><button type="button" class="th-sort${right ? " r" : ""}" data-act="sort-table" data-sort="${key}" data-fk="sort-${key}">${escHtml(label)}<span class="sort-ind" aria-hidden="true">${indicator}</span></button></th>`;
}

function overviewTableHtml(rows) {
  const mixed = hasMixedConfigs();
  const cells = (sample) => {
    const r = sample.result;
    const settingsCell = mixed ? `<td class="cell-settings num">${escHtml(MODELS[sample.model].label)}, ${sample.markers} × ${sample.repeats}</td>` : "";
    if (!r) {
      const text = sample.status === "running" ? liveStageText(sample) : sample.error || "Waiting in the queue";
      return `<td class="taxon">—</td>
        <td>${confidenceBadge(sample)}</td>${settingsCell}
        <td colspan="3" class="cell-note"><span class="live-note"${sample.status === "running" ? ` data-live-id="${sample.id}"` : ""} title="${escHtml(text)}">${escHtml(text)}</span></td>
        <td class="r num">${sample.elapsedMs == null ? "—" : formatMs(sample.elapsedMs)}</td>`;
    }
    const { path, p } = r.dec;
    return `<td class="taxon">${escHtml(taxonName(lastPath(path)))}</td>
      <td>${confidenceBadge(sample)}</td>${settingsCell}
      <td class="r num">${formatP(p)}</td>
      <td class="r num">${r.agreement}/${r.nStacks}</td>
      <td class="r num">${r.markersEmbedded}/${r.markersFound}</td>
      <td class="r num">${formatMs(r.timings.totalMs)}</td>`;
  };
  return `
    <div class="sheet" tabindex="0" role="region" aria-label="Sample results, scrollable">
      <table class="table">
        <thead><tr>
          ${overviewSortHeader("sample", "Sample")}${overviewSortHeader("species", "Species")}${overviewSortHeader("confidence", "Confidence")}${mixed ? overviewSortHeader("settings", "Settings") : ""}${overviewSortHeader("p", "p", true)}${overviewSortHeader("agreement", "Agreement", true)}${overviewSortHeader("markers", "Markers", true)}${overviewSortHeader("time", "Time", true)}
        </tr></thead>
        <tbody>${rows.map((sample) => `
          <tr class="is-${confidenceStateOf(sample)}" data-act="open" data-id="${sample.id}">
            <td><span class="status-cell">${statusGlyph(sample)}<button type="button" class="link mono" data-fk="open-${sample.id}">${escHtml(sample.displayName)}</button></span></td>
            ${cells(sample)}
          </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

function sampleHtml(sample) {
  const settings = `${MODELS[sample.model].label}, ${sample.markers} markers, ${plural(sample.repeats, "repeat")}`;
  const name = escHtml(sample.displayName);
  // A finished sample is headed by its species call, any other by its file name.
  const head = `
    <button type="button" class="back-link" data-act="overview">← Overview</button>
    <div class="pane-head">
      ${sample.status === "done" ? `<p class="file">${name}</p>` : `<h1 class="file" ${titleAttrs}>${name}</h1>`}
      ${confidenceBadge(sample)}
      <div class="pane-actions">
        <button type="button" class="btn btn-small" data-act="rerun" data-id="${sample.id}" aria-label="Rerun: ${name}"${isActive(sample) || !sample.file ? ` disabled title="${!sample.file ? "Original file is unavailable" : "Wait for the run to finish"}"` : ""}>Rerun</button>
        <button type="button" class="btn btn-small" data-act="remove" data-id="${sample.id}" aria-label="Remove: ${name}"${sample.status === "running" ? ` disabled title="A running sample cannot be removed"` : ""}>Remove</button>
      </div>
    </div>`;
  let body;
  if (sample.status === "done") {
    body = resultHtml(sample);
  } else if (sample.status === "error") {
    body = `
      <section class="error-panel">
        <h2>${escHtml(sample.error)}</h2>
        <p>${escHtml(errorGuidance(sample.error))}</p>
      </section>
      ${sample.stageIndex < 0 ? "" : trackHtml(sample)}
      <p class="state-text">Stopped after ${formatMs(sample.elapsedMs)}. Ran with ${escHtml(settings)}.</p>`;
  } else if (sample.status === "running") {
    body = `<div id="live"></div>`;
  } else {
    body = `<p class="state-title">Waiting in the queue</p>${trackHtml(sample)}<p class="state-text">Will run with ${escHtml(settings)}.</p>`;
  }
  return `<article class="pane" data-sample-id="${sample.id}">${head}${body}</article>`;
}

// Per-stage progress model for the Mission-style segmented bar: past stages full, the current stage
// fills from measured counts where the pipeline reports them (proteins scanned, markers embedded) and
// pulses otherwise; no log lines, just the bar and the timer.
// Stages without measured counters (gene prediction, resampling, classifying) fill continuously by elapsed
// time: an asymptotic curve 1 - exp(-t / tau) that never bounces and never reaches full before the
// stage actually completes (measured stages use their real counts).
function stageCurveFraction(sample, key) {
  // The curve restarts when a download phase ends and the stage's own work begins.
  const start = sample.stagePhaseStarts?.[key] ?? sample.stageStartTimes?.[key];
  if (start == null) return 0.03;
  const tau = { prodigal: 6500, hmm: 6500, esm: 5500, resample: 300, classify: 1000 }[key] || 3000;
  const t = Math.max(0, performance.now() - start);
  return Math.min(0.94, 1 - Math.exp(-t / tau));
}

function stageModels(sample) {
  const at = sample.stageIndex;
  const failed = sample.status === "error";
  return STAGES.map(({ key, label }, i) => {
    let cls = i < at ? "done" : i > at ? "todo" : failed ? "failed" : "active";
    if (key === "hmm" && !failed && STAGES[at]?.key === "esm") cls = "active";
    // A later stage whose asset is downloading (preloaded while Predicting genes runs): fill that
    // stage's own bar with the download progress until its real work begins.
    if (cls === "todo" && !failed && sample.preloadStages?.[key]) cls = "active";
    let frac = 0;
    if (cls === "done") {
      frac = 1;
    } else if (cls === "failed") {
      frac = 0.35; // partly filled in red: it started and did not finish
    } else if (cls === "active") {
      const measured = sample.stageFracs[key];
      frac = measured === undefined ? stageCurveFraction(sample, key) : Math.max(0.04, Math.min(0.98, measured));
    }
    const downloading = cls === "active" && sample.stageDownloads?.[key];
    return { key, label: downloading ? DOWNLOAD_LABEL : label, cls, frac };
  });
}

function stagePct(sample) {
  const total = stageModels(sample).reduce((sum, { frac }) => sum + frac, 0);
  return Math.round((total / STAGES.length) * 100);
}

// What each stage has produced so far (from the pipeline's own counts) and how long it has taken.
function stageTimeText(sample, key, i, cls) {
  const live = i === sample.stageIndex || (cls === "active" && sample.preloadStages?.[key]);
  if (sample.status === "running" && live) {
    const start = sample.stageStartTimes?.[key];
    return start != null ? formatMs(Math.max(0, performance.now() - start)) : "";
  }
  const done = sample.stageDurations?.[key];
  return done != null ? formatMs(done) : "";
}

// Stages that have not started (and are not downloading their asset) show nothing.
function stageMeta(sample, key, i, cls) {
  if (cls === "todo") return "";
  let info = sample.stageNotes[key] || (cls === "active" && STAGES[i].hint) || "";
  if (info && key === "resample") info = `${info} of ${STACK_SIZE}`;
  if (info && key === "classify" && cls === "active" && !sample.stageDownloads?.[key]) info = `scoring ${info}`;
  return [info, stageTimeText(sample, key, i, cls)].filter(Boolean).join(" · ");
}

function trackHtml(sample) {
  return `<ol class="track" aria-label="Pipeline stages">${
    stageModels(sample).map(({ key, label, cls, frac }, i) => (
      `<li class="stage ${cls}" data-stage="${key}"${i === sample.stageIndex ? ` aria-current="step"` : ""}><span class="stage-bar"><i style="transform:scaleX(${frac.toFixed(3)})"></i></span><span class="stage-label">${label}${cls === "failed" ? " (stopped)" : ""}</span><span class="stage-meta num">${escHtml(stageMeta(sample, key, i, cls))}</span></li>`
    )).join("")
  }</ol>`;
}

function laneTitle(sample) {
  const stage = STAGES[sample.stageIndex];
  if (!stage) return "Preparing";
  if (sample.stageDownloads?.[stage.key] && stage.downloadTitle) return stage.downloadTitle;
  return stage.title;
}

function patchLane(sample) {
  const lane = document.querySelector("#live .lane");
  if (!lane) return;
  setText(lane.querySelector("[data-live-title]"), laneTitle(sample));
  const pct = stagePct(sample);
  const pctEl = lane.querySelector("[data-live-pct]");
  setText(pctEl, `${pct}%`);
  pctEl.setAttribute("aria-valuenow", String(pct));
  const items = lane.querySelector(".track").children;
  stageModels(sample).forEach(({ key, label, cls, frac }, i) => {
    const item = items[i];
    item.className = `stage ${cls}`;
    if (i === sample.stageIndex) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
    setText(item.querySelector(".stage-label"), `${label}${cls === "failed" ? " (stopped)" : ""}`);
    item.querySelector(".stage-bar i").style.transform = `scaleX(${frac.toFixed(3)})`;
    setText(item.querySelector(".stage-meta"), stageMeta(sample, key, i, cls));
  });
}

function renderLive(sample) {
  const host = $("live");
  if (host.firstElementChild) {
    patchLane(sample);
  } else {
    const pct = stagePct(sample);
    host.innerHTML = `
      <div class="lane">
        <div class="lane-top">
          <span class="lane-msg" data-live-title>${escHtml(laneTitle(sample))}</span>
          <span class="lane-pct num" data-live-pct role="progressbar" aria-label="Sample progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">${pct}%</span>
          <span class="lane-time num" data-elapsed="${sample.id}"></span>
        </div>
        ${trackHtml(sample)}
      </div>`;
  }
  updateElapsed();
}

function updateElapsed() {
  document.querySelectorAll("[data-elapsed]").forEach((el) => {
    const { elapsed } = el.dataset;
    setText(el, formatClock(elapsed === "all" ? totalElapsed() : elapsedOf(findSample(Number(elapsed)))));
  });
  const selected = findSample(state.selectedId);
  if (selected && selected.status === "running") patchLane(selected);
}

// Refreshes the selected running sample's lane (~4 Hz): continuous stage bars and percent.
function updateLiveLane() {
  const selected = findSample(state.selectedId);
  if (!selected || selected.status !== "running" || !$("live")) return;
  patchLane(selected);
}

function resultHtml(sample) {
  const r = sample.result;
  const { path, p, cum } = r.dec;
  const t = r.timings;
  const species = lastPath(path);
  const confidence = confidenceOf(sample);
  const reasons = confidence === "low" ? lowReasons(r) : confidence === "medium" ? mediumReasons(r) : "";
  const lineage = path.map((name, i) => `
    <li><button type="button" class="${i > 4 ? "taxon" : ""}" data-act="filter-taxon" data-taxon="${escHtml(name)}" data-fk="rank-${i}" aria-pressed="${state.filter.taxon === name}" title="${RANK_NAMES[i]}, p ${formatP(cum[i])}. Click to filter samples.">${escHtml(taxonName(name))}</button></li>`).join("");
  const stacks = r.stackPredictions.map((stack, i) => `
    <tr${stack.species === species ? "" : ` class="differs"`}>
      <td class="num">${i + 1}</td>
      <td><span class="taxon">${escHtml(taxonName(stack.species) || "—")}</span>${stack.species === species ? "" : " (differs)"}</td>
      <td class="r num">${formatP(stack.p)}</td>
    </tr>`).join("");
  return `
    <div class="call"><h1 class="call-species" ${titleAttrs}>${gtdbLink(species, taxonName(species), "call-link taxon")}</h1><span class="call-p num">p(species) = ${formatP(p)}</span></div>
    ${reasons ? `<p class="reason${confidence === "low" ? " is-low" : ""}">${CONFIDENCE_LONG_LABEL[confidence] || CONFIDENCE_LABEL[confidence]}: ${escHtml(reasons)}.</p>` : ""}
    <ol class="lineage" aria-label="Predicted lineage">${lineage}</ol>
    <section class="kpis stats" aria-label="Sample statistics">
      ${kpiHtml("Taxonomy", TAXONOMY_NAME, speciesCanPredictText())}
      ${kpiHtml("Markers", `${r.markersEmbedded}/${r.markersFound}`, "embedded / found")}
      ${kpiHtml("Proteins", `${formatInt(r.proteinsScanned)}/${formatInt(r.proteinsTotal)}`, "scanned / total")}
      ${kpiHtml("Agreement", `${r.agreement}/${r.nStacks}`, r.nStacks === 1 ? "one stack, nothing to compare" : "stacks match the call")}
      ${kpiHtml("Genome size", `${formatInt(r.genomeBp)} bp`)}
      ${kpiHtml("Total time", formatMs(t.totalMs))}
    </section>
    <section aria-labelledby="flow-title">
      <div class="section-head">
        <h2 id="flow-title">Taxonomy flow</h2>
        <div class="flow-controls">
          <label for="flow-k">Largest taxa per rank</label>
          <input class="range" type="range" id="flow-k" min="1" max="16" step="1">
          <output class="range-value num" id="flow-k-label" for="flow-k"></output>
        </div>
      </div>
      <div class="flow-host" id="sample-flow" tabindex="0" role="region" aria-label="Taxonomy flow plot, scrollable"></div>
      <p class="flow-readout" id="flow-readout" aria-live="polite">Hover or tap a taxon to trace its lineage and probabilities.</p>
    </section>
    <section aria-labelledby="stacks-title">
      <div class="section-head">
        <h2 id="stacks-title">Per-stack predictions</h2>
        <span class="section-meta num">${r.agreement} of ${plural(r.nStacks, "stack")} agree</span>
      </div>
      <div class="sheet stack-scroll" tabindex="0" role="region" aria-labelledby="stacks-title">
        <table class="table">
          <thead><tr><th scope="col">Stack #</th><th scope="col">Species</th><th scope="col" class="r">p</th></tr></thead>
          <tbody>${stacks}</tbody>
        </table>
      </div>
    </section>
    ${modelPanelHtml(sample)}
    <section class="run-details" aria-labelledby="run-details-title">
      <div class="section-head">
        <h2 id="run-details-title">Run details</h2>
      </div>
      <div class="kpis stats">
        ${kpiHtml("Chunks", `${r.chunksScanned}/${r.chunksTotal}`, "marker search, scanned / total")}
        ${kpiHtml("Predicting genes", t.prodigalCached ? "cached" : formatMs(t.prodigalMs), `${r.prodigalMode} mode`)}
        ${kpiHtml("Finding + embedding markers", formatMs(t.streamMs), "overlap time")}
        ${kpiHtml("Classifying", formatMs(t.classifierMs), "all stacks")}
        ${kpiHtml("Model load", formatMs(t.esmLoadMs), "embedding model")}
        ${kpiHtml("Mean marker length", `${formatInt(Math.round(r.meanLen))} aa`)}
      </div>
      ${cacheStripHtml(r)}
    </section>`;
}

function cacheStripHtml(r) {
  const c = r.cache;
  if (!c) return "";
  const hits = c.hits ?? 0;
  const lookups = c.lookups ?? 0;
  const pct = lookups ? Math.round((hits / lookups) * 100) : 0;
  const sourceLabels = { memory: "memory", indexeddb: "IndexedDB", fresh: "fresh run" };
  const source = sourceLabels[c.geneMemoSource] || c.geneMemoSource || "fresh run";
  const gene = c.geneMemoHit ? `hit · genome memo (${source})` : "computed";
  const chunks = `${c.chunksReused ?? 0}/${r.chunksScanned} memo reused`;
  const embMemo = c.embeddingsMemo ?? 0;
  const embMem = c.embeddingsSequenceMemory ?? 0;
  const embDb = c.embeddingsSequenceIdb ?? 0;
  const embComputed = c.embeddingsComputed ?? 0;
  const embHits = embMemo + embMem + embDb;
  const embDetail = `${embMemo} memo · ${embMem} memory · ${embDb} IndexedDB · ${embComputed} computed`;
  const classifierLabels = { memory: "memory session", indexeddb: "IndexedDB weights", network: "downloaded" };
  const esmLabels = { memory: "memory", indexeddb: "IndexedDB", network: "downloaded", "not loaded": "not loaded" };
  const classifier = classifierLabels[c.classifierCache] || c.classifierCache || "—";
  const esm = esmLabels[c.esmModelCache] || c.esmModelCache || "—";
  const chip = (label, value, detail, title) =>
    `<span class="cache-chip"${title ? ` title="${escHtml(title)}"` : ""}><span class="cache-chip-label">${escHtml(label)}</span> <strong>${escHtml(value)}</strong>${detail ? ` <span class="cache-chip-detail">${escHtml(detail)}</span>` : ""}</span>`;
  return `<div class="cache-strip" role="group" aria-label="Cache hits by level">
    ${chip("Cache hits", `${hits}/${lookups}`, `(${pct}%)`, "Cache lookups: gene prediction (1), marker search chunks, marker embeddings")}
    ${chip("Gene prediction", gene, "", "Genome pipeline memo: predicted proteins reused before Prodigal")}
    ${chip("Marker chunks", chunks, `${c.chunksComputed ?? 0} newly scanned`, "HMM marker-search chunks reused from the genome memo vs newly scanned")}
    ${chip("Embeddings", `${embHits}/${r.markersEmbedded} hits`, embDetail, "Marker embeddings reused from the genome memo, memory LRU, IndexedDB sequence cache or computed with ESM")}
    ${chip("Classifier", classifier, "", "Classifier weights: worker session in memory, IndexedDB cache, or network download")}
    ${chip("ESM model", esm, "", "Embedding model: worker session in memory, IndexedDB cache, network download, or not loaded for a fully cached run")}
  </div>`;
}

function modelPanelHtml(sample) {
  const r = sample.result;
  const copy = MODEL_COPY[r.model];
  return `
    <section aria-labelledby="model-panel-title">
      <div class="section-head">
        <h2 id="model-panel-title">Model</h2>
        <span class="section-meta num">${escHtml(MODELS[r.model].label)}</span>
      </div>
      <dl class="sheet ledger model-panel">
        <div><dt>Model</dt><dd><button type="button" class="model-link" data-act="open-model" data-model="${r.model}">${escHtml(modelOptionText(r.model))}</button> <span class="model-id mono">${escHtml(MODELS[r.model].label)}</span></dd></div>
        <div><dt>Taxonomy</dt><dd>${escHtml(TAXONOMY_NAME)}</dd></div>
        <div><dt>Can predict</dt><dd>${escHtml(taxaSummaryText())}</dd></div>
        <div><dt>Accuracy</dt><dd>Species ${escHtml(copy.species)} · Genus ${escHtml(copy.genus)} <span class="help">${escHtml(ACCURACY_NOTE)}</span></dd></div>
        <div><dt>Stacks</dt><dd>${r.repeats} → ${r.nStacks} <span class="help">repeats → ${plural(r.nStacks, "stack")} of ${STACK_SIZE} markers</span></dd></div>
        <div><dt>Input</dt><dd>120 BAC120 marker proteins → 320-d protein embeddings</dd></div>
      </dl>
    </section>`;
}

function syncFlowLabel(slider) {
  slider.setAttribute("aria-valuetext", `${state.flowK} taxa per rank`);
  $("flow-k-label").textContent = String(state.flowK);
}

function renderFlow(sample) {
  const host = $("sample-flow");
  if (state.treeStatus !== "ready") {
    host.innerHTML = state.treeStatus === "error"
      ? `<p class="flow-status is-error">Taxonomy tree failed to load: ${escHtml(state.treeError)}</p>`
      : `<p class="flow-status">Loading taxonomy tree…</p>`;
    return;
  }
  try {
    // The page heading already names the file and the call, so the plot has no caption of its own.
    host.innerHTML = renderSampleFlow(sample.result.dec, { K: state.flowK, label: "" });
    host.querySelector("svg").setAttribute("aria-label", `Taxonomy flow for ${sample.displayName}`);
    bindFlowHover(host);
    // Start at the species end (right edge) so the call is visible on narrow screens.
    host.scrollLeft = host.scrollWidth;
    requestAnimationFrame(() => { host.scrollLeft = host.scrollWidth; });
  } catch (err) {
    host.innerHTML = `<p class="flow-status is-error">Could not render taxonomy flow: ${escHtml(errorMessage(err))}</p>`;
  }
}

// Hover tracing (as in the Lab Workbench prototype): hovering a taxon highlights its upstream lineage
// and downstream descendants, dims everything else, and prints the taxon's probability in the readout.
function bindFlowHover(host) {
  if (host.dataset.hoverBound === "1") return;
  host.dataset.hoverBound = "1";
  const defaultText = "Hover or tap a taxon to trace its lineage and probabilities.";
  const trace = (nodeEl) => {
    const svg = host.querySelector("svg.flow-svg");
    const readout = $("flow-readout");
    if (!svg) return;
    const nodes = [...svg.querySelectorAll(".node")];
    const bands = [...svg.querySelectorAll(".band")];
    if (!nodeEl) {
      svg.classList.remove("tracing");
      nodes.forEach((n) => n.classList.remove("on"));
      bands.forEach((b) => b.classList.remove("on"));
      if (readout) readout.textContent = defaultText;
      return;
    }
    const on = new Set([nodeEl.dataset.id]);
    const walk = (id, dir) => {
      for (const b of bands) {
        const next = dir === "up" ? b.dataset.b : b.dataset.a;
        const prev = dir === "up" ? b.dataset.a : b.dataset.b;
        if (next === id && !on.has(prev)) { on.add(prev); walk(prev, dir); }
      }
    };
    walk(nodeEl.dataset.id, "up");
    walk(nodeEl.dataset.id, "down");
    svg.classList.add("tracing");
    nodes.forEach((n) => n.classList.toggle("on", on.has(n.dataset.id)));
    bands.forEach((b) => b.classList.toggle("on", on.has(b.dataset.a) && on.has(b.dataset.b)));
    if (readout) {
      const rank = nodeEl.dataset.rankTitle || "";
      const isSpecies = rank === "Genus" || rank === "Species";
      const taxonCls = isSpecies && nodeEl.dataset.kind === "taxon" ? ' class="taxon-name"' : "";
      readout.innerHTML = `${escHtml(rank)}: <strong${taxonCls}>${escHtml(nodeEl.dataset.name || "")}</strong>, p=${escHtml(nodeEl.dataset.p || "")}`;
    }
  };
  host.addEventListener("pointerover", (e) => {
    const n = e.target.closest ? e.target.closest(".node") : null;
    if (n && host.contains(n)) trace(n);
  });
  host.addEventListener("pointerout", (e) => {
    if (e.pointerType === "touch") return; // tapping keeps the trace until another tap
    const n = e.target.closest ? e.target.closest(".node") : null;
    const to = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest(".node") : null;
    if (n && (!to || !host.contains(to))) trace(null);
  });
  host.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "touch") return;
    trace(null);
  });
  // Touch: a tap outside any taxon clears the pinned trace.
  host.addEventListener("pointerdown", (e) => {
    const n = e.target.closest ? e.target.closest(".node") : null;
    if (!n || !host.contains(n)) trace(null);
  });
}

let flowFramePending = false;

// Slider events arrive faster than the plot renders, so draw once per frame with the latest value.
function onFlowSlider(slider) {
  if (flowFramePending) return;
  flowFramePending = true;
  requestAnimationFrame(() => {
    flowFramePending = false;
    if (!slider.isConnected) return;
    state.flowK = Number(slider.value);
    syncFlowLabel(slider);
    renderFlow(findSample(state.selectedId));
  });
}

// ------------------------------------------------------------------ settings view

function cacheLimitOptionsHtml() {
  return CACHE_LIMIT_OPTIONS.map((n) => {
    const label = n === 0 ? "Off (0 genomes)" : `${n} genome${n === 1 ? "" : "s"}${n === DEFAULT_CACHE_PREFS.pipelineLimit ? " (default)" : ""}`;
    return `<option value="${n}"${n === state.cachePrefs.pipelineLimit ? " selected" : ""}>${label}</option>`;
  }).join("");
}

function settingsHtml() {
  const confidenceInput = (key, attrs, label, mode) => `<input class="input num confidence-input" type="number" id="confidence-${key}" data-confidence="${key}" data-fk="confidence-${key}" ${attrs} inputmode="${mode}" aria-label="${label}" aria-describedby="confidence-error" value="${escHtml(state.confidenceDraft[key])}"${state.confidenceErrors[key] ? ' aria-invalid="true"' : ""}>`;
  const models = Object.entries(MODEL_COPY).map(([id, { name, size, species, genus }]) => `
    <tr>
      <td><button type="button" class="model-link" data-act="open-model" data-model="${id}">${escHtml(name)}</button> <span class="model-id mono">${escHtml(MODELS[id].label)}</span></td>
      <td class="r num">${size}</td><td class="r num">${speciesCanPredictText()}</td><td class="r num">${species}</td><td class="r num">${genus}</td>
    </tr>`).join("");
  return `
    <div class="pane settings">
      <button type="button" class="back-link" data-act="back">← Back</button>
      <h1 ${titleAttrs}>Settings &amp; about</h1>
      <p class="about-text">This is <strong>BarbetWeb</strong>, the <strong>WebAssembly (WASM)</strong> version of <a href="https://github.com/houndry/barbet" target="_blank" rel="noopener noreferrer">Barbet</a> that runs compressed Barbet models entirely in your browser. For full models with the best accuracy, use the <a href="https://github.com/houndry/barbet" target="_blank" rel="noopener noreferrer">Barbet CLI tool</a> or run on the <a href="https://portal.cpg.unimelb.edu.au/tools/barbet" target="_blank" rel="noopener noreferrer">CPG Portal</a>.</p>
      <p class="about-source"><a href="https://github.com/houndry/barbet-web" target="_blank" rel="noopener noreferrer">BarbetWeb on GitHub ↗</a></p>
      <section aria-labelledby="run-settings-title">
        <div class="section-head">
          <h2 id="run-settings-title">Run settings</h2>
          <button type="button" class="text-link" id="reset-config" data-act="reset-config">Reset to defaults</button>
        </div>
        <div class="sheet ledger">
          ${numberRowHtml("markers", "Markers", "Marker proteins embedded per genome. More is slower.", "Exact count")}
          ${numberRowHtml("repeats", "Repeats", `How many times each marker is used across the ${STACK_SIZE}-marker stacks.`, "Exact repeats")}
          ${numberRowHtml("cpuBudget", "CPU budget", "Thread budget shared by all running stages: gene prediction 1, marker search 1 per active profile DB, embedding and classifying take half (1–4). Memory is budgeted separately (about half the reported RAM, minimum 4 GB desktop / 2 GB phones).", "Exact threads")}
          ${modelRowHtml()}
        </div>
        <p class="help">Changes apply to new runs and are saved as defaults in this browser. Reset to defaults restores the built-in values.</p>
      </section>
      <section aria-labelledby="confidence-title">
        <div class="section-head">
          <h2 id="confidence-title">Confidence cutoffs</h2>
          <button type="button" class="text-link" data-act="reset-confidence">Reset cutoffs</button>
        </div>
        <div class="sheet confidence-form" role="group" aria-label="Confidence cutoffs">
          <div class="confidence-row">
            <span class="badge badge-high">High</span>
            <span class="confidence-rule">p ≥ ${confidenceInput("highP", 'min="0" max="1" step="0.01"', "High-confidence p cutoff", "decimal")} and ≥ ${confidenceInput("highMarkers", 'min="1" max="120" step="1"', "High-confidence embedded markers cutoff", "numeric")} embedded markers and stack agreement ≥ ${confidenceInput("agreeMin", 'min="0" max="1" step="0.01"', "High-confidence stack agreement cutoff", "decimal")} <span class="help">(only checked with 2+ stacks)</span></span>
          </div>
          <div class="confidence-row">
            <span class="badge badge-medium">Medium</span>
            <span class="confidence-rule">below the High cutoffs, at or above the Low cutoffs</span>
          </div>
          <div class="confidence-row">
            <span class="badge badge-low">Low</span>
            <span class="confidence-rule">p &lt; ${confidenceInput("lowP", 'min="0" max="1" step="0.01"', "Low-confidence p cutoff", "decimal")} or &lt; ${confidenceInput("lowMarkers", 'min="0" max="120" step="1"', "Low-confidence embedded markers cutoff", "numeric")} embedded markers, or stopped with an error</span>
          </div>
        </div>
        <p class="field-error confidence-error" id="confidence-error" role="status">${escHtml(state.confidenceError)}</p>
        <p class="help">Saved in this browser. Samples are re-classified immediately; Low cutoffs must be below the High/Medium cutoffs. Agreement (matching stacks / total stacks) is a Medium-only cutoff, ignored when only one stack was classified.</p>
      </section>
      <section aria-labelledby="models-title">
        <h2 id="models-title">Models</h2>
        <div class="sheet">
          <table class="table" aria-labelledby="models-title">
            <thead><tr><th scope="col">Model</th><th scope="col" class="r">Size</th><th scope="col" class="r">Can predict</th><th scope="col" class="r">Species</th><th scope="col" class="r">Genus</th></tr></thead>
            <tbody>${models}</tbody>
          </table>
        </div>
        <p class="help">${ACCURACY_NOTE}. Taxonomy ${escHtml(TAXONOMY_NAME)}: ${escHtml(taxaSummaryText())}.</p>
      </section>
      <section aria-labelledby="cache-title">
        <div class="section-head">
          <h2 id="cache-title">Browser cache</h2>
          <button type="button" class="text-link" id="clear-cache-btn" data-act="clear-cache">Clear cache</button>
        </div>
        <dl class="sheet ledger">
          <div><dt>Models &amp; data</dt><dd class="num" id="cache-assets">Checking…</dd></div>
          <div><dt>Rerun cache</dt><dd class="num" id="cache-pipeline">Checking…</dd></div>
          <div><dt>Marker embeddings</dt><dd class="num" id="cache-embeddings">Checking…</dd></div>
          <div class="cache-limit-row">
            <dt><label for="cfg-pipeline-limit">Rerun cache limit</label></dt>
            <dd>
              <select class="input select cache-limit" id="cfg-pipeline-limit" data-cache-pref="pipelineLimit" data-fk="cfg-pipeline-limit">${cacheLimitOptionsHtml()}</select>
              <span class="help">Most recent genomes kept in IndexedDB for rerun and re-upload reuse (complete genomes ≈3 MB each, fragments far less). Lowering prunes older genomes now; 0 turns stored rerun cache off (in-memory sample caches stay until reload).</span>
            </dd>
          </div>
        </dl>
        <p class="help">Stored in this browser with IndexedDB: model weights, marker databases and taxonomy data are reused between visits, recently run genomes keep their gene predictions, marker findings and embeddings for fast reruns, and marker-protein embeddings are keyed by protein sequence so new genomes can reuse identical markers. Clear cache removes all cache stores; the next run downloads models again and recomputes genomes.</p>
      </section>
      <section aria-labelledby="runtime-title">
        <h2 id="runtime-title">Runtime</h2>
        <dl class="sheet ledger">
          <div><dt>Taxonomy tree</dt><dd class="num" id="about-tree"></dd></div>
          <div><dt>Resources</dt><dd id="resource-info">CPU budget ${resourceBudget().cpu} threads · memory budget ${formatInt(resourceBudget().memoryMb)} MB</dd></div>
          <div><dt>Sampling</dt><dd>Deterministic (seed ${SAMPLE_SEED}): the same genome and settings give the same markers, stacks and probabilities.</dd></div>
          <div><dt>Processing</dt><dd>Runs locally in this browser; files are not uploaded.</dd></div>
        </dl>
      </section>
      <section aria-labelledby="keys-title">
        <h2 id="keys-title">Keyboard shortcuts</h2>
        <dl class="sheet ledger">
          <div><dt><kbd>${RUN_KEY}</kbd> <kbd>Enter</kbd></dt><dd>Run staged genomes, or add samples</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Back or close</dd></div>
          <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Select sample</dd></div>
        </dl>
      </section>
    </div>`;
}

// ------------------------------------------------------------------ intake: files step

const stagedSummary = () => {
  const { files } = state.intake;
  return `${plural(files.length, "genome")} · ${formatBytes(files.reduce((sum, { size }) => sum + size, 0))}`;
};

function filesHtml() {
  const { files, rejected, checking } = state.intake;
  const firstRun = !state.samples.length;
  return `
    <form class="pane intake" data-step="files" aria-labelledby="view-title">
      ${firstRun ? "" : `<button type="button" class="back-link" data-act="back">← Back</button>`}
      <header class="intake-head">
        <div>
          <h1 ${titleAttrs}>Classify bacterial genomes</h1>
          <p class="intake-sub">Drop .fa, .fasta, .fna, .ffn, .txt or .gz genome assemblies. Files are not uploaded.</p>
        </div>
        ${firstRun ? `<img class="intake-dog" src="assets/barbet-dog.png" alt="" width="132" height="132">` : ""}
      </header>
      <button type="button" class="dropzone${files.length ? " is-compact" : ""}" id="dropzone" data-act="browse" data-fk="dropzone">
        <svg class="drop-i" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7M5 7l3 3 3-3M2.5 11v2.5h11V11"/></svg>
        ${files.length
          ? "<strong>Add more files</strong>"
          : `<strong>Drop FASTA files here, or click to browse</strong><span>Nucleotide assemblies: <span class="mono">.fa .fasta .fna .ffn .txt</span>, gzipped (<span class="mono">.gz</span>) too</span>`}
      </button>
      ${!files.length && firstRun ? `<p class="intake-note">This is <strong>BarbetWeb</strong>, the <strong>WebAssembly (WASM)</strong> version of <a href="https://github.com/houndry/barbet" target="_blank" rel="noopener noreferrer">Barbet</a> that runs compressed Barbet models entirely in your browser. For full models with the best accuracy, use the <a href="https://github.com/houndry/barbet" target="_blank" rel="noopener noreferrer">Barbet CLI tool</a> or run on the <a href="https://portal.cpg.unimelb.edu.au/tools/barbet" target="_blank" rel="noopener noreferrer">CPG Portal</a>.</p>` : ""}
      ${checking ? `<p class="help">Checking ${plural(checking, "file")}…</p>` : ""}
      ${rejected.length ? `
        <ul class="rejected" aria-label="Files not added">${rejected.map(({ name, reason, skipped }) => `
          <li${skipped ? ` class="is-skipped"` : ""}><b class="mono">${escHtml(name)}</b> ${escHtml(reason)}</li>`).join("")}
        </ul>` : ""}
      ${files.length ? `
        <section aria-labelledby="staged-title">
          <div class="section-head">
            <h2 class="num" id="staged-title">${stagedSummary()}</h2>
            <button type="button" class="text-link" data-act="clear-files">Clear all</button>
          </div>
          <ul class="staged" id="staged">${files.map(({ id, displayName, size }) => `
            <li>
              <span class="mono staged-name" title="${escHtml(displayName)}">${escHtml(displayName)}</span>
              <span class="help num">${formatBytes(size)}</span>
              <button type="button" class="icon-btn" data-act="unstage" data-id="${id}" data-fk="unstage-${id}" aria-label="Remove ${escHtml(displayName)}">×</button>
            </li>`).join("")}
          </ul>
        </section>
        <footer class="intake-foot">
          <div class="foot-settings" role="group" aria-label="Run settings">
            <label class="foot-field"><span>Model</span><select class="input select" id="cfg-model" data-config="model" data-fk="cfg-model" aria-label="Model">${modelSelectHtml()}</select></label>
            <label class="foot-field"><span>Markers</span><input class="input num" type="number" id="cfg-markers" data-config="markers" data-fk="cfg-markers" min="${CONFIG_RANGE.markers.min}" max="${CONFIG_RANGE.markers.max}" step="1" inputmode="numeric" aria-label="Markers per genome (${CONFIG_RANGE.markers.min} to ${CONFIG_RANGE.markers.max})" aria-describedby="run-hint"></label>
            <label class="foot-field"><span>CPU</span><input class="input num" type="number" id="cfg-cpuBudget" data-config="cpuBudget" data-fk="cfg-cpuBudget" min="${CONFIG_RANGE.cpuBudget.min}" max="${CONFIG_RANGE.cpuBudget.max}" step="1" inputmode="numeric" aria-label="CPU budget in threads (${CONFIG_RANGE.cpuBudget.min} to ${CONFIG_RANGE.cpuBudget.max})" aria-describedby="run-hint"></label>
            <button type="button" class="text-link" data-act="settings">All settings</button>
          </div>
          <span class="run-hint" id="run-hint" role="status"></span>
          <button type="submit" class="btn btn-primary" id="run-btn" data-fk="run" aria-describedby="run-hint">Run genomes</button>
        </footer>` : ""}
    </form>`;
}

// True when any non-header line contains something other than whitespace.
function hasSequence(text) {
  return /^(?!>)[^\S\r\n]*\S/m.test(text);
}

const GZIP_MAGIC = [0x1f, 0x8b];
const GZIP_ERROR = "Could not decompress gzip file — it may be truncated or corrupt.";

async function isGzipFile(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    return head[0] === GZIP_MAGIC[0] && head[1] === GZIP_MAGIC[1];
  } catch {
    return false;
  }
}

// BGZF (bgzip) = concatenated independent gzip blocks; each block header carries a "BC" extra field.
function isBgzipBytes(bytes) {
  return bytes.length >= 18 && (bytes[3] & 4) !== 0 && bytes[12] === 66 && bytes[13] === 67;
}

async function gunzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length) { parts.push(value); total += value.length; }
    }
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// DecompressionStream rejects multi-member gzip (all bgzip output), so unpack block by block.
async function gunzipBgzipBytes(bytes) {
  const decoder = new TextDecoder();
  let text = "";
  for (let o = 0; o < bytes.length;) {
    if (o + 18 > bytes.length) throw new Error(GZIP_ERROR);
    const size = (bytes[o + 16] | (bytes[o + 17] << 8)) + 1;
    if (size < 26 || o + size > bytes.length) throw new Error(GZIP_ERROR);
    const block = await gunzipBytes(bytes.subarray(o, o + size));
    if (block.length) text += decoder.decode(block, { stream: true });
    o += size;
  }
  return text + decoder.decode();
}

// Full text of a staged file, transparently decompressing gzip / bgzip (.gz) in the browser.
async function readGenomeText(file) {
  if (!(await isGzipFile(file))) return file.text();
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress gzip files; expand the file first.");
  }
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    throw new Error("Could not read the compressed file.");
  }
  try {
    return isBgzipBytes(bytes) ? await gunzipBgzipBytes(bytes) : new TextDecoder().decode(await gunzipBytes(bytes));
  } catch (err) {
    if (/decompress gzip/i.test(String((err && err.message) || ""))) throw err;
    throw new Error(GZIP_ERROR);
  }
}

// Decoded start of a file for format sniffing — decompressed when the file is gzip / bgzip.
async function gzipSniffText(file) {
  const head = new Uint8Array(await file.slice(0, 20).arrayBuffer());
  if (isBgzipBytes(head)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoder = new TextDecoder();
    let text = "";
    for (let o = 0; o < bytes.length && text.length < SNIFF_BYTES;) {
      if (o + 18 > bytes.length) throw new Error(GZIP_ERROR);
      const size = (bytes[o + 16] | (bytes[o + 17] << 8)) + 1;
      if (size < 26 || o + size > bytes.length) throw new Error(GZIP_ERROR);
      const block = await gunzipBytes(bytes.subarray(o, o + size));
      if (block.length) text += decoder.decode(block, { stream: true });
      o += size;
    }
    return text.slice(0, SNIFF_BYTES);
  }
  // Regular gzip: accumulate decompressed chunks until the sniff window is full (one deflate
  // chunk may be smaller than the window) or the stream ends.
  const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < SNIFF_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value || !value.length) break;
      const take = value.length > SNIFF_BYTES - total ? value.subarray(0, SNIFF_BYTES - total) : value;
      chunks.push(take);
      total += take.length;
    }
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return new TextDecoder().decode(out);
}

async function sniffText(file) {
  if (!(await isGzipFile(file))) {
    return new TextDecoder().decode(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
  }
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot decompress gzip files; expand the file first.");
  try {
    return await gzipSniffText(file);
  } catch (err) {
    if (/decompress gzip/i.test(String((err && err.message) || ""))) throw err;
    throw new Error(GZIP_ERROR);
  }
}

// Returns why a file cannot be staged, or "" when it is acceptable. Only the start of the file is
// read here (gzip is decompressed for the sniff); processSample checks the whole sequence.
async function fileRejection(file) {
  if (!file.size) return "File is empty.";
  let text;
  try {
    text = await sniffText(file);
  } catch (err) {
    const msg = errorMessage(err);
    return /decompress gzip/i.test(msg) ? msg : `Could not read file: ${msg}`;
  }
  if (text.includes("\u0000")) return "Not a text FASTA file. Unzip it first.";
  if (!hasSequence(text)) return "Contains no sequence.";
  return isNucleotideFasta(text) ? "" : PROTEIN_ERROR;
}

// Gives staged files that share a name with a sample or with each other a "(2)", "(3)", ... label.
function labelStagedFiles() {
  const taken = new Set(state.samples.map((sample) => sample.displayName));
  for (const entry of state.intake.files) {
    let label = entry.name;
    for (let n = 2; taken.has(label); n += 1) label = `${entry.name} (${n})`;
    entry.displayName = label;
    taken.add(label);
  }
}

let stageGeneration = 0;

async function stageFiles(fileList) {
  // Copy synchronously: the FileList is emptied once the event handler returns.
  const files = Array.from(fileList);
  if (!files.length) return;
  const { intake } = state;
  if ($("export").open) $("export").close();
  if (!intake.open) showFiles();
  if (!intake.checking) intake.rejected = [];
  const gen = stageGeneration;
  intake.checking += files.length;
  render();
  const reasons = await Promise.all(files.map(fileRejection));
  intake.checking = Math.max(0, intake.checking - files.length);
  if (gen !== stageGeneration) { render(); return; } // the user cleared the list while files were checked

  const fileKey = ({ name, size }) => `${size}/${name}`;
  const have = new Set(intake.files.map(fileKey));
  let added = 0;
  let skipped = 0;
  files.forEach((file, i) => {
    const { name, size } = file;
    if (reasons[i]) {
      intake.rejected.push({ name, reason: reasons[i], skipped: false });
    } else if (have.has(fileKey(file))) {
      intake.rejected.push({ name, reason: "Already added", skipped: true });
      skipped += 1;
    } else {
      have.add(fileKey(file));
      intake.files.push({ id: state.nextFileId++, file, name, size, displayName: name });
      added += 1;
    }
  });
  labelStagedFiles();
  render();

  const refused = files.length - added - skipped;
  const summary = [
    added && `${plural(added, "file")} added`,
    skipped && `${formatInt(skipped)} already added`,
    refused && `${formatInt(refused)} can't be used`,
  ].filter(Boolean).join(", ");
  if (intake.open) {
    announce(summary);
    if (added) $("run-btn")?.focus();
  } else {
    toast(refused ? `${summary}. See the Files view.` : summary, refused ? "error" : "info");
  }
}

function unstage(id) {
  const { files } = state.intake;
  const at = files.findIndex((entry) => entry.id === id);
  files.splice(at, 1);
  labelStagedFiles();
  render();
  // The focused button was just removed; move focus to its neighbour.
  const buttons = document.querySelectorAll("#staged button");
  (buttons[Math.min(at, buttons.length - 1)] || $("dropzone")).focus();
}

function clearFiles() {
  stageGeneration += 1;
  state.intake.checking = 0;
  state.intake.files = [];
  state.intake.rejected = [];
  render();
  $("dropzone").focus();
  announce("All files removed");
}

// ------------------------------------------------------------------ run settings (Settings page + footer)

function draftErrors() {
  const errors = {};
  for (const [key, { min, max }] of Object.entries(CONFIG_RANGE)) {
    const raw = state.intake.draft[key].trim();
    const n = Number(raw);
    if (!raw || !Number.isInteger(n) || n < min || n > max) errors[key] = `Enter ${min} to ${max}`;
  }
  return errors;
}

const draftConfig = () => ({
  markers: Number(state.intake.draft.markers),
  repeats: Number(state.intake.draft.repeats),
  cpuBudget: Number(state.intake.draft.cpuBudget),
  model: normalizeModel(state.intake.draft.model),
});

const isDraftValid = () => !Object.keys(draftErrors()).length;
const canRun = () => state.intake.files.length > 0 && !state.intake.checking && isDraftValid();

function numberRowHtml(key, title, desc, exactLabel) {
  const { min, max } = CONFIG_RANGE[key];
  const saved = state.defaults[key];
  // The saved default is tagged "Default" in place of the preset's own name.
  const presets = PRESETS[key].map(([value, tag]) => `
    <button type="button" class="preset-btn num" data-act="preset" data-key="${key}" data-value="${value}" data-fk="preset-${key}-${value}" aria-pressed="false">${value} <span class="preset-tag">${value === saved ? "Default" : tag}</span></button>`).join("");
  return `
    <div role="group" aria-labelledby="cfg-${key}-title">
      <div class="run-label"><h3 id="cfg-${key}-title">${title}</h3><span class="badge badge-neutral num" id="cfg-${key}-default">Default ${saved}</span></div>
      <div class="run-body">
        <div class="preset-row" role="group" aria-label="${title} presets">${presets}</div>
        <div class="run-exact">
          <label for="cfg-${key}">${exactLabel} <span class="help num">${min}–${max}</span></label>
          <input class="input num" type="number" id="cfg-${key}" data-config="${key}" data-fk="cfg-${key}" min="${min}" max="${max}" step="1" inputmode="numeric" aria-describedby="cfg-${key}-error">
        </div>
        <p class="help">${desc}</p>
        <p class="field-error num" id="cfg-${key}-error"></p>
      </div>
    </div>`;
}

// Compact model select for the Files footer; the full model list lives on the Settings page.
function modelSelectHtml() {
  return Object.entries(MODEL_COPY).map(([id]) => {
    const blocked = IS_MOBILE && id !== "rank1024_int8";
    return `<option value="${id}"${blocked ? " disabled" : ""}>${escHtml(modelOptionText(id))}${blocked ? " — desktop only" : ""}</option>`;
  }).join("");
}

function modelRowHtml() {
  const defaultModel = state.defaults.model;
  const models = Object.entries(MODEL_COPY).map(([id, { name, size, species, genus, trait }]) => {
    const blocked = IS_MOBILE && id !== "rank1024_int8";
    const title = modelOptionText(id);
    return `
    <div class="model-row">
      <label class="model-option${blocked ? " is-disabled" : ""}">
        <input type="radio" name="model" value="${id}" data-config="model" data-fk="model-${id}"${blocked ? " disabled" : ""}>
        <span class="model-body">
          <span><strong>${escHtml(title)}</strong> <span class="help num" data-model-meta="${id}">${escHtml(modelMetaText(id, id === defaultModel))}</span></span>
          <span class="model-id mono">${escHtml(MODELS[id].label)}</span>
          ${blocked ? `<span class="help">Needs a desktop browser — about 2.3 GB of memory; phones run out of memory</span>` : ""}
        </span>
        <span class="model-acc num">Species ${species} · Genus ${genus}</span>
      </label>
      <button type="button" class="text-link" data-act="open-model" data-model="${id}" data-fk="model-card-${id}" aria-label="${escHtml(name)} model card">Model card</button>
    </div>`;
  }).join("");
  return `
    <div role="group" aria-labelledby="cfg-model-title">
      <div class="run-label"><h3 id="cfg-model-title">Model</h3><span class="badge badge-neutral" id="cfg-model-default">Default ${escHtml(MODEL_COPY[defaultModel].name)}</span></div>
      <div>
        <div class="model-options" role="radiogroup" aria-labelledby="cfg-model-title">${models}</div>
        <p class="help">Default: Distilled (fast, 73 MB). Alternatives: Full 4-bit (more accurate, 233 MB), Full 8-bit (higher accuracy, 469 MB) and Full int8 (most accurate, 436 MB). All models predict ${escHtml(speciesCanPredictText())} with ${escHtml(TAXONOMY_NAME)}. ${ACCURACY_NOTE}.</p>
      </div>
    </div>`;
}

// Syncs the draft config into whichever controls are on screen (Files footer or Settings page).
function patchConfigure() {
  const { files, checking, draft } = state.intake;
  const errors = draftErrors();
  const selectedModel = normalizeModel(draft.model);
  document.querySelectorAll('input[name="model"]').forEach((radio) => { radio.checked = radio.value === selectedModel; });
  const modelSelect = $("cfg-model");
  if (modelSelect) modelSelect.value = selectedModel;
  for (const key of Object.keys(CONFIG_RANGE)) {
    const input = $(`cfg-${key}`);
    if (input) {
      if (input.value !== draft[key]) input.value = draft[key];
      if (errors[key]) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    const err = $(`cfg-${key}-error`);
    if (err) setText(err, errors[key] || "");
  }
  document.querySelectorAll(".preset-btn").forEach((button) => {
    const { key, value } = button.dataset;
    button.setAttribute("aria-pressed", String(!errors[key] && Number(draft[key]) === Number(value)));
    const tag = button.querySelector(".preset-tag");
    const preset = PRESETS[key]?.find(([v]) => v === Number(value));
    if (tag && preset) setText(tag, Number(value) === Number(state.defaults[key]) ? "Default" : preset[1]);
  });
  for (const key of Object.keys(CONFIG_RANGE)) {
    const badge = $(`cfg-${key}-default`);
    if (badge) setText(badge, `Default ${state.defaults[key]}`);
  }
  const modelBadge = $("cfg-model-default");
  if (modelBadge) setText(modelBadge, `Default ${MODEL_COPY[state.defaults.model]?.name || ""}`);
  document.querySelectorAll("[data-model-meta]").forEach((meta) => {
    const id = meta.dataset.modelMeta;
    if (!MODEL_COPY[id]) return;
    setText(meta, modelMetaText(id, id === state.defaults.model));
  });
  setCpuBudget(clampSetting("cpuBudget", draft.cpuBudget));
  const ri = $("resource-info");
  if (ri) {
    const b = resourceBudget();
    setText(ri, `CPU budget ${b.cpu} threads · memory budget ${formatInt(b.memoryMb)} MB`);
  }
  const valid = isDraftValid();
  const reset = $("reset-config");
  if (reset) reset.hidden = Object.entries(draftFrom(normalizeConfig({ ...DEFAULT_CONFIG }))).every(([key, value]) => draft[key] === value);

  const hintEl = $("run-hint");
  if (hintEl) {
    let hint = "";
    const firstError = Object.values(errors)[0];
    if (checking) hint = `Checking ${plural(checking, "file")}…`;
    else if (firstError) hint = firstError;
    else if (!files.length) hint = "Add files first";
    else if (valid) {
      const ahead = state.samples.filter(isActive).length;
      if (ahead) hint = `Queues behind ${plural(ahead, "sample")}`;
    }
    setText(hintEl, hint);
  }
  const runBtn = $("run-btn");
  if (runBtn) {
    runBtn.disabled = !canRun();
    setText(runBtn, files.length ? `Run ${plural(files.length, "genome")}` : "Run genomes");
  }
}

function patchConfidenceForm() {
  document.querySelectorAll("[data-confidence]").forEach((input) => {
    if (state.confidenceErrors[input.dataset.confidence]) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  });
  const err = $("confidence-error");
  if (err) setText(err, state.confidenceError);
}

function onConfidenceInput(el) {
  const key = el.dataset.confidence;
  state.confidenceDraft[key] = el.value;
  const parsed = validateConfidenceDraft(state.confidenceDraft);
  state.confidenceError = parsed.message;
  state.confidenceErrors = parsed.errors;
  if (parsed.ok) {
    state.confidence = parsed.confidence;
    saveConfidence(state.confidence);
    renderSide(filteredSamples(), confidenceCounts()); // re-classify the sample list live
  }
  patchConfidenceForm();
}

function resetConfidence() {
  state.confidence = { ...DEFAULT_CONFIDENCE };
  state.confidenceDraft = confidenceDraftFrom(state.confidence);
  state.confidenceErrors = {};
  state.confidenceError = "";
  saveConfidence(state.confidence);
  document.querySelectorAll("[data-confidence]").forEach((input) => { input.value = state.confidenceDraft[input.dataset.confidence]; });
  patchConfidenceForm();
  renderSide(filteredSamples(), confidenceCounts());
  toast("Confidence cutoffs reset", "success");
}

async function renderCacheInfo() {
  const assetsEl = $("cache-assets");
  const pipelineEl = $("cache-pipeline");
  const embeddingsEl = $("cache-embeddings");
  if (!assetsEl || !pipelineEl || !embeddingsEl) return;
  const btn = $("clear-cache-btn");
  const cache = globalThis.BarbetCache;
  if (!cache || !cache.isSupported) {
    setText(assetsEl, "Unavailable");
    setText(pipelineEl, "Unavailable");
    setText(embeddingsEl, "Unavailable");
    if (btn) btn.disabled = true;
    return;
  }
  try {
    const s = await cache.stats();
    if (!$("cache-assets")) return;
    setText($("cache-assets"), s.assets.count ? `${plural(s.assets.count, "file")} · ${formatBytes(s.assets.bytes)}` : "Empty");
    setText($("cache-pipeline"), s.pipeline.count ? `${plural(s.pipeline.count, "genome")} · ${formatBytes(s.pipeline.bytes)}` : "Empty");
    setText($("cache-embeddings"), s.embeddings?.count ? `${plural(s.embeddings.count, "protein")} · ${formatBytes(s.embeddings.bytes)}` : "Empty");
    if ($("clear-cache-btn")) $("clear-cache-btn").disabled = !(s.assets.count || s.pipeline.count || s.embeddings?.count);
  } catch (err) {
    if ($("cache-assets")) {
      setText($("cache-assets"), "Unavailable");
      setText($("cache-pipeline"), "Unavailable");
      setText($("cache-embeddings"), "Unavailable");
    }
  }
}

async function applyPipelineCacheLimit() {
  const limit = state.cachePrefs.pipelineLimit;
  const cache = globalThis.BarbetCache;
  if (cache && typeof cache.prunePipeline === "function") {
    try { await cache.prunePipeline(limit); } catch { /* storage blocked/quota */ }
  }
  if (settingsOpen()) await renderCacheInfo();
}

async function clearBrowserCache() {
  const cache = globalThis.BarbetCache;
  if (!cache || !cache.isSupported) return;
  const btn = $("clear-cache-btn");
  if (btn) btn.disabled = true;
  try {
    await cache.clear();
    for (const sample of state.samples) sample.cache = {};
    for (const entry of state.intake.files) if (entry.cache) entry.cache = {};
    const busy = state.processing || state.samples.some(isActive);
    if (!busy) {
      clearRuntimeCache();
    }
    toast(busy ? "Stored cache cleared; loaded models stay until the run finishes" : "Browser cache cleared", "success");
    announce("Browser cache cleared");
  } catch (err) {
    toast(`Could not clear cache: ${errorMessage(err)}`, "error");
  } finally {
    void renderCacheInfo();
  }
}

function persistDefaults() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.defaults));
  } catch {
    // Storage blocked: the defaults still apply until the page closes.
  }
}

// Run settings are their own default: every valid change persists immediately.
function syncDefaultsFromDraft() {
  if (!isDraftValid()) return false;
  const next = draftConfig();
  const cur = state.defaults;
  if (cur.markers === next.markers && cur.repeats === next.repeats
    && cur.cpuBudget === next.cpuBudget && cur.model === next.model) return false;
  state.defaults = next;
  persistDefaults();
  return true;
}

function resetConfig() {
  state.defaults = normalizeConfig({ ...DEFAULT_CONFIG });
  persistDefaults();
  state.intake.draft = draftFrom(state.defaults);
  patchConfigure();
  toast("Run settings reset to defaults", "success");
  focusTitle(); // the button is gone at the built-in defaults
}

// Everything a run writes to a sample.
const freshRun = () => ({
  status: "queued", // queued | running | done | error
  stageIndex: -1, // furthest stage reached, index into STAGES
  stageNotes: {}, // stage key -> latest count, as text
  stageFracs: {}, // stage key -> measured share done, for stages that report one
  stageStartTimes: {}, // stage key -> wall clock when the stage started
  stagePhaseStarts: {}, // stage key -> wall clock when the stage's current work phase started
  stageDurations: {}, // stage key -> completed duration in ms
  stageDownloads: {}, // stage key -> true while its note is an asset-download byte count
  preloadStages: {}, // stage keys whose asset download fills the bar before the stage starts
  progressMsg: "",
  startedAt: null,
  elapsedMs: null,
  error: null,
  result: null,
});

function startRun() {
  if (!canRun()) return;
  const config = draftConfig();
  const busy = state.samples.some(isActive);
  const added = state.intake.files.map(({ file, name, displayName, size, cache: stagedCache, cacheSource: stagedCacheSource, genomeKey: stagedKey, sequenceKey: stagedSeqKey }) => ({
    id: state.nextSampleId++,
    fileName: name,
    displayName,
    size,
    file, // kept for Rerun
    cache: stagedCache || {}, // memoized gene predictions, marker hits and embeddings
    cacheSource: stagedCacheSource || null,
    genomeKey: stagedKey || null,
    sequenceKey: stagedSeqKey || null,
    ...config,
    ...freshRun(),
  }));
  state.samples.push(...added);
  state.intake.files = [];
  state.intake.rejected = [];
  if (!filteredSamples().includes(added[0])) clearFilters();
  state.selectedId = added.length === 1 && !busy ? added[0].id : null;
  go("", { replace: true });
  announce(`${plural(added.length, "genome")} queued`);
  void processQueue();
}

// Adds a sample's original file back to the /new page, carrying its pipeline memo so the rerun
// can reuse predicted proteins, marker search results and embeddings that are still in memory.
function rerunSample(id) {
  const sample = findSample(id);
  if (!sample || !sample.file) {
    toast("The original file is unavailable to rerun.", "error");
    return;
  }
  if ($("export").open) $("export").close();
  const draft = state.intake.draft;
  draft.markers = String(sample.markers);
  draft.repeats = String(sample.repeats);
  draft.model = normalizeModel(sample.model);
  state.intake.files.push({
    id: state.nextFileId++,
    file: sample.file,
    name: sample.fileName,
    displayName: sample.displayName,
    size: sample.size,
    cache: sample.cache || {},
    cacheSource: sample.cache?.prots?.length ? "memory" : null,
    genomeKey: sample.genomeKey || null,
    sequenceKey: sample.sequenceKey || null,
  });
  labelStagedFiles();
  if (state.intake.open) {
    render();
  } else {
    go(HASH.files);
  }
  $("run-btn")?.focus();
  announce(`${sample.displayName} added to the Files list`);
}

function removeSample(sample) {
  state.samples.splice(state.samples.indexOf(sample), 1);
  state.selectedId = null;
  if (!state.samples.length) clearFilters();
  showView();
  announce(`${sample.displayName} removed`);
}

// ------------------------------------------------------------------ queue / processing

async function processQueue() {
  if (state.processing) return; // the running loop picks up new samples
  state.processing = true;
  const clock = setInterval(updateElapsed, 1000);
  const liveClock = setInterval(updateLiveLane, 250);
  const processed = new Set(); // finished samples for the completion toast
  const tasks = new Set();
  const launch = (sample) => {
    const task = processSample(sample)
      .catch((err) => { failSample(sample, errorMessage(err)); })
      .finally(() => { processed.add(sample); tasks.delete(task); });
    tasks.add(task);
  };
  try {
    for (;;) {
      const cpu = clampSetting("cpuBudget", state.intake.draft.cpuBudget);
      setCpuBudget(cpu);
      // The resource scheduler interleaves stages; the queue only caps how many genomes are in flight
      // at once (one on phones, up to the CPU budget on desktops so up to N gene-prediction jobs can run).
      const maxActive = IS_MOBILE ? 1 : cpu;
      const free = Math.max(0, maxActive - tasks.size);
      if (free > 0) {
        const next = state.samples.filter((sample) => sample.status === "queued").slice(0, free);
        next.forEach(launch);
        if (next.length) continue;
      }
      if (!tasks.size) break;
      await Promise.race([...tasks]);
    }
  } finally {
    state.processing = false;
    clearInterval(clock);
    clearInterval(liveClock);
  }
  const count = (level) => [...processed].filter((sample) => confidenceOf(sample) === level).length;
  const failed = count("low");
  toast(
    `Run complete: ${count("high")} high, ${count("medium")} medium, ${failed} low confidence`,
    failed ? "info" : "success"
  );
}

// ------------------------------------------------------------------ persisted rerun cache

async function digestKey(prefix, text) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return `${prefix}:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  } catch (err) {
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
    }
    return `${prefix}f:${text.length}:${h1.toString(16)}:${h2.toString(16)}`;
  }
}

// Pipeline memo key: raw file text (includes FASTA headers/line wrapping).
async function genomeCacheKey(text) {
  return digestKey("g1", text);
}

// Sequence identity key for grouping: normalized nucleotides only (ignores FASTA headers, line
// wrapping, case, and whitespace), so re-wrapped or renamed copies of the same assembly group
// together and different-model runs can be compared.
async function sequenceKeyForGenome(text) {
  const sequence = text
    .split(/\r?\n/)
    .filter((line) => !line.startsWith(">"))
    .join("")
    .replace(/\s+/g, "")
    .toUpperCase();
  return digestKey("s1", sequence);
}

function serializePipelineMemo(cache) {
  if (!cache || !Array.isArray(cache.prots) || !cache.prots.length || !cache.prodigalMode) return null;
  const embeddings = cache.embeddings instanceof Map
    ? [...cache.embeddings.entries()].map(([stem, e]) => ({ stem, v: e.v, len: e.len }))
    : [];
  return {
    prodigalMode: cache.prodigalMode,
    prots: cache.prots,
    chunksFound: Array.isArray(cache.chunksFound) ? cache.chunksFound : [],
    embeddings,
  };
}

function deserializePipelineMemo(memo) {
  if (!memo || !Array.isArray(memo.prots) || !memo.prots.length || !memo.prodigalMode) return null;
  const embeddings = new Map();
  for (const e of Array.isArray(memo.embeddings) ? memo.embeddings : []) {
    if (!e || typeof e.stem !== "string" || !e.v) continue;
    const v = e.v instanceof Float32Array ? e.v : new Float32Array(e.v);
    embeddings.set(e.stem, { v, len: Number(e.len) || 0 });
  }
  return {
    prodigalMode: memo.prodigalMode,
    prots: memo.prots,
    chunksFound: Array.isArray(memo.chunksFound) ? memo.chunksFound : [],
    embeddings,
  };
}

function memoByteSize(cache) {
  let bytes = 0;
  for (const [id, seq] of cache.prots || []) bytes += 2 * ((id?.length || 0) + (seq?.length || 0));
  for (const list of cache.chunksFound || []) {
    for (const m of list || []) bytes += 2 * ((m.stem?.length || 0) + (m.seq?.length || 0));
  }
  const values = cache.embeddings instanceof Map ? cache.embeddings.values() : (cache.embeddings || []);
  for (const e of values) bytes += e?.v?.byteLength || 0;
  return bytes;
}

async function loadPersistedPipeline(key) {
  const cache = globalThis.BarbetCache;
  if (!cache || !key || state.cachePrefs.pipelineLimit <= 0) return null;
  try {
    const rec = await cache.getPipeline(key);
    return deserializePipelineMemo(rec?.memo);
  } catch (err) {
    return null;
  }
}

async function persistPipelineCache(sample) {
  const cache = globalThis.BarbetCache;
  const limit = state.cachePrefs.pipelineLimit;
  if (!cache || !sample || !sample.genomeKey || limit <= 0) return;
  const memo = serializePipelineMemo(sample.cache);
  if (!memo) return;
  try {
    await cache.putPipeline({
      key: sample.genomeKey,
      name: sample.fileName,
      updatedAt: Date.now(),
      bytes: memoByteSize(memo),
      memo,
    }, limit);
    if (settingsOpen()) void renderCacheInfo();
  } catch (err) {
    // Quota/blocked IndexedDB: keep the in-memory memo for this session.
  }
}

async function processSample(sample) {
  sample.status = "running";
  sample.progressMsg = "Reading file…";
  sample.startedAt = performance.now();
  render();

  let text;
  try {
    text = await readGenomeText(sample.file);
  } catch (err) {
    failSample(sample, /could not decompress/i.test(String(err && err.message)) ? errorMessage(err) : `Could not read file: ${errorMessage(err)}`);
    return;
  }
  if (!hasSequence(text)) {
    failSample(sample, "File is empty or contains no FASTA sequence");
    return;
  }
  if (!isNucleotideFasta(text)) {
    failSample(sample, PROTEIN_ERROR);
    return;
  }

  if (!sample.genomeKey) sample.genomeKey = await genomeCacheKey(text);
  if (!sample.sequenceKey) sample.sequenceKey = await sequenceKeyForGenome(text);
  if (!sample.cache?.prots?.length && !sample.cache?.chunksFound?.length) {
    const saved = await loadPersistedPipeline(sample.genomeKey);
    if (saved) {
      sample.cache = saved;
      sample.cacheSource = "indexeddb";
    } else if (!sample.cacheSource) {
      sample.cacheSource = "fresh";
    }
  } else if (!sample.cacheSource) {
    sample.cacheSource = "memory";
  }

  sample.progressMsg = "Starting pipeline…";
  scheduleLive(sample);
  try {
    sample.result = await runSample(
      {
        genomeText: text,
        fileName: sample.fileName,
        markers: sample.markers,
        repeats: sample.repeats,
        model: sample.model,
        cache: sample.cache,
      },
      (ev) => onProgress(sample, ev)
    );
    if (sample.result && sample.result.cache) {
      sample.result.cache.geneMemoSource = sample.cacheSource || "fresh";
    }
  } catch (err) {
    failSample(sample, errorMessage(err));
    void persistPipelineCache(sample);
    return;
  }
  sample.status = "done";
  sample.elapsedMs = performance.now() - sample.startedAt;
  void persistPipelineCache(sample);
  state.unexported = true;
  pendingLive.delete(sample);
  render();
  const { dec } = sample.result;
  announce(`${sample.displayName}: ${taxonName(lastPath(dec.path))}, p ${formatP(dec.p)}, ${CONFIDENCE_LONG_LABEL[confidenceOf(sample)] || confidenceOf(sample)}`);
  // The engine loads the tree itself, so a finished sample means an earlier failure has cleared.
  if (state.treeStatus === "error") loadTaxonomyTree();
}

function failSample(sample, message) {
  sample.status = "error";
  sample.error = errorTitle(message);
  sample.elapsedMs = performance.now() - sample.startedAt;
  pendingLive.delete(sample);
  render();
  announce(`${sample.displayName} failed: ${sample.error}`);
}

function onProgress(sample, { stage, msg, loaded, total, frac, preload }) {
  const now = performance.now();
  const stageIdx = STAGES.findIndex(({ key }) => key === stage);
  const notes = sample.stageNotes;
  // Asset-download progress for a later stage (preloaded while Predicting genes runs) fills that
  // stage's own bar without moving the pipeline forward.
  if (preload) {
    if (stageIdx > sample.stageIndex) {
      sample.preloadStages[stage] = true;
      if (sample.stageStartTimes[stage] == null) sample.stageStartTimes[stage] = now;
    }
  } else {
    // Never step back: the stream's closing message reports as HMMER after ESM has started.
    const oldIndex = sample.stageIndex;
    const nextIndex = Math.max(oldIndex, stageIdx);
    if (nextIndex > oldIndex) {
      if (oldIndex >= 0) {
        const oldKey = STAGES[oldIndex].key;
        sample.stageDurations[oldKey] = Math.max(0, now - (sample.stageStartTimes[oldKey] ?? now));
      }
      for (let i = Math.max(0, oldIndex + 1); i <= nextIndex; i += 1) {
        const key = STAGES[i].key;
        if (sample.stageStartTimes[key] == null) sample.stageStartTimes[key] = now;
        // The stage's own work starts now: reset its bar and time curve so this stage's counts fill
        // it from the start, replacing any preloaded-asset download progress.
        sample.stagePhaseStarts[key] = now;
        delete sample.preloadStages[key];
        delete sample.stageNotes[key];
        delete sample.stageFracs[key];
        delete sample.stageDownloads[key];
      }
      sample.stageIndex = nextIndex;
    } else if (nextIndex >= 0 && sample.stageStartTimes[STAGES[nextIndex].key] == null) {
      const key = STAGES[nextIndex].key;
      sample.stageStartTimes[key] = now;
      sample.stagePhaseStarts[key] = now;
    }
    // Marker search continues while markers are embedded: its real end is the closing message, even
    // though the visible stage has already moved on to Embedding markers / Drawing stacks.
    if (msg.startsWith("Finding markers: finished")) {
      const start = sample.stageStartTimes.hmm;
      if (start != null) sample.stageDurations.hmm = Math.max(0, now - start);
    }
    sample.progressMsg = msg;
    // A stage message (not a byte-progress event) after download progress means the stage's own
    // work just started: reset its bar and time curve so the next step fills the same bar from the
    // start.
    if (!Number.isFinite(loaded)) {
      if (sample.stageDownloads?.[stage]) {
        delete sample.stageFracs[stage];
        sample.stagePhaseStarts[stage] = now;
      }
      delete sample.stageDownloads[stage];
    }
    const read = (pattern) => pattern.exec(msg)?.slice(1).map(Number);
    const predicted = read(/^Predicted (\d+) genes/);
    if (predicted) notes.prodigal = plural(predicted[0], "gene");
    const scanned = read(/(\d+)\/(\d+) proteins/);
    if (scanned) {
      const families = read(/(\d+) (?:marker )?families/);
      notes.hmm = `${formatInt(scanned[0])}/${plural(scanned[1], "gene")}${families ? ` · ${plural(families[0], "family", "families")}` : ""}`;
      sample.stageFracs.hmm = Math.max(sample.stageFracs.hmm ?? 0, scanned[0] / scanned[1]);
    }
    const embedded = read(/(\d+)\/(\d+) embedded/);
    if (embedded) {
      notes.esm = `${embedded[0]}/${embedded[1]}`;
      sample.stageFracs.esm = Math.max(sample.stageFracs.esm ?? 0, embedded[0] / embedded[1]);
    }
    const stacks = read(/(\d+) stacks?/);
    if (stacks) notes[stage] = plural(stacks[0], "stack");
  }
  // Download progress for the stage whose asset is being fetched (model weight bytes): the bar and
  // note fill from bytes, then the stage's own messages replace them ("reuse" the same bar).
  if (stageIdx >= 0 && Number.isFinite(loaded)) {
    sample.stageDownloads[stage] = true;
    if (Number.isFinite(total) && total > 0) {
      notes[stage] = `${formatBytes(Math.min(loaded, total))} / ${formatBytes(total)}`;
      sample.stageFracs[stage] = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : loaded / total));
    } else {
      if (Number.isFinite(frac)) sample.stageFracs[stage] = Math.max(0, Math.min(1, frac));
      if (loaded > 0) notes[stage] = formatBytes(loaded);
    }
  }
  scheduleLive(sample);
}

// Live progress is flushed at most ~10 times per second and patches only the running sample's row
// and pane, not the whole view.
const pendingLive = new Set();
let liveTimer = null;
let lastLiveFlush = 0;

function scheduleLive(sample) {
  pendingLive.add(sample);
  if (liveTimer !== null) return;
  const wait = Math.max(0, 100 - (performance.now() - lastLiveFlush));
  liveTimer = setTimeout(() => requestAnimationFrame(() => {
    liveTimer = null;
    lastLiveFlush = performance.now();
    pendingLive.forEach(updateLive);
    pendingLive.clear();
  }), wait);
}

function updateLive(sample) {
  const text = liveStageText(sample);
  setText(document.querySelector(`#opt-${sample.id} .row-sub`), text);
  const liveNote = document.querySelector(`[data-live-id="${sample.id}"]`);
  if (liveNote) {
    setText(liveNote, text);
    liveNote.title = text;
  }
  if ($("live") && state.selectedId === sample.id) renderLive(sample);
}

// ------------------------------------------------------------------ exports

// The top level holds the settings only when every sample shares them.
function buildConfigObject() {
  const { model, markers, repeats } = state.samples[0] || state.defaults;
  return {
    app: "BarbetWeb",
    exportedAt: new Date().toISOString(),
    ...(hasMixedConfigs() ? { config: "mixed" } : { model, markers, repeats }),
    taxonomy: TAXONOMY,
    confidence: { ...state.confidence },
    resources: resourceBudget(),
    stackSize: STACK_SIZE,
    seed: SAMPLE_SEED,
    models: MODELS,
    samples: state.samples.map((s) => ({
      id: s.id,
      displayName: s.displayName,
      fileName: s.fileName,
      model: normalizeModel(s.model),
      markers: s.markers,
      repeats: s.repeats,
    })),
  };
}

function configJson() {
  return JSON.stringify(buildConfigObject(), null, 2) + "\n";
}

function taxonomyTsv() {
  const header = [
    "sample", "confidence", "status", "lineage", "species", "species_p", "genus",
    "markers_embedded", "markers_found", "proteins", "agreement", "n_stacks", "time_s", "error",
  ];
  const lines = [header.join("\t")];
  for (const s of state.samples) {
    const r = s.result;
    const dec = r && r.dec ? r.dec : null;
    const path = dec && Array.isArray(dec.path) ? dec.path : [];
    const status = s.status === "done" ? "done" : s.status === "error" ? "error" : s.status;
    const confidence = s.status === "error" ? "low" : s.status === "done" ? confidenceOf(s) : "pending";
    const timeS = r && r.timings && typeof r.timings.totalMs === "number"
      ? (r.timings.totalMs / 1000).toFixed(2)
      : "";
    lines.push([
      tsvCell(s.displayName),
      confidence,
      status,
      tsvCell(path.join(";")),
      tsvCell(lastPath(path)),
      dec && typeof dec.p === "number" ? dec.p.toFixed(6) : "",
      tsvCell(path[5] || ""),
      r ? (r.markersEmbedded ?? "") : "",
      r ? (r.markersFound ?? "") : "",
      r ? (r.proteins ?? r.proteinsTotal ?? "") : "",
      r ? (r.agreement ?? "") : "",
      r ? (r.nStacks ?? "") : "",
      timeS,
      tsvCell(s.error || ""),
    ].join("\t"));
  }
  return lines.join("\n") + "\n";
}

function topTaxaTsv() {
  const lines = ["sample\trank\ttaxon\tprobability"];
  for (const s of state.samples) {
    const r = s.result;
    if (!r || !r.dec || !Array.isArray(r.dec.rankTop)) continue;
    r.dec.rankTop.forEach((top, rankIdx) => {
      const sorted = Array.isArray(top)
        ? top.slice().sort((a, b) => (b.p || 0) - (a.p || 0)).slice(0, 16)
        : [];
      for (const taxon of sorted) {
        lines.push([
          tsvCell(s.displayName),
          tsvCell(RANK_NAMES[rankIdx] || `Rank ${rankIdx + 1}`),
          tsvCell(taxon.name),
          typeof taxon.p === "number" ? taxon.p.toFixed(6) : "",
        ].join("\t"));
      }
    });
  }
  return lines.join("\n") + "\n";
}

function resultsJson() {
  const config = buildConfigObject();
  const samples = state.samples.map((s) => {
    const base = {
      id: s.id,
      displayName: s.displayName,
      fileName: s.fileName,
      status: s.status,
      confidence: s.status === "error" ? "low" : confidenceOf(s),
      model: normalizeModel(s.model),
      markers: s.markers,
      repeats: s.repeats,
    };
    const r = s.result;
    if (!r) return { ...base, error: s.error };
    const dec = r.dec ? {
      path: r.dec.path || [],
      p: r.dec.p,
      cum: r.dec.cum || [],
      rankTop: r.dec.rankTop || [],
    } : null;
    return {
      ...base,
      genomeBp: r.genomeBp,
      nStacks: r.nStacks,
      dec,
      species: dec ? lastPath(dec.path) : "",
      speciesP: dec ? dec.p : null,
      agreement: r.agreement,
      stackPredictions: r.stackPredictions || [],
      markersFound: r.markersFound,
      markersEmbedded: r.markersEmbedded,
      proteins: r.proteins,
      proteinsScanned: r.proteinsScanned,
      proteinsTotal: r.proteinsTotal,
      chunksScanned: r.chunksScanned,
      chunksTotal: r.chunksTotal,
      prodigalMode: r.prodigalMode,
      meanLen: r.meanLen,
      cache: r.cache || {},
      timings: r.timings || {},
    };
  });
  return JSON.stringify({
    app: "BarbetWeb",
    exportedAt: new Date().toISOString(),
    config,
    samples,
  }, null, 2) + "\n";
}

const TSV_MIME = "text/tab-separated-values;charset=utf-8";
const JSON_MIME = "application/json;charset=utf-8";
const EXPORT_KINDS = {
  taxonomy: {
    filename: "taxonomy.tsv", mime: TSV_MIME, build: taxonomyTsv,
    desc: "One row per sample: confidence (high/medium/low/pending), lineage, species and genus calls, marker counts, agreement, runtime and any error.",
  },
  top_taxa: {
    filename: "top_taxa.tsv", mime: TSV_MIME, build: topTaxaTsv,
    desc: "Up to 16 taxa per rank with probabilities, for each finished sample.",
  },
  results: {
    filename: "results.json", mime: JSON_MIME, build: resultsJson,
    desc: "Full results per sample: lineage, cumulative probabilities, top taxa, per-stack predictions, cache hit metrics and timings.",
  },
  config: {
    filename: "run_config.json", mime: JSON_MIME, build: configJson,
    desc: "Model configuration, run parameters and the sample list.",
  },
};

function previewText(text, maxLines = 8) {
  const lines = text.trimEnd().split("\n", maxLines + 1);
  return lines.length > maxLines ? `${lines.slice(0, maxLines).join("\n")}\n…` : lines.join("\n");
}

const countTsvRows = (text) => text.trimEnd().split("\n").length - 1;

function openExport() {
  setDrawer(false);
  renderExport();
  $("export").showModal();
}

function renderExport() {
  const total = state.samples.length;
  const finished = state.samples.filter((s) => s.status === "done" && s.result.dec.rankTop.length > 0).length;
  const disabled = (enabled) => (enabled ? "" : " disabled");
  const notice = finished ? "" : "No completed results yet. top_taxa.tsv and “Download all” become available once a sample completes.";
  const cards = Object.entries(EXPORT_KINDS).map(([kind, { filename, mime, desc, build }]) => {
    const text = build();
    const samples = plural(kind === "top_taxa" ? finished : total, "sample");
    return `
      <article class="export-card">
        <div class="export-card-head">
          <h3 class="mono">${filename}</h3>
          <button type="button" class="btn btn-small" data-act="download" data-export="${kind}" data-fk="download-${kind}" aria-label="Download ${filename}"${disabled(kind !== "top_taxa" || finished)}>Download</button>
        </div>
        <p>${desc}</p>
        <p class="help num">${mime === TSV_MIME ? `${plural(countTsvRows(text), "row")} · ` : ""}${samples}</p>
        <pre tabindex="0" data-fk="preview-${kind}" aria-label="${filename} preview">${escHtml(previewText(text))}</pre>
      </article>`;
  }).join("");
  paint($("export-body"), `
    ${notice ? `<p class="notice">${notice}</p>` : ""}
    <div class="export-grid">${cards}</div>
    <div class="export-foot">
      <span class="help">Includes every sample in this session.</span>
      <button type="button" class="btn btn-primary" data-act="download-all" data-fk="download-all"${disabled(finished)}>Download all</button>
    </div>`);
}

function downloadText(filename, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.className = "visually-hidden";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadOne(kind) {
  const { filename, mime, build } = EXPORT_KINDS[kind];
  downloadText(filename, build(), mime);
  if (kind !== "config") state.unexported = false; // run_config.json holds no results
  toast(`Downloaded ${filename}`, "success");
}

function downloadAll() {
  // Build everything up front so all files describe the same moment of a live run.
  const files = Object.values(EXPORT_KINDS).map(({ filename, mime, build }) => ({ filename, mime, text: build() }));
  state.unexported = false;
  files.forEach(({ filename, mime, text }, i) => {
    setTimeout(() => {
      downloadText(filename, text, mime);
      if (i === files.length - 1) toast(`Downloaded ${files.length} files`, "success");
    }, i * 100);
  });
}

// ------------------------------------------------------------------ navigation and focus

const narrow = matchMedia("(max-width: 1099px)"); // matches the drawer breakpoint in styles.css
const drawerOpen = () => $("shell").classList.contains("side-open");

function setDrawer(open) {
  if (open === drawerOpen()) return;
  const heldFocus = $("side").contains(document.activeElement);
  $("shell").classList.toggle("side-open", open);
  $("side-toggle").setAttribute("aria-expanded", String(open));
  // Focus stays between the drawer and the button that closes it.
  document.querySelectorAll("[data-behind-drawer]").forEach((el) => { el.inert = open; });
  if (open) ($("sample-list").hidden ? $("side-empty").querySelector("button") : $("sample-list")).focus();
  else if (heldFocus) $("side-toggle").focus();
}

function focusList() {
  const list = $("sample-list");
  (list.hidden || (narrow.matches && !drawerOpen()) ? $("main") : list).focus({ preventScroll: true });
}

const focusTitle = () => $("view-title").focus({ preventScroll: true });
const settingsOpen = () => location.hash === HASH.settings;
const modelOpen = () => location.hash === HASH.model;

// The URL hash decides the view: files | settings | workbench. Without samples the
// workbench has nothing to show, so its address shows the Files view.
function viewAt(hash) {
  if (hash === HASH.settings) return "settings";
  if (hash === HASH.model) return "model";
  // Old #/new/configure links land on the Files view (settings moved to the footer / Settings).
  return hash === HASH.files || hash === "#/new/configure" || !state.samples.length ? "files" : "workbench";
}

function syncRoute() {
  state.intake.open = viewAt(location.hash) === "files";
}

// Each history entry records the hash it was opened from, so leaving a view can go back in history
// instead of adding to it.
function setHash(hash, { replace = false } = {}) {
  if (hash === location.hash) return;
  const url = hash || location.pathname + location.search;
  if (replace) history.replaceState(null, "", url);
  else history.pushState({ from: location.hash }, "", url);
}

function showView() {
  if ($("export").open) $("export").close();
  setDrawer(false);
  render();
  $("main").scrollTop = 0;
  focusTitle();
}

function go(hash, options) {
  setHash(hash, options);
  showView();
}

function showFiles() {
  if (state.intake.open) return;
  go(HASH.files);
}

function addSamples() {
  const { intake } = state;
  // Reasons from an earlier add mean nothing without their files.
  if (!intake.open && !intake.files.length && !intake.checking) intake.rejected = [];
  showFiles();
}

// Settings -> the view before it; Files (with samples) -> the view before it; sample -> overview.
function goBack() {
  const { intake } = state;
  if (settingsOpen() || modelOpen() || (intake.open && state.samples.length)) {
    if (typeof history.state?.from === "string") history.back(); // rendered by hashchange
    else go("", { replace: true });
  } else if (!intake.open && state.selectedId !== null) {
    const inList = $("side").contains(document.activeElement);
    selectSample(null);
    if (!inList) focusTitle();
  }
}

function selectSample(id) {
  state.selectedId = id;
  setHash("");
  render();
  $("main").scrollTop = 0;
  $(`opt-${id}`)?.scrollIntoView({ block: "nearest" });
}

function moveSelection(step) {
  const visible = visibleSamples();
  if (!visible.length) return;
  const at = visible.findIndex((sample) => sample.id === state.selectedId);
  const from = at < 0 && step > 0 ? -1 : at < 0 ? visible.length : at;
  const next = visible[Math.min(visible.length - 1, Math.max(0, from + step))];
  if (next.id !== state.selectedId || settingsOpen() || state.intake.open) selectSample(next.id);
}

// ------------------------------------------------------------------ events

const ACTIONS = {
  "add-samples": addSamples,
  rerun: (el) => rerunSample(Number(el.dataset.id)),
  "clear-cache": () => { void clearBrowserCache(); },
  "sort-table": (el) => toggleTableSort(el.dataset.sort),
  "toggle-group": (el) => {
    const key = el.dataset.group;
    if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
    else state.collapsedGroups.add(key);
    renderSide(filteredSamples(), confidenceCounts());
  },
  "open-model": (el) => {
    state.modelPageId = el?.dataset?.model || null;
    if (!modelOpen()) go(HASH.model);
    else render();
  },
  back: goBack,
  export: openExport,
  settings: () => {
    if (settingsOpen()) goBack();
    else go(HASH.settings);
  },
  overview: () => {
    setDrawer(false);
    selectSample(null);
  },
  "toggle-side": () => setDrawer(!drawerOpen()),
  "retry-tree": () => loadTaxonomyTree(),
  select: (el) => {
    selectSample(Number(el.dataset.id));
    if (drawerOpen()) {
      setDrawer(false);
      $("main").focus();
    }
  },
  open: (el) => {
    selectSample(Number(el.dataset.id));
    focusList();
  },
  "filter-confidence": (el) => {
    const fromPill = Boolean(el.closest("#filters"));
    state.filter.confidence = state.filter.confidence === el.dataset.confidence ? "all" : el.dataset.confidence;
    render();
    if (fromPill) $("search").focus(); // the pill is gone
  },
  "filter-taxon": (el) => {
    const { taxon } = el.dataset;
    const fromPill = Boolean(el.closest("#filters"));
    state.filter.taxon = state.filter.taxon === taxon ? "" : taxon;
    render();
    if (fromPill) $("search").focus(); // the pill is gone
  },
  "clear-filters": () => {
    clearFilters();
    render();
    if (!narrow.matches || drawerOpen()) $("search").focus();
  },
  browse: () => $("file-input").click(),
  unstage: (el) => unstage(Number(el.dataset.id)),
  "clear-files": clearFiles,
  preset: (el) => {
    state.intake.draft[el.dataset.key] = el.dataset.value;
    syncDefaultsFromDraft();
    patchConfigure();
  },
  "reset-config": resetConfig,
  "reset-confidence": resetConfidence,
  remove: (el) => removeSample(findSample(Number(el.dataset.id))),
  "close-dialog": (el) => el.closest("dialog").close(),
  download: (el) => downloadOne(el.dataset.export),
  "download-all": downloadAll,
};

// Files form submit / Enter: start the run if files are staged and the config is valid.
function advanceIntake() {
  if (state.intake.open) startRun();
}

function onKeydown(e) {
  if (document.querySelector("dialog[open]")) return; // Esc closes a dialog natively
  const { intake } = state;
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (e.repeat) return;
    if (intake.open) advanceIntake();
    else addSamples();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (e.key === "Escape") {
    if (e.repeat) return;
    if (drawerOpen()) setDrawer(false);
    else if (e.target.id !== "search") goBack(); // the search field uses Esc to clear itself
    return;
  }
  // Enter anywhere in the Files view runs the staged genomes. Controls keep their own Enter
  // (form inputs submit the form), and starting a run always takes a control or the shortcut.
  if (e.key === "Enter" && intake.open && !e.repeat
    && !e.target.closest("button, input, select, #sample-list")) {
    advanceIntake();
    return;
  }
  // Elsewhere the arrow keys keep scrolling the pane or editing the field that has focus.
  const inList = e.target === $("sample-list");
  if (!inList && (e.target !== document.body || settingsOpen() || intake.open)) return;
  const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
  if (step && (inList || Number.isFinite(step))) {
    e.preventDefault();
    moveSelection(step);
  } else if (inList && e.key === "Enter") {
    setDrawer(false);
    $("main").focus();
  }
}

const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
let dragTimer = null;

// dragover repeats while a drag is over the page, so its absence means the drag ended.
function showDropTarget(on) {
  clearTimeout(dragTimer);
  // The Files view has its own drop target; every other view shows the veil.
  const { open } = state.intake;
  const dropzone = open && !$("export").open ? $("dropzone") : null;
  dropzone?.classList.toggle("is-over", on);
  const veil = $("veil");
  if (veil.hidden === (on && !dropzone)) {
    veil.hidden = !veil.hidden;
    veil.togglePopover?.(!veil.hidden);
  }
  if (on) dragTimer = setTimeout(showDropTarget, 500, false);
}

function bindEvents() {
  const app = $("app");
  app.addEventListener("click", (e) => {
    if (e.target.closest("a[href]")) return; // GTDB links open normally without row actions
    const el = e.target.closest("[data-act]");
    if (el) ACTIONS[el.dataset.act](el);
  });
  app.addEventListener("input", (e) => {
    const el = e.target;
    if (el.id === "search") {
      state.filter.query = el.value;
      render();
    } else if (el.id === "flow-k") {
      onFlowSlider(el);
    } else if (el.id === "species-search") {
      state.speciesQuery = el.value;
      renderModelSpecies();
    } else if (el.dataset.confidence) {
      onConfidenceInput(el);
    } else if (el.dataset.config) {
      state.intake.draft[el.dataset.config] = el.value;
      syncDefaultsFromDraft();
      patchConfigure();
    }
  });
  app.addEventListener("submit", (e) => {
    e.preventDefault();
    advanceIntake();
  });
  app.addEventListener("change", (e) => {
    const el = e.target;
    if (el.id === "group") {
      state.group = el.value;
      render();
    } else if (el.dataset.cachePref) {
      state.cachePrefs[el.dataset.cachePref] = Number(el.value);
      saveCachePrefs();
      void applyPipelineCacheLimit();
    } else if (el.dataset.config) {
      state.intake.draft[el.dataset.config] = el.value;
      syncDefaultsFromDraft();
      patchConfigure();
    } else if (el.id === "file-input") {
      void stageFiles(el.files);
      el.value = "";
    }
  });

  document.querySelectorAll("dialog").forEach((dialog) => {
    // Both ends of the click must be on the backdrop, so a text selection dragged out does not close it.
    let pressedBackdrop = false;
    dialog.addEventListener("pointerdown", (e) => { pressedBackdrop = e.target === dialog; });
    dialog.addEventListener("click", (e) => { if (pressedBackdrop && e.target === dialog) dialog.close(); });
    // The browser returns focus to the invoker, unless that was replaced while the dialog was open.
    dialog.addEventListener("close", () => { if (document.activeElement === document.body) focusList(); });
  });

  document.addEventListener("keydown", onKeydown);
  narrow.addEventListener("change", () => setDrawer(false));
  window.addEventListener("hashchange", showView);
  // Samples and results live only in this page.
  window.addEventListener("beforeunload", (e) => {
    const unsaved = state.unexported && state.samples.some((sample) => sample.result);
    if (!state.processing && !unsaved) return;
    e.preventDefault();
    e.returnValue = true; // for browsers that ignore preventDefault here
  });

  // Files can be dropped anywhere; preventDefault stops the browser from opening them.
  window.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    showDropTarget(true);
  });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    showDropTarget(false);
    void stageFiles(e.dataTransfer.files);
  });
}

// ------------------------------------------------------------------ boot

let treeLoadInFlight = false;

async function loadTaxonomyTree() {
  if (treeLoadInFlight) return;
  treeLoadInFlight = true;
  state.treeStatus = "loading";
  state.treeError = "";
  renderTreeStatus();
  try {
    const tree = await loadTree();
    setFlowTree(tree);
    state.tree = tree;
    state.speciesIndex = null;
    state.treeNodes = tree.nodes.length;
    state.treeRanks = rankCountsFromTree(tree);
    state.treeStatus = "ready";
  } catch (err) {
    state.treeError = errorMessage(err);
    state.treeStatus = "error";
  }
  treeLoadInFlight = false;
  renderTreeStatus();
  // Rank counts/errors feed the Models/Sample panels; refresh whichever panel is visible.
  const panelVisible = settingsOpen() || modelOpen() || (state.selectedId !== null && !state.intake.open);
  if (state.treeStatus === "ready" && panelVisible) render();
  else if (state.treeStatus === "error" && panelVisible) render();
  else if ($("sample-flow")) renderFlow(findSample(state.selectedId));
}

// Test hook, only exposed with ?debug=1.
if (new URLSearchParams(location.search).get("debug") === "1") {
  window.__barbetExport = { taxonomyTsv, topTaxaTsv, resultsJson, configJson };
}

$("app").innerHTML = shellHtml();
bindEvents();
render();
void applyPipelineCacheLimit();
void loadTaxonomyTree();
