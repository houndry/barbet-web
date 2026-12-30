<script>
  import { countTsvRows, downloadAll, downloadOne, EXPORT_KINDS, previewText, TSV_MIME } from "../exports.js";
  import { plural } from "../format.js";
  import { app } from "../state/app.svelte.js";
  import { focusList } from "../state/navigation.js";
  import { ui } from "../state/ui.svelte.js";

  let dialog;
  let pressedBackdrop = false;

  const finished = $derived(app.samples.filter((s) => s.status === "done" && s.result.dec.rankTop.length > 0).length);

  $effect(() => {
    if (ui.exportOpen) dialog.showModal();
    else dialog.close();
  });

  // Both ends of the click must be on the backdrop, so a text selection dragged out does not close it.
  function onClick(e) {
    if (pressedBackdrop && e.target === dialog) ui.exportOpen = false;
  }

  // The browser returns focus to the invoker, unless that was replaced while the dialog was open.
  function onClose() {
    ui.exportOpen = false;
    if (document.activeElement === document.body) focusList();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Esc closes the dialog natively) -->
<dialog class="export" id="export" aria-labelledby="export-title" bind:this={dialog} onpointerdown={(e) => { pressedBackdrop = e.target === dialog; }} onclick={onClick} onclose={onClose}>
  <header class="dlg-head">
    <h2 id="export-title">Export results</h2>
    <button type="button" class="icon-btn" aria-label="Close export" onclick={() => { ui.exportOpen = false; }}>×</button>
  </header>
  <div class="export-body" id="export-body">
    {#if ui.exportOpen}
      {#if !finished}
        <p class="notice">No completed results yet. top_taxa.tsv and “Download all” become available once a sample completes.</p>
      {/if}
      <div class="export-grid">
        {#each Object.entries(EXPORT_KINDS) as [kind, { filename, mime, desc, build }] (kind)}
          {const text = $derived(build())}
          <article class="export-card">
            <div class="export-card-head">
              <h3 class="mono">{filename}</h3>
              <button type="button" class="btn btn-small" aria-label="Download {filename}" disabled={kind === "top_taxa" && !finished} onclick={() => downloadOne(kind)}>Download</button>
            </div>
            <p>{desc}</p>
            <p class="help num">{mime === TSV_MIME ? `${plural(countTsvRows(text), "row")} · ` : ""}{plural(kind === "top_taxa" ? finished : app.samples.length, "sample")}</p>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable) -->
            <pre tabindex="0" aria-label="{filename} preview">{previewText(text)}</pre>
          </article>
        {/each}
      </div>
      <div class="export-foot">
        <span class="help">Includes every sample in this session.</span>
        <button type="button" class="btn btn-primary" disabled={!finished} onclick={downloadAll}>Download all</button>
      </div>
    {/if}
  </div>
  <p class="visually-hidden" role="status">{ui.dialogMessage}</p>
</dialog>
