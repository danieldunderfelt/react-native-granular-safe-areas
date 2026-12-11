import { useCallback, useRef } from 'react';
import { followsOwnPadding } from './geometry';
import type { Edge, EdgeInsets, Rect } from './types';

/**
 * Keeps a `mode="padding"` view sized by its content from chasing its own padding. Such a view grows by the padding it
 * gets, towards the region it avoids, so measuring the grown box asks for more padding, which grows it more, and so on.
 *
 * Returns a function that takes each new measurement: where the view is (`rect`, in the provider's coordinates), the
 * store version it was measured against, the insets the view has applied, the insets it measured, and whether it
 * applies them as padding (`hold`; otherwise the measurement is only kept to compare the next one with). It gives back
 * the insets to apply: on an axis where the view grew by exactly the padding it last got, the padding it has, and a
 * warning in development builds. Growing is fine when the box grew away from the region (a bar pinned to the bottom
 * grows upwards): the padding still moves its content, and the result doesn't change. Measurements are only compared
 * against the same regions and provider layout: across a change (unfolding, rotating) the view moves and resizes for
 * reasons that have nothing to do with its own padding.
 */
export function useContentSizeGuard() {
  const last = useRef<{
    rect: Rect;
    applied: EdgeInsets;
    version: number;
  } | null>(null);
  const warned = useRef(false);
  return useCallback(
    (
      rect: Rect,
      version: number,
      applied: EdgeInsets,
      next: EdgeInsets,
      hold: boolean
    ): EdgeInsets => {
      const previous = last.current?.version === version ? last.current : null;
      last.current = { rect, applied, version };
      if (!hold || !previous) return next;
      const settled = (a: Edge, b: Edge) =>
        Math.abs(next[a] - applied[a]) < 0.25 &&
        Math.abs(next[b] - applied[b]) < 0.25;
      const follows = (edge: Edge) =>
        followsOwnPadding(previous, rect, applied, edge);
      const horizontal =
        (follows('left') || follows('right')) && !settled('left', 'right');
      const vertical =
        (follows('top') || follows('bottom')) && !settled('top', 'bottom');
      if (!horizontal && !vertical) return next;
      if (typeof __DEV__ !== 'undefined' && __DEV__ && !warned.current) {
        warned.current = true;
        console.warn(
          `react-native-granular-safe-areas: a view padded with its insets (mode="padding") is sized by its content ${
            horizontal ? 'horizontally' : 'vertically'
          }, so padding can't move its content. Use mode="offset" for it. Element: ${JSON.stringify(rect)}.`
        );
      }
      return {
        top: vertical ? applied.top : next.top,
        right: horizontal ? applied.right : next.right,
        bottom: vertical ? applied.bottom : next.bottom,
        left: horizontal ? applied.left : next.left,
      };
    },
    []
  );
}
