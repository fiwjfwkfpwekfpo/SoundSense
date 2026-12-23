export interface Resources {
  hidden: boolean; dom: number; images: number; canvases: number; canvasMb: number; videos: number; videosPlaying: number;
  animations: number; animated: string; heapMb: number | null;
}

const nameOf = (animation: Animation) => {
  const css = (animation as Animation & { animationName?: string; transitionProperty?: string });
  if (css.animationName) return css.animationName.replace(/^svelte-\w+-/, '');
  const target = (animation.effect as KeyframeEffect | null)?.target;
  return css.transitionProperty ?? `${target?.tagName.toLowerCase() ?? 'none'}${[...target?.classList ?? []].filter(name => !name.startsWith('svelte-')).slice(0, 1).map(name => `.${name}`).join('')}`;
};

/** What the page holds and keeps moving at this moment. Read on request; nothing is observed in between. */
export function readResources(): Resources {
  const running = document.getAnimations().filter(animation => animation.playState === 'running'), names = new Map<string, number>();
  for (const animation of running) { const name = nameOf(animation); names.set(name, (names.get(name) ?? 0) + 1); }
  const canvases = [...document.querySelectorAll('canvas')], videos = [...document.querySelectorAll('video')];
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  return {
    hidden: document.hidden, dom: document.getElementsByTagName('*').length, images: document.images.length,
    canvases: canvases.length, canvasMb: Math.round(canvases.reduce((sum, canvas) => sum + canvas.width * canvas.height * 4, 0) / 104857.6) / 10,
    videos: videos.length, videosPlaying: videos.filter(video => !video.paused).length,
    animations: running.length, animated: [...names].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, count]) => `${name}:${count}`).join(' '),
    heapMb: heap ? Math.round(heap / 1048576) : null,
  };
}

/** Animation frames requested by scripts during `ms`: zero means that no loop is running. */
export function countFrameRequests(ms = 1000, ignore?: FrameRequestCallback): Promise<number> {
  const request = window.requestAnimationFrame;
  let count = 0;
  const counted: typeof request = callback => { if (callback !== ignore) count++; return request.call(window, callback); };
  window.requestAnimationFrame = counted;
  return new Promise(resolve => setTimeout(() => { if (window.requestAnimationFrame === counted) window.requestAnimationFrame = request; resolve(count); }, ms));
}
