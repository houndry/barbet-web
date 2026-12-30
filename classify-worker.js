// classify-worker.js — Barbet classifier (onnxruntime-web WASM) in its own worker.
// Keeps multi-second classifier inference off the main thread and isolates ORT's wasm heap, so a failed
// or out-of-memory runtime is replaced simply by terminating this worker (see app/engine.js).

const BUILD_VERSION = new URL(self.location.href).searchParams.get("v") || "__BUILD_VERSION__";
importScripts("wasm-shim.js?v=" + encodeURIComponent(BUILD_VERSION));
importScripts("cache-store.js?v=" + encodeURIComponent(BUILD_VERSION));

const ORT_BASE = new URL("ort/", self.location.href).href;
let _ort = null;

function loadOrt(threads) {
  if (_ort) return _ort;
  importScripts(ORT_BASE + "ort.wasm.min.js");
  _ort = self.ort;
  // Thread count comes from the page (window.crossOriginIsolated + hardwareConcurrency): Safari's
  // WorkerGlobalScope.crossOriginIsolated is missing in some versions and would force 1 thread.
  _ort.env.wasm.numThreads = Number.isFinite(threads) && threads >= 1
    ? Math.min(4, threads)
    : (self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 4)) : 1);
  _ort.env.wasm.wasmPaths = ORT_BASE;
  return _ort;
}

// modelUrl -> Promise<InferenceSession>; failed loads are evicted so a later request can retry.
const sessions = new Map();

function getSession(modelUrl, onProgress) {
  let p = sessions.get(modelUrl);
  if (!p) {
    p = (async () => {
      const o = loadOrt(); // already loaded by classify()
      const buf = new Uint8Array(globalThis.BarbetCache && globalThis.BarbetCache.fetchArrayBuffer
        ? await globalThis.BarbetCache.fetchArrayBuffer(modelUrl, onProgress)
        : await (async () => {
            const resp = await fetch(modelUrl);
            if (!resp.ok) throw new Error(`Could not load ${String(modelUrl).split("/").pop()} (HTTP ${resp.status})`);
            return resp.arrayBuffer();
          })());
      return o.InferenceSession.create(buf, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    })();
    sessions.set(modelUrl, p);
    p.catch(() => { if (sessions.get(modelUrl) === p) sessions.delete(modelUrl); });
  }
  return p;
}

async function classify(m) {
  loadOrt(m.threads);
  // Stream download progress (cache miss) and tell the page when the session is ready, so it can
  // show a dedicated "Downloading model" stage before classification itself starts.
  const sess = await getSession(m.modelUrl, (p) => {
    self.postMessage({ type: "download", id: m.id, loaded: p.loaded, total: p.total });
  });
  self.postMessage({ type: "session", id: m.id });
  const t0 = performance.now();
  const input = new _ort.Tensor("float32", new Float32Array(m.x), m.shape);
  let out;
  try {
    out = await sess.run({ [sess.inputNames[0]]: input });
    const lt = out[sess.outputNames[0]];
    // Copy the logits out of ORT's wasm buffer before the output tensor is disposed.
    const logits = new Float32Array(lt.data);
    const dims = lt.dims.slice();
    return { logits, dims, ms: performance.now() - t0 };
  } finally {
    try { input.dispose?.(); } catch (e) { /* ignore */ }
    if (out) for (const t of Object.values(out)) { try { t?.dispose?.(); } catch (e) { /* ignore */ } }
  }
}

async function handle(m) {
  try {
    const { logits, dims, ms } = await classify(m);
    self.postMessage({ id: m.id, ok: true, logits, dims, ms }, [logits.buffer]);
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) });
  }
}

// ORT sessions are not safe to run concurrently: queue classification requests (parallel pipeline
// workers may finish at the same time); each classify takes ~0.03–0.1 s.
let chain = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.type !== "classify") return;
  chain = chain.then(() => handle(m));
};
