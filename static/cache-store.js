// cache-store.js — IndexedDB cache shared by the page (src/lib/engine/engine.js) and classic workers
// (worker.js, classify-worker.js). Loaded as a classic script so it can be used with importScripts.
//
// Stores:
//   assets       key -> { key, body: ArrayBuffer, type, size, updatedAt }
//   assetMeta    key -> { key, type, size, updatedAt } (small; stats/listing without cloning bodies)
//   pipeline     genome key -> { key, name, updatedAt, bytes, memo }
//   pipelineMeta key -> { key, name, bytes, updatedAt } (small; LRU pruning + stats)
//   embeddings   protein sequence key -> { key, v: Float32Array(320), len, updatedAt }
//   embeddingMeta key -> { key, bytes, updatedAt } (small; LRU pruning + stats)
//
// All operations are best-effort: if IndexedDB is unavailable/blocked/quota-limited, callers fall
// back to the network and ignore cache failures.
(function (global) {
  "use strict";

  const DB_NAME = "barbet-cache";
  const DB_VERSION = 2;
  const ASSET_VERSION = "v1"; // bump when model/data assets change at the same path
  // Model/data assets (classifier + ESM2 weights, pressed marker HMM DBs, taxonomy tree, ESM vocab)
  // are mirrored in the `barbet-models` Cloudflare R2 bucket behind this custom domain, so the repo
  // itself carries no multi-hundred-MB weights. For local development, point this back at
  // `new URL("assets/", global.location.href).href` to use the local assets/ directory, which the dev
  // and preview servers and serve.py expose at /assets/.
  const ASSET_BASE = "https://data.barbet.cpg.org.au/assets/";
  const MAX_PIPELINE = 100; // default LRU cap (main passes the user setting)
  const MAX_EMBEDDINGS = 2048; // shared marker-protein embedding cache
  const TRIM_EMBEDDINGS_TO = 1536;
  const EMBED_VERSION = "e2"; // e2 keys include the embedding model id
  const STORES = {
    assets: "assets",
    assetMeta: "assetMeta",
    pipeline: "pipeline",
    pipelineMeta: "pipelineMeta",
    embeddings: "embeddings",
    embeddingMeta: "embeddingMeta",
  };
  let dbPromise = null;

  function isSupported() {
    return typeof indexedDB !== "undefined";
  }

  function openDb() {
    if (!isSupported()) return Promise.reject(new Error("IndexedDB unavailable"));
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        let req;
        try {
          req = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (err) {
          reject(err);
          return;
        }
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const name of Object.values(STORES)) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "key" });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (e) { /* ignore */ }
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
      }).catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  }

  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
    });
  }

  function txP(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
    });
  }

  async function getOne(store, key) {
    const db = await openDb();
    const tx = db.transaction(store, "readonly");
    return reqP(tx.objectStore(store).get(key));
  }

  async function getAll(store) {
    const db = await openDb();
    const tx = db.transaction(store, "readonly");
    return reqP(tx.objectStore(store).getAll());
  }

  function assetKey(url) {
    let path;
    try {
      const base = global.location && global.location.href ? global.location.href : "http://localhost/";
      path = new URL(String(url), base).pathname;
    } catch (e) {
      path = String(url);
    }
    return ASSET_VERSION + ":" + path;
  }

  async function putAssetRecord(key, data, type) {
    const size = data && typeof data.byteLength === "number"
      ? data.byteLength
      : (data && typeof data.size === "number" ? data.size : 0);
    const now = Date.now();
    const db = await openDb();
    const tx = db.transaction([STORES.assets, STORES.assetMeta], "readwrite");
    tx.objectStore(STORES.assets).put({ key, body: data, type, size, updatedAt: now });
    tx.objectStore(STORES.assetMeta).put({ key, type, size, updatedAt: now });
    await txP(tx);
  }

  // Read a successful response body into an ArrayBuffer. With `onProgress`, stream the reader and
  // report { loaded, total } bytes (total 0 when the server sends no Content-Length), at most ~10
  // times per second plus a final reading. `onProgress` is ignored when the body cannot be streamed.
  async function readResponseBody(resp, onProgress) {
    if (!onProgress || !resp.body || typeof resp.body.getReader !== "function") return resp.arrayBuffer();
    const total = Number(resp.headers.get("content-length")) || 0;
    const reader = resp.body.getReader();
    const chunks = [];
    let loaded = 0;
    let last = -Infinity;
    const report = (force) => {
      const now = globalThis.performance ? globalThis.performance.now() : Date.now();
      if (!force && now - last < 100) return;
      last = now;
      try { onProgress({ loaded, total }); } catch (e) { /* ignore listener errors */ }
    };
    report(true);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      chunks.push(value);
      loaded += value.byteLength;
      report(false);
    }
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
    report(true);
    return merged.buffer;
  }

  // Response-compatible cached fetch for small/medium assets (HMM DBs, ESM model/vocab, tree).
  // `onProgress` (optional) reports download progress while the network response streams.
  async function fetchAsset(url, options, onProgress) {
    const method = String((options && options.method) || "GET").toUpperCase();
    const key = assetKey(url);
    if (method === "GET") {
      try {
        const rec = await getOne(STORES.assets, key);
        if (rec && rec.body) {
          const headers = new Headers();
          headers.set("Content-Type", rec.type || "application/octet-stream");
          if (rec.size != null) headers.set("Content-Length", String(rec.size));
          headers.set("X-Barbet-Cache", "hit");
          return new Response(rec.body, { status: 200, statusText: "OK", headers });
        }
      } catch (e) { /* cache miss/unavailable: use network */ }
    }
    const resp = await fetch(url, options);
    if (method !== "GET" || !resp.ok) return resp;
    const buf = await readResponseBody(resp, onProgress);
    const type = resp.headers.get("content-type") || "application/octet-stream";
    void putAssetRecord(key, buf, type).catch(() => {});
    return new Response(buf, {
      status: resp.status,
      statusText: resp.statusText,
      headers: { "Content-Type": type, "Content-Length": String(buf.byteLength) },
    });
  }

  // ArrayBuffer fetch for large model weights (avoids Response/String copies). `onProgress` receives
  // { loaded, total } in bytes (total is 0 when the server sends no Content-Length) while the response
  // streams from the network, at most ~10 times per second; cache hits return without calling it.
  async function fetchArrayBuffer(url, onProgress) {
    const key = assetKey(url);
    try {
      const rec = await getOne(STORES.assets, key);
      if (rec && rec.body) {
        if (rec.body instanceof ArrayBuffer) return rec.body;
        if (ArrayBuffer.isView(rec.body)) {
          return rec.body.buffer.slice(rec.body.byteOffset, rec.body.byteOffset + rec.body.byteLength);
        }
        if (typeof rec.body.arrayBuffer === "function") return rec.body.arrayBuffer();
      }
    } catch (e) { /* cache miss/unavailable: use network */ }
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Could not load ${String(url).split("/").pop()} (HTTP ${resp.status})`);
    }
    const buf = await readResponseBody(resp, onProgress);
    const type = resp.headers.get("content-type") || "application/octet-stream";
    void putAssetRecord(key, buf, type).catch(() => {});
    return buf;
  }

  // Whether the asset's bytes are already in the IndexedDB cache (so loading it needs no network).
  async function hasAsset(url) {
    if (!isSupported()) return false;
    try {
      return !!(await getOne(STORES.assetMeta, assetKey(url)));
    } catch (e) {
      return false;
    }
  }

  async function getPipeline(key) {
    try {
      return await getOne(STORES.pipeline, key);
    } catch (e) {
      return null;
    }
  }

  function pipelineLimit(value) {
    const n = Math.trunc(Number(value));
    if (!Number.isFinite(n)) return MAX_PIPELINE;
    return Math.max(0, Math.min(1024, n));
  }

  async function prunePipeline(maxEntries = MAX_PIPELINE) {
    const limit = pipelineLimit(maxEntries);
    const db = await openDb();
    const metas = await getAll(STORES.pipelineMeta);
    if (metas.length <= limit) return;
    metas.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    const drop = metas.slice(0, metas.length - limit);
    const pruneTx = db.transaction([STORES.pipeline, STORES.pipelineMeta], "readwrite");
    for (const m of drop) {
      pruneTx.objectStore(STORES.pipeline).delete(m.key);
      pruneTx.objectStore(STORES.pipelineMeta).delete(m.key);
    }
    await txP(pruneTx);
  }

  async function putPipeline(record, maxEntries = MAX_PIPELINE) {
    const limit = pipelineLimit(maxEntries);
    if (limit <= 0) {
      await prunePipeline(0);
      return;
    }
    const db = await openDb();
    const meta = {
      key: record.key,
      name: record.name || "",
      bytes: record.bytes || 0,
      updatedAt: record.updatedAt || Date.now(),
    };
    const tx = db.transaction([STORES.pipeline, STORES.pipelineMeta], "readwrite");
    tx.objectStore(STORES.pipeline).put(record);
    tx.objectStore(STORES.pipelineMeta).put(meta);
    await txP(tx);
    await prunePipeline(limit);
  }

  function embeddingKey(seq, model) {
    return EMBED_VERSION + ":" + (model || "default") + ":" + seq;
  }

  async function getEmbedding(seq, model) {
    const key = embeddingKey(seq, model);
    try {
      const rec = await getOne(STORES.embeddings, key);
      if (!rec || !rec.v) return null;
      const v = rec.v instanceof Float32Array ? rec.v : new Float32Array(rec.v);
      return { v, len: Number(rec.len) || seq.length };
    } catch (e) {
      return null;
    }
  }

  async function putEmbedding(seq, vector, len, model) {
    if (typeof seq !== "string" || !vector) return;
    const v = vector instanceof Float32Array ? vector : new Float32Array(vector);
    const key = embeddingKey(seq, model);
    const now = Date.now();
    const db = await openDb();
    const tx = db.transaction([STORES.embeddings, STORES.embeddingMeta], "readwrite");
    tx.objectStore(STORES.embeddings).put({ key, v, len: Number(len) || seq.length, updatedAt: now });
    tx.objectStore(STORES.embeddingMeta).put({ key, bytes: v.byteLength + seq.length * 2, updatedAt: now });
    await txP(tx);

    const metas = await getAll(STORES.embeddingMeta);
    if (metas.length > MAX_EMBEDDINGS) {
      metas.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
      const drop = metas.slice(0, metas.length - TRIM_EMBEDDINGS_TO);
      const pruneTx = db.transaction([STORES.embeddings, STORES.embeddingMeta], "readwrite");
      for (const m of drop) {
        pruneTx.objectStore(STORES.embeddings).delete(m.key);
        pruneTx.objectStore(STORES.embeddingMeta).delete(m.key);
      }
      await txP(pruneTx);
    }
  }

  async function clear() {
    const db = await openDb();
    const names = Object.values(STORES);
    const tx = db.transaction(names, "readwrite");
    for (const name of names) tx.objectStore(name).clear();
    await txP(tx);
  }

  async function stats() {
    if (!isSupported()) throw new Error("IndexedDB unavailable");
    const [assets, pipeline, embeddings] = await Promise.all([
      getAll(STORES.assetMeta),
      getAll(STORES.pipelineMeta),
      getAll(STORES.embeddingMeta),
    ]);
    return {
      assets: {
        count: assets.length,
        bytes: assets.reduce((sum, a) => sum + (a.size || 0), 0),
        items: assets,
      },
      pipeline: {
        count: pipeline.length,
        bytes: pipeline.reduce((sum, p) => sum + (p.bytes || 0), 0),
        items: pipeline,
      },
      embeddings: {
        count: embeddings.length,
        bytes: embeddings.reduce((sum, e) => sum + (e.bytes || 0), 0),
      },
    };
  }

  global.BarbetCache = {
    isSupported: isSupported(),
    fetchAsset,
    fetchArrayBuffer,
    hasAsset,
    getPipeline,
    putPipeline,
    prunePipeline,
    getEmbedding,
    putEmbedding,
    clear,
    stats,
    ASSET_VERSION,
    assetBase: ASSET_BASE,
  };
})(typeof self !== "undefined" ? self : globalThis);
