<script>
  import { CONFIDENCE_LABEL } from "../confidence.js";
  import { confidenceStateOf } from "../state/app.svelte.js";

  let { sample } = $props();
  const level = $derived(confidenceStateOf(sample));
</script>

<span class="badge badge-{sample.active ? 'neutral' : level}">{CONFIDENCE_LABEL[level]}</span>
