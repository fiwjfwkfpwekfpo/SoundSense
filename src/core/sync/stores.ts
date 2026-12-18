import { HttpFailure } from '../http';
import type { HttpClient, HttpOptions } from '../http';
import { deviceFile, type CloudStore } from './cloud';

function filename(name: string) {
  if (!deviceFile.test(name)) throw new Error('Invalid device filename');
  return name;
}
export function webdavFolder(endpoint: string): URL {
  const folder = new URL(endpoint);
  if (folder.protocol !== 'https:' || folder.username || folder.password || folder.search || folder.hash) throw new Error('Invalid WebDAV folder');
  folder.pathname = folder.pathname.replace(/\/?$/, '/');
  return folder;
}
export function webdavStore(http: HttpClient, endpoint: string, username: string, password: string): CloudStore {
  const folder = webdavFolder(endpoint);
  const encoded = Array.from(new TextEncoder().encode(`${username}:${password}`), byte => String.fromCharCode(byte)).join('');
  const headers = { Authorization: 'Basic ' + btoa(encoded) };
  return {
    async list(signal) {
      const body = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>';
      let text: string;
      try { text = await http.text(folder.href, signal, { method: 'PROPFIND', headers: { ...headers, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' }, body }); }
      catch (error) {
        if (!(error instanceof HttpFailure) || error.status !== 404) throw error;
        await http.text(folder.href, signal, { method: 'MKCOL', headers });
        return [];
      }
      const xml = new DOMParser().parseFromString(text, 'application/xml');
      if (xml.documentElement.namespaceURI !== 'DAV:' || xml.documentElement.localName !== 'multistatus') throw new Error('Invalid WebDAV listing');
      const files = new Set<string>();
      for (const response of Array.from(xml.getElementsByTagNameNS('DAV:', 'response'))) {
        if (response.getElementsByTagNameNS('DAV:', 'collection').length) continue;
        const href = response.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent;
        if (!href) continue;
        const url = new URL(href, folder), name = decodeURIComponent(url.pathname.slice(folder.pathname.length));
        if (url.origin === folder.origin && url.pathname.startsWith(folder.pathname) && deviceFile.test(name)) files.add(name);
      }
      return [...files];
    },
    read: (name, signal) => http.text(new URL(filename(name), folder).href, signal, { headers }),
    async write(name, body, signal) { await http.text(new URL(filename(name), folder).href, signal, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body }); },
  };
}

export type AccessToken = (signal: AbortSignal) => Promise<string>;
export function yandexDiskStore(http: HttpClient, token: AccessToken): CloudStore {
  const endpoint = 'https://cloud-api.yandex.net/v1/disk/resources';
  async function request<T>(suffix: string, query: Record<string, string>, signal: AbortSignal): Promise<T> {
    return JSON.parse(await http.text(endpoint + suffix + '?' + new URLSearchParams(query), signal, { headers: { Authorization: 'OAuth ' + await token(signal) } }));
  }
  async function transfer(name: string, operation: 'upload' | 'download', signal: AbortSignal, body?: string) {
    const link = await request<{ href: string }>('/' + operation, { path: 'app:/' + filename(name), ...(operation === 'upload' ? { overwrite: 'true' } : {}) }, signal);
    const url = new URL(link.href);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid Disk transfer URL');
    // Signed one-use links carry their own authorization. Never forward the OAuth header.
    return http.text(url.href, signal, operation === 'upload' ? { method: 'PUT', body, headers: { 'Content-Type': 'application/json' } } : undefined);
  }
  return {
    async list(signal) {
      const names: string[] = [];
      for (let offset = 0; ; ) {
        const { _embedded: page } = await request<{ _embedded: { total: number; items: { name: string; type: string }[] } }>('', { path: 'app:/', limit: '100', offset: String(offset) }, signal);
        names.push(...page.items.filter(item => item.type === 'file' && deviceFile.test(item.name)).map(item => item.name));
        offset += page.items.length;
        if (!page.items.length || offset >= page.total) return names;
      }
    },
    read: (name, signal) => transfer(name, 'download', signal),
    async write(name, body, signal) { await transfer(name, 'upload', signal, body); },
  };
}

export function googleDriveStore(http: HttpClient, token: AccessToken): CloudStore {
  const drive = 'https://www.googleapis.com/drive/v3/files', upload = 'https://www.googleapis.com/upload/drive/v3/files';
  const ids = new Map<string, string>();
  async function send(url: string, signal: AbortSignal, options?: HttpOptions) {
    return http.text(url, signal, { ...options, headers: { ...options?.headers, Authorization: 'Bearer ' + await token(signal) } });
  }
  async function list(signal: AbortSignal) {
    const scanned = new Map<string, string>();
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({ spaces: 'appDataFolder', q: 'trashed = false', fields: 'nextPageToken,files(id,name)', pageSize: '1000', orderBy: 'modifiedTime desc' });
      if (pageToken) query.set('pageToken', pageToken);
      const page = JSON.parse(await send(drive + '?' + query, signal)) as { files: { id: string; name: string }[]; nextPageToken?: string };
      for (const file of page.files) if (deviceFile.test(file.name) && !scanned.has(file.name)) scanned.set(file.name, file.id);
      pageToken = page.nextPageToken;
    } while (pageToken);
    ids.clear(); for (const [name, id] of scanned) ids.set(name, id);
    return [...scanned.keys()];
  }
  return {
    list,
    async read(name, signal) {
      filename(name);
      if (!ids.has(name)) await list(signal);
      const id = ids.get(name);
      if (!id) throw new HttpFailure(404, '');
      return send(drive + '/' + encodeURIComponent(id) + '?alt=media', signal);
    },
    async write(name, body, signal) {
      filename(name);
      if (!ids.has(name)) await list(signal);
      const id = ids.get(name);
      if (id) {
        try {
          await send(upload + '/' + encodeURIComponent(id) + '?uploadType=media', signal, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
          return;
        } catch (error) { if (!(error instanceof HttpFailure) || error.status !== 404) throw error; ids.delete(name); }
      }
      const boundary = 'soundsense_' + crypto.randomUUID();
      const parts = [JSON.stringify({ name, parents: ['appDataFolder'] }), body].map(data => `--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${data}\r\n`);
      const created = JSON.parse(await send(upload + '?uploadType=multipart&fields=id', signal, {
        method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body: parts.join('') + `--${boundary}--\r\n`,
      })) as { id: string };
      ids.set(name, created.id);
    },
  };
}
