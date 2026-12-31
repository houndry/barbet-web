// Barbet browser engine: taxonomy tree, hierarchical-softmax classifier (dedicated ORT worker),
// barbet stack resampling, shared stage workers behind a CPU/memory resource scheduler, and the
// end-to-end runSample(). The main thread creates no WebAssembly memories; all wasm runs in
// stage workers (worker.js) / classify-worker.js.

import { version } from "$app/environment";
import { asset } from "$app/paths";

// Model/data assets come from the barbet-models R2 bucket (defined in cache-store.js).
const ASSET_BASE = globalThis.BarbetCache.assetBase;

// The classic workers live unhashed in static/, so the build version busts their cache; each worker
// passes it on to the scripts it imports.
function workerUrl(file) {
  return `${asset(file)}?v=${encodeURIComponent(version)}`;
}

export const MODELS = {
  rank1024_int8: {
    file: ASSET_BASE + "rank1024_int8.onnx",
    label: "rank512 8-bit distilled",
    sizeText: "rank512 nbits8-b32 distilled + QAT (73 MB)",
    acc: "genus 0.986 / species 0.949 / high-conf greedy 0.984 on 1000 valid genomes",
  },
  nbits4_asym: {
    file: ASSET_BASE + "nbits4_bs128_asym_acc4.onnx",
    label: "nbits4 asym",
    sizeText: "nbits4 asym (233 MB)",
    acc: "genus 0.985 / species 0.957 / high-conf greedy 0.990 on 1000 valid genomes",
  },
  full_dynint8: {
    file: ASSET_BASE + "full_dynint8.onnx",
    label: "dyn int8 (QInt8 per-channel)",
    sizeText: "dyn int8 (436 MB)",
    acc: "genus 0.995 / species 0.977 / high-conf greedy 0.994 on 1000 valid genomes",
  },
  full_nbits8_asym: {
    file: ASSET_BASE + "nbits8_asym_b64.onnx",
    label: "nbits8 bs64 asym",
    sizeText: "nbits8 asym b64 (469 MB)",
    acc: "genus 0.988 / species 0.969 / high-conf greedy 0.990 on 1000 valid genomes",
  },
};

// Fixed seed for every random choice (protein shuffle in the pipeline worker, marker stacks here):
// matches the seed used for the ONNX validation sample, and makes repeated runs of the same genome
// with the same settings reproducible (identical markers, stacks, logits and probabilities).
export const SAMPLE_SEED = 42;

// mulberry32 — small deterministic PRNG returning floats in [0, 1).
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Deterministic Fisher-Yates shuffle (same seeded stream as barbetStacks).
function shuffle(arr, rand = makeRng(SAMPLE_SEED)) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Domain, Phylum, Class, Order, Family, Genus, Species
const RANK_COUNT = 7;

// ------------------------------------------------------------------ taxonomy tree

let _treePromise = null;

export async function loadTree() {
  if (!_treePromise) {
    const promise = (async () => {
      const treeUrl = ASSET_BASE + "tree.json.gz";
      const resp = globalThis.BarbetCache && globalThis.BarbetCache.fetchAsset
        ? await globalThis.BarbetCache.fetchAsset(treeUrl)
        : await fetch(treeUrl);
      if (!resp.ok) throw new Error(`fetch ${treeUrl}: HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
      return JSON.parse(await new Response(stream).text());
    })();
    _treePromise = promise;
    promise.catch(() => { if (_treePromise === promise) _treePromise = null; });
  }
  return _treePromise;
}

// Phones/tablets (iOS/iPadOS, Android, or low reported device memory — not desktop core count: a
// 4-core laptop is not a phone): one genome at a time; HMM/ESM stage workers are torn down once a
// sample's embeddings arrive (freeing their heaps before classification / the next sample); the
// classifier worker stays cached between samples (releasing an ORT session does not shrink its heap).
export const IS_MOBILE = (() => {
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  const android = /Android/i.test(ua);
  const mem = typeof navigator !== "undefined" ? navigator.deviceMemory : undefined;
  return ios || android || (typeof mem === "number" && mem <= 4);
})();
const MOBILE = IS_MOBILE;

// ESM2 t6 layer-6 embedding models. Desktop defaults to the fp32 build for exact parity with the
// training embeddings; phones default to the 7.9 MB int8 build to save download and heap.
export const EMBEDDING_MODELS = {
  esm_fp32: {
    file: ASSET_BASE + "esm2_t6_8M_layer6.onnx",
    label: "esm2_t6_8M_layer6.onnx",
  },
  esm_int8: {
    file: ASSET_BASE + "esm2_t6_8M_layer6_int8.onnx",
    label: "esm2_t6_8M_layer6_int8.onnx",
  },
};
export const DEFAULT_EMBEDDING_MODEL = MOBILE ? "esm_int8" : "esm_fp32";

// ------------------------------------------------------------------ classifier (dedicated ORT worker)

// Classification runs in its own worker so a multi-second classifier pass never blocks the UI and so
// a failed / out-of-memory ORT runtime can be replaced by terminating the worker.
let _classifierWorker = null;
let _classifierReq = 0;
const _classifierPending = new Map();
let _classifierThreads = null;
const _classifierReservedModels = new Set();
// Model names whose ORT session is currently loaded in the classifier worker (weights in memory, no
// network or IndexedDB read needed). Cleared whenever the worker is replaced.
const _classifierLoaded = new Set();

function releaseClassifierReservations() {
  for (const name of _classifierReservedModels) {
    const mb = MODEL_MEM_MB[name];
    if (mb) scheduler.releaseMemory(mb);
  }
  _classifierReservedModels.clear();
}

function failClassifierPending(message) {
  const err = new Error(message);
  for (const [, p] of _classifierPending) { try { p.reject(err); } catch (e) { /* ignore */ } }
  _classifierPending.clear();
  return err;
}

function resetClassifierWorker() {
  const w = _classifierWorker;
  _classifierWorker = null;
  _classifierThreads = null;
  _classifierLoaded.clear();
  releaseClassifierReservations();
  failClassifierPending("classifier worker restarted");
  if (w) { try { w.terminate(); } catch (e) { /* ignore */ } }
}

function getClassifierWorker() {
  if (_classifierWorker) return _classifierWorker;
  const w = new Worker(workerUrl("/classify-worker.js"));
  w.onmessage = (ev) => {
    const m = ev.data;
    if (!m || typeof m.id !== "number") return;
    const p = _classifierPending.get(m.id);
    if (!p) return;
    // Progress / lifecycle messages while the worker loads the model weights.
    if (m.type === "download") { if (p.onDownload) p.onDownload(m); return; }
    if (m.type === "session") {
      _classifierLoaded.add(p.modelName);
      if (p.onSession) p.onSession();
      return;
    }
    _classifierPending.delete(m.id);
    if (m.ok) p.resolve({ logits: m.logits, dims: m.dims, ms: m.ms });
    else p.reject(new Error(m.error || "classifier failed"));
  };
  w.onerror = (ev) => {
    const detail = (ev && ev.message) || "wasm runtime error";
    failClassifierPending(`classifier worker stopped: ${detail}`);
    _classifierThreads = null;
    releaseClassifierReservations();
    if (_classifierWorker === w) { _classifierWorker = null; _classifierLoaded.clear(); try { w.terminate(); } catch (e) { /* ignore */ } }
  };
  w.onmessageerror = () => {
    failClassifierPending("classifier worker sent an unreadable message");
    _classifierThreads = null;
    releaseClassifierReservations();
    if (_classifierWorker === w) { _classifierWorker = null; _classifierLoaded.clear(); try { w.terminate(); } catch (e) { /* ignore */ } }
  };
  _classifierWorker = w;
  return w;
}

// True when the asset's bytes are already in the IndexedDB cache (cache-store.js), so loading it
// needs no network.
async function assetCached(url) {
  const store = globalThis.BarbetCache;
  if (!store || typeof store.hasAsset !== "function") return false;
  try { return await store.hasAsset(url); } catch (e) { return false; }
}

function classifyMsg(shape, modelName) {
  const nStacks = shape[0];
  return `classify: ${nStacks} stack${nStacks > 1 ? "s" : ""} × 32 markers with ${modelName}…`;
}

async function classifyOnce(x, shape, modelName, threads, handlers = {}) {
  const def = MODELS[modelName];
  if (!def) throw new Error(`unknown model "${modelName}"`);
  const w = getClassifierWorker();
  const modelUrl = new URL(def.file, document.baseURI).href;
  const id = ++_classifierReq;
  const payload = new Float32Array(x); // transferable copy; caller's matrix stays intact
  return await new Promise((resolve, reject) => {
    _classifierPending.set(id, { resolve, reject, modelName, ...handlers });
    w.postMessage({ type: "classify", id, modelUrl, shape, threads, x: payload.buffer }, [payload.buffer]);
  });
}

async function classifyStacks(x, shape, modelName, emit = () => {}) {
  if (MOBILE && modelName !== "rank1024_int8") {
    throw new Error("The full models need about 2.3 GB of memory and cannot run on phones. Choose the Distilled model.");
  }
  // Phones: single-threaded ORT inside the worker — avoids nested pthread workers (unreliable on
  // iOS Safari) and a shared 4 GiB memory reservation.
  const runAttempt = async () => {
    const desired = MOBILE ? 1 : stageThreadsFor();
    if (_classifierThreads !== null && _classifierThreads !== desired && _classifierPending.size === 0) {
      resetClassifierWorker();
    }
    const threads = _classifierThreads ?? Math.max(1, Math.min(desired, scheduler.cpuLimit));
    _classifierThreads = threads;
    const memMB = MODEL_MEM_MB[modelName];
    if (memMB && !_classifierReservedModels.has(modelName)) {
      scheduler.reserveMemory(memMB);
      _classifierReservedModels.add(modelName);
    }
    // The classifier worker fetches the weights on first use in this page session. When they are
    // neither loaded in the worker nor in the IndexedDB cache, the classifying stage itself first
    // fills from download progress (bytes) and then continues with classification once the worker
    // signals the session is ready. A cached/loaded model goes straight to classifying, including
    // while waiting for the classifier lock behind another sample.
    const modelUrl = new URL(MODELS[modelName].file, document.baseURI).href;
    const sessionLoaded = _classifierLoaded.has(modelName);
    const weightsCached = !sessionLoaded && await assetCached(modelUrl);
    const cacheLevel = sessionLoaded ? "memory" : weightsCached ? "indexeddb" : "network";
    const needsDownload = cacheLevel === "network";
    let announced = false;
    const announceClassify = () => {
      if (announced) return;
      announced = true;
      emit("classify", classifyMsg(shape, modelName));
    };
    if (needsDownload) emit("classify", `classify: downloading the ${MODELS[modelName].label} model…`, { loaded: 0, total: 0, frac: 0 });
    else announceClassify();
    const grant = await scheduler.acquire({ cpu: threads, locks: ["classifier"] });
    try {
      const result = await classifyOnce(x, shape, modelName, threads, {
        onDownload: (p) => {
          const mb = (n) => (n / (1024 * 1024)).toFixed(1);
          emit("classify", p.total
            ? `Downloading model: ${mb(p.loaded)} / ${mb(p.total)} MB`
            : `Downloading model: ${mb(p.loaded)} MB`, { loaded: p.loaded, total: p.total });
        },
        onSession: announceClassify,
      });
      return { ...result, cacheLevel };
    } finally { grant.release(); }
  };
  try {
    return await runAttempt();
  } catch (err) {
    resetClassifierWorker();
    const msg = String((err && err.message) || err);
    // A fresh worker gets a fresh ORT runtime + memory request, so retry once when the runtime
    // was refused or the worker crashed — not when allocation failed inside a run (that would just
    // repeat the slow attempt), nor for e.g. a 404 on the model file.
    if (!/no available backend|^classifier worker /i.test(msg)) throw err;
    return runAttempt();
  }
}

// ------------------------------------------------------------------ decoding

// dense node probabilities from logits via the hierarchical softmax
// (p(child) = p(parent) * softmax over siblings); sums to 1 at every rank.
function computeNodeProbs(logits, tree) {
  const probs = new Float32Array(tree.nodes.length);
  probs[tree.root] = 1;
  const stack = [tree.root];
  while (stack.length) {
    const idx = stack.pop();
    const node = tree.nodes[idx];
    const p = probs[idx];
    const kids = node.c || [];
    if (kids.length > 1) {
      const s = node.s;
      let mx = -Infinity;
      for (let k = 0; k < kids.length; k++) { const v = logits[s + k]; if (v > mx) mx = v; }
      let den = 0;
      for (let k = 0; k < kids.length; k++) { const e = Math.exp(logits[s + k] - mx); probs[kids[k]] = e; den += e; }
      for (let k = 0, scale = p / den; k < kids.length; k++) {
        probs[kids[k]] *= scale;
        stack.push(kids[k]);
      }
    } else if (kids.length === 1) {
      probs[kids[0]] = p; // unary node: no logit slot, probability unchanged
      stack.push(kids[0]);
    }
  }
  return probs;
}

function rankTopFromProbs(probs, tree, K = 16) {
  const top = Array.from({ length: RANK_COUNT }, () => []);
  const stack = [[tree.root, 0]];
  while (stack.length) {
    const [idx, depth] = stack.pop();
    const node = tree.nodes[idx];
    const p = probs[idx];
    if (depth < RANK_COUNT && p > 0) {
      const arr = top[depth];
      if (arr.length < K || p > arr[arr.length - 1].p) {
        const item = { name: node.n.trim(), p };
        let j = arr.length;
        while (j > 0 && arr[j - 1].p < p) j--;
        arr.splice(j, 0, item);
        if (arr.length > K) arr.pop();
      }
    }
    for (const c of (node.c || [])) stack.push([c, depth + 1]);
  }
  return top;
}

// greedy lineage + per-rank joint probabilities (barbet greedy_lineage_probabilities)
function decodeGreedy(logits, tree) {
  const probs = computeNodeProbs(logits, tree);
  let idx = tree.root, node = tree.nodes[idx];
  const path = [node.n.trim()];
  const cum = [1];
  while ((node.c || []).length > 0) {
    let bestChild = node.c[0];
    if (node.c.length > 1) {
      let best = -1;
      for (const c of node.c) { if (probs[c] > best) { best = probs[c]; bestChild = c; } }
    }
    idx = bestChild;
    node = tree.nodes[idx];
    path.push(node.n.trim());
    cum.push(probs[idx]);
  }
  const p = cum[cum.length - 1];
  return { path, p, cum, rankTop: rankTopFromProbs(probs, tree, 16), probs };
}

// lightweight greedy path + joint probability (no dense probs array) for per-stack predictions
function decodePath(logits, tree) {
  let idx = tree.root, node = tree.nodes[idx];
  const path = [node.n.trim()];
  let p = 1;
  while ((node.c || []).length > 0) {
    const kids = node.c;
    let bestChild = kids[0];
    if (kids.length > 1) {
      const s = node.s;
      let mx = -Infinity;
      for (let k = 0; k < kids.length; k++) { const v = logits[s + k]; if (v > mx) mx = v; }
      let den = 0, bestE = -1, bestI = 0;
      for (let k = 0; k < kids.length; k++) {
        const e = Math.exp(logits[s + k] - mx);
        den += e;
        if (e > bestE) { bestE = e; bestI = k; }
      }
      p *= bestE / den;
      bestChild = kids[bestI];
    }
    idx = bestChild;
    node = tree.nodes[idx];
    path.push(node.n.trim());
  }
  return { path, p };
}

// ------------------------------------------------------------------ stage workers + resource scheduler

function cleanWorkerError(text) {
  const line = String(text || "worker pipeline failed").split("\n")[0].trim();
  return line.replace(/^(?:Error:\s*)+/, "") || "worker pipeline failed";
}

// Estimated wasm heaps (MB) from WebKit/WKWebView iPhone-UA high-water marks (see README).
const STAGE_MEM_MB = { prodigal: 500, hmmPfam: 80, hmmTigr: 80, esm: 650 };
const MODEL_MEM_MB = { rank1024_int8: 350, nbits4_asym: 2300, full_dynint8: 2300, full_nbits8_asym: 2300 };
// ESM2 t6 layer-6 embedding models are defined in EMBEDDING_MODELS above; the settings choose one
// per run (desktop defaults to fp32 for exact training parity, phones default to 7.9 MB int8).

function autoCpuBudget() {
  return Math.max(1, Math.min(32, Math.trunc((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4)));
}

function autoMemoryBudgetMB() {
  if (MOBILE) return 2000;
  const dm = typeof navigator !== "undefined" ? navigator.deviceMemory : undefined;
  // Half of the reported device memory (Chrome exposes 4/8/16 GB buckets), floor 4 GiB, cap 8 GiB;
  // Safari does not expose deviceMemory → 4 GiB.
  if (typeof dm === "number" && dm > 0) return Math.max(4096, Math.min(8192, Math.round(dm * 512)));
  return 4096;
}

// Snakemake-style resource admission: every running stage requests CPU threads, memory MB and named
// exclusive locks (one worker per HMM DB, one ESM worker, one classifier worker). Requests that fit
// the CPU/memory budgets start immediately; the rest wait and are admitted as grants release.
class ResourceScheduler {
  constructor(cpuLimit, memLimit) {
    this.cpuLimit = cpuLimit;
    this.memLimit = memLimit;
    this.cpuUsed = 0;
    this.memUsed = 0;
    this.locks = new Set();
    this.queue = [];
  }
  setCpuLimit(n) {
    this.cpuLimit = Math.max(1, Math.min(32, Math.trunc(Number(n)) || 1));
    this.pump();
  }
  reserveMemory(mb) { this.memUsed += mb; }
  releaseMemory(mb) { this.memUsed = Math.max(0, this.memUsed - mb); this.pump(); }
  acquire({ cpu = 0, mem = 0, locks = [] }) {
    return new Promise((resolve) => {
      this.queue.push({ cpu, mem, locks, resolve });
      this.pump();
    });
  }
  pump() {
    for (let i = 0; i < this.queue.length;) {
      const r = this.queue[i];
      const fits = this.cpuUsed + r.cpu <= this.cpuLimit
        && this.memUsed + r.mem <= this.memLimit
        && r.locks.every((lock) => !this.locks.has(lock));
      if (!fits) { i++; continue; }
      this.queue.splice(i, 1);
      this.cpuUsed += r.cpu;
      this.memUsed += r.mem;
      for (const lock of r.locks) this.locks.add(lock);
      let released = false;
      const grant = {
        release: () => {
          if (released) return;
          released = true;
          this.cpuUsed = Math.max(0, this.cpuUsed - r.cpu);
          this.memUsed = Math.max(0, this.memUsed - r.mem);
          for (const lock of r.locks) this.locks.delete(lock);
          this.pump();
        },
      };
      r.resolve(grant);
    }
  }
}

const scheduler = new ResourceScheduler(autoCpuBudget(), autoMemoryBudgetMB());

// Thread split for the multi-threaded ESM / classifier workers: half the CPU budget, 1..4 threads.
function stageThreadsFor(limit = scheduler.cpuLimit) {
  return Math.max(1, Math.min(4, Math.floor(limit / 2)));
}

export function setCpuBudget(n) {
  scheduler.setCpuLimit(n);
  esmStage.reconfigureIfIdle();
}

export function resourceBudget() {
  return { cpu: scheduler.cpuLimit, memoryMb: scheduler.memLimit };
}

// One classic worker.js stage; requests are JSON + transferables, replies are {id, ok, result|error}.
function spawnStageWorker() {
  const w = new Worker(workerUrl("/worker.js"));
  const pending = new Map();
  let nextId = 0;
  let dead = false;
  const failAll = (message) => {
    dead = true;
    const err = new Error(message);
    for (const [, p] of pending) { try { p.reject(err); } catch (e) { /* ignore */ } }
    pending.clear();
  };
  w.onmessage = (ev) => {
    const m = ev.data || {};
    const p = pending.get(m.id);
    if (!p) return;
    // Mid-operation download progress from the worker: { id, progress } (no ok/result).
    if (m.progress) { if (p.onProgress) p.onProgress(m.progress); return; }
    pending.delete(m.id);
    if (m.ok) p.resolve(m.result);
    else p.reject(new Error(cleanWorkerError(m.error)));
  };
  w.onerror = (ev) => {
    failAll("worker error: " + ((ev && ev.message) || ev));
    try { w.terminate(); } catch (e) { /* ignore */ }
  };
  return {
    call(op, payload, transfer = [], onProgress = null) {
      return new Promise((resolve, reject) => {
        if (dead) { reject(new Error("worker terminated")); return; }
        const id = ++nextId;
        pending.set(id, { resolve, reject, onProgress });
        try { w.postMessage({ id, op, payload }, transfer); }
        catch (err) { pending.delete(id); reject(err); }
      });
    },
    terminate() {
      if (!dead) failAll("worker terminated");
      try { w.terminate(); } catch (e) { /* ignore */ }
    },
  };
}

const BAC120_STEMS = new Set(["PF00380","PF00410","PF00466","PF01025","PF02576","PF03726","TIGR00006","TIGR00019","TIGR00020","TIGR00029","TIGR00043","TIGR00054","TIGR00059","TIGR00061","TIGR00064","TIGR00065","TIGR00082","TIGR00083","TIGR00084","TIGR00086","TIGR00088","TIGR00090","TIGR00092","TIGR00095","TIGR00115","TIGR00116","TIGR00138","TIGR00158","TIGR00166","TIGR00168","TIGR00186","TIGR00194","TIGR00250","TIGR00337","TIGR00344","TIGR00362","TIGR00382","TIGR00392","TIGR00396","TIGR00398","TIGR00414","TIGR00416","TIGR00420","TIGR00431","TIGR00435","TIGR00436","TIGR00442","TIGR00445","TIGR00456","TIGR00459","TIGR00460","TIGR00468","TIGR00472","TIGR00487","TIGR00496","TIGR00539","TIGR00580","TIGR00593","TIGR00615","TIGR00631","TIGR00634","TIGR00635","TIGR00643","TIGR00663","TIGR00717","TIGR00755","TIGR00810","TIGR00922","TIGR00928","TIGR00959","TIGR00963","TIGR00964","TIGR00967","TIGR01009","TIGR01011","TIGR01017","TIGR01021","TIGR01029","TIGR01032","TIGR01039","TIGR01044","TIGR01059","TIGR01063","TIGR01066","TIGR01071","TIGR01079","TIGR01082","TIGR01087","TIGR01128","TIGR01146","TIGR01164","TIGR01169","TIGR01171","TIGR01302","TIGR01391","TIGR01393","TIGR01394","TIGR01510","TIGR01632","TIGR01951","TIGR01953","TIGR02012","TIGR02013","TIGR02027","TIGR02075","TIGR02191","TIGR02273","TIGR02350","TIGR02386","TIGR02397","TIGR02432","TIGR02729","TIGR03263","TIGR03594","TIGR03625","TIGR03632","TIGR03654","TIGR03723","TIGR03725","TIGR03953"]);

function parseTopHits(tbl) {
  const best = new Map();
  for (const line of tbl.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const p = line.trim().split(/\s+/);
    if (p.length < 6) continue;
    const seq = p[0], hmm = p[3], ev = parseFloat(p[4]), bits = parseFloat(p[5]);
    if (!seq || !isFinite(bits)) continue;
    const prev = best.get(seq);
    if (!prev || bits > prev.bits || (bits === prev.bits && ev < prev.e) ||
        (bits === prev.bits && ev === prev.e && hmm < prev.hmm))
      best.set(seq, { hmm, bits, e: ev });
  }
  const hits = new Map();
  for (const [seq, { hmm }] of best) {
    if (!hits.has(hmm)) hits.set(hmm, []);
    hits.get(hmm).push(seq);
  }
  for (const v of hits.values()) v.sort();
  return hits;
}

function parseFastaMap(text) {
  const out = new Map();
  let id = null, buf = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith(">")) {
      if (id !== null) out.set(id, buf.replace(/\*+$/, ""));
      id = line.slice(1).split(/\s+/)[0]; buf = "";
    } else buf += line;
  }
  if (id !== null) out.set(id, buf.replace(/\*+$/, ""));
  return out;
}

// ------------------------------------------------------------------ stages

const mbText = (n) => (n / (1024 * 1024)).toFixed(1);

// Asset downloads for a later stage (the ESM2 + marker DB preloads that run alongside Prodigal) are
// reported into that stage's own bar instead of a separate stage: main marks the stage active from
// its measured fraction until the stage's real work begins.
const hmmDownloads = new Map(); // per marker DB: "pfam"/"tigrfam" -> { loaded, total, frac }
function reportHmmDownload(emit) {
  if (!emit || !hmmDownloads.size) return;
  const known = [...hmmDownloads.values()];
  const loaded = known.reduce((s, p) => s + p.loaded, 0);
  const total = known.every((p) => p.total > 0) ? known.reduce((s, p) => s + p.total, 0) : 0;
  const frac = known.reduce((s, p) => s + p.frac, 0) / known.length;
  emit("hmm", `Downloading marker DBs: ${mbText(loaded)}${total ? ` / ${mbText(total)}` : ""} MB`,
    { preload: true, loaded, total, frac });
}

// A Prodigal job gets its own worker (1 CPU, ~500 MB) and terminates it after gene calling: the
// gene caller's heap is the largest single allocation and freeing it is always worthwhile.
async function runProdigalStage(genomeText) {
  const grant = await scheduler.acquire({ cpu: 1, mem: STAGE_MEM_MB.prodigal });
  let w = null;
  try {
    w = spawnStageWorker();
    return await w.call("prodigal", { genomeText });
  } finally {
    if (w) w.terminate();
    grant.release();
  }
}

// Shared HMM DB worker pool: each worker loads one pressed marker DB once and is reused across
// chunks and samples. The pool grows on demand (up to 4 workers per DB) only while jobs overlap and
// the memory budget allows; every hmmSearch holds 1 CPU thread while it runs.
class HmmStage {
  constructor(dbName, memMB) {
    this.dbName = dbName;
    this.memMB = memMB;
    this.progressKey = dbName.replace(/^bac120-/, "").split(".")[0];
    this.slots = [];
    this.queue = [];
  }
  reset() {
    const err = new Error(`Marker search restarted (${this.dbName})`);
    for (const job of this.queue.splice(0)) { try { job.reject(err); } catch (e) { /* ignore */ } }
    for (const slot of this.slots.splice(0)) {
      if (slot.reserved) { slot.reserved = false; scheduler.releaseMemory(this.memMB); }
      slot.worker.terminate();
    }
  }
  _spawnSlot() {
    const slot = { worker: spawnStageWorker(), ready: null, busy: false, reserved: true };
    scheduler.reserveMemory(this.memMB);
    this.slots.push(slot);
    return slot;
  }
  // Preload one worker during Prodigal (skipped silently if the memory budget is tight; the first
  // search then spawns/initializes its worker on demand).
  init(emit) {
    if (!this.slots.length) {
      if (scheduler.memUsed + this.memMB <= scheduler.memLimit) this._spawnSlot();
      else return Promise.resolve();
    }
    const slot = this.slots.find((s) => !s.busy) || this.slots[0];
    return this._initSlot(slot, emit);
  }
  _initSlot(slot, emit) {
    if (!slot.ready) {
      const w = slot.worker;
      hmmDownloads.delete(this.progressKey);
      const p = (async () => {
        const grant = await scheduler.acquire({ cpu: 1 });
        try {
          await w.call("hmmInit", { db: this.dbName }, [], (prog) => {
            hmmDownloads.set(this.progressKey, prog);
            reportHmmDownload(emit);
          });
        } finally { grant.release(); }
      })();
      slot.ready = p;
      p.catch(() => { /* caller resets the stage */ });
    }
    return slot.ready;
  }
  _dispatch() {
    while (this.queue.length) {
      let slot = this.slots.find((s) => !s.busy);
      if (!slot) {
        const maxSlots = Math.max(1, Math.min(4, scheduler.cpuLimit));
        if (this.slots.length < maxSlots && scheduler.memUsed + this.memMB <= scheduler.memLimit) {
          slot = this._spawnSlot();
        } else break;
      }
      slot.busy = true;
      const job = this.queue.shift();
      this._runJob(slot, job);
    }
  }
  async _runJob(slot, job) {
    try {
      try { await this._initSlot(slot, job.emit); }
      catch (err) { job.reject(err); this.reset(); return; }
      const grant = await scheduler.acquire({ cpu: 1 });
      try {
        const r = await slot.worker.call("hmmSearch", { faa: job.faa, args: job.args });
        job.resolve(r);
      } catch (err) {
        job.reject(err);
        this.reset();
      } finally {
        grant.release();
      }
    } finally {
      slot.busy = false;
      if (this.slots.includes(slot)) this._dispatch();
    }
  }
  search(faa, args, emit) {
    return new Promise((resolve, reject) => {
      this.queue.push({ faa, args, resolve, reject, emit });
      this._dispatch();
    });
  }
}

const hmmPfam = new HmmStage("bac120-pfam.hmm", STAGE_MEM_MB.hmmPfam);
const hmmTigr = new HmmStage("bac120-tigrfam.hmm", STAGE_MEM_MB.hmmTigr);

// Shared ESM2 worker: owns one ORT session (half the CPU budget, 1..4 threads) and processes embed
// jobs sequentially on it (a second concurrent session gave no throughput gain and doubled the heap).
// Each embed job holds its thread grant while running.
class EsmStage {
  constructor() {
    this.slots = [];
    this.queue = [];
    this.active = 0;
    this.lastLoadMs = 0;
    this.lastLoadCache = "not loaded";
    this.loads = new Map(); // model URL -> { ms, cache } for the last load
  }
  desiredThreads() { return stageThreadsFor(); }
  currentThreads() { return this.slots.length ? this.slots[0].threads : this.desiredThreads(); }
  _closeSlots() {
    for (const slot of this.slots.splice(0)) {
      if (slot.reserved) { slot.reserved = false; scheduler.releaseMemory(STAGE_MEM_MB.esm); }
      slot.worker.terminate();
    }
  }
  reset() {
    const err = new Error("Embedding worker restarted");
    for (const job of this.queue.splice(0)) { try { job.reject(err); } catch (e) { /* ignore */ } }
    this._closeSlots();
  }
  reconfigureIfIdle() {
    const desired = this.desiredThreads();
    if (this.active === 0 && this.queue.length === 0 && this.slots.length && this.slots.some((s) => s.busy || s.threads !== desired)) {
      if (this.slots.every((s) => !s.busy) && this.slots[0].threads !== desired) this.reset();
    }
  }
  _spawnSlot(threads, modelUrl) {
    const slot = { worker: spawnStageWorker(), threads, modelUrl, ready: null, busy: false, initializing: false, reserved: true };
    scheduler.reserveMemory(STAGE_MEM_MB.esm);
    this.slots.push(slot);
    return slot;
  }
  _canSwitchModel(slot) {
    return !slot.busy && !slot.initializing && this.active === 0;
  }
  _initSlot(slot, emit) {
    if (!slot.ready) {
      const w = slot.worker;
      slot.initializing = true;
      const p = (async () => {
        const grant = await scheduler.acquire({ cpu: 1 });
        try {
          const r = await w.call("esmInit", { esmModel: slot.modelUrl, threads: slot.threads }, [], (prog) => {
            if (!emit) return;
            const frac = prog.total > 0 ? prog.loaded / prog.total : 0;
            emit("esm", `Downloading embedding model: ${mbText(prog.loaded)}${prog.total ? ` / ${mbText(prog.total)}` : ""} MB`,
              { preload: true, loaded: prog.loaded, total: prog.total, frac });
          });
          const ms = Math.round((r && r.loadMs) || 0);
          const cache = (r && r.cache) || "unknown";
          this.lastLoadMs = ms;
          this.lastLoadCache = cache;
          this.loads.set(slot.modelUrl, { ms, cache });
        } finally { grant.release(); }
      })().finally(() => {
        slot.initializing = false;
        if (this.slots.includes(slot)) this._dispatch();
      });
      slot.ready = p;
      p.catch(() => { /* caller resets the stage */ });
    }
    return slot.ready;
  }
  loadInfo(modelUrl) {
    return this.loads.get(modelUrl) || { ms: 0, cache: "not loaded" };
  }
  // Preload one worker during Prodigal (skipped if the memory budget is tight or another model's
  // session is busy; the first embed job switches/initializes the requested model on demand).
  init(emit, modelUrl) {
    let slot = this.slots[0];
    if (slot && slot.modelUrl !== modelUrl) {
      if (!this._canSwitchModel(slot) || this.queue.length) return Promise.resolve();
      this._closeSlots();
      slot = null;
    }
    if (!slot) {
      if (scheduler.memUsed + STAGE_MEM_MB.esm <= scheduler.memLimit) slot = this._spawnSlot(this.desiredThreads(), modelUrl);
      else return Promise.resolve();
    }
    return this._initSlot(slot, emit);
  }
  _dispatch() {
    // One ESM worker/session: two concurrent ESM2 4-thread sessions do not increase throughput
    // (memory-bandwidth/cache bound) and add a second ~650 MB heap, so jobs queue on this worker.
    const desired = this.desiredThreads();
    while (this.queue.length) {
      const job = this.queue[0];
      let slot = this.slots[0];
      if (slot && slot.modelUrl !== job.modelUrl) {
        if (!this._canSwitchModel(slot)) break;
        this._closeSlots();
        slot = null;
      }
      if (!slot) {
        if (scheduler.memUsed + STAGE_MEM_MB.esm <= scheduler.memLimit) slot = this._spawnSlot(desired, job.modelUrl);
        else break;
      }
      if (slot.busy || slot.initializing) break;
      slot.busy = true;
      this.active++;
      this.queue.shift();
      this._runJob(slot, job);
    }
  }
  async _runJob(slot, job) {
    try {
      try { await this._initSlot(slot, job.emit); }
      catch (err) { job.reject(err); this.reset(); return; }
      const cpu = Math.max(1, Math.min(slot.threads, scheduler.cpuLimit));
      const grant = await scheduler.acquire({ cpu });
      try {
        const r = await slot.worker.call("esmEmbed", { seq: job.seq });
        rememberSequenceEmbedding(job.modelId, job.seq, r.v);
        persistSequenceEmbedding(job.modelId, job.seq, r.v);
        if (job.cacheStats) job.cacheStats.computed++;
        job.resolve(r.v);
      } catch (err) {
        job.reject(err);
        this.reset();
      } finally {
        grant.release();
      }
    } finally {
      slot.busy = false;
      this.active = Math.max(0, this.active - 1);
      if (this.slots.includes(slot)) this._dispatch();
    }
  }
  embed(seq, emit, cacheStats = null, model) {
    const mem = lookupSequenceEmbeddingMemory(model.id, seq);
    if (mem) {
      if (cacheStats) cacheStats.memoryHits++;
      return Promise.resolve(mem);
    }
    return (async () => {
      const stored = await cachedSequenceEmbedding(model.id, seq);
      if (stored) {
        if (cacheStats) cacheStats.idbHits++;
        return stored;
      }
      return new Promise((resolve, reject) => {
        this.reconfigureIfIdle();
        this.queue.push({ seq, modelId: model.id, modelUrl: model.url, resolve, reject, emit, cacheStats });
        this._dispatch();
        // Note: seqs are embedded one sequence per job (batching reverted: end-to-end gain was small
        // and dynamic int8 scaling shifted probabilities vs the single-sequence path).
      });
    })();
  }
}

// Shared marker-protein embedding memo keyed by embedding model + exact amino-acid sequence: lets a
// new genome (or a fragment/similar assembly) skip ESM for marker proteins already embedded earlier.
// In-memory LRU + best-effort IndexedDB (cache-store.js -> embeddings store, up to 2048).
const SEQ_EMBED_MEMORY_MAX = 1024;
const seqEmbeddingMemory = new Map();
const seqEmbeddingKey = (modelId, seq) => `${modelId}:${seq}`;

function rememberSequenceEmbedding(modelId, seq, v) {
  if (!modelId || !seq || !v) return;
  const key = seqEmbeddingKey(modelId, seq);
  if (seqEmbeddingMemory.has(key)) seqEmbeddingMemory.delete(key);
  seqEmbeddingMemory.set(key, v);
  while (seqEmbeddingMemory.size > SEQ_EMBED_MEMORY_MAX) {
    seqEmbeddingMemory.delete(seqEmbeddingMemory.keys().next().value);
  }
}

function lookupSequenceEmbeddingMemory(modelId, seq) {
  const key = seqEmbeddingKey(modelId, seq);
  const v = seqEmbeddingMemory.get(key);
  if (!v) return null;
  seqEmbeddingMemory.delete(key);
  seqEmbeddingMemory.set(key, v);
  return v;
}

async function cachedSequenceEmbedding(modelId, seq) {
  const store = globalThis.BarbetCache;
  if (!store || typeof store.getEmbedding !== "function") return null;
  try {
    const rec = await store.getEmbedding(seq, modelId);
    if (rec && rec.v) {
      const v = rec.v instanceof Float32Array ? rec.v : new Float32Array(rec.v);
      rememberSequenceEmbedding(modelId, seq, v);
      return v;
    }
  } catch (err) { /* cache unavailable: embed normally */ }
  return null;
}

function persistSequenceEmbedding(modelId, seq, v) {
  const store = globalThis.BarbetCache;
  if (!store || typeof store.putEmbedding !== "function") return;
  try {
    void store.putEmbedding(seq, v, seq.length, modelId).catch(() => {});
  } catch (err) { /* ignore quota/blocked */ }
}

const esmStage = new EsmStage();

function resetPipelineStages() {
  hmmPfam.reset();
  hmmTigr.reset();
  esmStage.reset();
}

let _activePipelineSamples = 0;

// Marker search + ESM embedding for one genome. Stages run asynchronously on the shared workers,
// so the scheduler can interleave Prodigal, HMM searches and ESM embeddings across samples.
// `cache` is an optional per-sample memo: predicted proteins, per-chunk marker hits, and marker
// embeddings. A rerun of the same sample reuses whatever is already there and only computes the
// missing chunks/embeddings, for any marker target, repeats or model.
async function runPipelineStages({ genomeText, targetMarkers, chunkSize = 400, serial = false, emit, cache = null, embeddingModel = DEFAULT_EMBEDDING_MODEL }) {
  const esmModelId = Object.hasOwn(EMBEDDING_MODELS, embeddingModel) ? embeddingModel : DEFAULT_EMBEDDING_MODEL;
  const esmModel = { id: esmModelId, url: EMBEDDING_MODELS[esmModelId].file };
  const memo = cache || {};
  // Embeddings are model-specific: a memo made with the other ESM2 build must not be reused.
  const memoModel = memo.embeddingModel || DEFAULT_EMBEDDING_MODEL;
  if (memoModel !== esmModelId) memo.embeddings = new Map();
  memo.embeddingModel = esmModelId;
  const timings = {};
  const t0 = performance.now();
  let prots;
  let prodMode;
  const cachedProts = Array.isArray(memo.prots) && memo.prots.length > 0 && memo.prodigalMode;
  const esmWasReady = esmStage.slots.some((slot) => slot.modelUrl === esmModel.url && Boolean(slot.ready));
  const cacheStats = { memoryHits: 0, idbHits: 0, computed: 0 };
  let chunksReused = 0;
  let chunksComputed = 0;
  let embeddingsMemo = 0;

  let preloadPromise = null;
  let preloadErr = null;
  const startPreload = () => {
    preloadErr = null;
    preloadPromise = Promise.all([hmmPfam.init(emit), hmmTigr.init(emit), esmStage.init(emit, esmModel.url)])
      .catch((err) => { preloadErr = err; });
  };

  if (cachedProts) {
    prots = new Map(memo.prots);
    prodMode = memo.prodigalMode;
    timings.prodigalMs = 0;
    timings.prodigalCached = true;
    emit("prodigal", `Reusing ${prots.size} cached predicted genes (${prodMode} mode)`);
  } else {
    emit("prodigal", serial
      ? "Predicting genes…"
      : "Predicting genes + preloading marker search and embedding model…");
    const prodPromise = runProdigalStage(genomeText);
    if (!serial) startPreload();
    const prod = await prodPromise;
    timings.prodigalMs = Math.round(performance.now() - t0);
    prots = parseFastaMap(prod.faa);
    if (!prots.size) throw new Error("Gene prediction found no genes — the file may not be a nucleotide genome.");
    prodMode = prod.mode;
    emit("prodigal", `Predicted ${prots.size} genes (${prod.mode} mode) in ${timings.prodigalMs} ms`);
    if (serial) startPreload();
    await preloadPromise;
    if (preloadErr) throw preloadErr;
    const load = esmStage.loadInfo(esmModel.url);
    timings.esmLoadMs = Math.round(load.ms || 0);
    timings.esmLoadCache = esmWasReady ? "memory" : (load.cache || "unknown");
    memo.prots = [...prots.entries()];
    memo.prodigalMode = prodMode;
    memo.chunksFound = [];
    memo.embeddings = new Map();
  }
  if (!Array.isArray(memo.chunksFound)) memo.chunksFound = [];
  if (!(memo.embeddings instanceof Map)) memo.embeddings = new Map();

  // shuffle proteins so the streamed prefix is an unbiased random subset of the genome
  const list = shuffle([...prots.entries()].map(([id, seq]) => ({ id, seq })));
  const chunks = [];
  for (let i = 0; i < list.length; i += chunkSize) chunks.push(list.slice(i, i + chunkSize));

  const searchChunk = async (chunk, seenStems) => {
    const faaChunk = chunk.map((p) => ">" + p.id + "\n" + p.seq + "\n").join("");
    const [pf, tg] = await Promise.all([
      hmmPfam.search(faaChunk, ["--notextw", "-E", "0.001", "--domE", "0.001"], emit),
      hmmTigr.search(faaChunk, ["--noali", "--notextw", "--cut_nc"], emit),
    ]);
    const combined = new Map();
    for (const [k, v] of parseTopHits(pf.tbl)) combined.set(k, v);
    for (const [k, v] of parseTopHits(tg.tbl)) combined.set(k, v); // barbet: tigr overrides pfam keys
    const found = [];
    for (const [hmmId, seqIds] of combined) {
      const stem = hmmId.split(".")[0];
      if (!BAC120_STEMS.has(stem) || !seqIds.length || seenStems.has(stem)) continue;
      const seq = prots.get(seqIds[0]);
      if (seq) found.push({ stem, seq });
    }
    return found;
  };

  const tStream = performance.now();
  const makeResult = ({ embeddings, markersFound, chunksScanned, scanned }) => {
    if (!embeddings.length) throw new Error("no BAC120 marker genes found");
    const emb = new Float32Array(embeddings.length * 320);
    embeddings.forEach((e, i) => emb.set(e.v, i * 320));
    timings.streamMs = Math.round(performance.now() - tStream);
    timings.esmThreads = esmStage.currentThreads();
    const load = esmStage.loadInfo(esmModel.url);
    if (load.cache !== "not loaded") {
      timings.esmLoadMs = Math.round(load.ms || 0);
      timings.esmLoadCache = esmWasReady ? "memory" : load.cache;
    }
    const meanLen = Math.round(embeddings.reduce((s, e) => s + e.len, 0) / embeddings.length);
    emit("hmm", `Finding markers: finished — ${embeddings.length} marker embeddings from ${markersFound} families after ${scanned}/${prots.size} proteins in ${timings.streamMs} ms`);
    const cache = {
      geneMemoHit: cachedProts,
      geneMemoSource: "fresh",
      chunksReused,
      chunksComputed,
      embeddingsMemo,
      embeddingsSequenceMemory: cacheStats.memoryHits,
      embeddingsSequenceIdb: cacheStats.idbHits,
      embeddingsComputed: cacheStats.computed,
      hits: (cachedProts ? 1 : 0) + chunksReused + embeddingsMemo + cacheStats.memoryHits + cacheStats.idbHits,
      lookups: 1 + chunksScanned + embeddings.length,
    };
    return {
      emb, embCount: embeddings.length,
      proteins: prots.size, prodigalMode: prodMode,
      markersFound, markersEmbedded: embeddings.length,
      chunksScanned, chunksTotal: chunks.length, proteinsScanned: scanned,
      meanLen, targetMarkers, timings, cache,
    };
  };

  if (!cachedProts) {
    const foundStems = new Set();
    const queue = [];          // marker proteins waiting for ESM embedding
    const embeddings = [];     // { v: Float32Array(320), len }
    let scanned = 0, chunksScanned = 0;

    emit("hmm", `Finding markers: scanning ${chunks.length} chunks (${chunkSize} genes each) through the Bac120 marker profiles, embedding markers as found…`);
    let pending = searchChunk(chunks[0], foundStems);
    const embedNext = async () => {
      const m = queue.shift();
      let e = memo.embeddings.get(m.stem);
      if (e) {
        embeddingsMemo++;
      } else {
        const v = await esmStage.embed(m.seq, emit, cacheStats, esmModel);
        e = { v, len: m.seq.length };
        memo.embeddings.set(m.stem, e);
      }
      embeddings.push(e);
      emit("esm", `Embedding markers: ${scanned}/${prots.size} proteins scanned → ${foundStems.size} marker families found, ${embeddings.length}/${targetMarkers} embedded`);
    };

    for (let k = 0; k < chunks.length; k++) {
      // embed markers from the previous chunk while chunk k's hmmsearch runs
      while (queue.length && embeddings.length < targetMarkers) await embedNext();
      if (embeddings.length >= targetMarkers) break;
      const found = await pending;
      scanned += chunks[k].length;
      chunksScanned++;
      chunksComputed++;
      const unique = [];
      for (const f of found) {
        if (!foundStems.has(f.stem)) { foundStems.add(f.stem); queue.push(f); unique.push(f); }
      }
      memo.chunksFound[k] = unique;
      if (k + 1 < chunks.length && embeddings.length + queue.length < targetMarkers) {
        pending = searchChunk(chunks[k + 1], foundStems); // start next search while we embed
      }
    }
    while (queue.length && embeddings.length < targetMarkers) await embedNext();
    return makeResult({ embeddings, markersFound: foundStems.size, chunksScanned, scanned });
  }

  // Cached gene predictions: replay from the memoized chunk hits, scanning only chunks not yet
  // searched and embedding only markers not yet embedded.
  const markersByChunk = memo.chunksFound;
  const embCache = memo.embeddings;
  let cachedChunks = 0;
  let cachedMarkers = 0;
  while (cachedChunks < chunks.length && cachedChunks < markersByChunk.length) {
    cachedMarkers += (markersByChunk[cachedChunks] || []).length;
    cachedChunks++;
    if (cachedMarkers >= targetMarkers) break;
  }
  const mayNeedScan = cachedMarkers < targetMarkers && cachedChunks < chunks.length;
  let missingEmbeddings = false;
  let seen = 0;
  outer: for (let k = 0; k < cachedChunks; k++) {
    for (const m of markersByChunk[k] || []) {
      if (seen >= targetMarkers) break outer;
      if (!embCache.has(m.stem)) { missingEmbeddings = true; break outer; }
      seen++;
    }
  }
  if (mayNeedScan || missingEmbeddings) {
    const inits = [esmStage.init(emit, esmModel.url)];
    if (mayNeedScan) inits.push(hmmPfam.init(emit), hmmTigr.init(emit));
    await Promise.all(inits);
    const load = esmStage.loadInfo(esmModel.url);
    timings.esmLoadMs = Math.round(load.ms || 0);
    timings.esmLoadCache = esmWasReady ? "memory" : (load.cache || "unknown");
  } else {
    timings.esmLoadMs = 0;
    timings.esmLoadCache = esmWasReady ? "memory" : "not loaded";
  }

  const foundStems = new Set();
  if (mayNeedScan) {
    for (const listForChunk of markersByChunk) for (const m of listForChunk || []) foundStems.add(m.stem);
  }
  emit("hmm", mayNeedScan
    ? `Finding markers: scanning ${chunks.length} chunks (${chunkSize} genes each) through the Bac120 marker profiles, embedding markers as found…`
    : `Finding markers: reusing cached marker search — ${cachedChunks} of ${chunks.length} chunks, ${cachedMarkers} families`);

  const usedMarkers = [];
  let chunksScanned = 0;
  let scanned = 0;
  for (let k = 0; k < chunks.length; k++) {
    let found;
    if (k < markersByChunk.length) {
      found = markersByChunk[k] || [];
      chunksReused++;
    } else {
      found = await searchChunk(chunks[k], foundStems);
      const unique = [];
      for (const f of found) {
        if (!foundStems.has(f.stem)) { foundStems.add(f.stem); unique.push(f); }
      }
      found = unique;
      markersByChunk[k] = found;
      chunksComputed++;
    }
    for (const m of found) usedMarkers.push(m);
    chunksScanned = k + 1;
    scanned += chunks[k].length;
    if (usedMarkers.length >= targetMarkers) break;
  }

  const embeddings = [];
  let reused = 0;
  for (const m of usedMarkers) {
    if (embeddings.length >= targetMarkers) break;
    let e = embCache.get(m.stem);
    if (e) {
      reused++;
      embeddingsMemo++;
    } else {
      const v = await esmStage.embed(m.seq, emit, cacheStats, esmModel);
      e = { v, len: m.seq.length };
      embCache.set(m.stem, e);
    }
    embeddings.push(e);
  }
  if (embeddings.length) {
    emit("esm", `Embedding markers: ${scanned}/${prots.size} proteins scanned → ${usedMarkers.length} marker families found, ${embeddings.length}/${targetMarkers} embedded${reused === embeddings.length ? " (reused)" : ""}`);
  }
  return makeResult({ embeddings, markersFound: usedMarkers.length, chunksScanned, scanned });
}

// Release loaded ORT/ESM/HMM worker heaps and sessions when the user clears the browser cache
// (only call while no samples are active).
export function clearRuntimeCache() {
  resetClassifierWorker();
  resetPipelineStages();
  seqEmbeddingMemory.clear();
}

export function isNucleotideFasta(text) {
  let acgt = 0, tot = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith(">")) continue;
    for (const ch of raw.toUpperCase()) {
      if (ch < "A" || ch > "Z") continue;
      tot++;
      if (ch === "A" || ch === "C" || ch === "G" || ch === "T" || ch === "N") acgt++;
    }
  }
  return tot > 0 && acgt / tot > 0.85;
}

function countGenomeBp(text) {
  let bp = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith(">")) continue;
    for (const ch of raw.toUpperCase()) {
      if (ch === "A" || ch === "C" || ch === "G" || ch === "T" || ch === "N") bp++;
    }
  }
  return bp;
}

// Build 32-marker stacks covering every embedding at least `repeats` times.
// Mirrors barbet.data.BarbetPredictionDataset: greedy chunks of the index set, wrapping the
// remainder into the next stack; without replacement where possible, with replacement when
// there are fewer than 32 embeddings.
function barbetStacks(nEmbeddings, stackSize = 32, repeats = 2, seed = SAMPLE_SEED) {
  const idx = Array.from({ length: nEmbeddings }, (_, i) => i);
  const rand = makeRng(seed);
  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };
  const sample = (arr, k) => {
    const c = arr.slice(), out = [];
    while (out.length < k && c.length) out.push(c.splice(Math.floor(rand() * c.length), 1)[0]);
    return out;
  };
  const choices = (arr, k) => Array.from({ length: k }, () => arr[Math.floor(rand() * arr.length)]);
  const stacks = [];
  let remainder = [];
  for (let repeatIndex = 0; repeatIndex <= repeats; repeatIndex++) {
    if (remainder.length === 0 && repeatIndex >= repeats) break;
    const remSet = new Set(remainder);
    const available = idx.filter(i => !remSet.has(i));
    const needed = stackSize - remainder.length;
    const toAdd = available.length >= needed ? sample(available, needed) : choices(available, needed);
    stacks.push(remainder.concat(toAdd));
    const addSet = new Set(toAdd);
    remainder = shuffle(idx.filter(i => !addSet.has(i)));
    if (repeatIndex >= repeats) break;
    while (remainder.length >= stackSize) {
      stacks.push(remainder.slice(0, stackSize));
      remainder = remainder.slice(stackSize);
    }
  }
  return stacks;
}

// If a previous run was killed mid-sample (e.g. iOS reloaded the page for memory), the marker below
// survives in sessionStorage and the next run starts on the low-memory serial schedule (once).
const RUN_MARKER = "barbet-run";
const LOW_MEMORY_ERROR = /out of memory|no available backend|bad_alloc|Aborted\(|Gene prediction stopped|Marker search stopped/i;
let resumeSerial = (() => { try { return sessionStorage.getItem(RUN_MARKER) === "active"; } catch (e) { return false; } })();
let activeRuns = 0;
function markRunsActive(delta) {
  activeRuns = Math.max(0, activeRuns + delta);
  try {
    if (activeRuns > 0) sessionStorage.setItem(RUN_MARKER, "active");
    else sessionStorage.removeItem(RUN_MARKER);
  } catch (e) { /* storage blocked */ }
}

export async function runSample({ genomeText, fileName, markers = 120, repeats = 2, model = "rank1024_int8", embeddingModel = DEFAULT_EMBEDDING_MODEL, cache = null }, onProgress) {
  // Guard before the expensive pipeline: the full models (~2.3 GB heap) crash/reload phone browsers.
  if (MOBILE && model !== "rank1024_int8") {
    throw new Error("The full models need about 2.3 GB of memory and cannot run on phones. Choose the Distilled model.");
  }
  const esmModelId = Object.hasOwn(EMBEDDING_MODELS, embeddingModel) ? embeddingModel : DEFAULT_EMBEDDING_MODEL;
  const emit = (stage, msg, extra) => { if (onProgress) onProgress({ stage, msg, ...extra }); };
  const tStart = performance.now();

  markRunsActive(1);
  const serial = resumeSerial;
  resumeSerial = false;
  _activePipelineSamples++;
  let r;
  try {
    try {
      r = await runPipelineStages({ genomeText, targetMarkers: markers, serial, emit, cache, embeddingModel: esmModelId });
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (serial || !LOW_MEMORY_ERROR.test(msg)) throw err;
      // Memory-class failure (ORT refused the ESM session, HMM/Prodigal aborted): drop the persistent
      // stage workers and retry once on the serial schedule (Prodigal before preloading HMM/ESM).
      emit("prodigal", "Low memory — retrying on the serial schedule…");
      resetPipelineStages();
      try {
        r = await runPipelineStages({ genomeText, targetMarkers: markers, serial: true, emit, cache, embeddingModel: esmModelId });
      } catch (err2) {
        resetPipelineStages();
        throw err2;
      }
    }
  } finally {
    _activePipelineSamples = Math.max(0, _activePipelineSamples - 1);
    // phones: return HMM/ESM stage heaps before classification (and before the next sample);
    // desktops keep the shared stage workers warm between samples.
    if (MOBILE && _activePipelineSamples === 0) resetPipelineStages();
    markRunsActive(-1);
  }

  const nEmb = r.embCount;
  if (!nEmb) throw new Error("no marker embeddings produced (no BAC120 marker proteins found)");

  // 32-marker stacks covering each embedding >= repeats times (barbet BarbetPredictionDataset)
  const stacks = barbetStacks(nEmb, 32, repeats);
  const nStacks = stacks.length;
  if (!nStacks) throw new Error("no marker stacks produced");
  emit("resample", `resample: ${nEmb} marker embeddings, repeats=${repeats} → ${nStacks} stack${nStacks > 1 ? "s" : ""} of 32`);

  const x = new Float32Array(nStacks * 32 * 320);
  for (let g = 0; g < nStacks; g++) {
    for (let i = 0; i < 32; i++) {
      x.set(r.emb.subarray(stacks[g][i] * 320, (stacks[g][i] + 1) * 320), (g * 32 + i) * 320);
    }
  }

  const tree = await loadTree();
  // classifyStacks reports the classify (or, on a cache miss, model-download) stage itself: the
  // classifier worker stays alive between samples (cached ORT session); it is only replaced when a
  // classification fails, so phones do not reload the model for every file.
  const { logits, dims, ms, cacheLevel = "unknown" } = await classifyStacks(x, [nStacks, 32, 320], model, emit);

  const stackDecs = [];
  for (let g = 0; g < nStacks; g++) {
    stackDecs.push(decodePath(logits.subarray(g * dims[1], (g + 1) * dims[1]), tree));
  }

  // barbet averages the logits over stacks (modules.py: self.logits /= self.counts) and then
  // decodes the averaged logits; node probabilities/greedy lineage follow from that
  const avg = new Float32Array(dims[1]);
  for (let g = 0; g < nStacks; g++) {
    const off = g * dims[1];
    for (let i = 0; i < dims[1]; i++) avg[i] += logits[off + i] / nStacks;
  }
  const dec = decodeGreedy(avg, tree);
  const finalSpecies = dec.path.at(-1);
  const agreement = stackDecs.filter(d => d.path.at(-1) === finalSpecies).length;
  const stackPredictions = stackDecs.map(d => ({ species: d.path.at(-1) || "", p: d.p }));
  const totalMs = Math.round(performance.now() - tStart);

  emit("done", `done: ${fileName} → ${finalSpecies} p=${dec.p.toFixed(4)} in ${totalMs} ms`);

  return {
    fileName,
    genomeBp: countGenomeBp(genomeText),
    status: "ok",
    model,
    embeddingModel: esmModelId,
    markers,
    repeats,
    nStacks,
    dec,
    agreement,
    stackPredictions,
    markersFound: r.markersFound,
    markersEmbedded: r.markersEmbedded,
    proteins: r.proteins,
    proteinsScanned: r.proteinsScanned,
    proteinsTotal: r.proteins,
    chunksScanned: r.chunksScanned,
    chunksTotal: r.chunksTotal,
    prodigalMode: r.prodigalMode,
    meanLen: r.meanLen,
    cache: {
      ...(r.cache || {}),
      classifierCache: cacheLevel,
      esmModelCache: r.timings.esmLoadCache || "not loaded",
    },
    timings: {
      prodigalMs: r.timings.prodigalMs,
      prodigalCached: r.timings.prodigalCached === true,
      streamMs: r.timings.streamMs,
      classifierMs: Math.round(ms),
      esmLoadMs: r.timings.esmLoadMs,
      esmLoadCache: r.timings.esmLoadCache || "not loaded",
      esmThreads: r.timings.esmThreads,
      cpuBudget: scheduler.cpuLimit,
      totalMs,
    },
  };
}
