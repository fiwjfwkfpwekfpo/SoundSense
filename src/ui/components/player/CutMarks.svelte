<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  /** Marks on a timeline where a part of the playing track is cut out. */
  const ui = useModel();
</script>
{#each ui.joints as at}<i class="cut-mark" data-testid="cut-mark" aria-hidden="true" style:left={`${at * 100}%`}></i>{/each}
<style>
  .cut-mark { position: absolute; top: calc(var(--space-1) * -1); bottom: calc(var(--space-1) * -1); min-height: var(--space-3); width: 2px; margin-left: -1px; background: var(--color-danger); border-radius: var(--radius-full); pointer-events: none; }
</style>
