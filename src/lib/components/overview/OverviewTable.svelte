<script>
  import { MODELS } from "../../engine/engine.js";
  import { embeddingModelName } from "../../models.js";
  import { formatMs, formatP, lastPath, taxonName } from "../../format.js";
  import { liveStageText } from "../../stages.js";
  import { confidenceStateOf } from "../../state/app.svelte.js";
  import { focusList, selectSample } from "../../state/navigation.js";
  import { list, toggleSort } from "../../state/sample-list.svelte.js";
  import ConfidenceBadge from "../ConfidenceBadge.svelte";
  import StatusGlyph from "../StatusGlyph.svelte";

  function open(sample) {
    selectSample(sample.id);
    focusList();
  }

  const noteFor = (sample) => (sample.status === "running" ? liveStageText(sample) : sample.error || "Waiting in the queue");
</script>

{#snippet header(key, label, right = false)}
  {const dir = $derived(list.sort.key === key ? list.sort.dir : null)}
  <th scope="col" class={["sort-th", { r: right }]} aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : "none"}><button type="button" class={["th-sort", { r: right }]} onclick={() => toggleSort(key)}>{label}<span class="sort-ind" aria-hidden="true">{dir ? (dir === "asc" ? "▲" : "▼") : "↕"}</span></button></th>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable) -->
<div class="sheet" tabindex="0" role="region" aria-label="Sample results, scrollable">
  <table class="table">
    <thead><tr>
      {@render header("sample", "Sample")}
      {@render header("species", "Species")}
      {@render header("confidence", "Confidence")}
      {#if list.mixed}{@render header("settings", "Settings")}{/if}
      {@render header("p", "p", true)}
      {@render header("agreement", "Agreement", true)}
      {@render header("markers", "Markers", true)}
      {@render header("time", "Time", true)}
    </tr></thead>
    <tbody>
      {#each list.sorted as sample (sample.id)}
        {const r = $derived(sample.result)}
        <!-- svelte-ignore a11y_click_events_have_key_events (the row's button is the keyboard control) -->
        <tr class="is-{confidenceStateOf(sample)}" data-act="open" data-id={sample.id} onclick={() => open(sample)}>
          <td><span class="status-cell"><StatusGlyph {sample} /><button type="button" class="link mono">{sample.displayName}</button></span></td>
          <td class="taxon">{r ? taxonName(lastPath(r.dec.path)) : "—"}</td>
          <td><ConfidenceBadge {sample} /></td>
          {#if list.mixed}<td class="cell-settings num">{MODELS[sample.model].label}, {embeddingModelName(sample.embeddingModel)}, {sample.markers} × {sample.repeats}</td>{/if}
          {#if r}
            <td class="r num">{formatP(r.dec.p)}</td>
            <td class="r num">{r.agreement}/{r.nStacks}</td>
            <td class="r num">{r.markersEmbedded}/{r.markersFound}</td>
            <td class="r num">{formatMs(r.timings.totalMs)}</td>
          {:else}
            <td colspan="3" class="cell-note"><span class="live-note" title={noteFor(sample)}>{noteFor(sample)}</span></td>
            <td class="r num">{formatMs(sample.elapsedMs)}</td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
</div>
