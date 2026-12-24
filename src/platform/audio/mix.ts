import type { Mix } from '../../core/dj/mix';
/*
 * A beat-matched overlap of two media elements. The incoming track is stretched to the tempo of
 * the outgoing one and kept in step with it, the bass changes hands in the middle, and after the
 * overlap the tempo returns to normal over a few bars.
 */
export interface MixSlot {
  media: HTMLAudioElement; gain: GainNode; bass?: BiquadFilterNode;
  /** Speed chosen by the listener, and what the mix multiplies it by. */
  rate: number; stretch: number; waiting: boolean;
}
const POINTS = 256, CUT = -40, BASS = 180, STEP = 40, RETURN_BEATS = 32;
/** A stretched track sounds this much ahead of the time its element reports. */
const STRETCH_LEAD = .014;
/** Follow the other track by speed; a bigger distance is jumped while the track is still quiet. */
const FOLLOW = .05, JUMP = .09, QUIET = .2;

const smooth = (from: number, to: number, x: number) => { const t = Math.max(0, Math.min(1, (x - from) / (to - from))); return t * t * (3 - 2 * t); };
/** Levels at a moment of the overlap (0…1): gains of both tracks, and their bass in dB. */
export function envelope(x: number, beat: number) {
  return { from: Math.cos(Math.PI / 2 * smooth(.45, 1, x)), to: Math.sin(Math.PI / 2 * smooth(0, .5, x)), fromBass: CUT * smooth(.5 - beat, .5, x), toBass: CUT * (1 - smooth(.5 - beat / 2, .5, x)) };
}
export function setStretch(slot: MixSlot, stretch: number) {
  slot.stretch = stretch; slot.media.playbackRate = slot.rate * stretch;
}
export function clearBass(slot: MixSlot, now: number) { if (slot.bass) { slot.bass.gain.cancelScheduledValues(now); slot.bass.gain.setValueAtTime(0, now); } }
function bass(context: BaseAudioContext, slot: MixSlot, output: AudioNode) {
  if (slot.bass) return slot.bass;
  const filter = slot.bass = context.createBiquadFilter(); filter.type = 'lowshelf'; filter.frequency.value = BASS; filter.gain.value = 0;
  slot.gain.disconnect(); slot.gain.connect(filter).connect(output);
  return filter;
}

/** Starts the overlap; returns what stops keeping the tracks in step (levels already scheduled stay). */
export function startMix(context: AudioContext, output: AudioNode, from: MixSlot, to: MixSlot, mix: Mix, start: (position: number) => void, note: (event: string, detail: Record<string, number>) => void = () => {}): () => void {
  const passed = () => from.media.currentTime - mix.at, lead = Math.abs(mix.ratio - 1) > .001 ? STRETCH_LEAD : 0, expected = () => Math.max(0, mix.from + passed() / mix.ratio - lead);
  const began = Math.max(0, passed()) / mix.seconds, now = context.currentTime, length = Math.max(.1, mix.seconds * (1 - began) / from.rate), beat = mix.beat / mix.seconds;
  const curves = { from: new Float32Array(POINTS), to: new Float32Array(POINTS), fromBass: new Float32Array(POINTS), toBass: new Float32Array(POINTS) };
  for (let index = 0; index < POINTS; index++) { const level = envelope(began + (1 - began) * index / (POINTS - 1), beat); for (const key of ['from', 'to', 'fromBass', 'toBass'] as const) curves[key][index] = level[key]; }
  for (const [param, curve] of [[from.gain.gain, curves.from], [to.gain.gain, curves.to], [bass(context, from, output).gain, curves.fromBass], [bass(context, to, output).gain, curves.toBass]] as const) { param.cancelScheduledValues(now); param.setValueCurveAtTime(curve, now, length); }
  to.media.preservesPitch = to.rate === 1 || to.media.preservesPitch;
  const tempo = 1 / mix.ratio; setStretch(to, tempo); start(expected());
  let average: number | undefined, samples = 0, settled = false, returning = 0, stopped = false;
  const timer = setInterval(() => {
    if (to.media.paused || from.media.paused && from.media.readyState && !from.media.ended && !returning) return;
    if (returning || passed() >= mix.seconds || from.media.ended || !from.media.readyState) {
      returning ||= to.media.currentTime;
      const beats = (to.media.currentTime - returning) * mix.ratio / mix.beat, progress = Math.min(1, Math.max(0, beats / RETURN_BEATS));
      setStretch(to, tempo + (1 - tempo) * progress); if (progress === 1) stop(); return;
    }
    if (to.waiting || to.media.seeking || from.waiting || to.media.readyState < 3) { samples = 0; average = undefined; return; }
    const error = to.media.currentTime - expected();
    average = average === undefined ? error : average + (error - average) * .25; samples++;
    if (Math.abs(average) > JUMP && samples >= 3 && passed() / mix.seconds < QUIET) { to.media.currentTime = expected() + .04; samples = 0; average = undefined; return; }
    if (samples < 4) return;
    if (!settled && Math.abs(average) < .004) { settled = true; note('mix.settled', { after: Math.round(passed() * 1000) }); }
    // Once in step only slow drift is corrected, too little to be heard.
    const limit = settled ? .004 : FOLLOW, correction = Math.abs(average) < .002 ? 0 : Math.max(-limit, Math.min(limit, average * 1.5));
    setStretch(to, tempo * (1 - correction));
  }, STEP);
  function stop() { if (stopped) return; stopped = true; clearInterval(timer); }
  return stop;
}
