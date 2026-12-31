<script>
  import { MODELS } from "../../engine/engine.js";
  import { ACCURACY_NOTE, HIGH_CONF_NOTE, MODEL_COPY, modelBlocked, modelOptionText, TAXONOMY_NAME } from "../../models.js";
  import { app, speciesCanPredictText } from "../../state/app.svelte.js";
  import { openModel } from "../../state/navigation.js";
  import { setDraft } from "../../state/settings.js";
</script>

<div role="group" aria-labelledby="cfg-model-title">
  <div class="run-label"><h3 id="cfg-model-title">Model</h3><span class="badge badge-neutral" id="cfg-model-default">Default {MODEL_COPY[app.defaults.model].name}</span></div>
  <div>
    <div class="model-options" role="radiogroup" aria-labelledby="cfg-model-title">
      {#each Object.entries(MODEL_COPY) as [id, { name, species, genus, highConf }] (id)}
        <div class="model-row">
          <label class={["model-option", { "is-disabled": modelBlocked(id) }]}>
            <input type="radio" name="model" value={id} disabled={modelBlocked(id)} checked={app.draft.model === id} onchange={() => setDraft("model", id)}>
            <span class="model-body">
              <span><strong>{modelOptionText(id)}</strong> <span class="help num">{id === app.defaults.model ? "Default" : ""}</span></span>
              <span class="model-id mono">{MODELS[id].label}</span>
              {#if modelBlocked(id)}<span class="help">Needs a desktop browser — about 2.3 GB of memory; phones run out of memory</span>{/if}
            </span>
            <span class="model-acc num">Species {species} · Genus {genus} · High-conf {highConf}</span>
          </label>
          <button type="button" class="text-link" aria-label="{name} model card" onclick={() => openModel(id)}>Model card</button>
        </div>
      {/each}
    </div>
    <p class="help">Default: Distilled (fast, 73 MB). Alternatives: Full 4-bit (more accurate, 233 MB), Full 8-bit (higher accuracy, 469 MB) and Full int8 (most accurate, 436 MB). All models predict {speciesCanPredictText()} with {TAXONOMY_NAME}. {ACCURACY_NOTE}. {HIGH_CONF_NOTE}.</p>
  </div>
</div>
