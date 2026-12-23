import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/*
 * A tiny static ffmpeg for the desktop build: only audio decoding to raw float PCM, for waveforms,
 * loudness and rhythm (desktop/media/waveform.mjs). No network code (the desktop process fetches streams
 * and pipes them in), no external libraries, statically linked: it runs on any x86_64 Linux and the
 * AppImage needs nothing from the system. Result: .toolchain/ffmpeg/ffmpeg (~3 MB).
 * The source tarball is pinned by SHA-256 (verified once against the FFmpeg release signing key
 * FCF986EA15E6E293A5644F10B4322F04D67658D8). Building needs gcc and make on the build machine only.
 */
const VERSION = '9.0.2', SHA256 = '8c3850283eb25fa026482078a04051e0be17347b09ef81a0849bec15a96e002e';
const root = fileURLToPath(new URL('../../', import.meta.url));
const target = process.argv[2] ?? process.platform;
const androidTargets = {
  'arm64-v8a': ['aarch64', 'aarch64-linux-android'],
  'armeabi-v7a': ['arm', 'armv7a-linux-androideabi'],
  'x86_64': ['x86_64', 'x86_64-linux-android'],
  'x86': ['x86', 'i686-linux-android'],
};
const android = androidTargets[target], windows = target === 'win32';
if (!android && !windows && target !== 'linux') throw Error('Unsupported toolchain');
const executable = windows ? 'ffmpeg.exe' : 'ffmpeg';
const base = resolve(root, '.toolchain/ffmpeg-src'), build = resolve(base, target);
const out = android ? resolve(root, '.toolchain/ffmpeg-android', target) : resolve(root, windows ? '.toolchain/ffmpeg-win32-x64' : '.toolchain/ffmpeg');
const binary = resolve(out, android ? 'libaudioexport.so' : executable);
const ndk = process.env.ANDROID_NDK_HOME ?? resolve(process.env.ANDROID_HOME ?? resolve(root, '.toolchain/android-sdk'), 'ndk/27.2.12479018');
const bin = resolve(ndk, 'toolchains/llvm/prebuilt', process.platform === 'darwin' ? 'darwin-x86_64' : 'linux-x86_64', 'bin');
const cc = android && resolve(bin, android[1] + '24-clang');
if (android) Object.assign(process.env, { CC: cc, AR: resolve(bin,'llvm-ar'), RANLIB: resolve(bin,'llvm-ranlib'), NM: resolve(bin,'llvm-nm') });
const buildVersion = VERSION + '-export1';
const stamp = resolve(out, 'version');
try { if ((await readFile(stamp, 'utf8')).trim() === buildVersion && existsSync(binary)) { console.log(`ffmpeg ${VERSION} is ready.`); process.exit(0); } } catch { /* Build it. */ }
await mkdir(base, { recursive: true });
const tarball = resolve(base, `ffmpeg-${VERSION}.tar.xz`);
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
if (!existsSync(tarball) || await sha(tarball) !== SHA256) {
  console.log(`Downloading ffmpeg ${VERSION} source…`);
  const response = await fetch(`https://ffmpeg.org/releases/ffmpeg-${VERSION}.tar.xz`);
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  await writeFile(tarball, Buffer.from(await response.arrayBuffer()));
}
if (await sha(tarball) !== SHA256) throw new Error('ffmpeg source: SHA-256 mismatch');
const source = resolve(build, `ffmpeg-${VERSION}`);
function run(command, args, cwd = base) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} ${args[0] ?? ''} failed`);
}
await rm(source, { recursive: true, force: true });
await mkdir(build, { recursive: true });
run('tar', ['-xJf', tarball], build);
const lameTar = resolve(base, 'lame-3.100.tar.gz');
if (!existsSync(lameTar)) {
  const response = await fetch('https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz');
  if (!response.ok) throw Error('Cannot fetch MP3 encoder');
  await writeFile(lameTar, Buffer.from(await response.arrayBuffer()));
}
if (await sha(lameTar) !== 'ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e') throw Error('MP3 encoder checksum mismatch');
const lame = resolve(build, 'lame-3.100'), prefix = resolve(build, 'static');
run('tar', ['-xzf', lameTar], build);
run('bash', ['./configure', '--prefix=' + prefix, '--disable-shared', '--enable-static', '--disable-frontend', '--disable-decoder', '--disable-nasm', ...(android ? ['--host=' + android[1].replace('armv7a','arm'), '--with-pic'] : []), ...(windows ? ['--host=x86_64-w64-mingw32'] : [])], lame);
run('make', ['-j4', 'install'], lame);
const decoders = ['aac', 'aac_latm', 'mp3', 'mp3float', 'mp2', 'mp2float', 'flac', 'alac', 'opus', 'vorbis', 'wavpack', 'ape', 'wmav1', 'wmav2', 'wmapro', 'ac3', 'eac3',
  'pcm_s16le', 'pcm_s16be', 'pcm_s24le', 'pcm_s24be', 'pcm_s32le', 'pcm_s32be', 'pcm_f32le', 'pcm_f32be', 'pcm_f64le', 'pcm_u8', 'pcm_alaw', 'pcm_mulaw'];
const demuxers = ['mov', 'mp3', 'flac', 'ogg', 'matroska', 'wav', 'aiff', 'aac', 'mpegts', 'asf', 'wv', 'ape', 'ac3', 'eac3'];
const parsers = ['aac', 'aac_latm', 'mpegaudio', 'flac', 'opus', 'vorbis', 'ac3'];
run('bash', ['./configure',
  ...(android ? ['--target-os=android', '--arch=' + android[0], '--cc=' + cc, '--ar=' + process.env.AR, '--ranlib=' + process.env.RANLIB, '--nm=' + process.env.NM, '--strip=' + resolve(bin,'llvm-strip'), '--enable-cross-compile','--enable-pic','--disable-symver'] : []),
  ...(target === 'x86' ? ['--disable-inline-asm'] : []),
  ...(windows ? ['--target-os=mingw32', '--arch=x86_64', '--enable-cross-compile', '--cross-prefix=x86_64-w64-mingw32-'] : []),
  '--disable-everything', '--disable-autodetect', '--disable-doc', '--disable-debug', '--disable-network',
  '--disable-ffplay', '--disable-ffprobe', '--disable-avdevice', '--disable-swscale', '--disable-x86asm',
  '--enable-static', '--disable-shared', '--enable-small', '--pkg-config-flags=--static', '--extra-ldflags=' + (android ? '-pie -Wl,-z,max-page-size=16384' : '-static') + ' -L' + resolve(prefix, 'lib'), '--extra-cflags=-O2 -I' + resolve(prefix, 'include'), '--enable-libmp3lame',
  ...decoders.map(name => `--enable-decoder=${name}`), ...demuxers.map(name => `--enable-demuxer=${name}`), ...parsers.map(name => `--enable-parser=${name}`),
  '--enable-protocol=file', '--enable-protocol=pipe', '--enable-filter=pan', '--enable-filter=aformat', '--enable-filter=aresample', '--enable-filter=anull',
  '--enable-encoder=flac,libmp3lame,opus', '--enable-muxer=mp3,flac,ipod,ogg,opus,wav', '--enable-demuxer=image2,jpeg_pipe,png_pipe,ffmetadata', '--enable-decoder=mjpeg,png', '--enable-bsf=aac_adtstoasc',
  '--enable-encoder=pcm_f32le', '--enable-muxer=pcm_f32le', '--enable-swresample',
], source);
run('make', [`-j${Math.max(1, Math.min(12, cpus().length))}`, executable], source);
await mkdir(out, { recursive: true });
await copyFile(resolve(source, executable), binary);
run(android ? resolve(bin, 'llvm-strip') : windows ? 'x86_64-w64-mingw32-strip' : 'strip', [binary]);
await copyFile(resolve(lame, 'COPYING'), resolve(out, 'COPYING.LAME'));
await copyFile(resolve(source, 'LICENSE.md'), resolve(out, 'LICENSE.md'));
await copyFile(resolve(source, 'COPYING.LGPLv2.1'), resolve(out, 'COPYING.LGPLv2.1'));
await writeFile(stamp, buildVersion + '\n');
await rm(source, { recursive: true, force: true });
console.log(`ffmpeg ${VERSION} built: ${binary}`);
