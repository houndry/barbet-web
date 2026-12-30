// worker.js — stage worker for the Barbet browser pipeline (off the main thread).
// Classic worker started by app/engine.js in one of three roles, each with its own op set:
//   prodigal   — nucleotide genome FASTA → predicted proteins (one worker per job)
//   hmm        — hmmInit / hmmSearch against a pressed marker HMM DB (one persistent worker per DB)
//   esm        — esmInit / esmEmbed for ESM2 t6 int8 embeddings (one persistent worker)
// The engine's resource scheduler decides how many Prodigal jobs and which HMM/ESM jobs run at once.

const BUILD_VERSION = new URL(self.location.href).searchParams.get("v") || "__BUILD_VERSION__";
importScripts("wasm-shim.js?v=" + encodeURIComponent(BUILD_VERSION));
importScripts("cache-store.js?v=" + encodeURIComponent(BUILD_VERSION));

const WASM_BASE = new URL("wasm-tools/", self.location.href).href;
const ASSET_BASE = globalThis.BarbetCache.assetBase;
const ORT_BASE = new URL("ort/", self.location.href).href;

// ------------------------------------------------------------------ helpers
async function fetchOk(url, onProgress) {
  const resp = globalThis.BarbetCache && globalThis.BarbetCache.fetchAsset
    ? await globalThis.BarbetCache.fetchAsset(String(url), undefined, onProgress)
    : await fetch(url);
  if (!resp.ok) throw new Error(`Could not load ${String(url).split("/").pop()} (HTTP ${resp.status})`);
  return resp;
}

function tokenize(seq, alphabet) {
  const ids = [alphabet["<cls>"]];
  for (const ch of seq.toUpperCase()) ids.push(alphabet[ch] !== undefined ? alphabet[ch] : alphabet["<unk>"]);
  ids.push(alphabet["<eos>"]);
  return ids;
}

// ------------------------------------------------------------------ onnxruntime-web (ESM stage)
let _ort = null;
function loadOrt(threads) {
  if (!_ort) {
    importScripts(ORT_BASE + "ort.wasm.min.js");
    _ort = self.ort;
    // threaded wasm needs SharedArrayBuffer => cross-origin isolation (COOP/COEP headers)
    _ort.env.wasm.wasmPaths = ORT_BASE;
    // Thread budget comes from the page scheduler: Safari's worker scope sometimes lacks
    // crossOriginIsolated, and the scheduler must not oversubscribe cores.
    const fallback = self.crossOriginIsolated
      ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 4)) : 1;
    _ort.env.wasm.numThreads = Number.isFinite(threads) && threads >= 1
      ? Math.min(4, Math.trunc(threads)) : fallback;
  }
  return _ort;
}

const _esmSessions = new Map();
async function getEsmSession(modelUrl, threads, onProgress) {
  const key = modelUrl + "|" + (threads || "auto");
  if (_esmSessions.has(key)) {
    const s = await _esmSessions.get(key);
    return { ...s, cache: "memory" };
  }
  const p = (async () => {
    const ort = loadOrt(threads);
    const t0 = performance.now();
    const resp = await fetchOk(new URL(modelUrl, self.location.href).href, onProgress);
    const cache = resp.headers.get("X-Barbet-Cache") === "hit" ? "indexeddb" : "network";
    const buf = new Uint8Array(await resp.arrayBuffer());
    const sess = await ort.InferenceSession.create(buf, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    const alphabet = (await (await fetchOk(ASSET_BASE + "demo_esm.json")).json()).alphabet;
    return { sess, alphabet, loadMs: Math.round(performance.now() - t0), cache };
  })();
  _esmSessions.set(key, p);
  // Never cache a failed load: the next sample would fail forever with the same rejection.
  p.catch(() => { if (_esmSessions.get(key) === p) _esmSessions.delete(key); });
  return p;
}


let _esm = null;
async function esmInit(modelUrl, threads, onProgress) {
  const s = await getEsmSession(modelUrl, threads, onProgress);
  _esm = { sess: s.sess, alphabet: s.alphabet };
  return { loadMs: s.loadMs, cache: s.cache || "memory" };
}


async function embedSequence(seq, sess, alphabet) {
  const ort = loadOrt();
  const ids = tokenize(seq, alphabet);
  const L = ids.length;
  const arr = new BigInt64Array(L);
  for (let i = 0; i < L; i++) arr[i] = BigInt(ids[i]);
  const input = new ort.Tensor("int64", arr, [1, L]);
  let out;
  try {
    out = await sess.run({ [sess.inputNames[0]]: input });
    const hidden = out[sess.outputNames[0]];
    const data = hidden.data, dim = hidden.dims[2];
    const mean = new Float32Array(dim);
    const n = L - 2;
    for (let p = 1; p < L - 1; p++) {
      const off = p * dim;
      for (let d = 0; d < dim; d++) mean[d] += data[off + d];
    }
    for (let d = 0; d < dim; d++) mean[d] /= n;
    return mean;
  } finally {
    try { input.dispose?.(); } catch { /* ignore */ }
    if (out) for (const t of Object.values(out)) { try { t?.dispose?.(); } catch { /* ignore */ } }
  }
}

async function esmEmbed(seq) {
  if (!_esm) throw new Error("esmInit not called");
  return embedSequence(seq, _esm.sess, _esm.alphabet);
}

// ------------------------------------------------------------------ Prodigal (prodigal stage worker)
let _prodigalLoaded = false;
async function runProdigal(genomeText) {
  if (!_prodigalLoaded) {
    importScripts(WASM_BASE + "prodigal.js");
    _prodigalLoaded = true;
  }
  // complete genome (>= 2 Mb) → single (native gene model, ~6x faster than meta);
  // short/fragmented input → meta (metagenomic gene finding)
  let acgt = 0;
  for (const raw of genomeText.split(/\r?\n/)) {
    if (raw.startsWith(">")) continue;
    for (const ch of raw.toUpperCase()) if (ch === "A" || ch === "C" || ch === "G" || ch === "T" || ch === "N") acgt++;
  }
  const mode = acgt >= 2000000 ? "single" : "meta";
  const mod = await self.createProdigalModule({
    print: () => {}, printErr: () => {},
    locateFile: f => WASM_BASE + (f.endsWith(".wasm") ? "prodigal.wasm" : f),
  });
  mod.FS.writeFile("/genome.fna", genomeText);
  try { if (mod.FS.analyzePath("/proteins.faa").exists) mod.FS.unlink("/proteins.faa"); } catch (e) { /* fresh FS */ }
  let rc;
  try {
    rc = mod.callMain(["-a", "/proteins.faa", "-p", mode, "-i", "/genome.fna"]);
  } catch (e) {
    if (e && e.name === "ExitStatus") { if (e.status !== 0) throw new Error(`Gene prediction stopped (exit code ${e.status})`); }
    else throw new Error(`Gene prediction failed: ${(e && e.message) || e}`);
  }
  if (typeof rc === "number" && rc !== 0) throw new Error(`Gene prediction stopped (exit code ${rc})`);
  if (!mod.FS.analyzePath("/proteins.faa").exists) throw new Error("Gene prediction produced no genes.");
  return { faa: mod.FS.readFile("/proteins.faa", { encoding: "utf8" }), mode };
}

// ------------------------------------------------------------------ HMMER hmmsearch (hmm stage worker)
let _hmmLoaded = false;
let _hmmMod = null, _hmmDb = null;

async function hmmInit(dbName, report) {
  if (_hmmMod && _hmmDb === dbName) return;
  if (!_hmmLoaded) {
    importScripts(WASM_BASE + "hmmsearch.js");
    _hmmLoaded = true;
  }
  const mod = await self.createHmmsearchModule({
    print: () => {}, printErr: () => {},
    locateFile: f => WASM_BASE + f,
  });
  // The four pressed-DB files download in parallel; report combined progress as the mean of each
  // file's loaded/total share (total is withheld until every file's Content-Length is known).
  const exts = [".h3f", ".h3i", ".h3m", ".h3p"];
  const files = exts.map(() => ({ loaded: 0, total: 0 }));
  const summarize = () => {
    const loaded = files.reduce((s, f) => s + f.loaded, 0);
    const complete = files.every((f) => f.total > 0);
    const total = complete ? files.reduce((s, f) => s + f.total, 0) : 0;
    const frac = files.reduce((s, f) => s + (f.total ? Math.min(1, f.loaded / f.total) : 0), 0) / files.length;
    report({ loaded, total, frac });
  };
  await Promise.all(exts.map(async (ext, i) => {
    const file = files[i];
    const resp = await fetchOk(ASSET_BASE + dbName + ext, (p) => {
      file.loaded = p.loaded;
      file.total = p.total;
      summarize();
    });
    mod.FS.writeFile("/" + dbName + ext, new Uint8Array(await resp.arrayBuffer()));
  }));
  _hmmMod = mod;
  _hmmDb = dbName;
}

async function hmmSearchFaa(faaText, extraArgs) {
  if (!_hmmMod) throw new Error("Marker search database not loaded");
  _hmmMod.FS.writeFile("/proteins.faa", faaText);
  try { if (_hmmMod.FS.analyzePath("/out.tbl").exists) _hmmMod.FS.unlink("/out.tbl"); } catch (e) { /* fresh FS */ }
  let rc;
  try {
    rc = _hmmMod.callMain([...extraArgs, "--tblout", "/out.tbl", "-o", "/out", "/" + _hmmDb, "/proteins.faa"]);
  } catch (e) {
    if (e && e.name === "ExitStatus") { if (e.status !== 0) throw new Error(`Marker search stopped (exit code ${e.status})`); }
    else throw new Error(`Marker search failed: ${(e && e.message) || e}`);
  }
  if (typeof rc === "number" && rc !== 0) throw new Error(`Marker search stopped (exit code ${rc})`);
  if (!_hmmMod.FS.analyzePath("/out.tbl").exists) throw new Error("Marker search produced no table.");
  const tbl = _hmmMod.FS.readFile("/out.tbl", { encoding: "utf8" });
  return { tbl };
}

// ------------------------------------------------------------------ RPC
self.onmessage = async (ev) => {
  const { id, op, payload } = ev.data || {};
  // Mid-operation download progress: `{ id, progress }` (no `ok`), consumed by the engine's call().
  const report = (progress) => self.postMessage({ id, progress });
  try {
    if (op === "prodigal") {
      const r = await runProdigal(payload.genomeText);
      self.postMessage({ id, ok: true, result: r });
    } else if (op === "hmmInit") {
      await hmmInit(payload.db, report);
      self.postMessage({ id, ok: true, result: { db: payload.db } });
    } else if (op === "hmmSearch") {
      const r = await hmmSearchFaa(payload.faa, payload.args);
      self.postMessage({ id, ok: true, result: r });
    } else if (op === "esmInit") {
      const r = await esmInit(payload.esmModel, payload.threads, report);
      self.postMessage({ id, ok: true, result: r });
    } else if (op === "esmEmbed") {
      const v = await esmEmbed(payload.seq);
      self.postMessage({ id, ok: true, result: { v } }, [v.buffer]);
    } else {
      throw new Error("unknown op: " + op);
    }
  } catch (err) {
    // The message only: err.stack omits it in Safari and reads as noise elsewhere.
    self.postMessage({ id, ok: false, error: String((err && err.message) || err).split("\n", 1)[0] });
  }
};
