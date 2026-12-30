<script>
  let { label, value, sub = "" } = $props();
</script>

<div class="kpi">
  <span class="kpi-label">{label}</span>
  <span class="kpi-value num">{value}</span>
  {#if sub}<span class="kpi-sub">{sub}</span>{/if}
</div>
