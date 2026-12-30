import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT = { width: 460, height: 900 }, SMALLEST = { width: 320, height: 360 }, SAVE_MS = 500;
const whole = value => Number.isInteger(value) && Math.abs(value) < 100_000;

/** The size of the window as it was left. The place is kept only while a screen still shows it. */
export function createWindowState(paths, screens) {
  const file = join(paths.data, 'window.json');
  let saved = {}, timer;
  try { saved = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch { /* First start. */ }
  function bounds() {
    const { width, height, x, y } = saved;
    if (!whole(width) || !whole(height)) return DEFAULT;
    const areas = screens(), largest = side => Math.max(...areas.map(area => area[side]));
    const size = { width: Math.max(SMALLEST.width, Math.min(width, largest('width'))), height: Math.max(SMALLEST.height, Math.min(height, largest('height'))) };
    // Enough of the title bar must be in reach to move the window.
    const reachable = whole(x) && whole(y) && areas.some(area => x + size.width > area.x + 80 && x < area.x + area.width - 80 && y >= area.y && y < area.y + area.height - 40);
    return reachable ? { ...size, x, y } : size;
  }
  function save(window) {
    clearTimeout(timer); timer = undefined;
    if (window.isDestroyed() || window.isFullScreen() || window.isMinimized()) return;
    const next = { ...window.getNormalBounds(), maximized: window.isMaximized() };
    if (JSON.stringify(next) === JSON.stringify(saved)) return;
    saved = next;
    try { writeFileSync(file, JSON.stringify(next)); } catch { /* The next change is written again. */ }
  }
  return {
    bounds,
    follow(window) {
      if (saved.maximized === true) window.maximize();
      const later = () => { clearTimeout(timer); timer = setTimeout(() => save(window), SAVE_MS); };
      for (const name of ['resize', 'move', 'maximize', 'unmaximize']) window.on(name, later);
      window.on('close', () => save(window));
    },
  };
}
