import type { DiagnosticsApi, ServiceAnswer } from '../core/diagnostics/diagnostics';
import { errorDetails } from '../core/diagnostics/diagnostics';
import type { HttpClient } from '../core/system/http';

const services: readonly (readonly [id: string, url: string])[] = [
  ['sc', 'https://api-v2.soundcloud.com/'],
  ['yt', 'https://www.youtube.com/generate_204'],
  ['ya', 'https://api.music.yandex.net/'],
  ['deezer', 'https://api.deezer.com/infos'],
  ['lrclib', 'https://lrclib.net/robots.txt'],
  ['genius', 'https://genius.com/robots.txt'],
  ['musixmatch', 'https://apic-desktop.musixmatch.com/'],
  ['updates', 'https://raw.githubusercontent.com/robots.txt'],
];
const TIMEOUT = 10_000;
/** Any answer proves the service is reachable; 403, 451 and server errors usually mean the address is not welcome there. */
const verdict = (status: number): ServiceAnswer['state'] => [403, 407, 429, 451].includes(status) || status >= 500 ? 'refused' : 'ok';

/** Asks every service at once and reports each answer as it comes. */
export function createConnectivity(http: HttpClient, diagnostics?: DiagnosticsApi) {
  return { async check(onResult: (result: ServiceAnswer) => void): Promise<void> {
    await Promise.all(services.map(async ([id, url]) => {
      const host = new URL(url).host, started = performance.now(), ms = () => Math.round(performance.now() - started);
      const result = await http.text(url, AbortSignal.timeout(TIMEOUT)).then((): ServiceAnswer => ({ id, host, state: 'ok', status: 200, ms: ms() }), (error): ServiceAnswer => {
        const { status, message } = errorDetails(error);
        return typeof status === 'number' ? { id, host, state: verdict(status), status, ms: ms() } : { id, host, state: 'silent', message: String(message) };
      });
      diagnostics?.record('connectivity', result.state, { ...result }, result.state === 'ok' ? 'info' : 'warn');
      onResult(result);
    }));
  } };
}
