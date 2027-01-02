import type { HttpClient } from '../system/http';
import type { LyricsLine, Track } from '../types';
import { cleanTitle, LRCLIB_HEADERS, uploadTitle } from './lyrics';
import { inOrder, toLrc } from './own';
export interface PublishedTrack { title: string; artist: string; album: string; duration: number }
/** Finds the answer to a challenge of LRCLIB. */
export type Solve = (prefix: string, target: string, signal?: AbortSignal) => Promise<number>;
/** How the track is offered to LRCLIB: players look texts up by these fields. */
export function publishedTrack(track: Track): PublishedTrack {
  const { title, left, right } = uploadTitle(track), name = cleanTitle(right ?? title);
  return { title: name, artist: left ?? track.artist.name, album: track.album?.title || name, duration: track.duration };
}
export async function publishLyrics(http: HttpClient, solve: Solve, track: PublishedTrack, lines: readonly LyricsLine[], signal?: AbortSignal): Promise<void> {
  const ordered = inOrder(lines), headers = { ...LRCLIB_HEADERS, 'Content-Type': 'application/json' };
  const { prefix, target } = JSON.parse(await http.text('https://lrclib.net/api/request-challenge', signal, { method: 'POST', body: '{}', headers })) as { prefix: string; target: string };
  const nonce = await solve(prefix, target, signal);
  await http.text('https://lrclib.net/api/publish', signal, {
    method: 'POST', headers: { ...headers, 'X-Publish-Token': `${prefix}:${nonce}` },
    body: JSON.stringify({ trackName: track.title, artistName: track.artist, albumName: track.album, duration: track.duration, plainLyrics: ordered.map(line => line.text).join('\n').trim(), syncedLyrics: toLrc(ordered) }),
  });
}
