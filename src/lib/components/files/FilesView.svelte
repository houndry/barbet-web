<script>
  import { asset } from "$app/paths";
  import { formatBytes, plural } from "../../format.js";
  import { app } from "../../state/app.svelte.js";
  import { clearFiles, unstage } from "../../state/intake.js";
  import { goBack } from "../../state/navigation.js";
  import { startRun } from "../../state/queue.js";
  import { ui } from "../../state/ui.svelte.js";
  import AboutText from "../AboutText.svelte";
  import RunFooter from "./RunFooter.svelte";

  const firstRun = $derived(!app.samples.length);
  const staged = $derived(app.staged.length > 0);
  const totalSize = $derived(app.staged.reduce((sum, { size }) => sum + size, 0));

  function onSubmit(e) {
    e.preventDefault();
    startRun();
  }
</script>

<form class="pane intake" data-step="files" aria-labelledby="view-title" onsubmit={onSubmit}>
  {#if !firstRun}
    <button type="button" class="back-link" onclick={goBack}>← Back</button>
  {/if}
  <header class="intake-head">
    <div>
      <h1 id="view-title" tabindex="-1">Classify bacterial genomes</h1>
      <p class="intake-sub">Drop .fa, .fasta, .fna, .ffn, .txt or .gz genome assemblies. Files are not uploaded.</p>
    </div>
    {#if firstRun}<img class="intake-dog" src={asset("/assets/barbet-dog.png")} alt="" width="132" height="132">{/if}
  </header>
  <button type="button" class={["dropzone", { "is-compact": staged, "is-over": ui.dropTarget === "dropzone" }]} id="dropzone" onclick={() => document.getElementById("file-input").click()}>
    <svg class="drop-i" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7M5 7l3 3 3-3M2.5 11v2.5h11V11"/></svg>
    {#if staged}
      <strong>Add more files</strong>
    {:else}
      <strong>Drop FASTA files here, or click to browse</strong><span>Nucleotide assemblies: <span class="mono">.fa .fasta .fna .ffn .txt</span>, gzipped (<span class="mono">.gz</span>) too</span>
    {/if}
  </button>
  {#if firstRun && !staged}
    <AboutText class="intake-note" />
  {/if}
  {#if app.checking}
    <p class="help">Checking {plural(app.checking, "file")}…</p>
  {/if}
  {#if app.rejected.length}
    <ul class="rejected" aria-label="Files not added">
      {#each app.rejected as { name, reason, skipped }}
        <li class={{ "is-skipped": skipped }}><b class="mono">{name}</b> {reason}</li>
      {/each}
    </ul>
  {/if}
  {#if staged}
    <section aria-labelledby="staged-title">
      <div class="section-head">
        <h2 class="num" id="staged-title">{plural(app.staged.length, "genome")} · {formatBytes(totalSize)}</h2>
        <button type="button" class="text-link" onclick={clearFiles}>Clear all</button>
      </div>
      <ul class="staged" id="staged">
        {#each app.staged as { id, displayName, size } (id)}
          <li>
            <span class="mono staged-name" title={displayName}>{displayName}</span>
            <span class="help num">{formatBytes(size)}</span>
            <button type="button" class="icon-btn" aria-label="Remove {displayName}" onclick={() => unstage(id)}>×</button>
          </li>
        {/each}
      </ul>
    </section>
    <RunFooter />
  {/if}
</form>
