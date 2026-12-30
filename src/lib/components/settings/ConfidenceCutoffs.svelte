<script>
  import { app } from "../../state/app.svelte.js";
  import { resetConfidence, setConfidenceDraft } from "../../state/settings.js";
</script>

{#snippet probability(key, label)}
  <input class="input num confidence-input" type="number" id="confidence-{key}" min="0" max="1" step="0.01" inputmode="decimal" aria-label={label} aria-describedby="confidence-error" aria-invalid={app.confidenceCheck.errors[key] ? "true" : undefined} value={app.confidenceDraft[key]} oninput={(e) => setConfidenceDraft(key, e.currentTarget.value)}>
{/snippet}

{#snippet markers(key, min, label)}
  <input class="input num confidence-input" type="number" id="confidence-{key}" {min} max="120" step="1" inputmode="numeric" aria-label={label} aria-describedby="confidence-error" aria-invalid={app.confidenceCheck.errors[key] ? "true" : undefined} value={app.confidenceDraft[key]} oninput={(e) => setConfidenceDraft(key, e.currentTarget.value)}>
{/snippet}

<section aria-labelledby="confidence-title">
  <div class="section-head">
    <h2 id="confidence-title">Confidence cutoffs</h2>
    <button type="button" class="text-link" onclick={resetConfidence}>Reset cutoffs</button>
  </div>
  <div class="sheet confidence-form" role="group" aria-label="Confidence cutoffs">
    <div class="confidence-row">
      <span class="badge badge-high">High</span>
      <span class="confidence-rule">p ≥ {@render probability("highP", "High-confidence p cutoff")} and ≥ {@render markers("highMarkers", 1, "High-confidence embedded markers cutoff")} embedded markers and stack agreement ≥ {@render probability("agreeMin", "High-confidence stack agreement cutoff")} <span class="help">(only checked with 2+ stacks)</span></span>
    </div>
    <div class="confidence-row">
      <span class="badge badge-medium">Medium</span>
      <span class="confidence-rule">below the High cutoffs, at or above the Low cutoffs</span>
    </div>
    <div class="confidence-row">
      <span class="badge badge-low">Low</span>
      <span class="confidence-rule">p &lt; {@render probability("lowP", "Low-confidence p cutoff")} or &lt; {@render markers("lowMarkers", 0, "Low-confidence embedded markers cutoff")} embedded markers, or stopped with an error</span>
    </div>
  </div>
  <p class="field-error confidence-error" id="confidence-error" role="status">{app.confidenceCheck.message}</p>
  <p class="help">Saved in this browser. Samples are re-classified immediately; Low cutoffs must be below the High/Medium cutoffs. Agreement (matching stacks / total stacks) is a Medium-only cutoff, ignored when only one stack was classified.</p>
</section>
