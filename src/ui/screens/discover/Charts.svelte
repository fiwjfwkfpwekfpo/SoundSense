<script lang="ts" module>
  /** Charts shown in this session: coming back to the screen does not start with placeholders again. */
  const seen = new Map<import('../../../core/library/charts').ChartSource, import('../../../core/library/charts').Chart>();
</script>
<script lang="ts">
  import type { Chart, ChartSource } from '../../../core/library/charts';
  import { useModel } from '../../state/context.svelte';
  import Chip from '../../components/common/Chip.svelte';
  import Button from '../../components/common/Button.svelte';
  import SectionHeader from '../../components/common/SectionHeader.svelte';
  import SkeletonRows from '../../components/common/SkeletonRows.svelte';
  import TrackList from '../../components/library/TrackList.svelte';
  const ui = useModel();
  let enabled = $derived((['ya', 'spotify', 'sc'] as const).filter(id => ui.settings.values[id === 'ya' ? 'chartYa' : id === 'spotify' ? 'chartSpotify' : 'chartSc'] !== false));
  let picked = $state<ChartSource>();
  let source = $derived<ChartSource>(picked && enabled.includes(picked as never) ? picked : enabled.includes(ui.settings.values.chartDefault as never) ? ui.settings.values.chartDefault as ChartSource : enabled[0] ?? 'ya');
  let chart = $state.raw<Chart>(), loading = $state(false), failed = $state(false), expanded = $state(false), refresh = $state(0);
  $effect(() => {
    const active = source, force = refresh > 0; void refresh;
    if (!ui.api.charts) return;
    const controller = new AbortController(); const known = force ? undefined : seen.get(active);
    chart = known; loading = !known; failed = false; expanded = false;
    void ui.api.charts.get(active, controller.signal, force).then(value => { if (!controller.signal.aborted) { seen.set(active, value); chart = value; loading = false; } }).catch(() => { if (!controller.signal.aborted) { loading = false; failed = !known; } });
    return () => controller.abort();
  });
</script>
<section class="charts" data-testid="charts">
  <SectionHeader title={ui.t('home.charts')} hint={ui.t('home.chartsSub')} busy={loading} onrefresh={() => refresh++} />
  <div class="chips" aria-label={ui.t('home.charts')}>{#each enabled as service}<Chip active={source === service} onclick={() => picked = service}>{ui.t(`source.${service}`)}</Chip>{/each}</div>
  {#if loading}<p class="chart-status" role="status">{ui.t('home.chartLoading')}</p><SkeletonRows count={5} />
  {:else if failed}<p class="chart-status">{ui.t('home.chartError')}</p><Button variant="text" onclick={() => refresh++}>{ui.t('common.retry')}</Button>
  {:else if chart}<div class="chart-caption"><span>{ui.t(source === 'ya' ? 'chart.yandex' : source === 'sc' ? 'chart.sc' : 'chart.spotify')}</span>{#if chart.stale}<small>{ui.t('chart.cached')}</small>{/if}</div>
    <TrackList tracks={chart.tracks} limit={expanded ? undefined : 5} />
    <Button variant="text" onclick={() => expanded = !expanded}>{ui.t(expanded ? 'chart.collapse' : 'chart.showAll', { count: chart.tracks.length })}</Button>
  {/if}
</section>
<style>
  .charts { margin-top: var(--space-6); }
  p, .chart-caption { color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); line-height: var(--line-height-body); }
  .chips { margin: 0 calc(-1 * var(--space-6)); padding: 0 var(--space-6); }
  .chart-status, .chart-caption { margin-top: var(--space-4); }
  .chart-caption { display: flex; justify-content: space-between; }
</style>
