import { describe, expect, it } from 'vitest';
import type { DiagnosticEntry, DiagnosticLevel } from '../../../src/core/diagnostics/diagnostics';
import { blockMeta, blocksToText, buildBlocks, categorySetting, formatMs, logCategories, visibleBlocks } from '../../../src/debug/live-log';
import type { LogCategory, LogText } from '../../../src/debug/live-log';
import { loadDebugTranslations, translate } from '../../../src/ui/i18n';
import { defaultSettings } from '../../../src/ui/settings/schema';

await loadDebugTranslations();
const names: Record<string, string> = { sc: 'SoundCloud', ya: 'Яндекс', lrclib: 'LRCLIB', cache: 'кэш' };
const words: LogText = { t: (key, params) => translate('ru', key, params), locale: 'ru', service: id => names[id] ?? id };
const base = Date.parse('2026-12-24T01:00:00Z');
type Row = [scope: string, event: string, data?: DiagnosticEntry['data'], level?: DiagnosticLevel, seconds?: number];
const log = (...rows: Row[]): DiagnosticEntry[] => rows.map(([scope, event, data = {}, level = 'info', seconds = 0], index) => ({ id: index + 1, at: new Date(base + seconds * 1000).toISOString(), level, scope, event, data }));
const build = (...rows: Row[]) => buildBlocks(log(...rows), words);
const only = (...values: LogCategory[]) => new Set(values);

describe('live debug log', () => {
  it('groups a search into one block even when another run interleaves', () => {
    const [second, first] = build(
      ['search', 'start', { run: 1, query: 'phonk', type: 'all', source: 'all' }],
      ['search', 'start', { run: 2, query: 'lofi', type: 'all', source: 'ya' }],
      ['search', 'service', { run: 1, source: 'sc', ms: 412, tracks: 30, artists: 2, playlists: 0, first: 'Kordhell — Murder' }],
      ['search', 'service.failed', { run: 1, source: 'ya', ms: 180, name: 'HttpError', status: 451, message: 'Unavailable' }],
      ['search', 'done', { run: 1, ms: 1200, total: 30 }],
    );
    expect(first).toMatchObject({ title: 'Поиск «phonk»', state: 'ok', ms: 1200, lines: [
      { name: 'SoundCloud', text: '30 треков · исполнителей: 2 · Kordhell — Murder', ms: 412, state: 'ok' },
      { name: 'Яндекс', text: 'ошибка 451 · Unavailable', ms: 180, state: 'error' }] });
    expect(second).toMatchObject({ title: 'Поиск «lofi» (Яндекс)', state: 'pending', lines: [] });
    expect(blockMeta(first!, words)).toBe('1,2 с'); expect(blockMeta(second!, words)).toBe('…');
  });
  it('replaces a pending service line and shows how loading ended', () => {
    const rows: Row[] = [
      ['load', 'start', { run: 'a', track: 'sc-1', title: 'за мкадом', reason: 'play' }],
      ['load', 'try', { run: 'a', source: 'sc' }],
    ];
    expect(build(...rows)[0]!.lines).toMatchObject([{ name: 'SoundCloud', state: 'pending' }]);
    const [ready] = build(...rows, ['load', 'ok', { run: 'a', source: 'sc', ms: 340, from: 'hls', codec: 'aac', bitrate: 128_000 }], ['load', 'ready', { run: 'a', source: 'sc', ms: 610 }]);
    expect(ready).toMatchObject({ title: 'Загрузка «за мкадом» (play)', status: 'готово', state: 'ok', lines: [{ text: 'hls · aac · 128 кбит/с', state: 'ok' }] });
    expect(build(['load', 'start', { run: 1, title: 'x' }], ['load', 'ok', { run: 1, source: 'sc', ms: 1, from: 'cache', codec: null, bitrate: null }])[0]!.lines[0]!.text).toBe('из кэша');
    const [failed] = build(...rows, ['load', 'failed', { run: 'a', source: 'sc', ms: 90, message: 'DRM' }], ['load', 'gave-up', { run: 'a', ms: 95, message: 'No stream' }]);
    expect(failed).toMatchObject({ state: 'error', status: 'не загружен · No stream', lines: [{ text: 'ошибка · DRM', state: 'error' }] });
  });
  it('lists every lyrics service and the chosen one', () => {
    const [block] = build(
      ['lyrics', 'start', { run: 3, track: 'sc-1', title: 'за мкадом', reason: 'retry' }],
      ['lyrics', 'provider', { run: 3, source: 'lrclib', ms: 200, result: 'word', lines: 48, first: 'Первая строка' }],
      ['lyrics', 'provider', { run: 3, source: 'ya', ms: 90, result: 'none', lines: 0, first: null }],
      ['lyrics', 'chosen', { run: 3, source: 'lrclib', result: 'word', ms: 210 }],
    );
    expect(block).toMatchObject({ title: 'Текст «за мкадом» (повтор)', status: 'выбран LRCLIB · пословный', lines: [{ text: 'пословный · строк: 48 · Первая строка' }, { text: 'нет текста', state: 'info' }] });
  });
  it('starts a new block when a run number is used again', () => {
    expect(build(['search', 'start', { run: 1, query: 'a' }], ['search', 'start', { run: 1, query: 'b' }], ['search', 'done', { run: 1, ms: 5 }]).map(block => [block.title, block.state])).toEqual([['Поиск «b»', 'ok'], ['Поиск «a»', 'pending']]);
  });
  it('shows unknown events in a readable form and merges bursts of one scope', () => {
    const blocks = build(['app', 'start', { platform: 'linux', extra: null }], ['app', 'theme', { name: 'x' }, 'info', 1], ['app', 'late', {}, 'info', 60], ['load', 'mystery', { run: 9, step: 2 }]);
    expect(blocks.map(block => block.lines.map(line => [line.name, line.text]))).toEqual([[['mystery', 'step=2']], [['late', '']], [['start', 'platform=linux'], ['theme', 'name=x']]]);
    expect(blocks[2]!.category).toBe('other');
  });
  it('formats network requests', () => {
    const [block] = build(['net', 'request', { method: 'GET', host: 'api.test', path: '/tracks', status: 200, ms: 1500, bytes: 3072 }], ['net', 'request', { method: 'GET', host: 'api.test', path: '/x', status: 0, ms: 10, bytes: 0 }]);
    expect(block!.lines).toMatchObject([{ name: 'GET api.test/tracks', text: '200 · 3 КБ', state: 'info' }, { text: 'нет ответа · 0 КБ', state: 'error' }]);
  });
  it('hides categories but keeps their failures while errors are on', () => {
    const blocks = build(['search', 'start', { run: 1, query: 'a' }], ['search', 'service', { run: 1, source: 'sc', ms: 1, tracks: 1 }], ['search', 'service.failed', { run: 1, source: 'ya', ms: 1, message: 'x' }], ['player', 'prepare.failed', { reason: 'network' }, 'error'], ['sync', 'open']);
    expect(visibleBlocks(blocks, only('search')).map(block => block.lines.length)).toEqual([2]);
    expect(visibleBlocks(blocks, only('errors')).map(block => [block.category, block.lines.length])).toEqual([['player', 1], ['search', 1]]);
    expect(visibleBlocks(blocks, only())).toEqual([]);
  });
  it('limits the number of blocks', () => {
    const rows = Array.from({ length: 20 }, (_, run): Row => ['search', 'start', { run, query: String(run) }]);
    const shown = visibleBlocks(build(...rows), only('search'));
    expect(shown).toHaveLength(8); expect(shown[0]!.title).toBe('Поиск «19»');
  });
  it('copies readable text', () => {
    expect(blocksToText(build(['search', 'start', { run: 1, query: 'a' }], ['search', 'service', { run: 1, source: 'sc', ms: 12, tracks: 1 }], ['search', 'done', { run: 1, ms: 20 }]), words)).toBe('Поиск «a» · 20 мс\n  SoundCloud  1 трек  12 мс');
    expect(formatMs(undefined, words)).toBe('');
  });
  it('has a saved switch for every category', () => {
    expect(logCategories.filter(category => defaultSettings[categorySetting(category)] === true)).toEqual(['search', 'load', 'lyrics', 'errors']);
    expect(logCategories.every(category => typeof defaultSettings[categorySetting(category)] === 'boolean')).toBe(true);
  });
});
