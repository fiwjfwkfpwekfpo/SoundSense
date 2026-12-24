import type { AppApi } from '../../core/api';

/** The icon a plugin ships, as an address for <img>: its SVG never becomes part of the page. */
export function pluginIcon(api: AppApi, id: string): string | undefined {
  const svg = api.plugins?.getIcon(id);
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : undefined;
}
