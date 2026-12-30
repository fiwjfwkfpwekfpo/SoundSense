import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createWindowState } from '../../../desktop/storage/window-state.mjs';

let data: string;
beforeEach(() => { data = mkdtempSync(join(tmpdir(), 'ss-window-')); });
afterEach(() => { rmSync(data, { recursive: true, force: true }); });
const screens = () => [{ x: 0, y: 0, width: 1920, height: 1040 }];
const saved = (value: unknown) => { writeFileSync(join(data, 'window.json'), typeof value === 'string' ? value : JSON.stringify(value)); return createWindowState({ data }, screens).bounds(); };

it('opens the window as it was left', () => {
  expect(createWindowState({ data }, screens).bounds()).toEqual({ width: 460, height: 900 });
  expect(saved({ x: 100, y: 50, width: 1200, height: 800 })).toEqual({ x: 100, y: 50, width: 1200, height: 800 });
});
it('does not trust a damaged file or a place on a screen that is gone', () => {
  expect(saved('{')).toEqual({ width: 460, height: 900 }); expect(saved('null')).toEqual({ width: 460, height: 900 });
  expect(saved({ x: 2500, y: 50, width: 1200, height: 800 })).toEqual({ width: 1200, height: 800 });
  expect(saved({ x: 0, y: 0, width: 5000, height: 10 })).toEqual({ x: 0, y: 0, width: 1920, height: 360 });
});
it('keeps the normal size of a maximized window and ignores full screen', () => {
  let full = false, maximized = 0;
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, isFullScreen: () => full, isMinimized: () => false, isMaximized: () => true, maximize: () => { maximized++; }, getNormalBounds: () => ({ x: 1, y: 2, width: 700, height: 600 }) });
  createWindowState({ data }, screens).follow(window); full = true; window.emit('close');
  expect(createWindowState({ data }, screens).bounds()).toEqual({ width: 460, height: 900 });
  full = false; window.emit('close');
  expect(JSON.parse(readFileSync(join(data, 'window.json'), 'utf8'))).toEqual({ x: 1, y: 2, width: 700, height: 600, maximized: true });
  createWindowState({ data }, screens).follow(window); expect(maximized).toBe(1);
});
