import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { FFMPEG } from './ffmpeg.mjs';

const run = promisify(execFile);
async function materialize(uri, headers, target) {
  const url = new URL(uri);
  if (url.protocol === 'file:') return fileURLToPath(url);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Unsupported source');
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw Error('Download failed');
  await pipeline(response.body, createWriteStream(target));
  return target;
}
/** File systems count bytes: a long Cyrillic name takes two for each letter. */
export function exportName({ artist, title }) {
  let name = '', bytes = 0;
  for (const character of `${artist} - ${title}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')) { bytes += Buffer.byteLength(character); if (bytes > 200) break; name += character; }
  return name.trim();
}
export async function exportTrack(options, choose, coverImage, cachedBytes) {
  const work = await mkdtemp(join(tmpdir(), 'soundsense-audio-'));
  let outputDir;
  try {
    let input = join(work, 'audio');
    if (/^ss-media:|\.m3u8(?:\?|$)/i.test(options.uri)) {
      const bytes = await cachedBytes(options);
      if (!bytes) throw Error('Audio unavailable');
      await pipeline(bytes, createWriteStream(input));
    } else input = await materialize(options.uri, options.headers, input);
    const { parseFile } = await import('music-metadata');
    const { format, common } = await parseFile(input);
    const original = ({ MP3:'mp3', MPEG:'mp3', FLAC:'flac', Opus:'opus', Vorbis:'ogg', AAC:'m4a', ALAC:'m4a' })[format.codec] ?? (/Layer 3/i.test(format.codec ?? '') ? 'mp3' : undefined);
    const requested = options.format;
    if (!['original','flac','opus','mp3'].includes(requested)) throw Error('Unsupported export format');
    const extension = requested === 'original' ? original ?? 'flac' : requested;
    const filename = exportName(options.tags) + '.' + extension;
    const target = await choose(filename, extension);
    if (!target) return;
    if (resolve(target) === resolve(input)) throw Error('Source and destination are identical');
    outputDir = await mkdtemp(join(dirname(target), '.soundsense-'));
    const output = join(outputDir, 'audio.' + extension);
    const args = ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-i', input];
    let cover;
    if (options.artwork) {
      try { cover = await coverImage(await materialize(options.artwork, undefined, join(work, 'image'))); }
      catch { /* Offline exports can still use the artwork already embedded in the track. */ }
    }
    if (!cover?.length) cover = common.picture?.[0]?.data ?? await coverImage();
    if (cover?.length && ['mp3','m4a','flac'].includes(extension)) {
      const file = join(work, cover[0] === 255 ? 'cover.jpg' : 'cover.png');
      await writeFile(file, cover);
      args.push('-i', file, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
    } else {
      if (cover?.length) {
        const mime = Buffer.from(cover)[0] === 255 ? 'image/jpeg' : 'image/png';
        const number = value => { const buf = Buffer.alloc(4); buf.writeUInt32BE(value); return buf; };
        const picture = Buffer.concat([number(3), number(mime.length), Buffer.from(mime), Buffer.alloc(20), number(cover.length), cover]);
        await writeFile(join(work, 'tags'), ';FFMETADATA1\nMETADATA_BLOCK_PICTURE=' + picture.toString('base64') + '\n');
        args.push('-f', 'ffmetadata', '-i', join(work,'tags'), '-map_metadata', '1');
      }
      args.push('-map', '0:a:0');
    }
    if (requested === 'original' && original) args.push('-c:a','copy');
    else if (extension === 'mp3') args.push('-c:a','libmp3lame','-b:a','320k');
    else if (extension === 'opus') args.push('-c:a','opus','-strict','experimental','-ar','48000','-ac','2');
    else args.push('-c:a','flac');
    for (const key of ['title','artist','album','date','track']) if (options.tags[key]) args.push('-metadata', key + '=' + options.tags[key]);
    await run(FFMPEG, [...args, output], { windowsHide: true });
    await rename(output, target);
  } finally {
    if (outputDir) await rm(outputDir, {recursive:true, force:true});
    await rm(work, {recursive:true, force:true});
  }
}
