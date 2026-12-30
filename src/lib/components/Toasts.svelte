<script>
  import { ui } from "../state/ui.svelte.js";

  let host;
  const newest = $derived(ui.toasts.at(-1)?.id);

  // Re-showing the popover lifts the stack above a dialog opened since the last toast.
  $effect(() => {
    if (newest === undefined) return;
    host.togglePopover?.(false);
    host.togglePopover?.(true);
  });
</script>

<div id="toasts" class="toasts" role="status" aria-live="polite" aria-atomic="false" popover="manual" bind:this={host}>
  {#each ui.toasts as { id, message, kind, leaving } (id)}
    <div class={["toast", `toast-${kind}`, { "is-leaving": leaving }]}>{message}</div>
  {/each}
</div>
