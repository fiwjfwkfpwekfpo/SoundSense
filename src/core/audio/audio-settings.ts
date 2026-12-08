// Adapted from rootscripts/riff track-audio.js (MIT), via cloverscripts/riff-muriel.
// Copyright (c) 2026 rootscripts. License: public/licenses/riff.txt.
import { normalizeEffects, type AudioEffects } from './audio-effects';
export interface AudioProcessing { speed: number; speedPitch: number; pitch: number; volume: number; effects?: AudioEffects }
/** Numeric controls (everything but the effect chain). */
export type AudioControl = Exclude<keyof AudioProcessing, 'effects'>;
export interface AudioPreset { id: string; name?: string; label?: string; values: Omit<AudioProcessing, 'volume'> }
export interface AudioSettingsState { global: AudioProcessing; tracks: Readonly<Record<string, AudioProcessing>>; presets: readonly AudioPreset[] }
export interface AudioSettingsApi {
  getSnapshot(): AudioSettingsState;
  subscribe(listener: (state: AudioSettingsState) => void): () => void;
  get(id: string): AudioProcessing;
  set(key: AudioControl, value: number, id?: string): void;
  setEffects(effects: Partial<AudioEffects>, id?: string): void;
  trackOnly(id: string, enabled: boolean): void;
  preset(preset: AudioPreset, id?: string): void;
  savePreset(name: string, id?: string): void;
  removePreset(id: string): void;
  reset(id?: string): void;
  flush(): void;
  dispose(): void;
}
export const normalAudio: Readonly<AudioProcessing> = { speed: 1, speedPitch: 1, pitch: 0, volume: 1 };
export const audioPresets: readonly AudioPreset[] = [
  { id: 'normal', label: 'audio.normal', values: { speed: 1, speedPitch: 1, pitch: 0 } },
  { id: 'slowed', label: 'audio.slowed', values: { speed: 1, speedPitch: .8, pitch: 0, effects: normalizeEffects({ room: .65, mix: .23 }) } },
  { id: 'daycore', label: 'audio.daycore', values: { speed: 1, speedPitch: .85, pitch: -1 } },
  { id: 'sped', label: 'audio.sped', values: { speed: 1.25, speedPitch: 1, pitch: 0 } },
  { id: 'nightcore', label: 'audio.nightcore', values: { speed: 1, speedPitch: 1.25, pitch: 0 } },
  { id: 'practice', label: 'audio.practice', values: { speed: .75, speedPitch: 1, pitch: 0 } },
];
const key = 'ss_audio_settings_v1';
export function normalizeAudio(input?: Partial<AudioProcessing>): AudioProcessing {
  const range = { speed: [.5, 2], speedPitch: [.5, 2], pitch: [-12, 12], volume: [0, 2] } as const;
  const processing = Object.fromEntries(Object.entries(normalAudio).map(([key, fallback]) => { const name = key as AudioControl, value = Number(input?.[name]); return [name, Number.isFinite(value) ? Math.round(Math.max(range[name][0], Math.min(range[name][1], value)) * (name === 'pitch' ? 1 : 100)) / (name === 'pitch' ? 1 : 100) : fallback]; })) as unknown as AudioProcessing;
  if (input?.effects) processing.effects = normalizeEffects(input.effects);
  return processing;
}
export function processingRate(values: AudioProcessing): number { return values.speed * values.speedPitch; }
export function processingPitch(values: AudioProcessing): number { return values.speedPitch * 2 ** (values.pitch / 12); }
export function createAudioSettings(storage?: Pick<Storage, 'getItem' | 'setItem'>): AudioSettingsApi {
  let state: AudioSettingsState = { global: { ...normalAudio }, tracks: {}, presets: [] }, timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<(state: AudioSettingsState) => void>();
  try { const saved = JSON.parse(storage?.getItem(key) ?? 'null'); if (saved && typeof saved === 'object') state = { global: normalizeAudio(saved.global), tracks: Object.fromEntries(Object.entries(saved.tracks ?? {}).filter(([id, value]) => id.length <= 160 && value && typeof value === 'object').slice(-5000).map(([id, value]) => [id, normalizeAudio(value as Partial<AudioProcessing>)])), presets: Array.isArray(saved.presets) ? saved.presets.filter((preset: AudioPreset) => typeof preset?.id === 'string' && typeof preset.name === 'string' && preset.name.trim()).slice(-40).map((preset: AudioPreset) => ({ id: preset.id, name: preset.name!.slice(0, 40), values: normalizeAudio(preset.values) })) : [] }; } catch { /* Damaged audio settings do not prevent playback. */ }
  const flush = () => { clearTimeout(timer); timer = undefined; try { storage?.setItem(key, JSON.stringify(state)); } catch {} };
  const publish = () => { clearTimeout(timer); timer = setTimeout(flush, 200); for (const listener of listeners) listener(state); };
  const apply = (values: AudioProcessing, id?: string) => { state = id ? { ...state, tracks: { ...state.tracks, [id]: normalizeAudio(values) } } : { ...state, global: normalizeAudio(values) }; publish(); };
  const api: AudioSettingsApi = {
    getSnapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    // Volume is one for the whole app: a track's own settings keep speed and pitch only.
    get(id) { return Object.hasOwn(state.tracks, id) ? { ...state.tracks[id]!, volume: state.global.volume } : state.global; },
    set(key, value, id) { if (key === 'volume') id = undefined; apply({ ...(id ? api.get(id) : state.global), [key]: value }, id); },
    setEffects(effects, id) { const current = id ? api.get(id) : state.global; apply({ ...current, effects: normalizeEffects({ ...current.effects, ...effects }) }, id); },
    trackOnly(id, enabled) { if (enabled) apply({ ...api.get(id) }, id); else { const tracks = { ...state.tracks }; delete tracks[id]; state = { ...state, tracks }; publish(); } },
    preset(preset, id) { apply({ ...(id ? api.get(id) : state.global), ...preset.values, effects: preset.values.effects }, id); },
    savePreset(name, id) { const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40); if (!clean) return; const { speed, speedPitch, pitch, effects } = id ? api.get(id) : state.global; state = { ...state, presets: [...state.presets.slice(-39), { id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: clean, values: { speed, speedPitch, pitch, ...(effects ? { effects } : {}) } }] }; publish(); },
    removePreset(id) { state = { ...state, presets: state.presets.filter(preset => preset.id !== id) }; publish(); },
    reset(id) { if (id) api.trackOnly(id, false); else apply({ ...normalAudio }); },
    flush, dispose() { flush(); listeners.clear(); },
  };
  return api;
}
