import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

/** Installed-app OAuth. Google returns the authorization code only to this loopback listener. */
export function driveAuthorization(openExternal) {
  let active;
  return {
    cancel() { active?.(); },
    async open(clientId) {
      if (typeof clientId !== 'string' || !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error('Invalid Google desktop client');
      if (active) throw new Error('Authorization already in progress');
      const verifier = randomBytes(48).toString('base64url'), state = randomBytes(32).toString('base64url');
      return new Promise((resolve, reject) => {
        let redirect;
        const server = createServer((request, response) => {
          const callback = new URL(request.url, 'http://127.0.0.1');
          if (request.method !== 'GET' || callback.pathname !== '/oauth2callback' || callback.searchParams.get('state') !== state) {
            response.writeHead(404); response.end(); return;
          }
          const code = callback.searchParams.get('code');
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          response.end('SoundSense — you can close this tab.');
          if (code && !callback.searchParams.has('error')) { cleanup(); resolve({ code, verifier, redirect }); }
          else fail();
        });
        function cleanup() { clearTimeout(timer); active = undefined; server.close(); }
        function fail() { cleanup(); reject(new Error('Drive authorization did not complete')); }
        const timer = setTimeout(fail, 180000);
        active = fail;
        server.once('error', fail);
        server.listen(0, '127.0.0.1', () => {
          redirect = `http://127.0.0.1:${server.address().port}/oauth2callback`;
          const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
          url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, state, response_type: 'code', access_type: 'offline', prompt: 'consent',
            scope: 'https://www.googleapis.com/auth/drive.appdata', code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
          openExternal(url.href).catch(fail);
        });
      });
    },
  };
}
