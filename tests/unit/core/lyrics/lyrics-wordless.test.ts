import { describe, expect, it } from 'vitest';
import { registerLyrics } from '../../../../src/core/lyrics/lyrics';
import { createExtensions } from '../../../../src/core/runtime';
import type { Track } from '../../../../src/core/types';

const track = (title: string, artist: string): Track => ({ id: 't', title, artist: { id: 'a', name: artist, artwork: { seed: 1, variant: 'orbit' } }, duration: 68, sources: [{ kind: 'sc', externalId: '1' }], liked: false, downloaded: false, explicit: false, addedAt: 0, artwork: { seed: 1, variant: 'terrain' } });

function genius(item: Track, hits: { title: string; artist_names: string }[]) {
  const extensions = createExtensions(), searches: string[] = [];
  registerLyrics(extensions, { getTrack: () => item }, { async text(url: string) {
    if (!url.includes('/api/search/song')) return '<div data-lyrics-container="true">First line<br/>Second line</div>';
    searches.push(new URL(url).searchParams.get('q')!);
    return JSON.stringify({ response: { sections: [{ hits: hits.map((result, index) => ({ result: { ...result, url: `https://genius.com/song-${index}` } })) }] } });
  } });
  return { searches, provider: extensions.lyrics.list().find(provider => provider.id === 'genius')! };
}

describe('titles without letters', () => {
  it('are found by their signs only when asked again', async () => {
    const { searches, provider } = genius(track('🙏 . . .', 'ivycraft'), [{ title: '🙏 . . . (gg)', artist_names: 'ivycraft' }]);
    expect(await provider.find('t')).toBeNull();
    searches.length = 0;
    expect((await provider.find('t', undefined, { deeper: true }))?.lines.map(line => line.text)).toEqual(['First line', 'Second line']);
    expect(searches).toEqual(['ivycraft 🙏 . . .']);
  });

  it('do not take other signs or another artist', async () => {
    const { provider } = genius(track('🙏 . . .', 'ivycraft'), [{ title: '🔥 . . .', artist_names: 'ivycraft' }, { title: '🙏 . . .', artist_names: 'ivycrafter' }, { title: 'on god 🙏', artist_names: 'ivycraft' }]);
    expect(await provider.find('t')).toBeNull();
    expect(await provider.find('t', undefined, { deeper: true })).toBeNull();
  });
});
