import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';
import updateKey from '../src/core/updates/update-key.json';
/** What tests need to reach inside a bundle: `window.__patch(api)` runs before the interface starts, `window.__updateKey` replaces the key updates are signed with. */
const hooks = {
  name: 'test-hooks', enforce: 'pre' as const,
  resolveId: (id: string) => id.endsWith('/update-key.json') ? '\0update-key' : undefined,
  load: (id: string) => id === '\0update-key' ? `export default { publicKey: globalThis.__updateKey ?? ${JSON.stringify(updateKey.publicKey)} };` : undefined,
  transform(code: string, id: string) {
    if (!id.endsWith('/src/main.ts')) return undefined;
    if (!/\bmount\(App,/.test(code)) throw new Error('Nowhere to put the hook of the tests');
    return code.replace(/\bmount\(App,/, '(globalThis as any).__patch?.(api); mount(App,');
  },
};
/** The app with its demo mode, bundled: a page of the dev server is over 700 requests, which is most of the time of an interface test. */
export default mergeConfig(base, defineConfig({
  plugins: [hooks],
  // The mocks keep their names, so a test can import and change them.
  build: { outDir: 'artifacts/tests/app', emptyOutDir: true, minify: false, cssMinify: false, reportCompressedSize: false, chunkSizeWarningLimit: 5000,
    rollupOptions: { input: { index: 'index.html', lyrics: 'src/mock/lyrics.ts', data: 'src/mock/data.ts' }, preserveEntrySignatures: 'strict',
      output: { entryFileNames: ({ name }) => ['lyrics', 'data'].includes(name) ? 'mock/[name].js' : 'assets/[name]-[hash].js' } } },
  preview: { port: 5174, strictPort: true, host: '127.0.0.1' },
}));
