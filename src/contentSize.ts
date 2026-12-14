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
    next: EdgeInsets;
    horizontal: boolean;
    vertical: boolean;
  } | null>(null);
  const warned = useRef(false);
  return useCallback(
    (
      rect: Rect,
      version: number,
      applied: EdgeInsets,
      next: EdgeInsets,
      hold: boolean,
      rendered: EdgeInsets = applied
    ): EdgeInsets => {
      const previous = last.current?.version === version ? last.current : null;
      const sample = {
        rect,
        applied: rendered,
        version,
        next,
        horizontal: false,
        vertical: false,
      };
      last.current = sample;
      if (!hold || !previous) return next;
      const settled = (a: Edge, b: Edge) =>
        Math.abs(next[a] - applied[a]) < 0.25 &&
        Math.abs(next[b] - applied[b]) < 0.25;
      const follows = (edge: Edge) =>
        followsOwnPadding(previous, rect, rendered, edge);
      // Repeated reports for a settled frame must not restart the feedback loop.
      const unchanged = (a: Edge, b: Edge) =>
        next[a] === previous.next[a] &&
        next[b] === previous.next[b] &&
        rendered[a] === previous.applied[a] &&
        rendered[b] === previous.applied[b];
      const horizontal =
        !settled('left', 'right') &&
        (follows('left') ||
          follows('right') ||
          (previous.horizontal &&
            rect.x === previous.rect.x &&
            rect.width === previous.rect.width &&
            unchanged('left', 'right')));
      const vertical =
        !settled('top', 'bottom') &&
        (follows('top') ||
          follows('bottom') ||
          (previous.vertical &&
            rect.y === previous.rect.y &&
            rect.height === previous.rect.height &&
            unchanged('top', 'bottom')));
      sample.horizontal = horizontal;
      sample.vertical = vertical;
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
