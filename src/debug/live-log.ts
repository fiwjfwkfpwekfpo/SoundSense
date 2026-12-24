import type { DiagnosticEntry } from '../core/diagnostics/diagnostics';
import { trackCount } from '../core/format';

export const logCategories = ['search', 'load', 'lyrics', 'net', 'player', 'cache', 'sync', 'errors', 'other'] as const;
export type LogCategory = typeof logCategories[number];
export type LogState = 'pending' | 'ok' | 'error' | 'info';
export interface LogLine { key: string; name: string; text: string; ms?: number; state: LogState }
export interface LogBlock { id: number; category: Exclude<LogCategory, 'errors'>; title: string; status: string; ms?: number; state: LogState; lines: LogLine[] }
export interface LogText { t(key: string, params?: Record<string, string | number>): string; locale: string; service(id: string): string }
export const categorySetting = (category: LogCategory) => `debugShow${category[0]!.toUpperCase()}${category.slice(1)}`;

const scopes: Record<string, LogBlock['category']> = {
  search: 'search', load: 'load', lyrics: 'lyrics', translation: 'lyrics', net: 'net',
  player: 'player', 'system-player': 'player', audio: 'player', trace: 'player', waveform: 'cache', offline: 'cache', sync: 'sync',
};
const grouped = new Set(['search', 'load', 'lyrics']);
const MERGE_MS = 3000, MERGE_LINES = 5;
type Data = DiagnosticEntry['data'];
const text = (value: unknown) => value === null || value === undefined || value === 'undefined' ? '' : String(value);
const number = (value: unknown) => typeof value === 'number' ? value : undefined;
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

export function formatMs(ms: number | undefined, { t, locale }: LogText): string {
  if (ms === undefined) return '';
  return ms < 1000 ? t('debugPanel.ms', { value: Math.round(ms) }) : t('debugPanel.seconds', { value: (ms / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
}
function formatBytes(bytes: number | undefined, { t }: LogText): string {
  if (bytes === undefined) return '';
  return bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} ${t('common.mb')}` : `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1024))} ${t('common.kb')}`;
}
const failure = (data: Data, { t }: LogText) => join([t('debugPanel.error'), text(data.status)].filter(Boolean).join(' '), text(data.message) || text(data.name));
const fields = (data: Data) => Object.entries(data).filter(([key, value]) => !['run', 'ms'].includes(key) && text(value)).map(([key, value]) => `${key}=${text(value).slice(0, 80)}`).join(' ');

function bitrate(value: number | undefined, { t }: LogText): string {
  return value ? t('debugPanel.kbps', { value: Math.round(value >= 4000 ? value / 1000 : value) }) : '';
}
/** The network is the usual case and goes without a note. */
function origin(from: string, { t }: LogText): string {
  return from === 'network' ? '' : ['cache', 'offline', 'local'].includes(from) ? t(`debugPanel.from.${from}`) : from;
}
function put(block: LogBlock, line: LogLine) {
  const index = block.lines.findIndex(item => item.key === line.key);
  if (index < 0) block.lines.push(line); else block.lines[index] = line;
}
function plainLine(entry: DiagnosticEntry, words: LogText, prefix = ''): LogLine {
  const { data } = entry, ms = number(data.ms);
  if (entry.scope === 'net' && entry.event === 'request') {
    const status = number(data.status), failed = entry.level === 'error' || !status || status >= 400;
    return { key: `${entry.id}`, name: `${text(data.method)} ${text(data.host)}${text(data.path)}`, text: join(status ? String(status) : words.t('debugPanel.noAnswer'), formatBytes(number(data.bytes), words)), ms, state: failed ? 'error' : 'info' };
  }
  return { key: `${entry.id}`, name: prefix + entry.event, text: fields(data), ms, state: entry.level === 'error' ? 'error' : 'info' };
}

function applyRun(block: LogBlock, entry: DiagnosticEntry, words: LogText) {
  const { data, event } = entry, { t } = words, ms = number(data.ms);
  const id = text(data.source) || text(data.provider), key = id || 'none', name = id ? words.service(id) : '';
  const finish = (state: LogState, status: string) => { block.state = state; block.status = status; block.ms = ms; };
  switch (`${entry.scope}.${event}`) {
    case 'search.service': {
      const artists = number(data.artists), playlists = number(data.playlists);
      put(block, { key, name, ms, state: 'ok', text: join(trackCount(number(data.tracks) ?? 0, words.locale), artists ? t('debugPanel.artists', { count: artists }) : '', playlists ? t('debugPanel.playlists', { count: playlists }) : '', text(data.first)) });
      return;
    }
    case 'search.service.failed': case 'load.failed': case 'lyrics.provider.failed':
      put(block, { key, name, ms, state: 'error', text: failure(data, words) }); return;
    case 'search.done':
      finish(block.lines.length > 0 && block.lines.every(line => line.state === 'error') ? 'error' : 'ok', ''); return;
    case 'search.cancelled': case 'load.cancelled': case 'lyrics.cancelled':
      finish('info', t('debugPanel.cancelled')); return;
    case 'load.try':
      put(block, { key, name, state: 'pending', text: t('debugPanel.waiting') }); return;
    case 'load.ok':
      put(block, { key, name, ms, state: 'ok', text: join(origin(text(data.from), words), text(data.codec), bitrate(number(data.bitrate), words)) }); return;
    case 'load.ready':
      finish('ok', t('debugPanel.ready')); return;
    case 'load.gave-up':
      finish('error', join(t('debugPanel.gaveUp'), text(data.message))); return;
    case 'lyrics.provider': {
      const result = text(data.result), known = ['word', 'line', 'plain', 'none', 'cached'].includes(result), lines = number(data.lines);
      put(block, { key, name, ms, state: result === 'none' ? 'info' : 'ok', text: join(known ? t(`debugPanel.lyrics.${result}`) : result, lines ? t('debugPanel.lines', { count: lines }) : '', text(data.first)) });
      return;
    }
    case 'lyrics.chosen':
      finish('ok', join(name && t('debugPanel.chosen', { source: name }), ['word', 'line', 'plain'].includes(text(data.result)) ? t(`debugPanel.lyrics.${text(data.result)}`) : '')); return;
    case 'lyrics.none':
      finish('info', t('debugPanel.lyrics.none')); return;
    default: put(block, plainLine(entry, words));
  }
}
function openRun(entry: DiagnosticEntry, words: LogText): LogBlock {
  const { data, scope, event } = entry, { t } = words;
  const subject = event === 'start' ? text(data.query) || text(data.title) || text(data.track) : '', reason = text(data.reason);
  const reasonText = scope === 'lyrics' && ['open', 'retry', 'preload'].includes(reason) ? t(`debugPanel.reason.${reason}`) : reason;
  const source = text(data.source), narrowed = scope === 'search' && source && source !== 'all' ? words.service(source) : '';
  return { id: entry.id, category: scopes[scope]!, title: [t(`debugPanel.title.${scope}`), subject && t('debugPanel.quoted', { text: subject }), event === 'start' && (reasonText || narrowed) ? `(${reasonText || narrowed})` : ''].filter(Boolean).join(' '), status: '', state: 'pending', lines: [] };
}

/** Oldest entries first in, newest blocks first out. */
export function buildBlocks(entries: readonly DiagnosticEntry[], words: LogText): LogBlock[] {
  const blocks: LogBlock[] = [], runs = new Map<string, LogBlock>(), open = new Map<string, { block: LogBlock; at: number }>();
  for (const entry of entries) {
    const run = text(entry.data.run);
    if (run && grouped.has(entry.scope)) {
      const key = `${entry.scope}:${run}`;
      let block = entry.event === 'start' ? undefined : runs.get(key);
      if (!block) { block = openRun(entry, words); runs.set(key, block); blocks.push(block); }
      if (entry.event !== 'start') applyRun(block, entry, words);
      continue;
    }
    const category = scopes[entry.scope] ?? 'other', at = Date.parse(entry.at), last = open.get(entry.scope);
    const line = plainLine(entry, words);
    if (last && at - last.at < MERGE_MS) { last.at = at; last.block.lines.push(line); }
    else {
      const block: LogBlock = { id: entry.id, category, title: category === 'net' ? words.t('debugShow.net') : entry.scope, status: new Date(at).toLocaleTimeString(words.locale), state: 'info', lines: [line] };
      open.set(entry.scope, { block, at }); blocks.push(block);
    }
  }
  return blocks.reverse();
}

/** Failures of hidden categories stay visible while "errors" is on, without the lines around them. */
export function visibleBlocks(blocks: readonly LogBlock[], shown: ReadonlySet<LogCategory>, limit = 8): LogBlock[] {
  const result: LogBlock[] = [];
  for (const block of blocks) {
    if (result.length >= limit) break;
    const lines = shown.has(block.category) ? block.lines : block.lines.filter(line => line.state === 'error');
    if (!shown.has(block.category) && !(shown.has('errors') && (lines.length || block.state === 'error'))) continue;
    const isRun = grouped.has(block.category) && block.state !== 'info';
    result.push({ ...block, lines: isRun ? lines : lines.slice(-MERGE_LINES) });
  }
  return result;
}

export function blockMeta(block: LogBlock, words: LogText): string {
  return join(block.status, formatMs(block.ms, words)) || (block.state === 'pending' ? '…' : '');
}
export function blocksToText(blocks: readonly LogBlock[], words: LogText): string {
  return blocks.map(block => [join(block.title, blockMeta(block, words)), ...block.lines.map(line => `  ${[line.name, line.text, formatMs(line.ms, words)].filter(Boolean).join('  ')}`)].join('\n')).join('\n\n');
}
