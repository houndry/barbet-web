<script>
  import { EMBEDDING_MODELS } from "../../engine/engine.js";
  import { DEFAULT_EMBEDDING_MODEL, EMBEDDING_COPY, embeddingOptionText } from "../../models.js";
  import { app } from "../../state/app.svelte.js";
  import { setDraft } from "../../state/settings.js";
</script>

<div role="group" aria-labelledby="cfg-embedding-model-title">
  <div class="run-label"><h3 id="cfg-embedding-model-title">Embedding model</h3><span class="badge badge-neutral" id="cfg-embedding-model-default">Default {EMBEDDING_COPY[DEFAULT_EMBEDDING_MODEL].name}</span></div>
  <div>
    <div class="model-options" role="radiogroup" aria-labelledby="cfg-embedding-model-title">
      {#each Object.entries(EMBEDDING_COPY) as [id, { name, trait }] (id)}
        <div class="model-row">
          <label class="model-option">
            <input type="radio" name="embeddingModel" value={id} checked={app.draft.embeddingModel === id} onchange={() => setDraft("embeddingModel", id)}>
            <span class="model-body">
              <span><strong>{embeddingOptionText(id)}</strong> <span class="help num">{id === app.defaults.embeddingModel ? "Default" : ""}</span></span>
              <span class="model-id mono">{EMBEDDING_MODELS[id].label}</span>
            </span>
            <span class="model-acc num">{trait}</span>
          </label>
        </div>
      {/each}
    </div>
    <p class="help">ESM2 t6 layer-6 embeddings for BAC120 marker proteins. {EMBEDDING_COPY.esm_fp32.note}; {EMBEDDING_COPY.esm_int8.note}. Default on this device: {embeddingOptionText(DEFAULT_EMBEDDING_MODEL)}. Changing it recomputes cached marker embeddings.</p>
  </div>
</div>
