<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../state/context.svelte';
  import type { SyncState } from '../../core/sync/engine';
  import PairingQr from './PairingQr.svelte';
  import { syncCategories } from '../../core/sync/engine';
  import { showCode } from '../../core/sync/merge';
  import Button from '../components/common/Button.svelte';
  // Settings → device sync: pairing by code, the linked devices, "continue here".
  const ui = useModel();
  let current = $state<SyncState | undefined>(ui.api.sync?.getSnapshot());
  let entering = $state(false), code = $state(''), clock = $state(Date.now());
  onMount(() => {
    const sync = ui.api.sync; if (!sync) return;
    const unsubscribe = sync.subscribe(value => { current = value; if (value.linked && !value.joining) entering = false; });
    return () => { unsubscribe(); sync.stopCode(); };
  });
  let counting = $derived(!!current?.linking && 'code' in current.linking);
  $effect(() => {
    if (!counting) return;
    clock = Date.now(); const timer = setInterval(() => clock = Date.now(), 1000);
    return () => clearInterval(timer);
  });
  const remaining = (until: number) => { const seconds = Math.max(0, Math.round((until - clock) / 1000)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
  const when = (time: number) => new Date(time).toLocaleString(String(ui.settings.values.language) === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
</script>
{#if ui.api.sync && current}{@const sync = ui.api.sync}
<section class="settings-section" data-testid="sync">
  <header><h2>{ui.t('sync.title')}</h2></header>
  <p class="hint">{ui.t('sync.hint')}</p>
  {#if current.linked}
    <h3 id="sync-categories">{ui.t('sync.categories')}</h3>
    <div class="group categories" role="group" aria-labelledby="sync-categories">
      {#each syncCategories as category}{@const on = current.categories[category] !== false}<button class="category" role="switch" aria-checked={on} onclick={() => sync.setCategory(category, !on)}><span>{ui.t(`sync.category.${category}`)}</span><span class="switch" class:on><i></i></span></button>{/each}
    </div>
    <div class="group">
      <div class="device"><div><strong>{current.device.name}</strong><small>{ui.t('sync.thisDevice')}</small></div></div>
      {#each current.devices as device (device.id)}
        <div class="device">
          <div>
            <strong><span class="dot" class:online={device.online}></span>{device.name}</strong>
            <small>{device.online ? ui.t('sync.online') : device.lastSeen ? ui.t('sync.seen', { time: when(device.lastSeen) }) : ui.t('sync.neverSeen')}</small>
            {#if device.playing}<small class="playing">{ui.t('sync.playing', { title: device.playing.track.title, artist: device.playing.track.artist.name })}</small>{/if}
          </div>
          <div class="actions">
            {#if device.playing}<Button variant="secondary" onclick={() => sync.continueFrom(device.id)}>{ui.t('sync.continue')}</Button>{/if}
            <Button variant="ghost" onclick={() => sync.unlink(device.id)}>{ui.t('sync.unlink')}</Button>
          </div>
        </div>
      {:else}<p class="hint empty">{ui.t('sync.empty')}</p>{/each}
    </div>
    {#if current.lastSync}<p class="hint">{ui.t('sync.lastSync', { time: when(current.lastSync) })}</p>{/if}
    {#if current.connecting}<p class="hint">{ui.t('sync.connecting')}</p>{/if}
  {/if}
  {#if current.linking && 'code' in current.linking}
    <div class="pairing" role="status"><p>{ui.t('sync.codeHint')}</p><PairingQr code={current.linking.code} /><output aria-label={ui.t('sync.showCode')}>{showCode(current.linking.code)}</output><small>{remaining(current.linking.until)}</small>
      <Button variant="ghost" wide onclick={() => sync.stopCode()}>{ui.t('common.cancel')}</Button></div>
  {:else if entering}
    <form class="pairing" onsubmit={event => { event.preventDefault(); void sync.join(code); }}>
      <label for="sync-code">{ui.t('sync.codeInput')}</label>
      <PairingQr oncode={value => { code = value; }} /><input id="sync-code" autocomplete="off" spellcheck="false" maxlength="9" placeholder="K7M2-9QXP" bind:value={code} />
      {#if current.joining && 'error' in current.joining}<p role="alert">{ui.t(current.joining.error)}</p>{/if}
      <Button wide type="submit" disabled={!!current.joining && 'busy' in current.joining}>{ui.t(current.joining && 'busy' in current.joining ? 'sync.joining' : 'sync.join')}</Button>
      <Button variant="ghost" wide onclick={() => entering = false}>{ui.t('common.cancel')}</Button>
    </form>
  {:else}
    {#if current.linking && 'error' in current.linking}<p role="alert">{ui.t(current.linking.error)}</p>{/if}
    <div class="buttons">
      <Button variant="secondary" wide onclick={() => { void sync.showCode(); }}>{ui.t(current.linked ? 'sync.addDevice' : 'sync.showCode')}</Button>
      {#if !current.linked}<Button variant="secondary" wide onclick={() => { entering = true; code = ''; }}>{ui.t('sync.enterCode')}</Button>
      {:else}<Button variant="ghost" wide onclick={() => sync.leave()}>{ui.t('sync.leave')}</Button>{/if}
    </div>
  {/if}
</section>
{/if}
<style>
  h3 { color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-weight: var(--font-weight-semibold); text-transform: uppercase; letter-spacing: .06em; margin: var(--space-4) 0 var(--space-2); }
  .category { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); width: 100%; min-height: calc(var(--touch-size) + var(--space-2)); text-align: start; font-size: calc(var(--font-size-sm) * var(--font-scale)); border-bottom: var(--border-width) solid var(--color-border); }
  .category:last-child { border-bottom: 0; }
  .category:focus:not(:focus-visible) { outline: none; }
  .switch { position: relative; flex: none; width: var(--switch-width); height: var(--switch-height); background: var(--color-surface-3); border-radius: var(--radius-full); }
  .switch i { position: absolute; left: var(--switch-inset); top: var(--switch-inset); width: var(--switch-knob); height: var(--switch-knob); border-radius: var(--radius-full); background: var(--color-text-muted); transition: transform var(--motion-general-duration) var(--motion-general-easing); }
  .switch.on { background: var(--color-accent); }
  .switch.on i { background: var(--color-on-accent); transform: translateX(calc(var(--switch-width) - var(--switch-knob) - var(--switch-inset) * 2)); }

  .settings-section { margin-bottom: var(--space-6); }
  header { margin-bottom: var(--space-3); }
  h2 { font-size: calc(var(--font-size-m) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  .hint { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); margin-bottom: var(--space-3); }
  .group { background: var(--color-surface-1); border-radius: var(--radius-m); padding: 0 var(--space-4); margin-bottom: var(--space-3); }
  .device { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: calc(var(--touch-size) + var(--space-4)); padding: var(--space-2) 0; border-bottom: var(--border-width) solid var(--color-border); }
  .device:last-child { border-bottom: 0; }
  .device strong { display: flex; align-items: center; gap: var(--space-2); }
  .device small { display: block; color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .device .playing { color: var(--color-text); }
  .actions { display: flex; gap: var(--space-2); flex-wrap: wrap; justify-content: flex-end; }
  .dot { width: var(--space-2); height: var(--space-2); border-radius: var(--radius-full); background: var(--color-text-muted); }
  .dot.online { background: var(--color-accent); }
  .empty { padding: var(--space-3) 0; margin: 0; }
  .pairing { display: grid; gap: var(--space-3); margin-bottom: var(--space-3); }
  .pairing p, .pairing label, .pairing small { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .pairing small { text-align: center; }
  output { display: block; padding: var(--space-4); text-align: center; font-size: calc(var(--font-size-xl) * var(--font-scale)); letter-spacing: var(--letter-spacing-heading); font-family: var(--font-family-mono, ui-monospace, monospace); background: var(--color-surface-2); border-radius: var(--radius-m); user-select: all; }
  #sync-code { min-height: var(--touch-size); padding: 0 var(--space-3); border-radius: var(--radius-m); border: var(--border-width) solid var(--color-border); background: var(--color-surface-2); color: var(--color-text); font-size: calc(var(--font-size-l) * var(--font-scale)); letter-spacing: var(--letter-spacing-heading); text-transform: uppercase; }
  [role='alert'] { color: var(--color-danger); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .buttons { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: var(--space-3); }
</style>
