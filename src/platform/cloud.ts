import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CloudAccountPorts } from '../core/sync/cloud-account';
import type { HttpClient } from '../core/http';
import { accountPorts } from './accounts';
import { desktop } from './desktop';

interface NativeCloud {
  google(options: { interactive: boolean }): Promise<{ token: string }>;
  request(options: { id: string; url: string; method: string; headers?: Readonly<Record<string, string>>; body?: string }): Promise<{ status: number; text: string }>;
  cancel(options: { id: string }): Promise<void>;
}
export const nativeCloud = registerPlugin<NativeCloud>('CloudConnection');

export function cloudAccountPorts(http: HttpClient): CloudAccountPorts {
  const account = accountPorts('sync-cloud');
  const ports: CloudAccountPorts = {
    secrets: { ...account.secrets, persistent: account.encrypted ?? (async () => Capacitor.isNativePlatform()) },
    open: account.open,
    yandexClientId: import.meta.env.VITE_YANDEX_DISK_CLIENT_ID,
  };
  const id = import.meta.env.VITE_GOOGLE_DRIVE_DESKTOP_CLIENT_ID, secret = import.meta.env.VITE_GOOGLE_DRIVE_DESKTOP_CLIENT_SECRET;
  if (desktop && id && secret) {
    const bridge = desktop;
    ports.google = {
      cancel() { void bridge.accounts.cancelDrive(); },
      async token(interactive, refresh, signal) {
        const fields = new URLSearchParams({ client_id: id, client_secret: secret });
        if (interactive) {
          const result = await bridge.accounts.drive(id); signal.throwIfAborted();
          fields.set('grant_type', 'authorization_code'); fields.set('code', result.code); fields.set('code_verifier', result.verifier); fields.set('redirect_uri', result.redirect);
        } else {
          if (!refresh) throw new Error('Drive sign-in required');
          fields.set('grant_type', 'refresh_token'); fields.set('refresh_token', refresh);
        }
        const token = JSON.parse(await http.text('https://oauth2.googleapis.com/token', signal, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: fields.toString() }));
        if (typeof token.access_token !== 'string' || !token.access_token) throw new Error('Invalid OAuth response');
        return { access: token.access_token, refresh: token.refresh_token ?? refresh, until: Date.now() + (Number(token.expires_in) || 3600) * 1000 };
      },
    };
  } else if (Capacitor.isNativePlatform() && import.meta.env.VITE_GOOGLE_DRIVE_ANDROID_CLIENT_ID) {
    // Google Play services authenticates the installed package and its signing certificate.
    ports.google = { async token(interactive, _refresh, signal) {
      signal.throwIfAborted(); const { token } = await nativeCloud.google({ interactive }); signal.throwIfAborted();
      return { access: token, until: Date.now() + 50 * 60_000 };
    } };
  }
  return ports;
}
