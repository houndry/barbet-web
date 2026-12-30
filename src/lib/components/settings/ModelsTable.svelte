<script>
  import { MODELS } from "../../engine/engine.js";
  import { ACCURACY_NOTE, MODEL_COPY, TAXONOMY_NAME } from "../../models.js";
  import { speciesCanPredictText, taxaSummaryText } from "../../state/app.svelte.js";
  import { openModel } from "../../state/navigation.js";
</script>

<section aria-labelledby="models-title">
  <h2 id="models-title">Models</h2>
  <div class="sheet">
    <table class="table" aria-labelledby="models-title">
      <thead><tr><th scope="col">Model</th><th scope="col" class="r">Size</th><th scope="col" class="r">Can predict</th><th scope="col" class="r">Species</th><th scope="col" class="r">Genus</th></tr></thead>
      <tbody>
        {#each Object.entries(MODEL_COPY) as [id, { name, size, species, genus }] (id)}
          <tr>
            <td><button type="button" class="model-link" onclick={() => openModel(id)}>{name}</button> <span class="model-id mono">{MODELS[id].label}</span></td>
            <td class="r num">{size}</td>
            <td class="r num">{speciesCanPredictText()}</td>
            <td class="r num">{species}</td>
            <td class="r num">{genus}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <p class="help">{ACCURACY_NOTE}. Taxonomy {TAXONOMY_NAME}: {taxaSummaryText()}.</p>
</section>
