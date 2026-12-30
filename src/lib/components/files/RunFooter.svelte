<script>
  // Compact run settings and the Run button; the full controls live on the Settings page.
  import { plural } from "../../format.js";
  import { MODEL_COPY, modelBlocked, modelOptionText } from "../../models.js";
  import { CONFIG_RANGE } from "../../run-settings.js";
  import { app } from "../../state/app.svelte.js";
  import { toggleSettings } from "../../state/navigation.js";
  import { setDraft } from "../../state/settings.js";

  const hint = $derived.by(() => {
    if (app.checking) return `Checking ${plural(app.checking, "file")}…`;
    const [firstError] = Object.values(app.draftErrors);
    if (firstError) return firstError;
    const ahead = app.samples.filter((sample) => sample.active).length;
    return ahead ? `Queues behind ${plural(ahead, "sample")}` : "";
  });
</script>

{#snippet numberField(key, label, description)}
  {const { min, max } = $derived(CONFIG_RANGE[key])}
  <label class="foot-field"><span>{label}</span><input class="input num" type="number" id="cfg-{key}" {min} {max} step="1" inputmode="numeric" aria-label="{description} ({min} to {max})" aria-describedby="run-hint" aria-invalid={app.draftErrors[key] ? "true" : undefined} value={app.draft[key]} oninput={(e) => setDraft(key, e.currentTarget.value)}></label>
{/snippet}

<footer class="intake-foot">
  <div class="foot-settings" role="group" aria-label="Run settings">
    <label class="foot-field"><span>Model</span><select class="input select" id="cfg-model" aria-label="Model" value={app.draft.model} onchange={(e) => setDraft("model", e.currentTarget.value)}>
      {#each Object.keys(MODEL_COPY) as id (id)}
        <option value={id} disabled={modelBlocked(id)}>{modelOptionText(id)}{modelBlocked(id) ? " — desktop only" : ""}</option>
      {/each}
    </select></label>
    {@render numberField("markers", "Markers", "Markers per genome")}
    {@render numberField("cpuBudget", "CPU", "CPU budget in threads")}
    <button type="button" class="text-link" onclick={toggleSettings}>All settings</button>
  </div>
  <span class="run-hint" id="run-hint" role="status">{hint}</span>
  <button type="submit" class="btn btn-primary" id="run-btn" aria-describedby="run-hint" disabled={!app.canRun}>Run {plural(app.staged.length, "genome")}</button>
</footer>
