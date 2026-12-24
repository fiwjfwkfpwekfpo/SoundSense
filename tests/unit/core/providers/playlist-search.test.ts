import { expect, it, vi } from 'vitest';
import { createExtensions } from '../../../../src/core/runtime';
import { createLibrary } from '../../../../src/core/library/library';
import { registerProviders } from '../../../../src/core/providers/providers';
import { createDeezer, parseAppleSearch } from '../../../../src/core/providers/catalogues';
import { createSoundCloud } from '../../../../src/core/providers/services/soundcloud';
import { createYandex } from '../../../../src/core/providers/services/yandex';
import { youtubePlaylist } from '../../../../src/core/providers/services/youtube';
import type { HttpClient } from '../../../../src/core/system/http';

const answer = (data: unknown) => ({ text: vi.fn(async (_url: string) => JSON.stringify(data)) }) satisfies HttpClient;

it('finds SoundCloud playlists and falls back to the cover of a track', async () => {
  const http = answer({ collection: [
    { id: 1, kind: 'playlist', title: 'Phonk', permalink_url: 'https://soundcloud.com/user/sets/phonk', track_count: 77, user: { username: 'User' }, artwork_url: null, tracks: [{ id: 5 }, { id: 6, artwork_url: 'https://i1.sndcdn.com/artworks-a-large.jpg' }] },
    { id: 2, kind: 'playlist', title: 'Without an address' },
  ] });
  const found = await createSoundCloud(http).searchPlaylists('phonk');
  expect(new URL(http.text.mock.calls[0]![0]).pathname).toBe('/search/playlists_without_albums');
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ title: 'Phonk', author: 'User', count: 77, artwork: { url: 'https://i1.sndcdn.com/artworks-a-t500x500.jpg' }, link: { source: 'sc', kind: 'playlist', id: 'user/phonk' } });
});
it('finds Yandex playlists by owner and number', async () => {
  const http = answer({ result: { playlists: { results: [{ uid: 55, kind: 1002, title: 'Рок', trackCount: 40, owner: { uid: 55, login: 'user', name: 'Имя' }, cover: { type: 'mosaic', itemsUri: ['avatars.yandex.net/get-music-content/1/a/%%'] } }] } } });
  const found = await createYandex(http, async () => undefined).searchPlaylists('рок');
  expect(new URL(http.text.mock.calls[0]![0]).searchParams.get('type')).toBe('playlist');
  expect(found).toMatchObject([{ title: 'Рок', author: 'Имя', count: 40, artwork: { url: 'https://avatars.yandex.net/get-music-content/1/a/400x400' }, link: { source: 'ya', kind: 'playlist', id: '55/1002', user: '55' } }]);
});
it('reads YouTube and YouTube Music playlists and skips courses and podcasts', () => {
  const lockup = (type: string, parts: string[]) => ({ type: 'LockupView', content_id: 'PLabc', content_type: type, metadata: { title: { text: 'old phonk' }, metadata: { metadata_rows: [{ metadata_parts: parts.map(text => ({ text: { text } })) }] } },
    content_image: { primary_thumbnail: { image: [{ url: 'https://i.ytimg.com/vi/a/hq720.jpg', width: 720 }], overlays: [{ badges: [{ text: '1,022 videos' }] }] } } });
  expect(youtubePlaylist(lockup('PLAYLIST', ['Soul', 'Playlist']))).toMatchObject({ title: 'old phonk', author: 'Soul', count: 1022, artwork: { url: 'https://i.ytimg.com/vi/a/hq720.jpg' }, link: { source: 'yt', id: 'PLabc' } });
  expect(youtubePlaylist(lockup('PLAYLIST', ['Playlist']))?.author).toBeUndefined();
  expect(youtubePlaylist(lockup('PODCAST', ['Soul', 'Podcast']))).toBeNull();
  const music = youtubePlaylist({ item_type: 'playlist', id: 'VLPLabc', title: 'Phonk', author: { name: 'Phonk Time' }, thumbnail: { contents: [{ url: 'https://yt3.googleusercontent.com/a', width: 576 }] } }, true);
  expect(music).toMatchObject({ title: 'Phonk', author: 'Phonk Time', link: { source: 'ytm', kind: 'playlist', id: 'PLabc' } }); expect(music?.count).toBeUndefined();
});
it('finds Deezer and Apple Music playlists', async () => {
  const deezer = createDeezer(answer({ data: [{ id: 7, title: 'Mix', link: 'https://www.deezer.com/playlist/7', nb_tracks: 29, picture_big: 'https://cdn-images.dzcdn.net/a.jpg', user: { name: 'User' } }] }));
  expect(await deezer.searchPlaylists!('mix')).toMatchObject([{ title: 'Mix', author: 'User', count: 29, link: { source: 'deezer', id: '7' } }]);
  const item = (id: string, title: string) => ({ titleLinks: [{ title }], subtitleLinks: [{ title: 'Apple Music' }], artwork: { dictionary: { url: 'https://is1-ssl.mzstatic.com/a/{w}x{h}bb.{f}' } }, contentDescriptor: { kind: 'playlist', url: `https://music.apple.com/us/playlist/mix/${id}` } });
  const html = `<script type="application/json" id="serialized-server-data">${JSON.stringify({ data: [{ items: [item('pl.a', 'First'), item('pl.b', 'Second')] }, { items: [item('pl.a', 'First')] }] })}</script>`;
  expect(parseAppleSearch(html)).toMatchObject([{ title: 'First', author: 'Apple Music', artwork: { url: 'https://is1-ssl.mzstatic.com/a/400x400bb.jpg' }, link: { source: 'apple', id: 'pl.a' } }, { title: 'Second' }]);
});
it('asks services for playlists only on the playlists tab and joins them with the own ones', async () => {
  const library = createLibrary(), extensions = createExtensions();
  library.createPlaylist('My mix');
  const deezer = createDeezer(answer({ data: [{ title: 'Mix', link: 'https://www.deezer.com/playlist/7' }] })), search = vi.fn(async () => ({ tracks: [], artists: [], playlists: [] }));
  const dispose = registerProviders(extensions, library, { start() {} }, [{ ...deezer, search }, { ...deezer, id: 'plain', search, searchPlaylists: undefined }], answer({}));
  expect((await extensions.sources.search('mix', { source: 'all', type: 'playlists' })).playlists.map(item => item.title)).toEqual(['My mix', 'Mix']);
  expect(search).not.toHaveBeenCalled();
  await extensions.sources.search('mix', { source: 'deezer', type: 'tracks' }); expect(search).toHaveBeenCalledOnce();
  dispose(); library.dispose();
});
