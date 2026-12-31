// The sample list: filtering, the Overview table sort and the sidebar groups that follow it.

import { MODELS } from "../engine/engine.js";
import { CONFIDENCE_LABEL } from "../confidence.js";
import { embeddingModelName } from "../models.js";
import { formatBpShort, formatInt, lastPath, taxonName } from "../format.js";
import { app, confidenceOf, confidenceStateOf } from "./app.svelte.js";

const ATTENTION_ORDER = { running: 0, low: 1, medium: 2, queued: 3, high: 4 };
const DESCENDING_FIRST = ["p", "agreement", "markers", "time"];

const modelLabel = (sample) => MODELS[sample.model]?.label || sample.model;

export const SAMPLE_GROUPS = {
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
      const size = sample.result ? formatBpShort(sample.result.genomeBp) : "";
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
      return {
        key: `${sample.model}|${sample.embeddingModel}|${sample.markers}|${sample.repeats}`,
        label: `${modelLabel(sample)} · ${embeddingModelName(sample.embeddingModel)} · ${sample.markers} markers × ${sample.repeats}`,
      };
    },
  },
  none: {
    label: "None",
  },
};

const SORT_VALUES = {
  sample: (sample) => sample.displayName,
  species: ({ result }) => (result ? taxonName(lastPath(result.dec.path)) : null),
  confidence: (sample) => ATTENTION_ORDER[confidenceStateOf(sample)] ?? 9,
  settings: (sample) => `${modelLabel(sample)} · ${embeddingModelName(sample.embeddingModel)} · ${sample.markers} · ${sample.repeats}`,
  p: ({ result }) => (result ? result.dec.p : null),
  agreement: ({ result }) => (result && result.nStacks ? result.agreement / result.nStacks : null),
  markers: ({ result }) => (result ? result.markersEmbedded : null),
  time: ({ result, elapsedMs }) => (result ? result.timings.totalMs : elapsedMs),
};

function sortSamples(samples, { key, dir }) {
  const missing = (value) => value == null || Number.isNaN(value);
  return samples
    .map((sample) => ({ sample, value: SORT_VALUES[key](sample) }))
    .sort((a, b) => {
      const newestFirst = b.sample.id - a.sample.id;
      if (missing(a.value) || missing(b.value)) {
        if (missing(a.value) && missing(b.value)) return newestFirst;
        return missing(a.value) ? 1 : -1; // missing values stay last in both directions
      }
      const cmp = (typeof a.value === "number"
        ? a.value - b.value
        : a.value.localeCompare(b.value, undefined, { numeric: true })) || newestFirst;
      return dir === "desc" ? -cmp : cmp;
    })
    .map(({ sample }) => sample);
}

class SampleList {
  counts = $derived.by(() => {
    const counts = { all: app.samples.length, high: 0, medium: 0, low: 0, running: 0, queued: 0 };
    for (const sample of app.samples) counts[confidenceStateOf(sample)] += 1;
    return counts;
  });

  // Whether samples ran with different settings; adds the Settings column.
  mixed = $derived.by(() => {
    const [first, ...rest] = app.samples;
    return rest.some(({ model, embeddingModel, markers, repeats }) => model !== first.model || embeddingModel !== first.embeddingModel || markers !== first.markers || repeats !== first.repeats);
  });

  filtered = $derived.by(() => {
    const { confidence, taxon } = app.filter;
    const query = app.filter.query.trim().toLowerCase();
    return app.samples.filter((sample) => {
      if (confidence !== "all" && confidenceOf(sample) !== confidence) return false;
      const path = sample.result ? sample.result.dec.path : [];
      if (taxon && !path.includes(taxon)) return false;
      return !query || sample.displayName.toLowerCase().includes(query) || path.some((name) => name.toLowerCase().includes(query));
    });
  });

  isFiltered = $derived(app.filter.confidence !== "all" || app.filter.taxon !== "" || app.filter.query.trim() !== "");
  shownText = $derived(`${formatInt(this.filtered.length)} of ${formatInt(app.samples.length)} shown`);

  // The Settings column only exists while run settings are mixed.
  sort = $derived(app.tableSort.key === "settings" && !this.mixed ? { key: "sample", dir: "asc" } : app.tableSort);
  sorted = $derived(sortSamples(this.filtered, this.sort));

  // Groups appear in order of their first sorted sample. `collapseKey` is null for the flat list.
  groups = $derived.by(() => {
    if (app.group === "none") return [{ key: "__all", collapseKey: null, collapsed: false, samples: this.sorted }];
    const groups = new Map();
    for (const sample of this.sorted) {
      const { key, label, title = label } = SAMPLE_GROUPS[app.group].group(sample);
      let bucket = groups.get(key);
      if (!bucket) {
        const collapseKey = `${app.group}|${key}`;
        bucket = { key, collapseKey, collapsed: app.collapsedGroups.has(collapseKey), label, title, samples: [] };
        groups.set(key, bucket);
      }
      bucket.samples.push(sample);
    }
    return [...groups.values()];
  });

  // Sidebar rows in order, collapsed groups left out; also the keyboard order.
  visible = $derived(this.groups.filter(({ collapsed }) => !collapsed).flatMap(({ samples }) => samples));
}

export const list = new SampleList();

export function toggleSort(key) {
  const { key: activeKey, dir } = list.sort;
  app.tableSort = activeKey === key
    ? { key, dir: dir === "asc" ? "desc" : "asc" }
    : { key, dir: DESCENDING_FIRST.includes(key) ? "desc" : "asc" };
}

export function toggleGroup(collapseKey) {
  if (!app.collapsedGroups.delete(collapseKey)) app.collapsedGroups.add(collapseKey);
}

export function clearFilters() {
  app.filter = { confidence: "all", taxon: "", query: "" };
}
