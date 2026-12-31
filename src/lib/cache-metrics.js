// Map a run result's cache counters to Run details KPI tiles.
const SOURCE = { memory: "memory", indexeddb: "IndexedDB", fresh: "fresh run" };
const CLASSIFIER = { memory: "memory", indexeddb: "IndexedDB", network: "downloaded" };
const CLASSIFIER_SUB = { memory: "worker session", indexeddb: "weights cache", network: "network weights" };
const ESM = { memory: "memory", indexeddb: "IndexedDB", network: "downloaded", "not loaded": "not loaded" };
const ESM_SUB = { memory: "worker session", indexeddb: "cached weights", network: "network weights", "not loaded": "fully cached run" };

export function cacheKpis(result) {
  const c = result.cache;
  if (!c) return [];
  const pct = c.lookups ? Math.round((c.hits / c.lookups) * 100) : 0;
  const embeddingHits = c.embeddingsMemo + c.embeddingsSequenceMemory + c.embeddingsSequenceIdb;
  const geneSource = SOURCE[c.geneMemoSource] || c.geneMemoSource || "fresh run";
  return [
    {
      label: "Cache hits",
      value: `${c.hits}/${c.lookups}`,
      sub: `${pct}% · gene, chunks, embeddings`,
      title: "Cache lookups: gene prediction (1), marker search chunks, marker embeddings",
    },
    {
      label: "Gene prediction cache",
      value: c.geneMemoHit ? "hit" : "miss",
      sub: c.geneMemoHit ? `genome memo · ${geneSource}` : "computed fresh",
      title: "Genome pipeline memo: predicted proteins reused before Prodigal",
    },
    {
      label: "Marker chunk cache",
      value: `${c.chunksReused}/${result.chunksScanned}`,
      sub: `memo reused · ${c.chunksComputed} newly scanned`,
      title: "HMM marker-search chunks reused from the genome memo vs newly scanned",
    },
    {
      label: "Embedding cache",
      value: `${embeddingHits}/${result.markersEmbedded}`,
      sub: `${c.embeddingsMemo} memo · ${c.embeddingsSequenceMemory} memory · ${c.embeddingsSequenceIdb} IndexedDB · ${c.embeddingsComputed} computed`,
      title: "Marker embeddings reused from the genome memo, memory LRU, IndexedDB sequence cache or computed with ESM",
    },
    {
      label: "Classifier cache",
      value: CLASSIFIER[c.classifierCache] || c.classifierCache || "—",
      sub: CLASSIFIER_SUB[c.classifierCache] || "model weights",
      title: "Classifier weights: worker session in memory, IndexedDB cache, or network download",
    },
    {
      label: "ESM model cache",
      value: ESM[c.esmModelCache] || c.esmModelCache || "—",
      sub: ESM_SUB[c.esmModelCache] || "embedding model",
      title: "Embedding model: worker session in memory, IndexedDB cache, network download, or not loaded for a fully cached run",
    },
  ];
}
