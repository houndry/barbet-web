<script>
  import { errorGuidance } from "../../confidence.js";
  import { MODELS } from "../../engine/engine.js";
  import { formatMs, plural } from "../../format.js";
  import { embeddingModelName } from "../../models.js";
  import { rerunSample } from "../../state/intake.js";
  import { openOverview } from "../../state/navigation.js";
  import { removeSample } from "../../state/queue.js";
  import ConfidenceBadge from "../ConfidenceBadge.svelte";
  import SampleResult from "./SampleResult.svelte";
  import StageLane from "./StageLane.svelte";
  import StageTrack from "./StageTrack.svelte";

  let { sample } = $props();
  const settings = $derived(`${MODELS[sample.model].label}, ${embeddingModelName(sample.embeddingModel)}, ${sample.markers} markers, ${plural(sample.repeats, "repeat")}`);
</script>

<article class="pane" data-sample-id={sample.id}>
  <div class="sample-top">
    <button type="button" class="back-link" onclick={openOverview}>← Overview</button>
    <div class="pane-actions">
      <button type="button" class="btn btn-small" aria-label="Rerun: {sample.displayName}" disabled={sample.active} title={sample.active ? "Wait for the run to finish" : undefined} onclick={() => rerunSample(sample)}>Rerun</button>
      <button type="button" class="btn btn-small" aria-label="Remove: {sample.displayName}" disabled={sample.status === "running"} title={sample.status === "running" ? "A running sample cannot be removed" : undefined} onclick={() => removeSample(sample)}>Remove</button>
    </div>
  </div>
  <div class="pane-head">
    <!-- A finished sample is headed by its species call, any other by its file name. -->
    {#if sample.status === "done"}
      <p class="file">{sample.displayName}</p>
    {:else}
      <h1 class="file" id="view-title" tabindex="-1">{sample.displayName}</h1>
    {/if}
    <ConfidenceBadge {sample} />
  </div>
  {#if sample.status === "done"}
    <SampleResult {sample} />
  {:else if sample.status === "error"}
    <section class="error-panel">
      <h2>{sample.error}</h2>
      <p>{errorGuidance(sample.error)}</p>
    </section>
    {#if sample.stageIndex >= 0}<StageTrack {sample} />{/if}
    <p class="state-text">Stopped after {formatMs(sample.elapsedMs)}. Ran with {settings}.</p>
  {:else if sample.status === "running"}
    <StageLane {sample} />
  {:else}
    <p class="state-title">Waiting in the queue</p>
    <StageTrack {sample} />
    <p class="state-text">Will run with {settings}.</p>
  {/if}
</article>
