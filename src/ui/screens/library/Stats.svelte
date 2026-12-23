<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import Cover from '../../components/library/Cover.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import type { StatsRange, StatsReport } from '../../../core/library/stats';
  const ui = useModel();
  const ranges: StatsRange[] = ['week', 'month', 'year', 'all'];
  let range = $state<StatsRange>((ui.nav.view.statsRange as StatsRange) ?? 'year');
  let version = $state(0);
  $effect(() => { ui.nav.view.statsRange = range; });
  onMount(() => ui.api.stats?.subscribe(() => version++));
  let report = $derived.by((): StatsReport | undefined => { void version; return ui.api.stats?.report(range); });
  const track = (id: string) => ui.api.library.getTrack(id);
  const duration = (seconds: number) => { const minutes = Math.round(seconds / 60), hours = Math.floor(minutes / 60); return hours ? ui.t('stats.hm', { h: hours, m: minutes % 60 }) : ui.t('stats.m', { m: minutes }); };
  const date = (value: string | number, month = false) => new Date(typeof value === 'string' ? (month ? `${value}-01T12:00` : `${value}T12:00`) : value).toLocaleDateString(ui.locale, month ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long', ...(range === 'all' ? { year: 'numeric' } : {}) });
  const percent = (part: number, whole: number) => whole ? Math.round(part / whole * 100) : 0;
  const sourceName = (kind: string) => { const key = `source.${kind}`, text = ui.t(key); return text === key ? kind : text; };
  const deviceName = (kind: string) => ui.t(`sync.name.${kind}`);
  let topIds = $derived(report?.topTracks.flatMap(item => track(item.id) ? [item.id] : []) ?? []);
  let hourPeak = $derived(Math.max(1, ...(report?.hours ?? [])));
  let dayPeak = $derived(Math.max(1, ...(report?.weekdays ?? [])));
  let facts = $derived.by(() => {
    if (!report) return [];
    const list: { label: string; value: string; id?: string }[] = [];
    if (report.busiestDay) list.push({ label: ui.t('stats.busiestDay'), value: `${date(report.busiestDay.day)} · ${duration(report.busiestDay.seconds)}` });
    if (report.bestMonth) list.push({ label: ui.t('stats.bestMonth'), value: `${date(report.bestMonth.month, true)} · ${duration(report.bestMonth.seconds)}` });
    if (report.streak > 1) list.push({ label: ui.t('stats.streak'), value: ui.t('stats.days', { count: report.streak }) + (report.currentStreak > 1 ? ` · ${ui.t('stats.currentStreak', { count: report.currentStreak })}` : '') });
    if (report.repeatDay && track(report.repeatDay.id)) { const item = track(report.repeatDay.id)!; list.push({ label: ui.t('stats.repeatDay'), value: ui.t('stats.repeatDayValue', { title: item.title, count: report.repeatDay.plays, day: date(report.repeatDay.day) }), id: item.id }); }
    if (report.firstPlay && track(report.firstPlay.id)) { const item = track(report.firstPlay.id)!; list.push({ label: ui.t('stats.firstPlay'), value: `${item.artist.name} — ${item.title} · ${date(report.firstPlay.at)}`, id: item.id }); }
    if (report.newArtists) list.push({ label: ui.t('stats.newArtists'), value: String(report.newArtists) });
    if (report.likes) list.push({ label: ui.t('stats.likes'), value: String(report.likes) });
    if (report.plays >= 10) list.push({ label: ui.t('stats.night'), value: `${percent(report.nightShare, 1)}%` });
    if (report.plays >= 10 && report.offlineShare) list.push({ label: ui.t('stats.offline'), value: `${percent(report.offlineShare, 1)}%` });
    if (report.skips) list.push({ label: ui.t('stats.skips'), value: String(report.skips) });
    if (report.mostSkipped && track(report.mostSkipped.id)) { const item = track(report.mostSkipped.id)!; list.push({ label: ui.t('stats.mostSkipped'), value: ui.t('stats.mostSkippedValue', { title: `${item.artist.name} — ${item.title}`, count: report.mostSkipped.count }), id: item.id }); }
    return list;
  });
</script>
<div class="stats" data-testid="stats">
  <div class="segments" role="tablist">{#each ranges as value}<button role="tab" aria-selected={range === value} class:active={range === value} onclick={() => range = value}>{ui.t(`stats.range.${value}`)}</button>{/each}</div>
  {#if !report || !report.seconds}
    <EmptyState title={ui.t('stats.empty')} description={ui.t('stats.emptySub')} />
  {:else}
    {#if report.since && report.since > report.from}<p class="hint">{ui.t('stats.since', { date: date(report.since) })}</p>{/if}
    <div class="totals">
      <div class="total wide"><strong>{duration(report.seconds)}</strong><span>{ui.t('stats.listened')}</span></div>
      <div class="total"><strong>{report.plays}</strong><span>{ui.t('stats.plays')}</span></div>
      <div class="total"><strong>{report.tracks}</strong><span>{ui.t('stats.tracks')}</span></div>
      <div class="total"><strong>{report.artists}</strong><span>{ui.t('stats.artists')}</span></div>
    </div>
    {#if topIds.length}
      <h2>{ui.t('stats.topTracks')}</h2>
      <ol class="rows">{#each report.topTracks as item}{@const value = track(item.id)}{#if value}
        <li><button class="row" class:active={ui.player?.trackId === item.id} onclick={() => ui.play(topIds, topIds.indexOf(item.id))}><span class="rank">{topIds.indexOf(item.id) + 1}</span><span class="art"><Cover artwork={value.artwork} /></span><span class="copy"><strong>{value.title}</strong><span>{value.artist.name}</span></span><span class="plays">{ui.t('stats.times', { count: item.plays })}</span></button></li>
      {/if}{/each}</ol>
    {/if}
    {#if report.topArtists.length}
      <h2>{ui.t('stats.topArtists')}</h2>
      <div class="artists">{#each report.topArtists as item, index}{@const value = track(item.trackId)}
        <button class="artist" onclick={() => value && ui.nav.go({ name: 'artist', id: value.artist.id })}><span class="artist-art"><span class="circle">{#if value}<Cover artwork={value.artwork} round />{/if}</span><span class="badge">{index + 1}</span></span><strong>{item.name}</strong><span>{ui.t('stats.times', { count: item.plays })}</span></button>
      {/each}</div>
    {/if}
    {#if report.topAlbums.length}
      <h2>{ui.t('stats.topAlbums')}</h2>
      <ol class="rows">{#each report.topAlbums as item, index}{@const value = track(item.trackId)}
        <li class="row static"><span class="rank">{index + 1}</span><span class="art">{#if value}<Cover artwork={value.artwork} />{/if}</span><span class="copy"><strong>{item.title}</strong><span>{item.artist}</span></span><span class="plays">{ui.t('stats.times', { count: item.plays })}</span></li>
      {/each}</ol>
    {/if}
    <h2>{ui.t('stats.sources')}</h2>
    <div class="bars">{#each report.sources as item}<div class="bar"><span>{sourceName(item.kind)}</span><span class="track"><span style:width={`${percent(item.seconds, report.seconds)}%`}></span></span><span class="value">{percent(item.seconds, report.seconds)}%</span></div>{/each}</div>
    {#if report.devices.length > 1}
      <h2>{ui.t('stats.devices')}</h2>
      <div class="bars">{#each report.devices as item}<div class="bar"><span>{deviceName(item.kind)}</span><span class="track"><span style:width={`${percent(item.seconds, report.seconds)}%`}></span></span><span class="value">{percent(item.seconds, report.seconds)}%</span></div>{/each}</div>
    {/if}
    <h2>{ui.t('stats.hours')}</h2>
    <div class="columns hours" aria-hidden="true">{#each report.hours as value, hour}<span class="column" title={`${hour}:00 · ${duration(value)}`}><span style:height={`${Math.max(value ? 4 : 0, value / hourPeak * 100)}%`}></span></span>{/each}</div>
    <div class="axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
    <h2>{ui.t('stats.weekdays')}</h2>
    <div class="columns days" aria-hidden="true">{#each report.weekdays as value, day}<span class="column" title={duration(value)}><span style:height={`${Math.max(value ? 4 : 0, value / dayPeak * 100)}%`}></span><small>{ui.t(`stats.weekday.${day}`)}</small></span>{/each}</div>
    {#if facts.length}
      <h2>{ui.t('stats.facts')}</h2>
      <dl class="facts">{#each facts as fact}<div><dt>{fact.label}</dt><dd>{fact.value}</dd></div>{/each}</dl>
    {/if}
  {/if}
</div>
<style>
  .stats { display: grid; gap: var(--space-3); padding-bottom: var(--space-6); }
  h2 { margin-top: var(--space-5); font-size: calc(var(--font-size-l) * var(--font-scale)); }
  .hint { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .segments { display: flex; gap: var(--space-2); margin-bottom: var(--space-2); padding: var(--space-1); border-radius: var(--radius-full); background: var(--color-surface-1); }
  .segments button { flex: 1; min-height: calc(var(--touch-size) - var(--space-2)); border-radius: var(--radius-full); color: var(--color-text-muted); font-weight: var(--font-weight-medium); }
  .segments button.active { background: var(--color-surface-3); color: var(--color-text); }
  .totals { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
  .total { display: grid; gap: var(--space-1); padding: var(--space-4); border-radius: var(--radius-m); background: var(--color-surface-1); min-width: 0; }
  .total.wide { grid-column: 1 / -1; background: color-mix(in srgb, var(--color-accent) 12%, var(--color-surface-1)); }
  .total strong { font-size: calc(var(--font-size-xl) * var(--font-scale)); overflow-wrap: anywhere; }
  .total.wide strong { font-size: calc(var(--font-size-2xl) * var(--font-scale)); color: var(--color-accent); }
  @media (min-width: 700px) { .totals { grid-template-columns: repeat(4, minmax(0, 1fr)); } .total.wide { grid-column: auto; } .total.wide strong { font-size: calc(var(--font-size-xl) * var(--font-scale)); } }
  .total span { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .rows { display: grid; gap: var(--space-1); list-style: none; padding: 0; margin: 0; }
  .row { display: flex; align-items: center; gap: var(--space-3); width: 100%; padding: var(--space-2) 0; text-align: start; }
  .row.active strong { color: var(--color-accent); }
  .rank { width: var(--space-6); flex-shrink: 0; text-align: center; color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
  .art { width: var(--cover-row); height: var(--cover-row); flex-shrink: 0; border-radius: var(--radius-s); overflow: hidden; }
  .copy { display: grid; flex: 1; min-width: 0; }
  .copy strong, .copy span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .copy span, .plays { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .plays { flex-shrink: 0; font-variant-numeric: tabular-nums; }
  .artists { display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(var(--cover-row) * 1.6), 1fr)); gap: var(--space-4) var(--space-3); }
  .artist { display: grid; justify-items: center; gap: var(--space-1); min-width: 0; text-align: center; }
  .artist-art { position: relative; width: calc(var(--cover-row) * 1.5); aspect-ratio: 1; }
  .circle { position: absolute; inset: 0; border-radius: var(--radius-full); overflow: hidden; background: var(--color-surface-2); }
  .badge { position: absolute; left: calc(-1 * var(--space-1)); top: calc(-1 * var(--space-1)); display: grid; place-items: center; width: var(--space-6); height: var(--space-6); border-radius: var(--radius-full); background: var(--color-accent); color: var(--color-on-accent); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .artist strong { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .artist span:last-child { color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .bars { display: grid; gap: var(--space-2); }
  .bar { display: grid; grid-template-columns: minmax(0, 7rem) 1fr auto; align-items: center; gap: var(--space-3); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .bar .track { height: var(--space-2); border-radius: var(--radius-full); background: var(--color-surface-2); overflow: hidden; }
  .bar .track span { display: block; height: 100%; border-radius: inherit; background: var(--color-accent); }
  .bar .value { color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
  .columns { display: grid; align-items: end; gap: var(--space-1); height: calc(var(--cover-row) * 1.6); }
  .hours { grid-template-columns: repeat(24, 1fr); }
  .days { grid-template-columns: repeat(7, 1fr); height: calc(var(--cover-row) * 2); }
  .column { display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch; height: 100%; }
  .column > span { display: block; border-radius: var(--radius-s) var(--radius-s) 0 0; background: var(--color-accent); }
  .days .column { padding-bottom: calc(var(--font-size-xs) * var(--font-scale) * 1.6); position: relative; }
  .days small { position: absolute; bottom: 0; left: 0; right: 0; text-align: center; color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .axis { display: flex; justify-content: space-between; color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--space-2); margin: 0; }
  .facts div { display: grid; gap: var(--space-1); padding: var(--space-3) var(--space-4); border-radius: var(--radius-m); background: var(--color-surface-1); }
  .facts dt { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .facts dd { margin: 0; overflow-wrap: anywhere; }
</style>
