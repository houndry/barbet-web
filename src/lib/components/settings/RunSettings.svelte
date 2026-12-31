<script>
  import { STACK_SIZE } from "../../models.js";
  import { BUILT_IN_CONFIG, draftFrom, sameConfig } from "../../run-settings.js";
  import { app } from "../../state/app.svelte.js";
  import { resetConfig } from "../../state/settings.js";
  import EmbeddingSetting from "./EmbeddingSetting.svelte";
  import ModelSetting from "./ModelSetting.svelte";
  import NumberSetting from "./NumberSetting.svelte";

  const BUILT_IN_DRAFT = draftFrom(BUILT_IN_CONFIG);
</script>

<section aria-labelledby="run-settings-title">
  <div class="section-head">
    <h2 id="run-settings-title">Run settings</h2>
    <button type="button" class="text-link" id="reset-config" hidden={sameConfig(app.draft, BUILT_IN_DRAFT)} onclick={resetConfig}>Reset to defaults</button>
  </div>
  <div class="sheet ledger">
    <NumberSetting key="markers" title="Markers" exactLabel="Exact count" desc="Marker proteins embedded per genome. More is slower." />
    <NumberSetting key="repeats" title="Repeats" exactLabel="Exact repeats" desc="How many times each marker is used across the {STACK_SIZE}-marker stacks." />
    <NumberSetting key="cpuBudget" title="CPU budget" exactLabel="Exact threads" desc="Thread budget shared by all running stages: gene prediction 1, marker search 1 per active profile DB, embedding and classifying take half (1–4). Memory is budgeted separately (about half the reported RAM, minimum 4 GB desktop / 2 GB phones)." />
    <ModelSetting />
    <EmbeddingSetting />
  </div>
  <p class="help">Changes apply to new runs and are saved as defaults in this browser. Reset to defaults restores the built-in values.</p>
</section>
