import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { ProxyOptions } from 'vite';
import app from './app.json';
import manifest from '../package.json';
import { fileURLToPath } from 'node:url';
const proxy: Record<string, ProxyOptions> = {};
for (const [prefix, target] of Object.entries({ '/public/sc-api': 'https://api-v2.soundcloud.com', '/public/sc-assets': 'https://a-v2.sndcdn.com', '/public/sc-wave': 'https://wave.sndcdn.com', '/public/sc': 'https://soundcloud.com', '/public/spotify-api': 'https://api-partner.spotify.com', '/public/spotify': 'https://open.spotify.com', '/public/yandex-oauth': 'https://oauth.yandex.ru', '/public/yandex': 'https://api.music.yandex.net', '/public/deezer': 'https://api.deezer.com', '/public/genius': 'https://genius.com', '/public/musixmatch': 'https://apic-desktop.musixmatch.com', '/public/apple-music': 'https://music.apple.com', '/public/apple': 'https://itunes.apple.com', '/public/youtube-music': 'https://music.youtube.com', '/public/youtube-api': 'https://youtubei.googleapis.com', '/public/youtube': 'https://www.youtube.com', '/public/lyrics': 'https://lrclib.net' })) {
  proxy[prefix] = { target, changeOrigin: true, rewrite: path => path.slice(prefix.length), configure(server) { server.on('proxyReq', request => { request.removeHeader('cookie'); if (!['/public/yandex', '/public/spotify-api'].includes(prefix)) request.removeHeader('authorization'); }); } };
}
export default defineConfig({
  root: fileURLToPath(new URL('../', import.meta.url)),
  plugins: [svelte(), {
    name: 'release-metadata',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'release.json', source: JSON.stringify({ appId: app.appId, version: manifest.version, versionCode: manifest.versionCode * 10 + 5 }) + '\n' });
    },
  }],
  server: { port: 5173, strictPort: true, proxy,
    watch: { ignored: ['**/.release', '**/.release/**', '**/artifacts/**', '**/.toolchain/**', '**/android/**/build/**', '**/android/.gradle/**'] },
  },
  // The light build plays the same streams; it leaves out subtitles, DRM and alternate audio tracks.
  resolve: { alias: { 'hls.js': 'hls.js/light' } },
  // Marks a build that is not a release, such as an alpha (npm run desktop:install).
  define: { __BUILD_LABEL__: JSON.stringify(process.env.SS_LABEL ? `-${process.env.SS_LABEL}` : '') },
  worker: { format: 'es' },
  optimizeDeps: { entries: ['index.html'], include: ['music-metadata'] },
  build: { target: 'es2022', manifest: true },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
});
