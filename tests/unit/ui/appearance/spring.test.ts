import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpring, sampleSpring, springConfig } from '../../../../src/ui/appearance/motion/spring';
import { pointerSpeed } from '../../../../src/ui/appearance/motion/drag';

const spring = { response: .23, damping: .65 };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('gesture springs', () => {
  it.each([.42, 1])('keeps position and velocity across frame boundaries at damping %s', damping => {
    const config = { ...spring, damping };
    const first = sampleSpring(-105, -750, 0, .071, config);
    const continued = sampleSpring(first.value, first.velocity, 0, .039, config);
    const combined = sampleSpring(-105, -750, 0, .110, config);
    expect(continued.value).toBeCloseTo(combined.value, 9);
    expect(continued.velocity).toBeCloseTo(combined.velocity, 9);
  });

  it('retargets from the displayed state, settles only the latest target, and snaps when motion is off', () => {
    const frames = new Map<number, FrameRequestCallback>();
    let time = 0, id = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => time);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++id, cb); return id; });
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => frames.delete(handle));
    function next(now: number) { time = now; const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(cb => cb(now)); }
    const render = vi.fn(), old = vi.fn(), current = vi.fn(), channel = createSpring(-60, render);
    channel.to(40, spring, -310, old);
    next(45);
    const origin = channel.value, velocity = channel.velocity;
    channel.to(0, spring, undefined, current);
    expect(channel.value).toBe(origin);
    expect(channel.velocity).toBe(velocity);
    next(62);
    expect(channel.value).toBeCloseTo(sampleSpring(origin, velocity, 0, .017, spring).value);
    next(2000);
    expect(channel.value).toBe(0);
    expect(current).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
    channel.to(90, springConfig(0, spring));
    expect(channel.value).toBe(90);
    expect(channel.velocity).toBe(0);
    expect(frames.size).toBe(0);
  });

  it('measures release in px/s and discards a fling when the pointer pauses', () => {
    const tracker = pointerSpeed(0, 0);
    tracker.move(-100, 50);
    expect(tracker.release(50)).toBeLessThan(-1400);
    expect(Math.abs(tracker.release(400))).toBeLessThan(3);
  });
});
