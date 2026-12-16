/** A provider sees only the device filename and an authenticated, encrypted document. */
export interface CloudStore {
  list(signal: AbortSignal): Promise<string[]>;
  read(deviceFile: string, signal: AbortSignal): Promise<string>;
  write(deviceFile: string, encryptedJson: string, signal: AbortSignal): Promise<void>;
}
export type CloudProvider = 'yandex' | 'google' | 'webdav';
export interface CloudGroup { id: string; secret: string }
export const deviceFile = /^device-([0-9a-f]{16})\.json$/;
const encoder = new TextEncoder();
const format = 'SoundSense cloud v1';
const b64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
};
const bytes = (value: string) => Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
async function key(group: CloudGroup) {
  if (!/^[a-f0-9]{64}$/.test(group.secret)) throw new Error('Invalid group key');
  const raw = Uint8Array.from(group.secret.match(/../g)!, pair => parseInt(pair, 16));
  const source = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF', hash:'SHA-256', salt:encoder.encode(group.id), info:encoder.encode(format)}, source, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
}
export async function encryptCloud(group: CloudGroup, filename: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:encoder.encode(format + '/' + filename)}, await key(group), encoder.encode(plain));
  return JSON.stringify({version:1, group:group.id, iv:b64(iv), data:b64(new Uint8Array(ciphertext))});
}
export async function decryptCloud(group: CloudGroup, filename: string, document: string): Promise<string | undefined> {
  const envelope = JSON.parse(document);
  if (envelope.group !== group.id) return;
  if (envelope.version !== 1 || typeof envelope.iv !== 'string' || typeof envelope.data !== 'string') throw new Error('Invalid cloud document');
  const content = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(envelope.iv),additionalData:encoder.encode(format + '/' + filename)}, await key(group), bytes(envelope.data));
  return new TextDecoder().decode(content);
}

export interface CloudStatus { status:'ready'|'syncing'|'error'; lastSync?:number }
/** Coalesce refreshes and discard results belonging to a disconnected or switched account. */
export function cloudExchange(options: {
  profile(): {group:CloudGroup; device:string} | undefined;
  snapshot(): string;
  apply(plain:string, device:string): void;
  interval(): number;
  status(value?:CloudStatus): void;
  log?(event:string, data?:Record<string, unknown>, level?:'info'|'warn'): void;
}) {
  let store: CloudStore | undefined, controller:AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined, pending:Promise<void> | undefined;
  let lastUpload: string | undefined, lastSync:number | undefined;
  const start = () => {
    if (pending) return pending;
    const profile = options.profile(), transport = store;
    if (!profile || !transport) return Promise.resolve();
    clearTimeout(timer);
    const task = controller = new AbortController(), {signal} = task;
    const mine = `device-${profile.device}.json`;
    const current = () => !signal.aborted && options.profile()?.group.id === profile.group.id;
    options.status({status:'syncing', lastSync});
    const began = Date.now();
    pending = (async () => {
      const files = await transport.list(signal);
      options.log?.('listed', {files: files.filter(file => deviceFile.test(file)).length});
      // Read our previous file too: it may hold newer changes after a local restore.
      for (const file of new Set(files)) {
        const match = deviceFile.exec(file);
        if (!match || !current()) continue;
        const document = await transport.read(file, signal);
        const plain = await decryptCloud(profile.group, file, document);
        if (plain === undefined) options.log?.('decrypt.failed', {file}, 'warn');
        else if (current()) options.apply(plain, match[1]!);
      }
      if (!current()) return;
      const snapshot = options.snapshot();
      if (snapshot !== lastUpload || !files.includes(mine)) {
        const document = await encryptCloud(profile.group, mine, snapshot);
        if (!current()) return;
        await transport.write(mine, document, signal);
        if (!current()) return;
        options.log?.('uploaded', {bytes: document.length});
        lastUpload = snapshot;
      }
      lastSync = Date.now();
      options.status({status:'ready',lastSync});
      options.log?.('done', {ms: lastSync - began});
    })().catch(error => { if (current()) { options.log?.('failed', {error: String(error)}, 'warn'); options.status({status:'error',lastSync}); } }).finally(() => {
      if (controller !== task) return;
      pending = undefined;
      timer = setTimeout(() => { void start(); }, Math.max(1,Math.min(1440,options.interval() || 15)) * 60_000);
    });
    return pending;
  };
  function reset(next?: CloudStore) {
    controller?.abort(); controller = undefined; clearTimeout(timer); pending = undefined;
    store = next; lastUpload = undefined; lastSync = undefined;
    if (next) void start(); else options.status();
  }
  return {start, reset};
}
