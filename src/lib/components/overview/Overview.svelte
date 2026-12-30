<script>
  import { focusById, narrow } from "../../state/navigation.js";
  import { clearFilters, list } from "../../state/sample-list.svelte.js";
  import { ui } from "../../state/ui.svelte.js";
  import OverviewStrip from "./OverviewStrip.svelte";
  import OverviewTable from "./OverviewTable.svelte";

  function clearAll() {
    clearFilters();
    if (!narrow.matches || ui.drawerOpen) focusById("search");
  }
</script>

<div class="pane">
  <h1 id="view-title" tabindex="-1">Overview</h1>
  <OverviewStrip />
  {#if list.sorted.length}
    <OverviewTable />
  {:else}
    <section class="empty-state">
      <h2>No samples match</h2>
      <button type="button" class="btn" onclick={clearAll}>Clear filter</button>
    </section>
  {/if}
</div>
