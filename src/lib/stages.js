// Pipeline stages of a running sample: progress events from the engine are recorded on the sample, and
// the lane, track and list rows read their labels and bar fractions from here. `now` is the shared
// clock (app.now), so everything that ticks stays in step.

import { formatBytes, formatInt, formatMs, plural } from "./format.js";
import { STACK_SIZE } from "./models.js";

// `downloadTitle` / the "Downloading…" label apply while the stage's own asset is streaming in
// (classifier weights for Classifying, ESM2 weights for Embedding markers, pressed DBs for Finding
// markers); the label returns to the stage name as soon as that stage's work starts.
const DOWNLOAD_LABEL = "Downloading…";
export const STAGES = [
  { key: "prodigal", label: "Predicting genes", title: "Predicting genes", hint: "calling genes" },
  { key: "hmm", label: "Finding markers", title: "Finding marker genes", hint: "scanning genes", downloadTitle: "Downloading marker databases" },
  { key: "esm", label: "Embedding markers", title: "Embedding markers", hint: "embedding markers", downloadTitle: "Downloading the embedding model" },
  { key: "resample", label: "Drawing stacks", title: "Drawing marker stacks" },
  { key: "classify", label: "Classifying", title: "Classifying stacks", downloadTitle: "Downloading the model" },
];

// Per-stage progress model for the Mission-style segmented bar: past stages full, the current stage
// fills from measured counts where the pipeline reports them (proteins scanned, markers embedded) and
// pulses otherwise; no log lines, just the bar and the timer.
// Stages without measured counters (gene prediction, resampling, classifying) fill continuously by elapsed
// time: an asymptotic curve 1 - exp(-t / tau) that never bounces and never reaches full before the
// stage actually completes (measured stages use their real counts).
function stageCurveFraction(sample, key, now) {
  // The curve restarts when a download phase ends and the stage's own work begins.
  const start = sample.stagePhaseStarts?.[key] ?? sample.stageStartTimes?.[key];
  if (start == null) return 0.03;
  const tau = { prodigal: 6500, hmm: 6500, esm: 5500, resample: 300, classify: 1000 }[key] || 3000;
  const t = Math.max(0, now - start);
  return Math.min(0.94, 1 - Math.exp(-t / tau));
}

export function stageModels(sample, now) {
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
      frac = measured === undefined ? stageCurveFraction(sample, key, now) : Math.max(0.04, Math.min(0.98, measured));
    }
    const downloading = cls === "active" && sample.stageDownloads?.[key];
    return { key, label: downloading ? DOWNLOAD_LABEL : label, cls, frac };
  });
}

export function stagePct(sample, now) {
  const total = stageModels(sample, now).reduce((sum, { frac }) => sum + frac, 0);
  return Math.round((total / STAGES.length) * 100);
}

// What each stage has produced so far (from the pipeline's own counts) and how long it has taken.
function stageTimeText(sample, key, i, cls, now) {
  const live = i === sample.stageIndex || (cls === "active" && sample.preloadStages?.[key]);
  if (sample.status === "running" && live) {
    const start = sample.stageStartTimes?.[key];
    return start != null ? formatMs(Math.max(0, now - start)) : "";
  }
  const done = sample.stageDurations?.[key];
  return done != null ? formatMs(done) : "";
}

// Stages that have not started (and are not downloading their asset) show nothing.
export function stageMeta(sample, key, i, cls, now) {
  if (cls === "todo") return "";
  let info = sample.stageNotes[key] || (cls === "active" && STAGES[i].hint) || "";
  if (info && key === "resample") info = `${info} of ${STACK_SIZE}`;
  if (info && key === "classify" && cls === "active" && !sample.stageDownloads?.[key]) info = `scoring ${info}`;
  return [info, stageTimeText(sample, key, i, cls, now)].filter(Boolean).join(" · ");
}

export function laneTitle(sample) {
  const stage = STAGES[sample.stageIndex];
  if (!stage) return "Preparing";
  if (sample.stageDownloads?.[stage.key] && stage.downloadTitle) return stage.downloadTitle;
  return stage.title;
}

export function liveStageText(sample) {
  const stage = STAGES[sample.stageIndex];
  if (!stage) return sample.progressMsg;
  const label = sample.stageDownloads?.[stage.key] ? DOWNLOAD_LABEL : stage.label;
  const note = sample.stageNotes[stage.key];
  return note ? `${label}: ${note}` : `${label}…`;
}

// ------------------------------------------------------------------ progress events

export function recordProgress(sample, { stage, msg, loaded, total, frac, preload }) {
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
}
