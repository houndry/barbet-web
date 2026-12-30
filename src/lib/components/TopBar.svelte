<script>
  import { app, treeStatusText } from "../state/app.svelte.js";
  import { addSamples } from "../state/intake.js";
  import { openOverview, setDrawer, toggleSettings } from "../state/navigation.js";
  import { list } from "../state/sample-list.svelte.js";
  import { loadTaxonomyTree } from "../state/taxonomy.js";
  import { ui } from "../state/ui.svelte.js";

  // Without samples there is only the intake, so the workbench chrome stays out of the way.
  const bare = $derived(!app.samples.length);
  const waiting = $derived(app.staged.length);

  function openExport() {
    setDrawer(false);
    ui.exportOpen = true;
  }
</script>

<header class="bar">
  <button type="button" class="bar-btn side-toggle" id="side-toggle" hidden={bare} aria-controls="side" aria-expanded={ui.drawerOpen} onclick={() => setDrawer(!ui.drawerOpen)}>Samples</button>
  <button type="button" class="brand" inert={ui.drawerOpen} aria-label="BarbetWeb: home" onclick={openOverview}>
    <span class="brand-mark" aria-hidden="true"></span>
    <span class="brand-title">BarbetWeb</span>
  </button>
  <span class="run-indicator num" id="run-indicator" hidden={!list.counts.running}><span class="spinner" aria-hidden="true"></span><span id="run-indicator-text">{list.counts.running} running</span></span>
  <span class="bar-tree" id="bar-tree" inert={ui.drawerOpen} hidden={app.treeStatus === "ready"}>
    <span class="tree-status is-{app.treeStatus}" role="status" title={treeStatusText()}>{treeStatusText()}</span>
    <button type="button" class="bar-btn" id="tree-retry" aria-label="Retry loading the taxonomy tree" hidden={app.treeStatus !== "error"} onclick={loadTaxonomyTree}>Retry</button>
  </span>
  <div class="bar-actions" inert={ui.drawerOpen}>
    <!-- Redundant while already on the Add samples (Files) page. -->
    <button type="button" class="bar-btn bar-primary" id="add-samples-btn" aria-label="Add samples" hidden={bare || app.view === "files"} onclick={addSamples}><span id="add-samples-plus" aria-hidden="true" hidden={waiting > 0}>＋</span><span id="add-samples-text">{waiting ? `Add samples · ${waiting}` : "Add samples"}</span></button>
    <button type="button" class="bar-btn" id="export-btn" aria-haspopup="dialog" hidden={bare} onclick={openExport}>Export</button>
    <button type="button" class="bar-btn" id="settings-btn" aria-current={app.view === "settings" ? "page" : undefined} onclick={toggleSettings}>Settings</button>
  </div>
</header>
