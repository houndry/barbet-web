<script>
  // High circle, medium triangle, low diamond, queued ring, running spinner: the shape is paired with
  // the colour of the row's is-* class.
  let { sample } = $props();
</script>

<span class={sample.status === "running" ? "spinner" : "mark"} aria-hidden="true"></span>
