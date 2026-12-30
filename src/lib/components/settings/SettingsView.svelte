<script>
  import { resourceBudget, SAMPLE_SEED } from "../../engine/engine.js";
  import { formatInt } from "../../format.js";
  import { clampSetting } from "../../run-settings.js";
  import { app, treeStatusText } from "../../state/app.svelte.js";
  import { goBack } from "../../state/navigation.js";
  import AboutText from "../AboutText.svelte";
  import BrowserCache from "./BrowserCache.svelte";
  import ConfidenceCutoffs from "./ConfidenceCutoffs.svelte";
  import ModelsTable from "./ModelsTable.svelte";
  import RunSettings from "./RunSettings.svelte";

  const RUN_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const { memoryMb } = resourceBudget();
</script>

<div class="pane settings">
  <button type="button" class="back-link" onclick={goBack}>← Back</button>
  <h1 id="view-title" tabindex="-1">Settings &amp; about</h1>
  <AboutText class="about-text" />
  <p class="about-source"><a href="https://github.com/houndry/barbet-web" target="_blank" rel="noopener noreferrer">BarbetWeb on GitHub ↗</a></p>
  <RunSettings />
  <ConfidenceCutoffs />
  <ModelsTable />
  <BrowserCache />
  <section aria-labelledby="runtime-title">
    <h2 id="runtime-title">Runtime</h2>
    <dl class="sheet ledger">
      <div><dt>Taxonomy tree</dt><dd class="num" id="about-tree">{app.treeStatus === "ready" ? `${formatInt(app.tree.nodes.length)} nodes` : treeStatusText()}</dd></div>
      <div><dt>Resources</dt><dd id="resource-info">CPU budget {clampSetting("cpuBudget", app.draft.cpuBudget)} threads · memory budget {formatInt(memoryMb)} MB</dd></div>
      <div><dt>Sampling</dt><dd>Deterministic (seed {SAMPLE_SEED}): the same genome and settings give the same markers, stacks and probabilities.</dd></div>
      <div><dt>Processing</dt><dd>Runs locally in this browser; files are not uploaded.</dd></div>
    </dl>
  </section>
  <section aria-labelledby="keys-title">
    <h2 id="keys-title">Keyboard shortcuts</h2>
    <dl class="sheet ledger">
      <div><dt><kbd>{RUN_KEY}</kbd> <kbd>Enter</kbd></dt><dd>Run staged genomes, or add samples</dd></div>
      <div><dt><kbd>Esc</kbd></dt><dd>Back or close</dd></div>
      <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Select sample</dd></div>
    </dl>
  </section>
</div>
