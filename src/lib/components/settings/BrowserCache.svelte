<script>
  import { plural } from "../../format.js";
  import { CACHE_LIMIT_OPTIONS, DEFAULT_CACHE_LIMIT } from "../../run-settings.js";
  import { app } from "../../state/app.svelte.js";
  import { cacheInfo, clearBrowserCache, refreshCacheInfo, setCacheLimit } from "../../state/browser-cache.svelte.js";
  import { list } from "../../state/sample-list.svelte.js";

  // Read again whenever a run starts or finishes: it may have stored assets or genomes.
  $effect(() => {
    void list.counts;
    void refreshCacheInfo();
  });
</script>

<section aria-labelledby="cache-title">
  <div class="section-head">
    <h2 id="cache-title">Browser cache</h2>
    <button type="button" class="text-link" id="clear-cache-btn" disabled={!cacheInfo.clearable} onclick={clearBrowserCache}>Clear cache</button>
  </div>
  <dl class="sheet ledger">
    <div><dt>Models &amp; data</dt><dd class="num" id="cache-assets">{cacheInfo.assets}</dd></div>
    <div><dt>Rerun cache</dt><dd class="num" id="cache-pipeline">{cacheInfo.pipeline}</dd></div>
    <div><dt>Marker embeddings</dt><dd class="num" id="cache-embeddings">{cacheInfo.embeddings}</dd></div>
    <div class="cache-limit-row">
      <dt><label for="cfg-pipeline-limit">Rerun cache limit</label></dt>
      <dd>
        <select class="input select cache-limit" id="cfg-pipeline-limit" value={app.cacheLimit} onchange={(e) => setCacheLimit(Number(e.currentTarget.value))}>
          {#each CACHE_LIMIT_OPTIONS as n (n)}
            <option value={n}>{n === 0 ? "Off (0 genomes)" : plural(n, "genome")}{n === DEFAULT_CACHE_LIMIT ? " (default)" : ""}</option>
          {/each}
        </select>
        <span class="help">Most recent genomes kept in IndexedDB for rerun and re-upload reuse (complete genomes ≈3 MB each, fragments far less). Lowering prunes older genomes now; 0 turns stored rerun cache off (in-memory sample caches stay until reload).</span>
      </dd>
    </div>
  </dl>
  <p class="help">Stored in this browser with IndexedDB: model weights, marker databases and taxonomy data are reused between visits, recently run genomes keep their gene predictions, marker findings and embeddings for fast reruns, and marker-protein embeddings are keyed by protein sequence so new genomes can reuse identical markers. Clear cache removes all cache stores; the next run downloads models again and recomputes genomes.</p>
</section>
