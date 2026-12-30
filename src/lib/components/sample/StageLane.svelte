<script>
  // Live progress of a running sample.
  import { formatClock } from "../../format.js";
  import { laneTitle, stagePct } from "../../stages.js";
  import { app } from "../../state/app.svelte.js";
  import StageTrack from "./StageTrack.svelte";

  let { sample } = $props();
  const pct = $derived(stagePct(sample, app.now));
</script>

<div id="live">
  <div class="lane">
    <div class="lane-top">
      <span class="lane-msg">{laneTitle(sample)}</span>
      <span class="lane-pct num" role="progressbar" aria-label="Sample progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}>{pct}%</span>
      <span class="lane-time num">{formatClock(Math.max(0, app.now - sample.startedAt))}</span>
    </div>
    <StageTrack {sample} />
  </div>
</div>
