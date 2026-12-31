<script>
  import { EMBEDDING_MODELS, MODELS } from "../../engine/engine.js";
  import { ACCURACY_NOTE, DEFAULT_EMBEDDING_MODEL, EMBEDDING_COPY, HIGH_CONF_NOTE, MODEL_COPY, TAXONOMY_NAME } from "../../models.js";
  import { speciesCanPredictText, taxaSummaryText } from "../../state/app.svelte.js";
  import { openModel } from "../../state/navigation.js";
</script>

<section aria-labelledby="models-title">
  <h2 id="models-title">Models</h2>
  <div class="sheet">
    <table class="table" aria-labelledby="models-title">
      <thead><tr><th scope="col">Model</th><th scope="col" class="r">Size</th><th scope="col" class="r">Can predict</th><th scope="col" class="r">Species</th><th scope="col" class="r">Genus</th><th scope="col" class="r">High-conf greedy</th></tr></thead>
      <tbody>
        {#each Object.entries(MODEL_COPY) as [id, { name, size, species, genus, highConf }] (id)}
          <tr>
            <td><button type="button" class="model-link" onclick={() => openModel(id)}>{name}</button> <span class="model-id mono">{MODELS[id].label}</span></td>
            <td class="r num">{size}</td>
            <td class="r num">{speciesCanPredictText()}</td>
            <td class="r num">{species}</td>
            <td class="r num">{genus}</td>
            <td class="r num">{highConf}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <p class="help">{ACCURACY_NOTE}. {HIGH_CONF_NOTE}. Taxonomy {TAXONOMY_NAME}: {taxaSummaryText()}.</p>
  <h3 class="models-subhead" id="embedding-models-title">Embedding model</h3>
  <div class="sheet">
    <table class="table" aria-labelledby="embedding-models-title">
      <thead><tr><th scope="col">Model</th><th scope="col" class="r">Size</th><th scope="col">Embeddings</th></tr></thead>
      <tbody>
        {#each Object.entries(EMBEDDING_COPY) as [id, { name, size, note }] (id)}
          <tr>
            <td><strong>{name}</strong> {#if id === DEFAULT_EMBEDDING_MODEL}<span class="badge badge-neutral">Default</span>{/if}<br><span class="model-id mono">{EMBEDDING_MODELS[id].label}</span></td>
            <td class="r num">{size}</td>
            <td><span class="help">{note}</span></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <p class="help">Change the embedding model in Run settings; changing it recomputes cached marker embeddings.</p>
</section>
