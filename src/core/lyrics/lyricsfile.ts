import type { LyricsLine, LyricsWord } from '../types';

function yamlScalar(value: string): string {
  if (value.startsWith("'")) return value.slice(1, value.endsWith("'") ? -1 : undefined).replace(/''/g, "'");
  if (value.startsWith('"')) try { return JSON.parse(value) as string; } catch { return value.slice(1, -1); }
  return value;
}

/**
 * LRCLIB's Lyricsfile (YAML): only its "lines" list is read, one scalar per key. Lines without
 * word stamps keep their own time.
 */
export function parseLyricsfile(text: string): LyricsLine[] {
  const lines: { time?: number; end?: number; text: string; words?: LyricsWord[] }[] = [];
  let inLines = false, base = -1, line: (typeof lines)[number] | undefined, word: LyricsWord | undefined, open: { indent: number; add(more: string): void } | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const found = /^( *)(- )?([a-z_]+):(?: (.*))?$/.exec(raw), indent = /^ */.exec(raw)![0].length;
    // A long scalar continues on deeper lines.
    if (open && raw.trim() && indent > open.indent && !(found && /^(?:text|start_ms|end_ms|words)$/.test(found[3]!))) { open.add(raw.trim()); continue; }
    open = undefined;
    if (!found) continue;
    const [, pad, dash, name, value = ''] = found;
    if (!pad && !dash) { inLines = name === 'lines'; continue; }
    if (!inLines) continue;
    if (base < 0) base = pad!.length;
    const nested = pad!.length > base + (dash ? 0 : 2);
    if (dash && !nested) { line = { text: '' }; lines.push(line); word = undefined; }
    if (dash && nested && line) { word = { time: NaN, text: '' }; (line.words ??= []).push(word); }
    const target = nested ? word : line; if (!target) continue;
    if (name === 'text') { let whole = value; target.text = yamlScalar(whole); open = { indent: pad!.length + (dash ? 1 : 0), add(more) { whole += ` ${more}`; target.text = yamlScalar(whole); } }; }
    else if (name === 'start_ms') target.time = Number(value) / 1000;
    else if (name === 'end_ms') target.end = Number(value) / 1000;
  }
  return lines.flatMap(item => {
    const words = (item.words ?? []).filter(w => Number.isFinite(w.time) && w.text.trim()), time = item.time ?? words[0]?.time;
    if (time === undefined || !Number.isFinite(time)) return [];
    if (words.length) { const last = words[words.length - 1]!; last.text = last.text.trimEnd(); if (last.end === undefined && item.end !== undefined && item.end > last.time) last.end = item.end; }
    return [{ time, text: item.text.trim(), ...(words.length ? { words } : {}) }];
  });
}
