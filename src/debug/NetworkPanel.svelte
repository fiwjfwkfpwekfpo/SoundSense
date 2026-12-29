<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../ui/state/context.svelte';
  import { visibility } from '../ui/state/visibility.svelte';
  import type { ServiceAnswer } from '../core/diagnostics/diagnostics';
  import Button from '../ui/components/common/Button.svelte';
  /** Which services answer from this network, and how the devices reach each other. */
  const ui = useModel();
  let answers = $state.raw<readonly ServiceAnswer[]>([]), checking = $state(false);
  let sync = $state.raw(ui.api.sync?.inspect?.()), clock = $state(Date.now());
  let linked = $derived(!!sync && (sync.servers.length > 0 || sync.devices.length > 0));
  onMount(() => {
    const timer = setInterval(() => { if (visibility.hidden) return; sync = ui.api.sync?.inspect?.(); clock = Date.now(); }, 1000);
    return () => clearInterval(timer);
  });
  async function check() {
    if (checking || !ui.api.connectivity) return;
    checking = true; answers = [];
    try { await ui.api.connectivity.check(result => answers = [...answers, result]); } finally { checking = false; }
  }
  const name = (id: string) => { const key = `source.${id}`, title = ui.t(key); return title === key ? ({ lrclib: 'LRCLIB', genius: 'Genius', musixmatch: 'Musixmatch', updates: 'GitHub' })[id] ?? id : title; };
  const seconds = (since: number) => Math.max(0, Math.round((clock - since) / 1000));
</script>
{#snippet row(state: string, title: string, text: string)}<li data-state={state}><span class="dot"></span><strong>{title}</strong><span class="text">{text}</span></li>{/snippet}
<section class="panel" data-network>
  <h2>{ui.t('network.title')}</h2><p>{ui.t('network.hint')}</p>
  {#if answers.length}<ul>{#each answers as answer (answer.id)}{@render row(answer.state, name(answer.id), answer.state === 'silent' ? ui.t('debugPanel.noAnswer') : `${answer.state === 'refused' ? `${ui.t('network.refused')} · HTTP ${answer.status} · ` : ''}${ui.t('debugPanel.ms', { value: answer.ms ?? 0 })}`)}{/each}</ul>
    {#if !checking && answers.some(answer => answer.state !== 'ok')}<p>{ui.t('network.advice')}</p>{/if}{/if}
  <Button wide variant="secondary" disabled={checking} onclick={check}>{ui.t(checking ? 'network.checking' : 'network.check')}</Button>
</section>
{#if sync && linked}<section class="panel" data-sync-state>
  <h2>{ui.t('syncDebug.title')}</h2>
  <h3>{ui.t('syncDebug.servers')}</h3>
  <ul>{#each sync.servers as server (server.name)}{@render row(server.connected ? 'ok' : 'silent', server.name, server.connected ? server.seen ? ui.t('syncDebug.answered', { seconds: seconds(server.seen) }) : '' : ui.t('syncDebug.noServer'))}{:else}{@render row('silent', ui.t('syncDebug.noServers'), '')}{/each}</ul>
  {#if sync.devices.length}<h3>{ui.t('syncDebug.devices')}</h3>
    <ul>{#each sync.devices as device (device.id)}{@render row(device.connected ? 'ok' : 'silent', device.name, device.connected ? [device.ping !== undefined ? ui.t('debugPanel.ms', { value: device.ping }) : '', ui.t('syncDebug.connected', { seconds: seconds(device.since ?? clock) })].filter(Boolean).join(' · ') : ui.t('syncDebug.away', { fails: device.fails, seconds: Math.round((device.retryIn ?? 0) / 1000) }))}{/each}</ul>{/if}
  <p>{ui.t('syncDebug.items', { likes: sync.items.likes ?? 0, playlists: sync.items.playlists ?? 0, trims: sync.items.trims ?? 0, replacements: sync.items.replacements ?? 0 })}</p>
</section>{/if}
<style>
  .panel { margin: var(--space-4) 0 var(--space-6); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-m); background: var(--color-surface-1); }
  h2 { font-size: calc(var(--font-size-l) * var(--font-scale)); }
  h3 { margin-top: var(--space-4); font-size: calc(var(--font-size-sm) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  p { margin: var(--space-4) 0; color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); }
  .panel > p:last-child { margin-bottom: 0; }
  ul { display: grid; gap: var(--space-2); margin: var(--space-3) 0; padding: 0; list-style: none; font-size: calc(var(--font-size-sm) * var(--font-scale)); font-variant-numeric: tabular-nums; }
  li { display: flex; align-items: center; gap: var(--space-2); min-width: 0; }
  strong { flex: none; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--font-weight-semibold); }
  .text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: end; color: var(--color-text-muted); }
  .dot { flex: none; width: var(--space-2); height: var(--space-2); border-radius: var(--radius-full); background: var(--color-accent); }
  [data-state='refused'] .dot, [data-state='silent'] .dot { background: none; box-shadow: inset 0 0 0 2px var(--color-danger); }
  [data-state='refused'] .text, [data-state='silent'] .text { color: var(--color-danger); }
</style>
