<script>
  // Shown over the page while files are dragged across any view but Files.
  import { ui } from "../state/ui.svelte.js";

  let veil;
  const shown = $derived(ui.dropTarget === "veil");

  $effect(() => { veil.togglePopover?.(shown); });
</script>

<div class="veil" id="veil" popover="manual" hidden={!shown} bind:this={veil}><strong>Drop to add genomes</strong></div>
