<script>
  // Cache hits of one run, by cache level.
  const SOURCE = { memory: "memory", indexeddb: "IndexedDB", fresh: "fresh run" };
  const CLASSIFIER = { memory: "memory session", indexeddb: "IndexedDB weights", network: "downloaded" };
  const ESM = { memory: "memory", indexeddb: "IndexedDB", network: "downloaded" };

  let { result } = $props();
  const c = $derived(result.cache);
  const pct = $derived(c.lookups ? Math.round((c.hits / c.lookups) * 100) : 0);
  const embeddingHits = $derived(c.embeddingsMemo + c.embeddingsSequenceMemory + c.embeddingsSequenceIdb);
</script>

{#snippet chip(label, value, detail, title)}
  <span class="cache-chip" {title}><span class="cache-chip-label">{label}</span> <strong>{value}</strong> {#if detail}<span class="cache-chip-detail">{detail}</span>{/if}</span>
{/snippet}

<div class="cache-strip" role="group" aria-label="Cache hits by level">
  {@render chip("Cache hits", `${c.hits}/${c.lookups}`, `(${pct}%)`, "Cache lookups: gene prediction (1), marker search chunks, marker embeddings")}
  {@render chip("Gene prediction", c.geneMemoHit ? `hit · genome memo (${SOURCE[c.geneMemoSource]})` : "computed", "", "Genome pipeline memo: predicted proteins reused before Prodigal")}
  {@render chip("Marker chunks", `${c.chunksReused}/${result.chunksScanned} memo reused`, `${c.chunksComputed} newly scanned`, "HMM marker-search chunks reused from the genome memo vs newly scanned")}
  {@render chip("Embeddings", `${embeddingHits}/${result.markersEmbedded} hits`, `${c.embeddingsMemo} memo · ${c.embeddingsSequenceMemory} memory · ${c.embeddingsSequenceIdb} IndexedDB · ${c.embeddingsComputed} computed`, "Marker embeddings reused from the genome memo, memory LRU, IndexedDB sequence cache or computed with ESM")}
  {@render chip("Classifier", CLASSIFIER[c.classifierCache] || c.classifierCache, "", "Classifier weights: worker session in memory, IndexedDB cache, or network download")}
  {@render chip("ESM model", ESM[c.esmModelCache] || c.esmModelCache, "", "Embedding model: worker session in memory, IndexedDB cache, network download, or not loaded for a fully cached run")}
</div>
