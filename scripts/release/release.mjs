import { createPublicKey, verify } from 'node:crypto';
import key from '../../src/core/updates/update-key.json' with { type: 'json' };

/** Android and the desktop updater compare the same code. */
export function releaseVersionCode(base) { return Number(base) * 10 + 5; }

export const FIRST_UNIFIED_VERSION = '1.4.22';

export const UPDATE_CONTEXT = 'SoundSense/update-manifest/v1\n';
export const manifestFeeds = ['stable', 'beta'];

export function readPublishedManifest(text, feed) {
  const envelope = JSON.parse(text);
  if (envelope?.schema !== 1 || typeof envelope.payload !== 'string' || !/^[a-f\d]{128}$/i.test(envelope.signature)) throw new Error('Invalid manifest envelope');
  const bytes = Buffer.from(envelope.payload, 'base64');
  const publicKey = createPublicKey({
    key: Buffer.from('302a300506032b6570032100' + key.publicKey, 'hex'),
    format: 'der',
    type: 'spki',
  });
  const verified = verify(null, Buffer.concat([Buffer.from(UPDATE_CONTEXT), bytes]), publicKey, Buffer.from(envelope.signature, 'hex'));
  if (!verified) throw new Error('Invalid manifest signature');
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (manifest.schema !== 1 || (manifest.channel ?? 'stable') !== feed || !Number.isSafeInteger(manifest.versionCode) || manifest.versionCode < 1) throw new Error('Invalid manifest payload');
  return manifest;
}
