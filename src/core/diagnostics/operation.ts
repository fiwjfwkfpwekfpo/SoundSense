import type { Track } from '../types';
import type { DiagnosticLevel, DiagnosticsApi } from './diagnostics';
import { errorDetails } from './diagnostics';

/** One search, track load or lyrics lookup: its events share a run id. Exists only while debug tools are on. */
export interface Operation {
  readonly run: string;
  /** Milliseconds since the start. */
  ms(): number;
  record(event: string, data?: Record<string, unknown>, level?: DiagnosticLevel): void;
  /** Loads only: the service whose stream is in use, and what it said about the audio (bits per second). */
  source?: string;
  format?: { codec?: string; bitrate?: number };
}
// The journal survives restarts, so run ids must not start over.
const session = Date.now().toString(36).slice(-4);
let sequence = 0;
export function startOperation(diagnostics: Pick<DiagnosticsApi, 'record'>, scope: string, data: Record<string, unknown>): Operation {
  const run = `${session}-${++sequence}`, started = performance.now();
  const operation: Operation = { run, ms: () => Math.round(performance.now() - started), record: (event, values, level) => diagnostics.record(scope, event, { run, ...values }, level) };
  operation.record('start', data);
  return operation;
}
export const startLoad = (diagnostics: Pick<DiagnosticsApi, 'record'>, track: Track, reason: string) => startOperation(diagnostics, 'load', { track: track.id, title: track.title, reason });
/** The service gave a stream, but the audio engine could not open it. */
export function streamFailed(load: Operation, error: unknown) {
  if (!load.source) return;
  load.record('failed', { source: load.source, ms: load.ms(), ...errorDetails(error) }, 'warn'); load.source = undefined;
}
export const gaveUp = (load: Operation, error: unknown, level: DiagnosticLevel = 'error') => load.record('gave-up', { ms: load.ms(), ...errorDetails(error) }, level);
