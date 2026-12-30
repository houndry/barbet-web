<script>
  import { formatBpShort, formatBytes, formatP, lastPath, taxonName } from "../format.js";
  import { liveStageText } from "../stages.js";
  import { app, confidenceStateOf } from "../state/app.svelte.js";
  import { focusMain, selectSample, setDrawer } from "../state/navigation.js";
  import { ui } from "../state/ui.svelte.js";
  import ConfidenceBadge from "./ConfidenceBadge.svelte";
  import StatusGlyph from "./StatusGlyph.svelte";

  let { sample, selected } = $props();
  const r = $derived(sample.result);
  const threshold = $derived(app.confidence.highP);

  function open() {
    selectSample(sample.id);
    if (!ui.drawerOpen) return;
    setDrawer(false);
    focusMain();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus (the listbox has focus and handles the keys) -->
<div class="row is-{confidenceStateOf(sample)}" role="option" id="opt-{sample.id}" aria-selected={selected} onclick={open}>
  <StatusGlyph {sample} />
  <span class="row-name" title={sample.displayName}>{sample.displayName}</span>
  <span class="row-bp num">{r ? formatBpShort(r.genomeBp) : ""}</span>
  <span class="row-sub num" title={sample.error ?? undefined}>
    {#if r}
      <span class="taxon">{taxonName(lastPath(r.dec.path))}</span>
    {:else if sample.status === "running"}
      {liveStageText(sample)}
    {:else if sample.status === "error"}
      {sample.error}
    {:else}
      Queued · {formatBytes(sample.size)}
    {/if}
  </span>
  {#if !sample.active}<ConfidenceBadge {sample} />{/if}
  {#if r}
    <span class="meter" title="High-confidence threshold {threshold.toFixed(2)}" aria-hidden="true"><i style:width="{(r.dec.p * 100).toFixed(2)}%"></i><b style:left="{threshold * 100}%"></b></span>
    <span class="row-p num"><span class="visually-hidden">p </span>{formatP(r.dec.p)}</span>
  {/if}
</div>
