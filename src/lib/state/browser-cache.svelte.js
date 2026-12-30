// The IndexedDB cache (static/cache-store.js) as the app uses it: stored rerun memos, the Settings
// summary, the rerun cache limit and Clear cache.

import { clearRuntimeCache } from "../engine/engine.js";
import { errorMessage, formatBytes, plural } from "../format.js";
import { deserializePipelineMemo, memoByteSize, serializePipelineMemo } from "../pipeline-memo.js";
import { saveCacheLimit } from "../run-settings.js";
import { app } from "./app.svelte.js";
import { announce, toast } from "./ui.svelte.js";

const store = globalThis.BarbetCache;

class CacheInfo {
  assets = $state("Checking…");
  pipeline = $state("Checking…");
  embeddings = $state("Checking…");
  clearable = $state(true);
}

export const cacheInfo = new CacheInfo();

export async function refreshCacheInfo() {
  if (!store.isSupported) {
    cacheInfo.assets = cacheInfo.pipeline = cacheInfo.embeddings = "Unavailable";
    cacheInfo.clearable = false;
    return;
  }
  try {
    const { assets, pipeline, embeddings } = await store.stats();
    const summary = ({ count, bytes }, noun) => (count ? `${plural(count, noun)} · ${formatBytes(bytes)}` : "Empty");
    cacheInfo.assets = summary(assets, "file");
    cacheInfo.pipeline = summary(pipeline, "genome");
    cacheInfo.embeddings = summary(embeddings, "protein");
    cacheInfo.clearable = Boolean(assets.count || pipeline.count || embeddings.count);
  } catch {
    cacheInfo.assets = cacheInfo.pipeline = cacheInfo.embeddings = "Unavailable";
  }
}

export async function applyCacheLimit() {
  try { await store.prunePipeline(app.cacheLimit); } catch { /* storage blocked/quota */ }
  if (app.view === "settings") await refreshCacheInfo();
}

export function setCacheLimit(limit) {
  app.cacheLimit = limit;
  saveCacheLimit(limit);
  void applyCacheLimit();
}

export async function clearBrowserCache() {
  cacheInfo.clearable = false;
  try {
    await store.clear();
    for (const entry of [...app.samples, ...app.staged]) entry.cache = {};
    if (!app.processing) clearRuntimeCache();
    toast(app.processing ? "Stored cache cleared; loaded models stay until the run finishes" : "Browser cache cleared", "success");
    announce("Browser cache cleared");
  } catch (err) {
    toast(`Could not clear cache: ${errorMessage(err)}`, "error");
  } finally {
    void refreshCacheInfo();
  }
}

export async function loadPersistedPipeline(key) {
  if (app.cacheLimit <= 0) return null;
  try {
    return deserializePipelineMemo((await store.getPipeline(key))?.memo);
  } catch {
    return null;
  }
}

export async function persistPipelineCache(sample) {
  if (!sample.genomeKey || app.cacheLimit <= 0) return;
  const memo = serializePipelineMemo(sample.cache);
  if (!memo) return;
  try {
    await store.putPipeline({
      key: sample.genomeKey,
      name: sample.fileName,
      updatedAt: Date.now(),
      bytes: memoByteSize(memo),
      memo,
    }, app.cacheLimit);
    if (app.view === "settings") void refreshCacheInfo();
  } catch {
    // Quota/blocked IndexedDB: keep the in-memory memo for this session.
  }
}
