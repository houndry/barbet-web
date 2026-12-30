<script>
  // One ruled bar of run summary cells. Samples / High / Medium / Low confidence filter the sample list
  // (click again to clear); mean species p shows a tick per call against the High-confidence threshold.
  import { formatClock } from "../../format.js";
  import { app } from "../../state/app.svelte.js";
  import { list } from "../../state/sample-list.svelte.js";

  const counts = $derived(list.counts);
  const inProgress = $derived(counts.running + counts.queued);
  const cutoffs = $derived(app.confidence);
  const highAt = $derived((cutoffs.highP * 100).toFixed(1));
  const ps = $derived(app.samples.filter((sample) => sample.result).map((sample) => sample.result.dec.p));
  const meanP = $derived(ps.reduce((a, b) => a + b, 0) / ps.length);

  // Wall-clock time spent processing the listed samples: the union of each sample's [start, end]
  // interval. Parallel samples overlap and count once; idle gaps between separate runs are excluded.
  const elapsed = $derived.by(() => {
    let total = 0;
    let coveredTo = -Infinity;
    app.samples
      .filter((sample) => sample.startedAt !== null)
      .map(({ startedAt, elapsedMs }) => [startedAt, elapsedMs !== null ? startedAt + elapsedMs : Math.max(startedAt, app.now)])
      .sort((a, b) => a[0] - b[0])
      .forEach(([start, end]) => {
        total += Math.max(0, end - Math.max(start, coveredTo));
        coveredTo = Math.max(coveredTo, end);
      });
    return total;
  });

  function toggleFilter(level) {
    app.filter.confidence = app.filter.confidence === level ? "all" : level;
  }
</script>

{#snippet cell(level, label, value, sub)}
  <button type="button" class={["kpi", `v-${level}`, { "is-zero": !value }]} aria-pressed={app.filter.confidence === level} title="Filter samples: {label}" onclick={() => toggleFilter(level)}>
    <span class="kpi-label">{label}</span>
    <span class="kpi-value num">{value}</span>
    {#if sub}<span class="kpi-sub">{sub}</span>{/if}
  </button>
{/snippet}

<section class="kpi-strip" aria-label="Run summary and quick filters">
  {@render cell("all", "Samples", counts.all, inProgress ? `${inProgress} in progress` : "")}
  {@render cell("high", "High confidence", counts.high, `p ≥ ${cutoffs.highP.toFixed(2)}, ≥${cutoffs.highMarkers} markers, agreement ≥${cutoffs.agreeMin}`)}
  {@render cell("medium", "Medium confidence", counts.medium, "between High and Low cutoffs")}
  {@render cell("low", "Low confidence", counts.low, `p < ${cutoffs.lowP.toFixed(2)}, <${cutoffs.lowMarkers} markers, or error`)}
  <div class="kpi kpi-mean">
    <span class="kpi-label">Mean species p</span>
    <span class="kpi-value num">{ps.length ? meanP.toFixed(3) : "–"}</span>
    <span class="rug-box">
      <svg class="rug" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 25.5H100" stroke="var(--rule-strong)" vector-effect="non-scaling-stroke"/>
        <path d="M{highAt} 0V26" stroke="var(--ink-2)" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>
        {#each ps as p}
          <path d="M{(Math.max(0, Math.min(1, p)) * 100).toFixed(2)} 7V25" stroke="var(--accent)" stroke-width="3" vector-effect="non-scaling-stroke"/>
        {/each}
      </svg>
      <span class="kpi-sub rug-note" style:left="{highAt}%">High at {cutoffs.highP.toFixed(2)}</span>
    </span>
  </div>
  <div class="kpi kpi-time">
    <span class="kpi-label">Elapsed</span>
    <span class="kpi-value num">{formatClock(elapsed)}</span>
  </div>
</section>
