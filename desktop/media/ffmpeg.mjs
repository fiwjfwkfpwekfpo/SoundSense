import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// The AppImage carries its own static ffmpeg (scripts/build/build-ffmpeg.mjs); development uses the one in .toolchain.
const here = dirname(fileURLToPath(import.meta.url));
const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
export const FFMPEG = process.env.SS_FFMPEG ?? [process.resourcesPath && join(process.resourcesPath, 'ffmpeg', executable),
  join(here, '..', '..', '.toolchain', process.platform === 'win32' ? 'ffmpeg-win32-x64' : 'ffmpeg', executable)].find(path => path && existsSync(path)) ?? executable;
