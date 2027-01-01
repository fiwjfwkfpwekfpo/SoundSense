import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// The largest logo in the interface is 80 px wide: the full picture would only be decoded for nothing.
const root = new URL('../../', import.meta.url);
await mkdir(new URL('public/', root), { recursive: true });
await copyFile(new URL('assets/branding/icons/256x256.png', root), new URL('public/SoundSense.png', root));
console.log(`Brand asset prepared from ${fileURLToPath(new URL('assets/branding/icons/256x256.png', root))}`);
