// The two records the app keeps per genome. Both are class instances, so Svelte does not proxy them:
// `cache` (the engine's pipeline memo, stored in IndexedDB) and `result` hold large plain data.

// A file waiting on the Files view.
export class StagedFile {
  displayName = $state("");

  // `memo` carries a finished sample's cache and keys over to its rerun.
  constructor(id, file, name, { cache = {}, cacheSource = null, genomeKey = null, sequenceKey = null } = {}) {
    this.id = id;
    this.file = file;
    this.name = name;
    this.size = file.size;
    this.displayName = name;
    this.cache = cache;
    this.cacheSource = cacheSource;
    this.genomeKey = genomeKey;
    this.sequenceKey = sequenceKey;
  }
}

export class Sample {
  sequenceKey = $state(null);
  status = $state("queued"); // queued | running | done | error
  error = $state(null);
  result = $state.raw(null);
  startedAt = $state(null);
  elapsedMs = $state(null);

  // Progress, written by recordProgress() in stages.js. Keys are stage keys.
  progressMsg = $state("");
  stageIndex = $state(-1); // furthest stage reached, index into STAGES
  stageNotes = $state({}); // latest count, as text
  stageFracs = $state({}); // measured share done, for stages that report one
  stageStartTimes = $state({}); // clock when the stage started
  stagePhaseStarts = $state({}); // clock when the stage's current work phase started
  stageDurations = $state({}); // completed duration in ms
  stageDownloads = $state({}); // true while the note is an asset-download byte count
  preloadStages = $state({}); // stages whose asset download fills the bar before they start

  constructor(id, staged, { markers, repeats, cpuBudget, model, embeddingModel }) {
    this.id = id;
    this.file = staged.file; // kept for Rerun
    this.fileName = staged.name;
    this.displayName = staged.displayName;
    this.size = staged.size;
    this.cache = staged.cache; // memoized gene predictions, marker hits and embeddings
    this.cacheSource = staged.cacheSource;
    this.genomeKey = staged.genomeKey;
    this.sequenceKey = staged.sequenceKey;
    this.markers = markers;
    this.repeats = repeats;
    this.cpuBudget = cpuBudget;
    this.model = model;
    this.embeddingModel = embeddingModel;
  }

  get active() {
    return this.status === "queued" || this.status === "running";
  }
}
