import { getJson, type HttpClient } from '../http';
import type { Lyrics } from '../types';

export const translationMethods = ['source', 'google', 'mymemory', 'lingva'] as const;
export type TranslationMethod = typeof translationMethods[number];
export function methodsInOrder(value: unknown): TranslationMethod[] {
  return [...new Set([...String(value ?? '').split(','), ...translationMethods])].filter((id): id is TranslationMethod => translationMethods.some(method => method === id));
}

type CacheEntry = { at: number; lines?: string[]; original?: string; offset?: number };
export function createLyricsTools(http: HttpClient, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const key = 'ss_lyrics_tools_v1';
  let entries: Record<string, CacheEntry> = {};
  try { entries = JSON.parse(storage?.getItem(key) ?? '{}') ?? {}; } catch { /* Empty cache. */ }
  const id = (lyrics: Lyrics, language?: string) => JSON.stringify([lyrics.trackId, lyrics.providerId ?? lyrics.creditKey, language]);
  function read(k: string) {
    const entry = entries[k];
    if (entry && Date.now() - entry.at < 30 * 86400000) return entry;
  }
  function save(k: string, value: CacheEntry) {
    delete entries[k]; entries[k] = value;
    for (const old of Object.keys(entries).slice(0, -160)) delete entries[old];
    try { storage?.setItem(key, JSON.stringify(entries)); } catch { /* Keep in memory. */ }
  }
  return {
    clear() { entries = {}; storage?.removeItem(key); },
    offset(lyrics: Lyrics) { return read(id(lyrics))?.offset ?? 0; },
    setOffset(lyrics: Lyrics, offset: number) { save(id(lyrics), { offset, at: Date.now() }); },
    async translate(lyrics: Lyrics, target: string, order: unknown, signal: AbortSignal) {
      signal.throwIfAborted();
      const methods = methodsInOrder(order);
      const k = id(lyrics, [target, ...methods].join(',')), original = lyrics.lines.map(line => line.text), signature = JSON.stringify(original);
      const cached = read(k);
      if (cached?.original === signature && cached.lines) return cached.lines;
      const lines = original.filter(text => text.trim());
      for (const method of methods) {
        signal.throwIfAborted();
        const request = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
        try {
          let translated: string[];
          if (method === 'source') {
            if (!lyrics.musixmatchId) continue;
            const base = 'https://apic-desktop.musixmatch.com/ws/1.1/';
            const token = await getJson<{message:{body:{user_token:string}}}>(http, base + 'token.get?app_id=web-desktop-app-v1.0', request);
            const params = new URLSearchParams({ translation_fields_set: 'minimal', format: 'json', app_id: 'web-desktop-app-v1.0', usertoken: token.message.body.user_token, track_id: lyrics.musixmatchId, selected_language: target });
            const data = await getJson<{message:{body:{translations_list:{translation:{matched_line:string;description:string}}[]}}}>(http, base + 'crowd.track.translations.get?' + params, request);
            const table = new Map(data.message.body.translations_list.map(({translation}) => [translation.matched_line.trim(), translation.description]));
            translated = lines.map(text => table.get(text.trim()) ?? '');
          } else {
            const separator = method === 'mymemory' ? ' ||| ' : '\n';
            if (lines.some(text => text.includes(separator.trim() || '\n'))) continue;
            const chunks = batchLines(lines, method === 'mymemory' ? 500 : 4500, separator.length);
            translated = [];
            for (const chunk of chunks) {
              const q = chunk.join(separator);
              let result: string;
              if (method === 'google') {
                const params = new URLSearchParams({ client: 'gtx', sl: 'auto', tl: target, dt: 't', q });
                const data = await getJson<[[string][]]>(http, 'https://translate.googleapis.com/translate_a/single?' + params, request);
                result = data[0].map(segment => segment[0]).join('');
              } else if (method === 'mymemory') {
                const params = new URLSearchParams({ q, langpair: lyrics.language + '|' + target });
                const data = await getJson<{responseStatus:number;quotaFinished?:boolean;responseData:{translatedText:string}}>(http, 'https://api.mymemory.translated.net/get?' + params, request);
                if (Number(data.responseStatus) !== 200 || data.quotaFinished) throw Error();
                result = data.responseData.translatedText;
              } else {
                const data = await getJson<{translation:string}>(http, 'https://lingva.ml/api/v1/auto/' + encodeURIComponent(target) + '/' + encodeURIComponent(q), request);
                result = data.translation;
              }
              const part = result.trim().split(method === 'mymemory' ? /\s*\|\|\|\s*/ : /\r?\n/).map(line => line.trim());
              if (part.length !== chunk.length) throw Error();
              translated.push(...part);
            }
          }
          if (translated.length !== lines.length || translated.some(line => !line.trim())) continue;
          let index = 0;
          const aligned = original.map(text => text.trim() ? translated[index++]! : '');
          signal.throwIfAborted();
          save(k, { at: Date.now(), lines: aligned, original: signature });
          return aligned;
        } catch { signal.throwIfAborted(); }
      }
      throw Error('Translation unavailable');
    },
  };
}

export function batchLines(lines: string[], limit: number, separatorBytes = 1) {
  const batches: string[][] = [[]];
  let size = 0;
  for (const line of lines) {
    const bytes = new TextEncoder().encode(line).length;
    if (bytes > limit) throw Error('Line too long');
    if (size && size + separatorBytes + bytes > limit) { batches.push([]); size = 0; }
    batches[batches.length - 1]!.push(line);
    size += bytes + (size ? separatorBytes : 0);
  }
  return batches;
}
