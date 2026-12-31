// Runs samples through the engine: queueing, progress, results and failures.

import { IS_MOBILE, isNucleotideFasta, runSample, setCpuBudget } from "../engine/engine.js";
import { CONFIDENCE_LONG_LABEL } from "../confidence.js";
import { hasSequence, PROTEIN_ERROR, readGenomeText } from "../fasta.js";
import { errorMessage, errorTitle, formatP, lastPath, plural, taxonName } from "../format.js";
import { genomeCacheKey, sequenceKeyForGenome } from "../pipeline-memo.js";
import { clampSetting, configFromDraft } from "../run-settings.js";
import { recordProgress } from "../stages.js";
import { app, confidenceOf } from "./app.svelte.js";
import { loadPersistedPipeline, persistPipelineCache } from "./browser-cache.svelte.js";
import { go, showView } from "./navigation.js";
import { clearFilters, list } from "./sample-list.svelte.js";
import { Sample } from "./sample.svelte.js";
import { loadTaxonomyTree } from "./taxonomy.js";
import { announce, toast } from "./ui.svelte.js";

const CLOCK_MS = 250; // refresh of elapsed times and time-based stage bars

let nextSampleId = 1;

const tick = () => { app.now = performance.now(); };

export function startRun() {
  if (!app.canRun) return;
  const config = configFromDraft(app.draft);
  const busy = app.samples.some((sample) => sample.active);
  const added = app.staged.map((staged) => new Sample(nextSampleId++, staged, config));
  app.samples.push(...added);
  app.staged = [];
  app.rejected = [];
  if (!list.filtered.includes(added[0])) clearFilters();
  app.selectedId = added.length === 1 && !busy ? added[0].id : null;
  try {
    go("", { replace: true });
  } finally {
    announce(`${plural(added.length, "genome")} queued`);
    void processQueue();
  }
}

export function removeSample(sample) {
  app.samples.splice(app.samples.indexOf(sample), 1);
  app.selectedId = null;
  if (!app.samples.length) clearFilters();
  showView();
  announce(`${sample.displayName} removed`);
}

async function processQueue() {
  if (app.processing) return; // the running loop picks up new samples
  app.processing = true;
  tick();
  const clock = setInterval(tick, CLOCK_MS);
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
      const cpu = clampSetting("cpuBudget", app.draft.cpuBudget);
      setCpuBudget(cpu);
      // The resource scheduler interleaves stages; the queue only caps how many genomes are in flight
      // at once (one on phones, up to the CPU budget on desktops so up to N gene-prediction jobs can run).
      const maxActive = IS_MOBILE ? 1 : cpu;
      const free = Math.max(0, maxActive - tasks.size);
      if (free > 0) {
        const next = app.samples.filter((sample) => sample.status === "queued").slice(0, free);
        next.forEach(launch);
        if (next.length) continue;
      }
      if (!tasks.size) break;
      await Promise.race([...tasks]);
    }
  } finally {
    app.processing = false;
    clearInterval(clock);
  }
  const count = (level) => [...processed].filter((sample) => confidenceOf(sample) === level).length;
  const low = count("low");
  toast(
    `Run complete: ${count("high")} high, ${count("medium")} medium, ${low} low confidence`,
    low ? "info" : "success"
  );
}

// Finds what an earlier run of the same genome left in memory or IndexedDB.
async function restoreMemo(sample, text) {
  sample.genomeKey ??= await genomeCacheKey(text);
  sample.sequenceKey ??= await sequenceKeyForGenome(text);
  if (sample.cache.prots?.length || sample.cache.chunksFound?.length) {
    sample.cacheSource ??= "memory";
    return;
  }
  const saved = await loadPersistedPipeline(sample.genomeKey);
  if (saved) {
    sample.cache = saved;
    sample.cacheSource = "indexeddb";
  } else {
    sample.cacheSource ??= "fresh";
  }
}

async function processSample(sample) {
  sample.status = "running";
  sample.progressMsg = "Reading file…";
  sample.startedAt = performance.now();

  let text;
  try {
    text = await readGenomeText(sample.file);
  } catch (err) {
    const message = errorMessage(err);
    failSample(sample, /could not decompress/i.test(message) ? message : `Could not read file: ${message}`);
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
  await restoreMemo(sample, text);

  sample.progressMsg = "Starting pipeline…";
  let result;
  try {
    result = await runSample(
      {
        genomeText: text,
        fileName: sample.fileName,
        markers: sample.markers,
        repeats: sample.repeats,
        model: sample.model,
        embeddingModel: sample.embeddingModel,
        cache: sample.cache,
      },
      (event) => recordProgress(sample, event)
    );
  } catch (err) {
    failSample(sample, errorMessage(err));
    void persistPipelineCache(sample);
    return;
  }
  result.cache.geneMemoSource = sample.cacheSource;
  sample.result = result;
  sample.elapsedMs = performance.now() - sample.startedAt;
  sample.status = "done";
  app.unexported = true;
  void persistPipelineCache(sample);
  const { path, p } = result.dec;
  announce(`${sample.displayName}: ${taxonName(lastPath(path))}, p ${formatP(p)}, ${CONFIDENCE_LONG_LABEL[confidenceOf(sample)]}`);
  // The engine loads the tree itself, so a finished sample means an earlier failure has cleared.
  if (app.treeStatus === "error") void loadTaxonomyTree();
}

function failSample(sample, message) {
  sample.error = errorTitle(message);
  sample.elapsedMs = performance.now() - sample.startedAt;
  sample.status = "error";
  announce(`${sample.displayName} failed: ${sample.error}`);
}
