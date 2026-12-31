<script>
  import { EMBEDDING_MODELS, MODELS } from "../../engine/engine.js";
  import { plural } from "../../format.js";
  import { ACCURACY_NOTE, HIGH_CONF_NOTE, MODEL_COPY, embeddingOptionText, modelOptionText, normalizeEmbeddingModel, STACK_SIZE, TAXONOMY_NAME } from "../../models.js";
  import { taxaSummaryText } from "../../state/app.svelte.js";
  import { openModel } from "../../state/navigation.js";

  let { result: r } = $props();
  const copy = $derived(MODEL_COPY[r.model]);
  const label = $derived(MODELS[r.model].label);
  const embeddingId = $derived(normalizeEmbeddingModel(r.embeddingModel));
</script>

<section aria-labelledby="model-panel-title">
  <div class="section-head">
    <h2 id="model-panel-title">Model</h2>
    <span class="section-meta num">{label}</span>
  </div>
  <dl class="sheet ledger model-panel">
    <div><dt>Model</dt><dd><button type="button" class="model-link" onclick={() => openModel(r.model)}>{modelOptionText(r.model)}</button> <span class="model-id mono">{label}</span></dd></div>
    <div><dt>Embedding model</dt><dd>{embeddingOptionText(embeddingId)} <span class="model-id mono">{EMBEDDING_MODELS[embeddingId].label}</span></dd></div>
    <div><dt>Taxonomy</dt><dd>{TAXONOMY_NAME}</dd></div>
    <div><dt>Can predict</dt><dd>{taxaSummaryText()}</dd></div>
    <div><dt>Accuracy</dt><dd>Species {copy.species} · Genus {copy.genus} · High-conf greedy {copy.highConf} <span class="help">{ACCURACY_NOTE}. {HIGH_CONF_NOTE}.</span></dd></div>
    <div><dt>Stacks</dt><dd>{r.repeats} → {r.nStacks} <span class="help">repeats → {plural(r.nStacks, "stack")} of {STACK_SIZE} markers</span></dd></div>
    <div><dt>Input</dt><dd>120 BAC120 marker proteins → 320-d protein embeddings</dd></div>
  </dl>
</section>
