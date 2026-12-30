<script>
  import { stageMeta, stageModels } from "../../stages.js";
  import { app } from "../../state/app.svelte.js";

  let { sample } = $props();
</script>

<ol class="track" aria-label="Pipeline stages">
  {#each stageModels(sample, app.now) as { key, label, cls, frac }, i (key)}
    <li class="stage {cls}" data-stage={key} aria-current={i === sample.stageIndex ? "step" : undefined}><span class="stage-bar"><i style:transform="scaleX({frac.toFixed(3)})"></i></span><span class="stage-label">{label}{cls === "failed" ? " (stopped)" : ""}</span><span class="stage-meta num">{stageMeta(sample, key, i, cls, app.now)}</span></li>
  {/each}
</ol>
