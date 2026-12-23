import { bandFrequencies, defaultEffects, type AudioEffects } from '../../core/audio/audio-effects';

/** Insert the effects only when audible. Dry playback keeps one direct connection and no filter processing. */
export function createToneStage(context: BaseAudioContext, input: AudioNode, output: AudioNode) {
  let filters: BiquadFilterNode[] = [];
  let reverbs: { delay: DelayNode; feedback: GainNode; damping: BiquadFilterNode }[] = [];
  let wet: GainNode | undefined;
  let tone: AudioNode = input;
  input.connect(output);
  function disconnect() {
    input.disconnect();
    for (const filter of filters) filter.disconnect();
    for (const tap of reverbs) { tap.delay.disconnect(); tap.feedback.disconnect(); tap.damping.disconnect(); }
    wet?.disconnect(); filters = []; reverbs = []; wet = undefined; tone = input;
  }
  function apply(settings?: AudioEffects) {
    const { bands, room, mix } = settings ?? defaultEffects;
    const eq = bands.some(gain => gain !== 0), reverb = mix > 0;
    if (eq !== !!filters.length || reverb !== !!wet) {
      disconnect();
      if (eq) {
        for (const frequency of bandFrequencies) {
          const filter = context.createBiquadFilter(); filter.type = 'peaking';
          filter.frequency.value = Math.min(frequency, context.sampleRate * .49); filter.Q.value = Math.SQRT2;
          tone.connect(filter); tone = filter; filters.push(filter);
        }
      }
      tone.connect(output);
      if (reverb) {
        wet = context.createGain(); wet.connect(output);
        // Parallel damped combs with different lengths create a diffuse decay without rebuilding impulse responses.
        for (const ms of [29.7, 37.1, 41.1, 43.7]) {
          const delay = context.createDelay(.1), feedback = context.createGain(), damping = context.createBiquadFilter();
          delay.delayTime.value = ms / 1000; damping.type = 'lowpass'; damping.frequency.value = 4900;
          tone.connect(delay); delay.connect(wet); delay.connect(damping).connect(feedback).connect(delay);
          reverbs.push({ delay, feedback, damping });
        }
      }
    }
    const now = context.currentTime;
    filters.forEach((filter, index) => filter.gain.setTargetAtTime(bands[index] ?? 0, now, .02));
    if (wet) {
      wet.gain.setTargetAtTime(mix * .25, now, .02);
      for (const tap of reverbs) tap.feedback.gain.setTargetAtTime(.32 + room * .49, now, .04);
    }
  }
  return { apply, disconnect };
}
