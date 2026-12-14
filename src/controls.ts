import { maxX, maxY, mergeAlong } from './rect';
import type { Edge, Rect } from './types';

// How the strip where the system puts its controls (the iPhone Duo's vertical bar, an Android caption bar) is laid
// out, the same way on every platform.

/** The gap the system leaves between the control buttons in a strip. */
export const SYSTEM_CONTROL_ITEM_GAP = 8;

/** How many `itemSize` buttons fit in a stretch `span` long, `SYSTEM_CONTROL_ITEM_GAP` apart. */
export function slotsAcross(span: number, itemSize: number): number {
  if (itemSize <= 0 || span < itemSize) return 0;
  return Math.floor(
    (span + SYSTEM_CONTROL_ITEM_GAP) / (itemSize + SYSTEM_CONTROL_ITEM_GAP)
  );
}

/**
 * What's taken and what's free along a strip on `edge`. `taken` are the frames of what the system (and the app) has
 * there, across the strip's depth. `occupied` lists them from start to end, with any that overlap one another (a
 * button of your own on top of the system's) as one, and `free` is every stretch between them.
 */
export function layOutStrip(
  edge: Edge,
  strip: Rect,
  taken: readonly Rect[],
  itemSize: number
): { occupied: Rect[]; free: Rect[]; availableSlots: number } {
  const horizontal = edge === 'top' || edge === 'bottom';
  const stretch = (from: number, to: number): Rect =>
    horizontal
      ? { x: from, y: strip.y, width: to - from, height: strip.height }
      : { x: strip.x, y: from, width: strip.width, height: to - from };
  const occupied = mergeAlong(edge, taken, false);
  const free: Rect[] = [];
  let start = horizontal ? strip.x : strip.y;
  const end = horizontal ? maxX(strip) : maxY(strip);
  for (const frame of occupied) {
    const from = horizontal ? frame.x : frame.y;
    if (from > start) free.push(stretch(start, Math.min(from, end)));
    start = Math.max(start, horizontal ? maxX(frame) : maxY(frame));
  }
  if (start < end) free.push(stretch(start, end));
  const availableSlots = free.reduce(
    (sum, rect) =>
      sum + slotsAcross(horizontal ? rect.width : rect.height, itemSize),
    0
  );
  return { occupied, free, availableSlots };
}
