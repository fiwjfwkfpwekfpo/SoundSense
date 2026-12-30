import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const keyring = vi.hoisted(() => ({ available: true, backend: 'gnome_libsecret' }));
const turned = (text: string) => [...text].reverse().join('');
vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => keyring.available, getSelectedStorageBackend: () => keyring.backend, encryptString: (text: string) => Buffer.from([...text].reverse().join('')), decryptString: (bytes: Buffer) => [...bytes.toString()].reverse().join('') } }));
const { createSecrets } = await import('../../../desktop/storage/secrets.mjs');
let data: string; const path = () => join(data, 'account-secrets/yandex.bin'), open = () => createSecrets({ data });
beforeEach(() => { data = mkdtempSync(join(tmpdir(), 'ss-secrets-')); keyring.available = true; keyring.backend = 'gnome_libsecret'; });
afterEach(() => rmSync(data, { recursive: true, force: true }));

it('keeps the record encrypted when there is a keyring', async () => {
  expect(open().encrypted()).toBe(true); await open().write('yandex', 'token'); expect(await open().read('yandex')).toBe('token');
  expect(readFileSync(path()).toString()).toBe(`\u0001${turned('token')}`);
});
it.skipIf(process.platform === 'win32')('without a keyring keeps it in a file only this user can read', async () => {
  keyring.backend = 'basic_text'; expect(open().encrypted()).toBe(false); await open().write('yandex', 'token'); expect(await open().read('yandex')).toBe('token');
  expect(statSync(path()).mode & 0o777).toBe(0o600); expect(statSync(join(data, 'account-secrets')).mode & 0o777).toBe(0o700);
});
it('asks to sign in again when the keyring is gone, and leaves the record for its return', async () => {
  await open().write('yandex', 'token'); keyring.available = false; expect(await open().read('yandex')).toBeNull(); keyring.available = true; expect(await open().read('yandex')).toBe('token');
});
it('keeps the last of several writes and removes the record completely', async () => {
  const secrets = open(); await Promise.all(['a', 'b', 'c'].map(value => secrets.write('yandex', value))); expect(await secrets.read('yandex')).toBe('c');
  await secrets.remove('yandex'); expect(await secrets.read('yandex')).toBeNull(); expect(readdirSync(join(data, 'account-secrets'))).toEqual([]);
});
it('refuses names and records it does not know, and goes on after that', async () => {
  const secrets = open(); await expect(secrets.write('../yandex', 'x')).rejects.toThrow(); await expect(secrets.write('yandex', 'x'.repeat(32_001))).rejects.toThrow(); await expect(secrets.write('yandex', undefined as unknown as string)).rejects.toThrow();
  await secrets.write('yandex', 'token'); expect(await secrets.read('yandex')).toBe('token');
});
