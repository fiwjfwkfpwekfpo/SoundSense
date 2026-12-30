import { describe, expect, it } from 'vitest';
import { creditTracks } from '../../../../src/core/library/credits';
import { buildProfile, createRecommendations, pickSeeds, rankCandidates, trackKey } from '../../../../src/core/library/recommendations';
import { createLibrary } from '../../../../src/core/library/library';
import type { Track } from '../../../../src/core/types';

const track = (id: string, artist: string, title: string, extra: Partial<Track> = {}): Track => ({ id, title, artist: { id: `a-${artist}`, name: artist, artwork: { seed: 1, variant: 'orbit' } }, duration: 200, sources: [{ kind: 'ytm', externalId: id }], liked: false, downloaded: false, explicit: false, addedAt: 0, artwork: { seed: 1, variant: 'terrain' }, ...extra });

describe('recommendations', () => {
  it('normalizes keys like Riff (feat, brackets, official)', () => {
    expect(trackKey('Artist feat. Other', 'Song (Official Video) [HD]')).toBe(trackKey('artist', 'song'));
  });
  it('weights likes above history and adds repeat bonus', () => {
    const library = createLibrary();
    library.addTracks([track('1', 'A', 'One', { liked: true }), track('2', 'B', 'Two'), track('3', 'C', 'Three')]);
    library.recordPlay('2'); library.recordPlay('3'); library.recordPlay('2');
    const profile = buildProfile(library);
    const weight = (id: string) => profile.seeds.find(seed => seed.trackId === id)!.weight;
    expect(weight('1')).toBeGreaterThan(weight('3'));
    expect(weight('2')).toBeGreaterThan(weight('3'));
    expect(profile.heard.has(trackKey('A', 'One'))).toBe(true);
  });
  it('learns from finished and skipped listens', () => {
    const library = createLibrary();
    library.addTracks([track('1', 'Good', 'One', { liked: true }), track('2', 'Bad', 'Two', { liked: true }), track('3', 'Plain', 'Three', { liked: true }), track('4', 'New', 'Four')]);
    const profile = buildProfile(library, new Map([['1', { finished: 5, skipped: 0 }], ['2', { finished: 0, skipped: 6 }], ['4', { finished: 2, skipped: 0 }]]));
    expect(profile.seeds.map(seed => seed.trackId)).toEqual(['1', '4', '3']);
    expect(profile.artists.get('good')!).toBeGreaterThan(profile.artists.get('plain')!);
    expect(profile.artists.get('bad')!).toBeLessThan(0);
  });
  it('credits uploads to the artist from the title', () => {
    const upload = (id: string, artist: string, title: string) => track(id, artist, title, { sources: [{ kind: 'sc', externalId: id }] });
    const credits = creditTracks([upload('1', 'Rap Factory', 'MORGENSHTERN - Танцуй'), upload('2', 'Uploader', 'Song - Known (cover)'), upload('3', 'Known', 'Other'), upload('4', 'Known', 'Name - Known'), track('5', 'Band', 'Part One - Part Two', { sources: [{ kind: 'ya', externalId: '5' }] })]);
    expect(credits.get('1')).toEqual({ artists: ['MORGENSHTERN'], title: 'Танцуй' });
    expect(credits.get('2')).toEqual({ artists: ['Known'], title: 'Song' });
    expect(credits.get('4')).toEqual({ artists: ['Known'], title: 'Name' });
    expect(credits.get('5')).toEqual({ artists: ['Band'], title: 'Part One - Part Two' });
  });
  it('does not offer a liked song again under its real artist or as a slowed upload', () => {
    const library = createLibrary(); library.addTracks([track('1', 'Rap Factory', 'MORGENSHTERN - Танцуй', { liked: true, sources: [{ kind: 'sc', externalId: '1' }] })]);
    const offer = (title: string) => ({ artist: 'MORGENSHTERN', title, match: 1, source: 'deezer' as const, seedWeight: 1 });
    expect(rankCandidates([offer('Танцуй'), offer('Танцуй (slowed)'), offer('Cadillac')], buildProfile(library), new Set(), 10, () => 0).map(item => item.title)).toEqual(['Cadillac']);
  });
  it('ranks artists that get skipped below the ones that get finished', () => {
    const offer = (artist: string) => ({ artist, title: 'x', match: 1, source: 'deezer' as const, seedWeight: 1 });
    const profile = { artists: new Map([['bad', -.5], ['good', .5]]), topArtists: new Set<string>(), cyrillic: false, heard: new Set<string>() };
    expect(rankCandidates([offer('Bad'), offer('Unknown'), offer('Good')], profile, new Set(), 10, () => 0).map(item => item.artist)).toEqual(['Good', 'Unknown', 'Bad']);
  });
  it('picks distinct weighted seeds', () => {
    const seeds = pickSeeds([{ trackId: 'a', artist: 'A', title: 'x', weight: 10 }, { trackId: 'b', artist: 'B', title: 'y', weight: 1 }], 2, () => .5);
    expect(new Set(seeds.map(seed => seed.trackId)).size).toBe(2);
  });
  it('ranks: skips heard, caps two per artist and favours new artists', () => {
    const profile = { artists: new Map<string, number>(), topArtists: new Set(['top']), cyrillic: false, heard: new Set([trackKey('new', 'heard')]) };
    const candidates = [
      ...['a', 'b', 'c'].map(title => ({ artist: 'New', title, match: 1, source: 'deezer' as const, seedWeight: 1 })),
      { artist: 'New', title: 'heard', match: 1, source: 'deezer' as const, seedWeight: 1 },
      { artist: 'Top', title: 'hit', match: 1, source: 'deezer' as const, seedWeight: 1 },
      { artist: 'Other', title: 'z', match: 1, source: 'deezer' as const, seedWeight: 1 },
    ];
    const ranked = rankCandidates(candidates, profile, new Set(), 10, () => 0);
    expect(ranked.filter(item => item.artist === 'New')).toHaveLength(2);
    expect(ranked.some(item => item.title === 'heard')).toBe(false);
    expect(ranked.at(-1)!.artist).toBe('Top');
  });
  it('builds a playable list on the device from SoundCloud, YouTube Music and Deezer', async () => {
    const library = createLibrary(); library.addTracks([track('sc-7', 'Uploader', 'Seed - Song', { liked: true, sources: [{ kind: 'sc', externalId: '7' }] })]);
    const responses: Record<string, unknown> = {
      'search/artist': { data: [{ id: 1 }] }, 'artist/1/related': { data: [{ id: 2, name: 'Rel' }] },
      'artist/2/top': { data: [{ title: 'Deep', duration: 200, artist: { name: 'Rel' } }] }, 'artist/1/radio': { data: [] },
    };
    const http = { text: async (url: string) => { const path = new URL(url).pathname.slice(1); const key = Object.keys(responses).find(prefix => path.startsWith(prefix)); expect(new URL(url).hostname).toBe('api.deezer.com'); return JSON.stringify(key ? responses[key] : {}); } };
    const searchMusic = async (query: string) => query === 'Seed Song' ? [track('ytm-seed', 'Seed', 'Song')] : query.includes('Deep') ? [track('yt-deep', 'Rel', 'Deep')] : [];
    const related = async (id: string) => id === '7' ? [track('sc-8', 'Poster', 'Fresh - Tune'), track('sc-9', 'Poster', 'Seed - Song'), track('sc-10', 'Shop', 'Cut', { playbackHint: 'preview' })] : [];
    const radio = async (id: string) => id === 'ytm-seed' ? [track('ytm-next', 'Mixer', 'Wave')] : [];
    const api = createRecommendations({ http, library, searchMusic, related, radio });
    await api.refresh({ force: true });
    expect(api.getSnapshot().phase).toBe('ready');
    expect([...library.getSnapshot().recommendations].sort()).toEqual(['sc-8', 'yt-deep', 'ytm-next']);
  });
  it('asks Deezer about an artist again after a failed request', async () => {
    const library = createLibrary(); library.addTracks([track('ytm-1', 'Seed', 'Song', { liked: true })]);
    let down = true; const asked: string[] = [];
    const http = { text: async (url: string) => {
      if (down) throw new Error('offline'); const path = new URL(url).pathname; asked.push(path);
      return JSON.stringify({ data: path === '/search/artist' ? [{ id: 1 }] : path === '/artist/1/radio' ? [{ title: 'Deep', duration: 200, artist: { name: 'Rel' } }] : [] });
    } };
    const api = createRecommendations({ http, library, searchMusic: async query => query.includes('Deep') ? [track('yt-deep', 'Rel', 'Deep')] : [] });
    await api.refresh({ force: true }); expect(api.getSnapshot().phase).toBe('error');
    down = false; await api.refresh({ force: true });
    expect(asked).toContain('/search/artist'); expect(library.getSnapshot().recommendations).toEqual(['yt-deep']);
  });
});
