/** Response is the natural period in seconds, damping is a fraction of critical damping. */
export interface SpringConfig { response: number; damping: number }

const defaultSpring: SpringConfig = { response: 2 * Math.PI / Math.hypot(7, 10), damping: 7 / Math.hypot(7, 10) };

export function springConfig(durationMs: number, spring?: SpringConfig): SpringConfig {
  return { response: durationMs > 0 ? spring?.response ?? defaultSpring.response * durationMs / 1000 : 0, damping: spring?.damping ?? defaultSpring.damping };
}

/** Closed-form motion of a damped oscillator, independent of display refresh rate. */
export function sampleSpring(value: number, velocity: number, target: number, seconds: number, config: SpringConfig) {
  if (config.response <= 0) return { value: target, velocity: 0 };
  const frequency = 2 * Math.PI / config.response;
  const damping = Math.max(.01, Math.min(1, config.damping));
  const decay = damping * frequency;
  const displacement = value - target;
  const coefficient = velocity + decay * displacement;
  const pulse = frequency * Math.sqrt(1 - damping * damping);
  const sine = pulse ? Math.sin(pulse * seconds) / pulse : seconds;
  const cosine = Math.cos(pulse * seconds);
  const envelope = Math.exp(-decay * seconds);
  const offset = displacement * cosine + coefficient * sine;
  return {
    value: target + envelope * offset,
    velocity: envelope * (coefficient * cosine - displacement * pulse * pulse * sine - decay * offset),
  };
}

export function springProgress(t: number, durationMs: number, config: SpringConfig): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return sampleSpring(0, 0, 1, t * durationMs / 1000, config).value;
}

/** One scalar channel. A new target inherits the last displayed position and velocity. */
export function createSpring(initial: number, render: (value: number) => void) {
  let value = initial, velocity = 0, frame: number | undefined;
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
  function set(position: number, speed = 0) {
    stop(); value = position; velocity = speed; render(value);
  }
  function to(target: number, config: SpringConfig, releaseVelocity = velocity, onsettled?: () => void) {
    stop();
    const origin = value, start = performance.now();
    velocity = releaseVelocity;
    if (config.response <= 0 || (origin === target && !velocity)) {
      set(target); onsettled?.(); return;
    }
    const epsilon = .001 * Math.max(1, Math.abs(target - origin), Math.abs(releaseVelocity) * config.response);
    function advance(now: number) {
      const state = sampleSpring(origin, releaseVelocity, target, Math.max(0, now - start) / 1000, config);
      value = state.value; velocity = state.velocity;
      if (Math.abs(value - target) <= epsilon && Math.abs(velocity) * config.response <= epsilon) {
        set(target); onsettled?.(); return;
      }
      frame = requestAnimationFrame(advance);
      render(value);
    }
    frame = requestAnimationFrame(advance);
  }
  return { get value() { return value; }, get velocity() { return velocity; }, set, to, stop };
}

/**
 * A spring to zero as one Web Animation per element. The compositor plays it, so it stays
 * smooth while the page is busy with the change that follows the gesture.
 */
export function animateSpring(origin: number, velocity: number, config: SpringConfig, parts: readonly (readonly [Element, (value: number) => Keyframe])[], onsettled: () => void) {
  const step = 1000 / 60, epsilon = .001 * Math.max(1, Math.abs(origin), Math.abs(velocity) * config.response), values = [origin];
  while (values.length < 240) {
    const state = sampleSpring(origin, velocity, 0, values.length * step / 1000, config);
    if (Math.abs(state.value) <= epsilon && Math.abs(state.velocity) * config.response <= epsilon) break;
    values.push(state.value);
  }
  values.push(0);
  const animations = parts.map(([element, frame]) => {
    const animation = element.animate(values.map(frame), { duration: (values.length - 1) * step, fill: 'both' });
    // The origin is already on the screen: start from the frame after it.
    animation.currentTime = step;
    return animation;
  });
  let running = true;
  const stop = () => { running = false; for (const animation of animations) animation.cancel(); };
  void animations[0]!.finished.then(() => { if (running) { onsettled(); stop(); } }).catch(() => {});
  return { get value() { return running ? sampleSpring(origin, velocity, 0, Number(animations[0]!.currentTime ?? 0) / 1000, config).value : 0; }, stop };
}
