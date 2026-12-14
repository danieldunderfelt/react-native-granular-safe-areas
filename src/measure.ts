import type { HostInstance } from 'react-native';
import type { EdgeInsets, Rect } from './types';

/** Where a host view is on screen, or `null` where it can't be measured synchronously. */
export function measureRect(node: HostInstance | null): Rect | null {
  if (!node || typeof node.getBoundingClientRect !== 'function') return null;
  const { x, y, width, height } = node.getBoundingClientRect();
  return { x, y, width, height };
}

/** Read intermediate CSS padding during a measured animation. Native hosts guard before dispatch. */
export function renderedPadding(node: HostInstance): EdgeInsets | undefined {
  const host = node as unknown as {
    ownerDocument?: {
      defaultView?: { getComputedStyle(node: unknown): Record<string, string> };
    };
  };
  const style = host.ownerDocument?.defaultView?.getComputedStyle(node);
  if (!style) return undefined;
  const top = parseFloat(style.paddingTop ?? '');
  const right = parseFloat(style.paddingRight ?? '');
  const bottom = parseFloat(style.paddingBottom ?? '');
  const left = parseFloat(style.paddingLeft ?? '');
  return [top, right, bottom, left].every(Number.isFinite)
    ? { top, right, bottom, left }
    : undefined;
}
