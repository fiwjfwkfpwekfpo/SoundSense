import type { MotionParameters } from '../schema';
import { gestureSpring } from './drag';
import { createSpring } from './spring';

/** The incoming and outgoing cards share one spring, so their edges stay together. */
export function cardSwipe(element: () => HTMLElement | undefined, parameters: () => MotionParameters) {
  let outgoing: HTMLElement | undefined;
  let separation = 0;
  let y = 0;
  function paint(x: number) {
    const node = element();
    if (node) node.style.transform = x || y ? `translate(${x}px, ${y}px)` : '';
    if (outgoing) outgoing.style.transform = `translateX(${x - separation}px)`;
  }
  const horizontal = createSpring(0, paint);
  const vertical = createSpring(0, value => { y = value; paint(horizontal.value); });
  function dropOld() { outgoing?.remove(); outgoing = undefined; }
  function grab() {
    dropOld(); horizontal.stop(); vertical.stop();
    return { x: horizontal.value, y };
  }
  function settle(vx: number, vy: number) {
    const spring = gestureSpring(parameters());
    horizontal.to(0, spring, vx, dropOld);
    vertical.to(0, spring, vy);
  }
  function swap(direction: 1 | -1, velocity: number, change: () => boolean) {
    const node = element();
    if (!node) return;
    const config = gestureSpring(parameters());
    if (!config.response) { change(); horizontal.set(0); vertical.set(0); return; }
    const previous = node.cloneNode(true) as HTMLElement;
    separation = direction * node.offsetWidth;
    if (change()) {
      previous.classList.add('mini-outgoing');
      previous.setAttribute('aria-hidden', 'true'); previous.setAttribute('inert', '');
      previous.removeAttribute('data-testid');
      previous.querySelectorAll('[data-testid]').forEach(item => item.removeAttribute('data-testid'));
      previous.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
      node.parentElement?.append(previous);
      outgoing = previous;
      horizontal.set(horizontal.value + separation, velocity);
    }
    horizontal.to(0, config, velocity, dropOld);
    vertical.to(0, config);
  }
  return { grab, moveX: horizontal.set, moveY: vertical.set, settle, swap, destroy: grab };
}
