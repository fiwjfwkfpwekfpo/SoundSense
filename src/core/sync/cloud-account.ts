import type { HttpClient } from '../http';
import { googleDriveStore, webdavStore, yandexDiskStore } from './stores';
import type { CloudProvider, CloudStore } from './cloud';

export interface CloudAccount {
  provider?: CloudProvider;
  /** WebDAV server host, to name the connected disk. */
  host?: string;
  persistent: boolean;
  canGoogle: boolean;
  canYandex: boolean;
}
interface Token { access: string; refresh?: string; until: number }
type Credential = { provider: 'webdav'; folder: string; username: string; password: string } | { provider: 'yandex' | 'google'; token: Token };
export interface CloudAccountPorts {
  secrets: { read(): Promise<string | null>; write(text: string): Promise<void>; remove(): Promise<void>; persistent(): Promise<boolean> };
  yandexClientId?: string;
  open(url: string): Promise<void>;
  google?: {
    token(interactive: boolean, refresh: string | undefined, signal: AbortSignal): Promise<Token>;
    cancel?(): void;
  };
}
export type CloudAccounts = ReturnType<typeof createCloudAccounts>;
export function createCloudAccounts(http: HttpClient, ports: CloudAccountPorts, setCloud: (store?: CloudStore, provider?: CloudProvider) => void) {
  let current: Credential | undefined, persistent = false, verifier: string | undefined;
  let attempt = new AbortController(), refresh: Promise<string> | undefined;
  let persistence = Promise.resolve();
  function persist(work: () => Promise<void>) {
    const next = persistence.then(work); persistence = next.catch(() => {}); return next;
  }
  const parseToken = (value: string): Token => {
    const result = JSON.parse(value);
    if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('Invalid OAuth response');
    return { access: result.access_token, refresh: result.refresh_token, until: Date.now() + (Number(result.expires_in) || 3600) * 1000 };
  };
  function storeFor(record: Credential) {
    if (record.provider === 'webdav') return webdavStore(http, record.folder, record.username, record.password);
    const getToken = async (signal: AbortSignal) => {
      if (record.token.until > Date.now() + 30000) return record.token.access;
      if (record.provider !== 'google' || !ports.google) throw new Error('Cloud authorization expired');
      if (!refresh) {
        const accountSignal = attempt.signal;
        refresh = ports.google.token(false, record.token.refresh, accountSignal).then(async token => {
          accountSignal.throwIfAborted(); record.token = { ...token, refresh: token.refresh ?? record.token.refresh };
          if (current === record && persistent) await persist(() => ports.secrets.write(JSON.stringify(record)));
          return record.token.access;
        }).finally(() => { if (!accountSignal.aborted) refresh = undefined; });
      }
      const access = await refresh; signal.throwIfAborted(); return access;
    };
    return record.provider === 'google' ? googleDriveStore(http, getToken) : yandexDiskStore(http, getToken);
  }
  function cancel() { attempt.abort(); attempt = new AbortController(); ports.google?.cancel?.(); verifier = undefined; refresh = undefined; }
  const ready = (async () => {
    persistent = await ports.secrets.persistent();
    if (!persistent) return;
    const saved = await ports.secrets.read();
    if (!saved) return;
    const candidate: Credential = JSON.parse(saved);
    if (candidate.provider === 'webdav' || candidate.provider === 'google' && ports.google || candidate.provider === 'yandex' && ports.yandexClientId) {
      const store = storeFor(candidate); current = candidate; setCloud(store, candidate.provider);
    }
  })();
  async function connect(record: Credential, signal: AbortSignal) {
    const store = storeFor(record);
    await store.list(signal); signal.throwIfAborted();
    if (persistent) await persist(async () => { signal.throwIfAborted(); await ports.secrets.write(JSON.stringify(record)); });
    signal.throwIfAborted(); current = record; setCloud(store, record.provider);
  }
  async function begin() { await ready; cancel(); return attempt.signal; }
  return {
    ready,
    getSnapshot(): CloudAccount { return { provider: current?.provider, host: current?.provider === 'webdav' ? new URL(current.folder).host : undefined, persistent, canGoogle: !!ports.google, canYandex: !!ports.yandexClientId }; },
    async webdav(folder: string, username: string, password: string) {
      const signal = await begin();
      if (!username.trim() || username.includes(':') || !password) throw new Error('Missing WebDAV credentials');
      await connect({ provider: 'webdav', folder, username, password }, signal);
    },
    async beginYandex() {
      const signal = await begin();
      if (!ports.yandexClientId) throw new Error('Disk OAuth is not configured');
      const bytes = crypto.getRandomValues(new Uint8Array(32)); verifier = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const challenge = btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const query = new URLSearchParams({ response_type: 'code', client_id: ports.yandexClientId, redirect_uri: 'https://oauth.yandex.ru/verification_code',
        scope: 'cloud_api:disk.app_folder', code_challenge_method: 'S256', code_challenge: challenge });
      signal.throwIfAborted(); await ports.open('https://oauth.yandex.ru/authorize?' + query);
    },
    async finishYandex(code: string) {
      if (!verifier || !ports.yandexClientId || !/^\d{6,10}$/.test(code.trim())) throw new Error('Invalid confirmation code');
      const signal = attempt.signal;
      const fields = { grant_type: 'authorization_code', client_id: ports.yandexClientId, code: code.trim(), code_verifier: verifier };
      const token = parseToken(await http.text('https://oauth.yandex.ru/token', signal, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() }));
      await connect({ provider: 'yandex', token }, signal); verifier = undefined;
    },
    async google() {
      const signal = await begin();
      if (!ports.google) throw new Error('Drive OAuth is not configured');
      await connect({ provider: 'google', token: await ports.google.token(true, undefined, signal) }, signal);
    },
    async disconnect() {
      await begin();
      if (persistent) await persist(() => ports.secrets.remove());
      current = undefined; setCloud();
    },
    cancel,
  };
}
