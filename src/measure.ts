import type { HostInstance } from 'react-native';
import type { Rect } from './types';

/** Where a host view is on screen, or `null` where it can't be measured synchronously. */
export function measureRect(node: HostInstance | null): Rect | null {
  if (!node || typeof node.getBoundingClientRect !== 'function') return null;
  const { x, y, width, height } = node.getBoundingClientRect();
  return { x, y, width, height };
}
