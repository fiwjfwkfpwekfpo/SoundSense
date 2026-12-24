<script lang="ts">
  import { useModel } from '../state/context.svelte';
  import { normalizeCode } from '../../core/sync/merge';
  import Button from '../components/common/Button.svelte';
  let { code, oncode }: {code?:string; oncode?:(value:string)=>void} = $props();
  const ui = useModel();
  let src = $state(''), failed = $state(false), busy = $state(false);
  let input = $state<HTMLInputElement>();
  $effect(() => {
    const value = code;
    let active = true;
    if (value) void import('uqr').then(({renderSVG}) => {
      if (active) src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(value,{border:4}));
    });
    return () => {active = false;};
  });
  async function scan() {
    const file = input?.files?.[0]; if (!file) return;
    busy = true; failed = false;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas'), factor = Math.min(1,1400 / Math.max(bitmap.width,bitmap.height));
      canvas.width = Math.max(1,Math.round(bitmap.width * factor)); canvas.height = Math.max(1,Math.round(bitmap.height * factor));
      const ctx = canvas.getContext('2d')!;
      try {ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);} finally {bitmap.close();}
      const decode = (await import('jsqr')).default;
      const pixels = ctx.getImageData(0,0,canvas.width,canvas.height);
      const value = normalizeCode(decode(pixels.data,pixels.width,pixels.height)?.data ?? '');
      if (!value) throw new Error('No pairing code');
      oncode?.(value);
    } catch { failed = true; }
    finally { if (input) input.value = ''; busy = false; }
  }
</script>
{#if code}
  {#if src}<img {src} alt={ui.t('sync.qr')} width="144" height="144" />{/if}
{:else}
  <input hidden type="file" accept="image/*" capture="environment" bind:this={input} onchange={scan} />
  <Button type="button" variant="secondary" wide disabled={busy} onclick={() => input?.click()}>{ui.t('sync.scanQr')}</Button>
  {#if failed}<small role="alert">{ui.t('sync.qrError')}</small>{/if}
{/if}
<style>
  img { display: block; margin-inline: auto; }
</style>
