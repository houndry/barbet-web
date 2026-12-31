<script>
  let { label, value, sub = "", title = "" } = $props();
</script>

<div class="kpi" title={title || undefined}>
  <span class="kpi-label">{label}</span>
  <span class="kpi-value num">{value}</span>
  {#if sub}<span class="kpi-sub">{sub}</span>{/if}
</div>
