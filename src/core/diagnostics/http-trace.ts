import type { HttpClient } from '../system/http';
import type { DiagnosticsApi } from './diagnostics';
import { errorDetails, safePath } from './diagnostics';

/** Host and path only: queries, headers and bodies carry keys and signatures. */
export function traceHttp(http: HttpClient, diagnostics: Pick<DiagnosticsApi, 'record'>): HttpClient {
  return { async text(input, signal, options) {
    const url = new URL(input), started = performance.now();
    const request = () => ({ method: options?.method ?? 'GET', host: url.host, path: safePath(url.pathname), ms: Math.round(performance.now() - started) });
    try {
      const text = await http.text(input, signal, options);
      // The client only answers with a text for a successful status and does not tell which one.
      diagnostics.record('net', 'request', { ...request(), status: 200, bytes: new TextEncoder().encode(text).length });
      return text;
    } catch (error) {
      if (signal?.aborted) diagnostics.record('net', 'cancelled', request());
      else { const { status, message } = errorDetails(error); diagnostics.record('net', 'request', { ...request(), status: status ?? null, message }, 'warn'); }
      throw error;
    }
  } };
}
