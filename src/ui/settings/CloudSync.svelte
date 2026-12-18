<script lang="ts">
  import { useModel } from '../context.svelte';
  import type { SyncState } from '../../core/sync/engine';
  import Button from '../components/common/Button.svelte';
  let { sync: status }: { sync: SyncState } = $props();
  const ui = useModel();
  const accounts = ui.api.cloudAccounts!;
  const YANDEX_WEBDAV = 'https://webdav.yandex.ru/SoundSense/';
  let account = $state(accounts.getSnapshot());
  let form = $state<'yandex' | 'webdav' | 'yandexCode' | undefined>();
  let folder = $state(''), username = $state(''), password = $state(''), code = $state('');
  let busy = $state(false), error = $state('');
  $effect(() => { void accounts.ready.then(() => account = accounts.getSnapshot()).catch(() => {}); });
  const name = $derived(account.provider === 'google' ? ui.t('cloud.google') : account.provider === 'yandex' || account.host?.endsWith('yandex.ru') ? ui.t('cloud.yandex') : account.host ?? 'WebDAV');
  const when = (time: number) => new Date(time).toLocaleString(String(ui.settings.values.language) === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  async function run(work: () => Promise<void>) {
    busy = true; error = '';
    try { await work(); form = undefined; password = ''; code = ''; }
    catch (failure) { error = String(failure).includes('401') || String(failure).includes('403') ? 'cloud.error.auth' : String(failure).includes('Missing') ? 'cloud.error.fields' : 'cloud.error.connect'; }
    finally { busy = false; account = accounts.getSnapshot(); }
  }
  function open(kind: 'yandex' | 'webdav') { error = ''; form = kind; folder = kind === 'yandex' ? YANDEX_WEBDAV : ''; username = ''; password = ''; }
  async function yandexOAuth() { await run(async () => { await accounts.beginYandex(); }); form = 'yandexCode'; }
</script>
<div class="cloud" data-search="cloud">
  <h3>{ui.t('cloud.title')}</h3>
  <p class="hint">{ui.t('cloud.hint')}</p>
  {#if account.provider}
    <div class="group"><div class="row">
      <div><strong>{name}</strong><small>{status.cloud?.status === 'syncing' ? ui.t('cloud.syncing') : status.cloud?.status === 'error' ? ui.t('cloud.failed') : status.cloud?.lastSync ? ui.t('sync.lastSync', { time: when(status.cloud.lastSync) }) : ui.t('cloud.connected')}</small></div>
      <div class="actions">
        <Button variant="secondary" disabled={status.cloud?.status === 'syncing'} onclick={() => { void ui.api.sync?.syncCloud(); }}>{ui.t('cloud.now')}</Button>
        <Button variant="ghost" onclick={() => run(() => accounts.disconnect())}>{ui.t('cloud.disconnect')}</Button>
      </div>
    </div></div>
  {:else if form === 'yandexCode'}
    <form class="form" onsubmit={event => { event.preventDefault(); void run(() => accounts.finishYandex(code)); }}>
      <label for="cloud-code">{ui.t('cloud.yandexCode')}</label>
      <input id="cloud-code" inputmode="numeric" autocomplete="off" bind:value={code} />
      {#if error}<p role="alert">{ui.t(error)}</p>{/if}
      <Button wide type="submit" disabled={busy}>{ui.t('cloud.connect')}</Button>
      <Button variant="ghost" wide onclick={() => { accounts.cancel(); form = undefined; }}>{ui.t('common.cancel')}</Button>
    </form>
  {:else if form}
    <form class="form" onsubmit={event => { event.preventDefault(); void run(() => accounts.webdav(folder.trim(), username.trim(), password)); }}>
      {#if form === 'yandex'}<p class="hint">{ui.t('cloud.yandexHint')}</p>{:else}
      <label for="cloud-folder">{ui.t('cloud.folder')}</label><input id="cloud-folder" type="url" placeholder="https://cloud.example.com/remote.php/dav/files/me/SoundSense/" autocomplete="off" bind:value={folder} />{/if}
      <label for="cloud-user">{ui.t(form === 'yandex' ? 'cloud.yandexLogin' : 'cloud.username')}</label><input id="cloud-user" autocomplete="username" bind:value={username} />
      <label for="cloud-password">{ui.t(form === 'yandex' ? 'cloud.yandexPassword' : 'cloud.password')}</label><input id="cloud-password" type="password" autocomplete="current-password" bind:value={password} />
      {#if error}<p role="alert">{ui.t(error)}</p>{/if}
      <Button wide type="submit" disabled={busy}>{ui.t(busy ? 'cloud.connecting' : 'cloud.connect')}</Button>
      <Button variant="ghost" wide onclick={() => form = undefined}>{ui.t('common.cancel')}</Button>
    </form>
  {:else}
    {#if error}<p role="alert">{ui.t(error)}</p>{/if}
    <div class="buttons">
      <Button variant="secondary" wide onclick={() => account.canYandex ? yandexOAuth() : open('yandex')}>{ui.t('cloud.yandex')}</Button>
      {#if account.canGoogle}<Button variant="secondary" wide disabled={busy} onclick={() => run(() => accounts.google())}>{ui.t('cloud.google')}</Button>{/if}
      <Button variant="secondary" wide onclick={() => open('webdav')}>{ui.t('cloud.webdav')}</Button>
    </div>
  {/if}
  {#if !account.persistent && account.provider}<p class="hint">{ui.t('cloud.notSaved')}</p>{/if}
</div>
<style>
  .cloud { margin: var(--space-5) 0; }
  h3 { font-size: calc(var(--font-size-sm) * var(--font-scale)); font-weight: var(--font-weight-semibold); margin-bottom: var(--space-2); }
  .hint { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); margin-bottom: var(--space-3); }
  .group { background: var(--color-surface-1); border-radius: var(--radius-m); padding: 0 var(--space-4); margin-bottom: var(--space-3); }
  .row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: calc(var(--touch-size) + var(--space-4)); padding: var(--space-2) 0; }
  .row small { display: block; color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .actions { display: flex; gap: var(--space-2); flex-wrap: wrap; justify-content: flex-end; }
  .form, .buttons { display: grid; gap: var(--space-3); }
  .form label { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .form input { min-height: var(--touch-size); padding: 0 var(--space-3); border-radius: var(--radius-m); border: var(--border-width) solid var(--color-border); background: var(--color-surface-2); color: var(--color-text); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  [role='alert'] { color: var(--color-danger); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
</style>
