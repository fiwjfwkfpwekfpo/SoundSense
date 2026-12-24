<script lang="ts">
  import { onMount } from 'svelte';
  import type { SyncState } from '../../core/sync/engine';
  import Button from '../components/common/Button.svelte';
  import { useModel } from '../state/context.svelte';
  import PairingQr from './PairingQr.svelte';
  /** Links this device to a profile on another one, by its code or QR. */
  let { cancel, oncancel }: { cancel: string; oncancel: () => void } = $props();
  const ui = useModel(), id = $props.id();
  let code = $state(''), sync = $state<SyncState | undefined>(ui.api.sync?.getSnapshot());
  onMount(() => ui.api.sync?.subscribe(value => sync = value));
  let busy = $derived(!!sync?.joining && 'busy' in sync.joining);
</script>
<form onsubmit={event => { event.preventDefault(); void ui.api.sync?.join(code); }}>
  <label for={id}>{ui.t('sync.codeInput')}</label>
  <PairingQr oncode={value => { code = value; }} />
  <input {id} autocomplete="off" spellcheck="false" maxlength="9" placeholder="K7M2-9QXP" bind:value={code} />
  {#if sync?.joining && 'error' in sync.joining}<p class="error-text" role="alert">{ui.t(sync.joining.error)}</p>{/if}
  <Button wide type="submit" disabled={busy}>{ui.t(busy ? 'sync.joining' : 'sync.join')}</Button>
  <Button variant="ghost" wide onclick={oncancel}>{cancel}</Button>
</form>
<style>
  form { display: grid; gap: var(--space-3); margin-bottom: var(--space-3); }
  label { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  input { min-height: var(--touch-size); padding: 0 var(--space-3); border-radius: var(--radius-m); border: var(--border-width) solid var(--color-border); background: var(--color-surface-2); color: var(--color-text); font-size: calc(var(--font-size-l) * var(--font-scale)); letter-spacing: var(--letter-spacing-heading); text-transform: uppercase; }
</style>
