<script>
  // Model card, with a search over the species the model can predict.
  import { EMBEDDING_MODELS, MODELS } from "../engine/engine.js";
  import { formatInt } from "../format.js";
  import { ACCURACY_NOTE, EMBEDDING_COPY, HIGH_CONF_NOTE, MODEL_COPY, embeddingOptionText, modelOptionText, normalizeEmbeddingModel, TAXONOMY_NAME } from "../models.js";
  import { app, speciesCanPredictText, taxaSummaryText } from "../state/app.svelte.js";
  import { goBack } from "../state/navigation.js";
  import { searchSpecies, speciesIndex } from "../taxonomy.js";

  const SHOWN = 200;

  const id = $derived(app.modelPageId ?? Object.keys(MODEL_COPY)[0]);
  const copy = $derived(MODEL_COPY[id]);
  const embeddingId = $derived(normalizeEmbeddingModel(app.defaults.embeddingModel));
  const query = $derived(app.speciesQuery.trim());
  const index = $derived(app.tree && speciesIndex(app.tree));
  const matches = $derived(index && searchSpecies(index, query));

  const status = $derived.by(() => {
    if (!index) return app.treeStatus === "error" ? "Taxonomy tree unavailable." : "Loading taxonomy…";
    if (!matches.length) return `No predictable species match “${query}”.`;
    if (matches === index) return `${formatInt(index.length)} predictable species · showing first ${Math.min(SHOWN, index.length)} — search to narrow`;
    return `${formatInt(matches.length)} matching species${matches.length > SHOWN ? ` · showing first ${SHOWN}` : ""}`;
  });
</script>

<div class="pane model-page">
  <button type="button" class="back-link" onclick={goBack}>← Back</button>
  <h1 id="view-title" tabindex="-1">Model</h1>
  <div class="model-card-head">
    <div>
      <h2>{modelOptionText(id)}</h2>
      <p class="model-id mono">{MODELS[id].label}</p>
    </div>
    <span class="badge badge-neutral">{copy.trait}</span>
  </div>
  <dl class="sheet ledger model-panel">
    <div><dt>Model</dt><dd>{modelOptionText(id)} <span class="model-id mono">{MODELS[id].label}</span></dd></div>
    <div><dt>Embedding model</dt><dd>{embeddingOptionText(embeddingId)} <span class="model-id mono">{EMBEDDING_MODELS[embeddingId].label}</span> <span class="help">{EMBEDDING_COPY[embeddingId].note}. Change in Settings.</span></dd></div>
    <div><dt>Accuracy</dt><dd>Species {copy.species} · Genus {copy.genus} · High-conf greedy {copy.highConf} <span class="help">{ACCURACY_NOTE}. {HIGH_CONF_NOTE}.</span></dd></div>
    <div><dt>Taxonomy</dt><dd>{TAXONOMY_NAME}</dd></div>
    <div><dt>Can predict</dt><dd>{taxaSummaryText()}</dd></div>
    <div><dt>Input</dt><dd>120 BAC120 marker proteins → 320-d protein embeddings</dd></div>
  </dl>
  <section aria-labelledby="species-explorer-title">
    <div class="section-head">
      <h2 id="species-explorer-title">Predictable species</h2>
      <span class="section-meta num">{speciesCanPredictText()}</span>
    </div>
    <p class="help">Search the species this model can predict to check whether a species is included.</p>
    <label class="species-search">
      <span class="visually-hidden">Search predictable species</span>
      <input class="input" type="search" id="species-search" placeholder="Search species or genus, e.g. Escherichia coli" autocomplete="off" spellcheck="false" bind:value={app.speciesQuery} aria-controls="species-results" aria-describedby="species-search-status">
    </label>
    <p class="help num species-status" id="species-search-status" role="status">{status}</p>
    <div class="sheet species-list" id="species-results" role="list" aria-label="Predictable species">
      {#if !index}
        <p class="species-empty">{app.treeStatus === "error" ? "The taxonomy tree failed to load." : "Loading species…"}</p>
      {:else if !matches.length}
        <p class="species-empty">No species match “{query}”. Try a genus or species name without rank prefixes.</p>
      {:else}
        {#each matches.slice(0, SHOWN) as { display, lineage }}
          <div class="species-row" role="listitem">
            <span class="species-name taxon">{display}</span>
            <span class="species-lineage">{lineage}</span>
          </div>
        {/each}
      {/if}
    </div>
  </section>
</div>
