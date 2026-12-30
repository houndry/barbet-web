<script>
  // The app shell: top bar, sample sidebar, the view for the current hash, and page-wide events.
  import { onMount } from "svelte";
  import { setCpuBudget } from "../engine/engine.js";
  import { keepFocus } from "../keep-focus.js";
  import { clampSetting } from "../run-settings.js";
  import { app } from "../state/app.svelte.js";
  import { applyCacheLimit } from "../state/browser-cache.svelte.js";
  import { addSamples, stageFiles } from "../state/intake.js";
  import { focusMain, goBack, moveSelection, narrow, setDrawer, showView } from "../state/navigation.js";
  import { startRun } from "../state/queue.js";
  import { loadTaxonomyTree } from "../state/taxonomy.js";
  import { ui } from "../state/ui.svelte.js";
  import ExportDialog from "./ExportDialog.svelte";
  import FilesView from "./files/FilesView.svelte";
  import ModelView from "./ModelView.svelte";
  import Overview from "./overview/Overview.svelte";
  import SampleView from "./sample/SampleView.svelte";
  import SettingsView from "./settings/SettingsView.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Toasts from "./Toasts.svelte";
  import TopBar from "./TopBar.svelte";
  import Veil from "./Veil.svelte";

  $effect(() => setCpuBudget(clampSetting("cpuBudget", app.draft.cpuBudget)));

  onMount(() => {
    void applyCacheLimit();
    void loadTaxonomyTree();
    const closeDrawer = () => setDrawer(false);
    narrow.addEventListener("change", closeDrawer);
    return () => narrow.removeEventListener("change", closeDrawer);
  });

  function onKeydown(e) {
    if (document.querySelector("dialog[open]")) return; // Esc closes a dialog natively
    const inFiles = app.view === "files";
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (e.repeat) return;
      if (inFiles) startRun();
      else addSamples();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === "Escape") {
      if (e.repeat) return;
      if (ui.drawerOpen) setDrawer(false);
      else if (e.target.id !== "search") goBack(); // the search field uses Esc to clear itself
      return;
    }
    // Enter anywhere in the Files view runs the staged genomes. Controls keep their own Enter
    // (form inputs submit the form), and starting a run always takes a control or the shortcut.
    if (e.key === "Enter" && inFiles && !e.repeat && !e.target.closest("button, input, select, #sample-list")) {
      startRun();
      return;
    }
    // Elsewhere the arrow keys keep scrolling the pane or editing the field that has focus.
    const inList = e.target.id === "sample-list";
    if (!inList && (e.target !== document.body || app.view === "settings" || inFiles)) return;
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
    if (step && (inList || Number.isFinite(step))) {
      e.preventDefault();
      moveSelection(step);
    } else if (inList && e.key === "Enter") {
      setDrawer(false);
      focusMain();
    }
  }

  // Samples and results live only in this page.
  function onBeforeUnload(e) {
    const unsaved = app.unexported && app.samples.some((sample) => sample.result);
    if (!app.processing && !unsaved) return;
    e.preventDefault();
    e.returnValue = true; // for browsers that ignore preventDefault here
  }

  // Files can be dropped anywhere; preventDefault stops the browser from opening them.
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
  let dragTimer;

  function onDragOver(e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    // The Files view has its own drop target; every other view shows the veil.
    ui.dropTarget = app.view === "files" && !ui.exportOpen ? "dropzone" : "veil";
    // dragover repeats while a drag is over the page, so its absence means the drag ended.
    clearTimeout(dragTimer);
    dragTimer = setTimeout(() => { ui.dropTarget = null; }, 500);
  }

  function onDrop(e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    clearTimeout(dragTimer);
    ui.dropTarget = null;
    void stageFiles(e.dataTransfer.files);
  }

  function onFilesPicked(e) {
    void stageFiles(e.currentTarget.files);
    e.currentTarget.value = "";
  }
</script>

<svelte:window onhashchange={showView} onbeforeunload={onBeforeUnload} ondragover={onDragOver} ondrop={onDrop} />
<svelte:document onkeydown={onKeydown} />

<div class={["shell", { "is-bare": !app.samples.length, "side-open": ui.drawerOpen }]} id="shell">
  <TopBar />
  <Sidebar />

  <main class="main" id="main" tabindex="-1" inert={ui.drawerOpen} {@attach keepFocus}>
    {#if app.view === "model"}
      <ModelView />
    {:else if app.view === "settings"}
      <SettingsView />
    {:else if app.view === "files"}
      <FilesView />
    {:else if app.selected}
      {#key app.selected}
        <SampleView sample={app.selected} />
      {/key}
    {:else}
      <Overview />
    {/if}
  </main>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Esc closes the drawer) -->
  <div class="scrim" onclick={() => setDrawer(false)}></div>

  <p class="visually-hidden" id="announce" aria-live="polite">{ui.announcement}</p>
  <input type="file" id="file-input" class="visually-hidden" multiple accept=".fa,.fasta,.fna,.ffn,.txt,.gz" tabindex="-1" aria-hidden="true" onchange={onFilesPicked}>
</div>

<ExportDialog />
<Veil />
<Toasts />
