<script>
  import { renderSampleFlow } from "../../engine/flow.js";
  import { traceFlow } from "../../flow-trace.js";
  import { errorMessage } from "../../format.js";
  import { app } from "../../state/app.svelte.js";

  let { sample } = $props();
  let host;
  let traced = $state(null); // what the readout line shows

  const plot = $derived.by(() => {
    if (app.treeStatus === "loading") return { status: "Loading taxonomy tree…" };
    if (app.treeStatus === "error") return { error: `Taxonomy tree failed to load: ${app.treeError}` };
    try {
      // The page heading already names the file and the call, so the plot has no caption of its own.
      return { html: renderSampleFlow(sample.result.dec, { K: app.flowK, label: "" }) };
    } catch (err) {
      return { error: `Could not render taxonomy flow: ${errorMessage(err)}` };
    }
  });

  $effect(() => {
    if (!plot.html) return;
    host.querySelector("svg").setAttribute("aria-label", `Taxonomy flow for ${sample.displayName}`);
    // Start at the species end (right edge) so the call is visible on narrow screens.
    const toSpecies = () => { host.scrollLeft = host.scrollWidth; };
    toSpecies();
    const frame = requestAnimationFrame(toSpecies);
    return () => cancelAnimationFrame(frame);
  });

  // Slider events arrive faster than the plot renders, so draw once per frame with the latest value.
  let framePending = false;
  function onSlider({ currentTarget }) {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      app.flowK = Number(currentTarget.value);
    });
  }

  const nodeAt = (target) => target?.closest?.(".node") ?? null;

  function onPointerOver(e) {
    const node = nodeAt(e.target);
    if (node) traced = traceFlow(host, node);
  }

  function onPointerOut(e) {
    if (e.pointerType === "touch") return; // tapping keeps the trace until another tap
    if (nodeAt(e.target) && !nodeAt(e.relatedTarget)) traced = traceFlow(host, null);
  }

  // Touch: a tap outside any taxon clears the pinned trace.
  function onPointerDown(e) {
    if (!nodeAt(e.target)) traced = traceFlow(host, null);
  }
</script>

<section aria-labelledby="flow-title">
  <div class="section-head">
    <h2 id="flow-title">Taxonomy flow</h2>
    <div class="flow-controls">
      <label for="flow-k">Largest taxa per rank</label>
      <input class="range" type="range" id="flow-k" min="1" max="16" step="1" value={app.flowK} aria-valuetext="{app.flowK} taxa per rank" oninput={onSlider}>
      <output class="range-value num" id="flow-k-label" for="flow-k">{app.flowK}</output>
    </div>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable) -->
  <div class="flow-host" id="sample-flow" tabindex="0" role="region" aria-label="Taxonomy flow plot, scrollable" bind:this={host} onpointerover={onPointerOver} onpointerout={onPointerOut} onpointerdown={onPointerDown}>
    {#if plot.html}
      {@html plot.html}
    {:else}
      <p class={["flow-status", { "is-error": plot.error }]}>{plot.error ?? plot.status}</p>
    {/if}
  </div>
  <p class="flow-readout" id="flow-readout" aria-live="polite">
    {#if traced}
      {traced.rank}: <strong class={{ "taxon-name": traced.italic }}>{traced.name}</strong>, p={traced.p}
    {:else}
      Hover or tap a taxon to trace its lineage and probabilities.
    {/if}
  </p>
</section>
