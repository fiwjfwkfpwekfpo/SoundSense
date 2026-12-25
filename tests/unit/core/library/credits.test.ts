import { describe, expect, it } from 'vitest';
import { createCredits } from '../../../../src/core/library/credits';
import type { Track } from '../../../../src/core/types';

const upload = (id: string, artist: string, title: string, duration = 200): Track => ({ id, title, artist: { id: artist, name: artist, artwork: { seed: 1, variant: 'orbit' } }, duration, sources: [{ kind: 'sc', externalId: id }], liked: true, downloaded: false, explicit: false, addedAt: 0, artwork: { seed: 1, variant: 'terrain' } });

describe('credits from lyrics services', () => {
  it('takes the clean spelling when the service agrees with the upload', () => {
    const credits = createCredits(); credits.learn(upload('1', 'Rap Factory', 'MORGENSHTERN - Танцуй (prod. X)'), 'genius', { artist: 'MORGENSHTERN', title: 'Танцуй' });
    expect(credits.get('1')).toEqual({ artist: 'MORGENSHTERN', title: 'Танцуй' });
  });
  it('believes a different artist only with the same length or a second service', () => {
    const credits = createCredits(), track = upload('1', 'Tolyasik', 'Dragostea Din Tei');
    credits.learn(track, 'genius', { artist: 'Haiducii', title: 'Dragostea Din Tei' }); expect(credits.get('1')).toBeUndefined();
    credits.learn(track, 'genius', { artist: 'Haiducii', title: 'Dragostea Din Tei' }); expect(credits.get('1')).toBeUndefined();
    credits.learn(track, 'lrclib', { artist: 'O-Zone', title: 'Dragostea Din Tei', duration: 214 }); expect(credits.get('1')).toBeUndefined();
    credits.learn(track, 'deezer', { artist: 'O-Zone', title: 'Dragostea Din Tei', duration: 201 }); expect(credits.get('1')?.artist).toBe('O-Zone');
    const other = upload('2', 'Poster', 'Song'); credits.learn(other, 'genius', { artist: 'Real', title: 'Song' }); credits.learn(other, 'lrclib', { artist: 'Real', title: 'Song' });
    expect(credits.get('2')?.artist).toBe('Real');
  });
  it('keeps guests and drops transliterations; an artist named by the upload needs two services', () => {
    const credits = createCredits(); credits.learn(upload('1', 'Джон Гарик', 'АНАПА (feat. Magnum Opus)'), 'genius', { artist: 'Magnum Opus (Ft. Джон Гарик (John Garik))', title: 'АНАПА (ANAPA)' });
    expect(credits.get('1')).toEqual({ artist: 'Magnum Opus, Джон Гарик', title: 'АНАПА (ANAPA)' });
    const track = upload('2', 'SCALLY MILANO', 'Лилипуты (feat. OG BUDA)'); credits.learn(track, 'lrcred', { artist: 'atán', title: 'Лилипуты', duration: 200 });
    expect(credits.get('2')).toBeUndefined();
  });
  it('ignores entries with the artist and the title swapped, and keeps names across restarts', () => {
    const map = new Map<string, string>(), storage = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
    const credits = createCredits(storage); credits.learn(upload('1', 'Poylow', 'Poylow & BAUWZ - Hate You'), 'lrclib', { artist: 'Hate You', title: 'Poylow, BAUWZ', duration: 200 });
    expect(credits.get('1')).toBeUndefined();
    credits.learn(upload('2', 'Band', 'Tune'), 'lrclib', { artist: 'Band', title: 'Tune' }); credits.flush();
    expect(createCredits(storage).get('2')).toEqual({ artist: 'Band', title: 'Tune' });
  });
});
