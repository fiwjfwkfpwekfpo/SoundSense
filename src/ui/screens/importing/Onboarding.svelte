<script lang="ts">
  import JoinForm from '../../settings/JoinForm.svelte';
  import { useModel } from '../../state/context.svelte';
  import { colors } from '../../appearance/presets';
  import AppearancePreview from '../../appearance/AppearancePreview.svelte';
  import Button from '../../components/common/Button.svelte';
  import ActionRow from '../../components/common/ActionRow.svelte';
  import SwitchRow from '../../components/common/SwitchRow.svelte';
  const ui = useModel();
  let step = $state<'colors' | 'home' | 'import' | 'sync'>('colors');
  // Another device already has a SoundSense profile: link to it by code and take its library and settings.
  $effect(() => { const api = ui.api.sync; if (!api) return; return api.subscribe(value => { if (step === 'sync' && value.linked && !value.joining) choose(); }); });
  const charts = [['chartYa', 'source.ya'], ['chartSpotify', 'source.spotify'], ['chartSc', 'source.sc']] as const;
  let selection = $derived(ui.appearance.selection.colors.id);
  function next() { step = step === 'colors' ? 'home' : 'import'; }
  function choose(source?: string) { ui.settings.set('onboardingDone', true); if (source) ui.nav.go({ name: 'import', source }); }
</script>
<section class="onboarding" aria-label={ui.t(step === 'colors' ? 'onboarding.colors' : step === 'home' ? 'onboarding.home' : step === 'sync' ? 'onboarding.syncProfile' : 'onboarding.import')} data-testid={`onboarding-${step}`}>
  {#if step === 'colors'}
  <div class="intro"><span class="eyebrow">{ui.t('app.name')} · 1 / 3</span><h1>{ui.t('onboarding.colors')}</h1><p>{ui.t('onboarding.colorsHint')}</p></div>
  <div class="live-preview" aria-label={ui.t('onboarding.preview')}><AppearancePreview locale={ui.locale} style={ui.appearance.style} colors={ui.appearance.colors} title={ui.t('nav.home')} trackLabel={ui.track?.title ?? ''} /></div>
  <div class="palette-grid" role="listbox" aria-label={ui.t('onboarding.colors')}>{#each Object.entries(colors) as [id, pack]}<button role="option" aria-selected={selection === id} aria-label={ui.t(`appearance.colors.${id}`)} class:selected={selection === id} onclick={() => ui.settings.set('appearanceColors', id)}><span class="palette-swatches" style:background={pack.palette.mainBg}><i style:background={pack.palette.cardHover}></i><b style:background={pack.palette.accent}></b></span><span>{ui.t(`appearance.colors.${id}`)}</span></button>{/each}</div>
  <div class="onboarding-actions"><Button wide onclick={next}>{ui.t('onboarding.next')}</Button><Button variant="ghost" wide onclick={next}>{ui.t('onboarding.skip')}</Button></div>
  {:else if step === 'home'}
  <div class="intro"><span class="eyebrow">{ui.t('app.name')} · 2 / 3</span><h1>{ui.t('onboarding.home')}</h1><p>{ui.t('onboarding.homeHint')}</p></div>
  <div class="home-options">
    <SwitchRow card label={ui.t('onboarding.recommendationsTitle')} checked={ui.settings.values.recommendations !== false} onchange={value => ui.settings.set('recommendations', value)} />
    <SwitchRow card label={ui.t('onboarding.chartsTitle')} checked={ui.settings.values.charts !== false} onchange={value => ui.settings.set('charts', value)} />
    {#if ui.settings.values.charts !== false}<div class="chips" role="group" aria-label={ui.t('onboarding.chartsTitle')}>{#each charts as [key, label]}<button class="chip" class:active={ui.settings.values[key] !== false} aria-pressed={ui.settings.values[key] !== false} onclick={() => ui.settings.set(key, ui.settings.values[key] === false)}>{ui.t(label)}</button>{/each}</div>{/if}
  </div>
  <div class="onboarding-actions"><Button wide onclick={next}>{ui.t('onboarding.next')}</Button><Button variant="ghost" wide onclick={next}>{ui.t('onboarding.skip')}</Button></div>
  {:else if step === 'import'}
  <div class="intro"><span class="eyebrow">{ui.t('app.name')} · 3 / 3</span><h1>{ui.t('onboarding.import')}</h1><p>{ui.t('onboarding.importHint')}</p></div>
  <div class="sources">{#if ui.api.sync}<ActionRow variant="card" icon="share" label={ui.t('onboarding.syncProfile')} hint={ui.t('onboarding.syncProfileHint')} chevron onclick={() => step = 'sync'} />{/if}{#each ui.api.extensions.imports.list() as provider}{@const source = provider.id}<ActionRow variant="card" icon={source === 'local' ? 'folder' : 'music'} label={ui.t(`source.${source}`)} chevron onclick={() => choose(source)} />{/each}</div>
  <Button variant="ghost" wide onclick={() => choose()}>{ui.t('onboarding.skip')}</Button>
  {:else}
  <div class="intro"><span class="eyebrow">{ui.t('app.name')} · 3 / 3</span><h1>{ui.t('onboarding.syncProfile')}</h1><p>{ui.t('onboarding.syncSteps')}</p></div>
  <div class="join"><JoinForm cancel={ui.t('nav.back')} oncancel={() => step = 'import'} /></div>
  {/if}
</section>
<style>
  .onboarding { position: absolute; inset: 0; z-index: var(--z-overlay); padding: calc(var(--space-8) + var(--inset-top)) max(var(--space-6) + var(--inset-right), (100% - 640px) / 2) calc(var(--space-6) + var(--inset-bottom)) max(var(--space-6) + var(--inset-left), (100% - 640px) / 2); background: var(--color-bg); overflow-y: auto; scrollbar-width: none; display: flex; flex-direction: column; }
  .live-preview { margin-top: var(--space-5); }
  .join { margin-top: var(--space-6); }
  .live-preview :global(.preview) { height: 210px; transition: background var(--motion-general-duration), color var(--motion-general-duration); }
  .palette-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); margin: var(--space-5) 0; }
  @media (min-width: 700px) { .palette-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  .palette-grid button { display: grid; gap: var(--space-2); text-align: start; background: var(--color-surface-1); padding: var(--space-3); border-radius: var(--radius-m); border: var(--border-width) solid var(--color-border); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .palette-grid button.selected { outline: var(--focus-width) solid var(--color-accent); }
  .palette-swatches { height: var(--cover-row); display: flex; align-items: end; justify-content: space-between; border-radius: var(--radius-s); padding: var(--space-2); }
  .palette-swatches i { width: 55%; height: 70%; border-radius: var(--radius-s); } .palette-swatches b { width: var(--space-5); height: var(--space-5); border-radius: var(--radius-full); }
  .onboarding-actions { margin-top: auto; }
  @media (min-width: 700px) { .onboarding-actions { margin-top: var(--space-4); } }
  h1 { font-size: calc(var(--font-size-hero) * var(--font-scale)); line-height: var(--line-height-tight); margin: var(--space-5) 0 var(--space-4); }
  p { color: var(--color-text-muted); font-size: calc(var(--font-size-m) * var(--font-scale)); line-height: var(--line-height-body); }
  .home-options { display: grid; gap: var(--space-3); margin: var(--space-7) 0; }
  .sources { display: grid; gap: var(--space-3); margin: var(--space-7) 0; flex: 1; align-content: start; }
</style>
