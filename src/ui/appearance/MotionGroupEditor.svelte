<script lang="ts">
  import { useModel } from '../state/context.svelte';
  import Icon from '../icons/Icon.svelte';
  import Select from '../components/common/Select.svelte';
  import { motionElement } from './loader';
  import { effectiveMotion, runPreview } from './motion/runtime';
  import { springConfig } from './motion/spring';
  import { appearanceSchema, motionElements, motionRegistry } from './schema';
  import type { MotionElement, MotionGroup, MotionPack, MotionParameters } from './schema';
  import { parseEasing } from './validate';

  let { group, pack, onedit, onerror }: { group: MotionGroup; pack: MotionPack; onedit: (pack: MotionPack) => void; onerror: () => void } = $props();
  const ui = useModel();
  let targets = $derived(ui.appearanceEditors.motion.targets);
  let target = $derived(targets[group]);
  let ids = $derived((Object.keys(motionElements) as MotionElement[]).filter(id => motionElements[id] === group));
  let patch = $derived(target && pack.elements?.[target]);
  let current = $derived({ ...pack.groups[group], ...patch });
  let spring = $derived(springConfig(current.duration || appearanceSchema.motion.defaults.groups[group].duration, current.spring));
  const springParameters = ['response', 'damping'] as const;
  let sample: HTMLElement;
  let preview = $derived(effectiveMotion(group, current, {
    speed: Number(ui.settings.values.motionSpeed),
    lowPower: navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4,
    off: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }));
  function edit(field: keyof MotionParameters, value: unknown) {
    if (target) onedit({ ...pack, elements: { ...pack.elements, [target]: { ...patch, [field]: value } } });
    else onedit({ ...pack, groups: { ...pack.groups, [group]: { ...current, [field]: value } } });
  }
  function inherit() {
    if (!target) return;
    const elements = { ...pack.elements }; delete elements[target]; onedit({ ...pack, elements });
  }
  function setEasing(text: string) {
    try { edit('easing', parseEasing(text.startsWith('[') ? JSON.parse(text) : text)); }
    catch { onerror(); }
  }
</script>

<section class="motion-edit" aria-labelledby={`edit-${group}`}>
  <h3 id={`edit-${group}`}>{ui.t(`appearance.group.${group}`)}</h3>
  <div class="target">
    <Select label={ui.t('appearance.editTarget')} value={target ?? 'group'} options={[
      { value: 'group', label: ui.t('appearance.groupTarget') },
      ...ids.map(id => ({ value: id, label: ui.t(`appearance.element.${id}`) })),
    ]} onchange={value => { if (value === 'group') delete targets[group]; else targets[group] = value as MotionElement; }} />
    {#if patch}<button class="inherit" onclick={inherit}>{ui.t('appearance.resetElement')}</button>{/if}
  </div>
  <Select label={ui.t('appearance.effect', { group: ui.t(`appearance.group.${group}`) })} value={current.effect}
    options={motionRegistry[group].effects.map(value => ({ value, label: ui.t(`appearance.effectName.${value}`) }))}
    onchange={value => edit('effect', value)} />
  <label for={`duration-${group}`}>{ui.t('appearance.duration')} <output>{current.duration} {ui.t('appearance.ms')}</output></label>
  <input id={`duration-${group}`} type="range" min="0" max={motionRegistry[group].maxDuration} step="10" value={current.duration} oninput={event => edit('duration', Number(event.currentTarget.value))} />
  <label for={`easing-${group}`}>{ui.t('appearance.easing')}</label>
  <input id={`easing-${group}`} value={typeof current.easing === 'string' ? current.easing : JSON.stringify(current.easing)} onchange={event => setEasing(event.currentTarget.value)} />
  {#if current.easing === 'spring'}
    {#each springParameters as parameter}
      <label for={`${parameter}-${group}`}>{ui.t(parameter === 'response' ? 'appearance.springResponse' : 'appearance.springDamping')} <output>{spring[parameter].toFixed(2)}</output></label>
      <input id={`${parameter}-${group}`} type="range" min={parameter === 'response' ? .05 : .1} max="1" step=".01" value={spring[parameter]}
        oninput={event => edit('spring', { response: Math.max(.05, Math.min(1, spring.response)), damping: spring.damping, [parameter]: Number(event.currentTarget.value) })} />
    {/each}
  {/if}
  {#if group === 'waveform'}
    <Select label={ui.t('appearance.progress')} value={current.progress ?? 'smooth'} options={['smooth', 'stepped'].map(value => ({ value, label: ui.t(`appearance.progress.${value}`) }))} onchange={value => edit('progress', value)} />
  {/if}
  <div class="preview">
    <button class="icon-button" aria-label={ui.t('appearance.previewGroup', { group: ui.t(`appearance.group.${group}`) })} onclick={() => runPreview(sample, group)}><Icon name="play" size="s" /></button>
    <span bind:this={sample} use:motionElement={{ id: target ?? ids[0]!, parameters: preview }} data-motion-group={group}>{ui.t(target ? `appearance.element.${target}` : `appearance.group.${group}`)}</span>
  </div>
</section>
<style>
  .motion-edit { border-top: var(--border-width) solid var(--color-border); padding-block: var(--space-3); }
  h3 { font-size: var(--font-size-m); }
  label, .target, .preview { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
  label { margin-top: var(--space-2); font-size: var(--font-size-sm); }
  output, .inherit { color: var(--color-text-muted); }
  .inherit { text-decoration: underline; font-size: var(--font-size-xs); }
  input { width: 100%; background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-s); padding: var(--space-2); min-height: var(--touch-size); }
  input[type='range'] { padding: 0; margin: 0; }
  .preview { justify-content: flex-start; background: var(--color-surface-2); border-radius: var(--radius-s); margin-top: var(--space-2); padding-inline: var(--space-2); overflow: hidden; font-size: var(--font-size-sm); }
</style>
