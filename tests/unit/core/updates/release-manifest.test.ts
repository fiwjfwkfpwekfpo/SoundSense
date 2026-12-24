import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createManifest } from '../../../../scripts/release/manifest.mjs';
import { readPlatformHistory, readPlatformNotes, readReleaseHistory, readReleaseNotes } from '../../../../scripts/release/release-notes.mjs';
import { createUpdates, UPDATE_CONTEXT } from '../../../../src/core/updates/updates';
import type { UpdateArtifact, UpdateManifest, UpdatePlatform } from '../../../../src/core/updates/updates';

const version = '9.0.0', installed = { version: '8.0.0', versionCode: 8 };
const artifact = (filename: string): UpdateArtifact => ({ filename, size: 12, sha256: '0'.repeat(64), urls: [`https://test.example/${filename}`] });
const android = artifact('android.apk'), linux = artifact('linux.AppImage'), windows = artifact('setup.exe');
const release = {
  version,
  android: readPlatformNotes(`## ${version}\n- Исправлено сохранение. <!-- en: Fixed saving. -->`, version),
  desktop: readPlatformNotes(`## ${version}\n- Обновлено меню. <!-- en: Updated the menu. -->`, version),
};
const oldNotes = { ru: ['Исправлено ранее.'], en: ['Fixed earlier.'] };
const previous = {
  ...installed, notes: oldNotes, desktopNotes: oldNotes,
  platforms: { android: installed, desktop: installed }, artifacts: { android, 'linux-appimage': linux },
};
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
function signed(manifest: UpdateManifest) {
  const bytes = Buffer.from(JSON.stringify(manifest));
  const signature = sign(null, Buffer.concat([Buffer.from(UPDATE_CONTEXT), bytes]), privateKey).toString('hex');
  return JSON.stringify({ schema: 1, payload: bytes.toString('base64'), signature });
}

describe('platform release manifests', () => {
  it.each([
    { targets: 'Android only', artifacts: { android }, androidReleased: true, desktopReleased: false },
    { targets: 'desktop only', artifacts: { 'linux-appimage': linux, 'windows-x64': windows }, androidReleased: false, desktopReleased: true },
    { targets: 'both platforms', artifacts: { android, 'linux-appimage': linux, 'windows-x64': windows }, androidReleased: true, desktopReleased: true },
  ])('publishes notes and offered downloads for $targets', async ({ artifacts, androidReleased, desktopReleased }) => {
    const payload = createManifest({ version, versionCode: 9, channel: 'stable', publishedAt: '2026-12-08T00:00:00Z', release, previous, artifacts }) as UpdateManifest;
    expect(payload.artifacts).toEqual(artifacts);
    expect(payload.notes).toEqual(androidReleased ? release.android : oldNotes);
    expect(payload.desktopNotes).toEqual(desktopReleased ? release.desktop : oldNotes);
    expect(payload.platforms).toEqual({
      android: androidReleased ? { version, versionCode: 9 } : installed,
      desktop: desktopReleased ? { version, versionCode: 9 } : installed,
    });
    for (const [platform, expected, notes] of [
      ['android', androidReleased, release.android],
      ['linux-appimage', desktopReleased, release.desktop],
      ['windows-x64', desktopReleased, release.desktop],
    ] as const satisfies readonly (readonly [UpdatePlatform, boolean, unknown])[]) {
      const updates = createUpdates({ installed, platform, publicKey: key, urls: () => ['https://test.example/stable.json'], http: { text: async () => signed(payload) } });
      await updates.check();
      expect(updates.getSnapshot().phase).toBe(expected ? 'available' : 'current');
      expect(updates.getSnapshot().manifest?.notes).toEqual(expected ? notes : undefined);
    }
  });

  it('includes both notes sections in the first single-platform release', () => {
    const payload = createManifest({
      version, versionCode: 9, channel: 'stable', publishedAt: '2026-12-08T00:00:00Z',
      release, previous: undefined, artifacts: { 'linux-appimage': linux },
    });
    expect(payload.notes).toEqual({ ru: [], en: [] });
    expect(payload.desktopNotes).toEqual(release.desktop);
    expect(payload.platforms).toEqual({ desktop: { version, versionCode: 9 } });
  });

  it('uses the same versioned changelogs as the generated notes in the app', () => {
    const generated = JSON.parse(readFileSync(new URL('../../../../src/core/updates/release-notes.json', import.meta.url), 'utf8'));
    expect(generated).toEqual(readReleaseNotes(generated.version));
    expect(readPlatformNotes('## 1.0.0\n- Добавлено. <!-- en: Added. -->', '2.0.0')).toEqual({ ru: [], en: [] });
  });

  it('keeps earlier versions in the history and leaves unreleased ones out', () => {
    const changelog = [
      '# Изменения', '## 1.10.0 — 24 декабря 2026', '- Не выпущено.',
      '## 1.9.1 — 23 декабря 2026', '- Исправлено меню. <!-- en: Fixed the menu. -->', '- Без перевода.',
      '## 1.9.0 — 6 ноября 2026 (бета)', '- Добавлено меню.',
      '## 1.8.0 — 5 мая 2026 (бета и стабильный)', '- Обновлено меню.',
      '## Ранние этапы — до 1.8.0', '- Начало.',
    ].join('\n');
    expect(readPlatformHistory(changelog, '1.9.1')).toEqual([
      { version: '1.9.1', date: '2026-12-23', beta: false, ru: ['Исправлено меню.', 'Без перевода.'], en: ['Fixed the menu.', 'Без перевода.'] },
      { version: '1.9.0', date: '2026-11-06', beta: true, ru: ['Добавлено меню.'], en: ['Добавлено меню.'] },
      { version: '1.8.0', date: '2026-05-05', beta: false, ru: ['Обновлено меню.'], en: ['Обновлено меню.'] },
    ]);
    expect(() => readPlatformNotes(changelog, '1.9.1')).toThrow('add an English translation');
  });

  it('generates the history from both changelogs up to the current version', () => {
    const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8'));
    const history = read('src/core/updates/release-history.json'), current = read('src/core/updates/release-notes.json');
    expect(history).toEqual(readReleaseHistory(current.version));
    for (const platform of ['android', 'desktop'] as const) {
      const dates = history[platform].map((item: { date: string }) => item.date);
      expect(dates).toEqual([...dates].sort().reverse());
      if (current[platform].ru.length) expect(history[platform][0]).toMatchObject({ version: current.version, ...current[platform] });
    }
  });
});
