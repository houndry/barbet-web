<script>
  import { cacheKpis } from "../../cache-metrics.js";
  import { CONFIDENCE_LONG_LABEL, confidenceReasons } from "../../confidence.js";
  import { formatInt, formatMs, formatP, gtdbUrl, lastPath, plural, taxonName } from "../../format.js";
  import { TAXONOMY_NAME } from "../../models.js";
  import { app, confidenceOf, speciesCanPredictText } from "../../state/app.svelte.js";
  import { RANK_NAMES } from "../../taxonomy.js";
  import Kpi from "../Kpi.svelte";
  import ModelPanel from "./ModelPanel.svelte";
  import TaxonomyFlow from "./TaxonomyFlow.svelte";

  let { sample } = $props();
  const r = $derived(sample.result);
  const t = $derived(r.timings);
  const species = $derived(lastPath(r.dec.path));
  const level = $derived(confidenceOf(sample));
  const reasons = $derived(confidenceReasons(r, level, app.confidence));

  function toggleTaxon(name) {
    app.filter.taxon = app.filter.taxon === name ? "" : name;
  }
</script>

<div class="call"><h1 class="call-species" id="view-title" tabindex="-1"><a class="gtdb-link call-link taxon" href={gtdbUrl(species)} target="_blank" rel="noopener noreferrer" title="Open {taxonName(species)} in GTDB">{taxonName(species)}</a></h1><span class="call-p num">p(species) = {formatP(r.dec.p)}</span></div>
{#if reasons}
  <p class={["reason", { "is-low": level === "low" }]}>{CONFIDENCE_LONG_LABEL[level]}: {reasons}.</p>
{/if}
<ol class="lineage" aria-label="Predicted lineage">
  {#each r.dec.path as name, i}
    <li><button type="button" class={{ taxon: i > 4 }} aria-pressed={app.filter.taxon === name} title="{RANK_NAMES[i]}, p {formatP(r.dec.cum[i])}. Click to filter samples." onclick={() => toggleTaxon(name)}>{taxonName(name)}</button></li>
  {/each}
</ol>
<section class="kpis stats" aria-label="Sample statistics">
  <Kpi label="Taxonomy" value={TAXONOMY_NAME} sub={speciesCanPredictText()} />
  <Kpi label="Markers" value="{r.markersEmbedded}/{r.markersFound}" sub="embedded / found" />
  <Kpi label="Proteins" value="{formatInt(r.proteinsScanned)}/{formatInt(r.proteinsTotal)}" sub="scanned / total" />
  <Kpi label="Agreement" value="{r.agreement}/{r.nStacks}" sub={r.nStacks === 1 ? "one stack, nothing to compare" : "stacks match the call"} />
  <Kpi label="Genome size" value="{formatInt(r.genomeBp)} bp" />
  <Kpi label="Total time" value={formatMs(t.totalMs)} />
</section>
<TaxonomyFlow {sample} />
<section aria-labelledby="stacks-title">
  <div class="section-head">
    <h2 id="stacks-title">Per-stack predictions</h2>
    <span class="section-meta num">{r.agreement} of {plural(r.nStacks, "stack")} agree</span>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable) -->
  <div class="sheet stack-scroll" tabindex="0" role="region" aria-labelledby="stacks-title">
    <table class="table">
      <thead><tr><th scope="col">Stack #</th><th scope="col">Species</th><th scope="col" class="r">p</th></tr></thead>
      <tbody>
        {#each r.stackPredictions as stack, i}
          {const differs = $derived(stack.species !== species)}
          <tr class={{ differs }}>
            <td class="num">{i + 1}</td>
            <td><span class="taxon">{taxonName(stack.species) || "—"}</span>{differs ? " (differs)" : ""}</td>
            <td class="r num">{formatP(stack.p)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>
<ModelPanel result={r} />
<section class="run-details" aria-labelledby="run-details-title">
  <div class="section-head">
    <h2 id="run-details-title">Run details</h2>
  </div>
  <div class="kpis stats">
    <Kpi label="Chunks" value="{r.chunksScanned}/{r.chunksTotal}" sub="marker search, scanned / total" />
    <Kpi label="Predicting genes" value={t.prodigalCached ? "cached" : formatMs(t.prodigalMs)} sub="{r.prodigalMode} mode" />
    <Kpi label="Finding + embedding markers" value={formatMs(t.streamMs)} sub="overlap time" />
    <Kpi label="Classifying" value={formatMs(t.classifierMs)} sub="all stacks" />
    <Kpi label="Model load" value={formatMs(t.esmLoadMs)} sub="embedding model" />
    <Kpi label="Mean marker length" value="{formatInt(Math.round(r.meanLen))} aa" />
    {#each cacheKpis(r) as k}
      <Kpi label={k.label} value={k.value} sub={k.sub} title={k.title} />
    {/each}
  </div>
</section>
