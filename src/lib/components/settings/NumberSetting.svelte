<script>
  // One run-settings row: presets plus an exact value. The saved default is tagged "Default" in place
  // of the preset's own name.
  import { CONFIG_RANGE, PRESETS } from "../../run-settings.js";
  import { app } from "../../state/app.svelte.js";
  import { setDraft } from "../../state/settings.js";

  let { key, title, desc, exactLabel } = $props();
  const range = $derived(CONFIG_RANGE[key]);
  const saved = $derived(app.defaults[key]);
  const error = $derived(app.draftErrors[key]);
</script>

<div role="group" aria-labelledby="cfg-{key}-title">
  <div class="run-label"><h3 id="cfg-{key}-title">{title}</h3><span class="badge badge-neutral num" id="cfg-{key}-default">Default {saved}</span></div>
  <div class="run-body">
    <div class="preset-row" role="group" aria-label="{title} presets">
      {#each PRESETS[key] as [value, tag] (value)}
        <button type="button" class="preset-btn num" aria-pressed={!error && Number(app.draft[key]) === value} onclick={() => setDraft(key, String(value))}>{value} <span class="preset-tag">{value === saved ? "Default" : tag}</span></button>
      {/each}
    </div>
    <div class="run-exact">
      <label for="cfg-{key}">{exactLabel} <span class="help num">{range.min}–{range.max}</span></label>
      <input class="input num" type="number" id="cfg-{key}" min={range.min} max={range.max} step="1" inputmode="numeric" aria-describedby="cfg-{key}-error" aria-invalid={error ? "true" : undefined} value={app.draft[key]} oninput={(e) => setDraft(key, e.currentTarget.value)}>
    </div>
    <p class="help">{desc}</p>
    <p class="field-error num" id="cfg-{key}-error">{error ?? ""}</p>
  </div>
</div>
