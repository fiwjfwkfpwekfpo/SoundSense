import type { MotionParameters } from '../schema';
import { createSpring, springConfig } from './spring';

export function gestureSpring(group: MotionParameters) {
  const instant = matchMedia('(prefers-reduced-motion: reduce)').matches || group.effect === 'none';
  return springConfig(instant ? 0 : group.duration, group.spring);
}

/** Pointer velocity in px/s. Pausing before release dissipates a stale fling. */
export function pointerSpeed(position: number, time: number) {
  let previous = position, lastTime = time, speed = 0;
  return {
    move(next: number, now: number) {
      const dt = Math.max(1, now - lastTime);
      const measured = Math.max(-3000, Math.min(3000, (next - previous) / dt * 1000));
      speed = speed * Math.exp(-dt / 30) + measured * (1 - Math.exp(-dt / 30));
      previous = next; lastTime = now;
      return speed;
    },
    release(now: number) { return speed * Math.exp(-Math.max(0, now - lastTime) / 50); },
  };
}

/** A dragged surface can be grabbed while it is settling in either direction. */
export function dismissDrag(element: () => HTMLElement, group: () => MotionParameters, dismiss: () => void) {
  let origin = 0;
  const spring = createSpring(0, y => {
    const node = element();
    node.style.translate = y > 0 ? `0 ${y}px` : '';
    node.toggleAttribute('data-dragging-down', y > .1);
  });
  return {
    begin() { spring.stop(); origin = spring.value; },
    move(offset: number, speed: number) { spring.set(Math.max(0, origin + offset), speed); },
    release(commit: boolean, speed = spring.velocity) {
      const node = element();
      if (!commit && spring.value === 0) { spring.set(0); return; }
      const destination = commit ? node.offsetHeight : 0;
      spring.to(destination, gestureSpring(group()), speed, () => {
        if (commit && node.isConnected && !node.hasAttribute('data-motion-exiting')) {
          node.dataset.dragDismissed = '';
          dismiss();
        }
      });
    },
    stop: spring.stop,
  };
}
