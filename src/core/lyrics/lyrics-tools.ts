import { getJson, type HttpClient } from '../system/http';
import type { Lyrics } from '../types';
import { corrected, fitOf } from './fit';
import type { Correction, Fit } from './fit';
import { isResped } from './lyrics';

export const translationMethods = ['source', 'yandex', 'google', 'mymemory', 'lingva'] as const;
export type TranslationMethod = typeof translationMethods[number];
// A method missing from a saved order (added in a later version) takes its default place, not the end.
export function methodsInOrder(value: unknown): TranslationMethod[] {
  const order = [...new Set(String(value ?? '').split(','))].filter((id): id is TranslationMethod => translationMethods.some(method => method === id));
  translationMethods.forEach((method, index) => {
    if (order.includes(method)) return;
    const before = translationMethods.slice(0, index).reverse().find(other => order.includes(other));
    order.splice(before ? order.indexOf(before) + 1 : order.length, 0, method);
  });
  return order;
}

type CacheEntry = { at: number; lines?: string[]; original?: string; offset?: number; corrections?: Correction[] };
export function createLyricsTools(http: HttpClient, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, diagnostics?: { record(scope: string, event: string, data?: Record<string, unknown>, level?: 'info' | 'warn' | 'error'): void }, titleOf: (trackId: string) => string | undefined = () => undefined) {
  const key = 'ss_lyrics_tools_v1', translationsKey = 'ss_lyrics_translations_v1';
  let entries: Record<string, CacheEntry> = {}, translations: Record<string, CacheEntry> = {};
  try { entries = JSON.parse(storage?.getItem(key) ?? '{}') ?? {}; } catch { /* Empty cache. */ }
  try { translations = JSON.parse(storage?.getItem(translationsKey) ?? '{}') ?? {}; } catch { /* Empty cache. */ }
  const id = (lyrics: Lyrics, language?: string) => JSON.stringify([lyrics.trackId, lyrics.providerId ?? lyrics.creditKey, language]);
  const offsetId = (lyrics: Lyrics) => JSON.stringify([lyrics.trackId]);
  function read(k: string) {
    const entry = entries[k];
    if (entry && Date.now() - entry.at < 30 * 86400000) return entry;
  }
  const resped = (lyrics: Lyrics) => isResped(titleOf(lyrics.trackId) ?? '');
  function corrections(lyrics: Lyrics): readonly Correction[] {
    const entry = read(offsetId(lyrics)) ?? read(id(lyrics));
    // A single number for the whole track, from earlier versions, is of no use at another speed.
    return entry?.corrections ?? (entry?.offset && !resped(lyrics) ? [[0, entry.offset]] : []);
  }
  function save(k: string, value: CacheEntry) {
    delete entries[k]; entries[k] = value;
    for (const old of Object.keys(entries).slice(0, -160)) delete entries[old];
    try { storage?.setItem(key, JSON.stringify(entries)); } catch { /* Keep in memory. */ }
  }
  // Translations do not expire: a finished translation of the same text never changes.
  function saveTranslation(k: string, value: CacheEntry) {
    delete translations[k]; translations[k] = value;
    let keys = Object.keys(translations);
    for (;;) {
      try { storage?.setItem(translationsKey, JSON.stringify(translations)); return; }
      catch { if (keys.length <= 1) return; for (const old of keys.slice(0, Math.ceil(keys.length / 4))) delete translations[old]; keys = Object.keys(translations); }
    }
  }
  return {
    clear() { entries = {}; translations = {}; storage?.removeItem(key); storage?.removeItem(translationsKey); },
    // Corrections belong to the track: a better lyrics source arriving later keeps them.
    fit(lyrics: Lyrics): Fit { return fitOf(corrections(lyrics), resped(lyrics)); },
    forget(trackId: string) {
      let changed = false;
      for (const k of Object.keys(entries)) { try { if ((JSON.parse(k) as unknown[])[0] === trackId) { delete entries[k]; changed = true; } } catch { /* Not a track entry. */ } }
      if (changed) try { storage?.setItem(key, JSON.stringify(entries)); } catch { /* Keep in memory. */ }
    },
    /** At `time` of the text the lines have to move by `shift` seconds. */
    correct(lyrics: Lyrics, time: number, shift: number) { const next = corrected(corrections(lyrics), [time, shift]); delete entries[id(lyrics)]; save(offsetId(lyrics), { corrections: next, at: Date.now() }); },
    resetFit(lyrics: Lyrics) { delete entries[id(lyrics)]; delete entries[offsetId(lyrics)]; try { storage?.setItem(key, JSON.stringify(entries)); } catch { /* Keep in memory. */ } },
    async translate(lyrics: Lyrics, target: string, order: unknown, signal: AbortSignal) {
      signal.throwIfAborted();
      const methods = methodsInOrder(order);
      const k = id(lyrics, [target, ...methods].join(',')), original = lyrics.lines.map(line => line.text), signature = JSON.stringify(original);
      const cached = translations[k];
      if (cached?.original === signature && cached.lines) { saveTranslation(k, cached); return cached.lines; }
      diagnostics?.record('translation', 'start', { trackId: lyrics.trackId, target, methods: methods.join(',') });
      const lines = original.filter(text => text.trim());
      const note = (method: string, outcome: string, started: number) => diagnostics?.record('translation', 'method', { trackId: lyrics.trackId, method, outcome, lines: lines.length, ms: Math.round(performance.now() - started) }, outcome === 'ok' || outcome === 'skipped' ? 'info' : 'warn');
      for (const method of methods) {
        signal.throwIfAborted();
        const request = AbortSignal.any([signal, AbortSignal.timeout(8000)]), started = performance.now();
        try {
          let translated: string[];
          if (method === 'source') {
            if (!lyrics.musixmatchId) { note(method, 'skipped', started); continue; }
            const base = 'https://apic-desktop.musixmatch.com/ws/1.1/';
            const token = await getJson<{message:{body:{user_token:string}}}>(http, base + 'token.get?app_id=web-desktop-app-v1.0', request);
            const params = new URLSearchParams({ translation_fields_set: 'minimal', format: 'json', app_id: 'web-desktop-app-v1.0', usertoken: token.message.body.user_token, track_id: lyrics.musixmatchId, selected_language: target });
            const data = await getJson<{message:{body:{translations_list:{translation:{matched_line:string;description:string}}[]}}}>(http, base + 'crowd.track.translations.get?' + params, request);
            const table = new Map(data.message.body.translations_list.map(({translation}) => [translation.matched_line.trim(), translation.description]));
            translated = lines.map(text => table.get(text.trim()) ?? '');
          } else if (method === 'yandex') {
            translated = [];
            for (const chunk of batchLines(lines, 4000, 6)) {
              const body = new URLSearchParams(chunk.map(text => ['text', text])).toString();
              const data = await getJson<{code:number;text?:string[]}>({ text: (url, sig) => http.text(url, sig, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }) }, 'https://browser.translate.yandex.net/api/v1/tr.json/translate?' + new URLSearchParams({ srv: 'browser_video_translation', lang: target }), request);
              if (data.code !== 200 || data.text?.length !== chunk.length) throw Error();
              translated.push(...data.text.map(line => line.trim()));
            }
          } else {
            const separator = method === 'mymemory' ? ' ||| ' : '\n';
            if (lines.some(text => text.includes(separator.trim() || '\n'))) { note(method, 'skipped', started); continue; }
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
                const params = new URLSearchParams({ q, langpair: (/^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(lyrics.language) && lyrics.language !== 'und' ? lyrics.language : 'Autodetect') + '|' + target });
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
          if (translated.length !== lines.length || translated.some(line => !line.trim())) { note(method, 'incomplete', started); continue; }
          let index = 0;
          const aligned = original.map(text => text.trim() ? translated[index++]! : '');
          signal.throwIfAborted();
          saveTranslation(k, { at: Date.now(), lines: aligned, original: signature });
          note(method, 'ok', started);
          return aligned;
        } catch (error) { signal.throwIfAborted(); note(method, request.aborted ? 'timeout' : 'failed: ' + String((error as Error)?.message ?? error).slice(0, 80), started); }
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
