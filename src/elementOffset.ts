import {
  computeElementInsets,
  floatingExits,
  visibleArea,
  type ElementInsetsOptions,
} from './elementInsets';
import {
  CLEARANCE_TOLERANCE,
  EDGES,
  expand,
  intersection,
  maxX,
  maxY,
  overlaps,
} from './rect';
import { DEFAULT_AVOID, isAvoided, normalizeSpacing } from './avoidance';
import type { Edge, EdgeInsets, Rect, SafeAreaRegion } from './types';

function offset(dx: number, dy: number): EdgeInsets {
  return {
    left: Math.max(0, dx),
    right: Math.max(0, -dx),
    top: Math.max(0, dy),
    bottom: Math.max(0, -dy),
  };
}

/**
 * Test contact on the visible box, but translate the real edges. For a static scroller the caller has already
 * replaced the scrolling extent with the swept viewport. This keeps scroll position out of the displacement.
 *
 * Usually a single inward move clears the element. On collision, each axis of a shortest clear translation
 * is either zero or flush with an obstacle. Check those pairs against every active region, including ones
 * missed at the original position. Prefer retaining the visible extent, then shortest distance, then positive
 * y and positive x. If no clear position leaves any of the element visible, retain the bounded inset result.
 */
export function computeElementOffset(
  element: Rect,
  regions: readonly SafeAreaRegion[],
  options: ElementInsetsOptions
): EdgeInsets {
  const initial = computeElementInsets(element, regions, options);
  if (!(initial.left || initial.right || initial.top || initial.bottom))
    return initial;
  const visible = visibleArea(options);
  const clipped = intersection(element, visible);
  if (!clipped) return initial;

  const edges = options.edges ?? EDGES;
  const spacing = normalizeSpacing(options.spacing);
  const allowed = new Set<Edge>();
  const active: Rect[] = [];
  let contacts = 0;
  for (const region of regions) {
    if (!isAvoided(region, options.avoid ?? DEFAULT_AVOID)) continue;
    const frame = spacing > 0 ? expand(region.frame, spacing) : region.frame;
    if (!overlaps(frame, visible)) continue;
    const exits = region.edge
      ? region.side
        ? [region.edge, region.side]
        : [region.edge]
      : floatingExits(region);
    const directions = exits.filter((edge) => edges.includes(edge));
    if (!directions.length) continue;
    for (const direction of directions) allowed.add(direction);
    if (overlaps(frame, clipped)) contacts++;
    active.push(frame);
  }
  const tolerance = CLEARANCE_TOLERANCE;
  const clears = (dx: number, dy: number) =>
    !active.some(
      (frame) =>
        element.x + dx < maxX(frame) - tolerance &&
        maxX(element) + dx > frame.x + tolerance &&
        element.y + dy < maxY(frame) - tolerance &&
        maxY(element) + dy > frame.y + tolerance
    );
  const keepsExtent = (dx: number, dy: number) =>
    element.x + dx >= Math.min(element.x, visible.x) - tolerance &&
    maxX(element) + dx <= Math.max(maxX(element), maxX(visible)) + tolerance &&
    element.y + dy >= Math.min(element.y, visible.y) - tolerance &&
    maxY(element) + dy <= Math.max(maxY(element), maxY(visible)) + tolerance;
  // With several choices, the greedy padding pass can be order-dependent. Compare all exits instead.
  if (contacts === 1 || allowed.size === 1) {
    const dx = initial.left
      ? initial.left + (clipped.x - element.x)
      : initial.right
        ? -initial.right - (maxX(element) - maxX(clipped))
        : 0;
    const dy = initial.top
      ? initial.top + (clipped.y - element.y)
      : initial.bottom
        ? -initial.bottom - (maxY(element) - maxY(clipped))
        : 0;
    if (keepsExtent(dx, dy) && clears(dx, dy)) return offset(dx, dy);
  }

  const xs = new Set([0]);
  const ys = new Set([0]);
  for (const frame of active) {
    if (allowed.has('left') && maxX(frame) > element.x)
      xs.add(maxX(frame) - element.x);
    if (allowed.has('right') && frame.x < maxX(element))
      xs.add(frame.x - maxX(element));
    if (allowed.has('top') && maxY(frame) > element.y)
      ys.add(maxY(frame) - element.y);
    if (allowed.has('bottom') && frame.y < maxY(element))
      ys.add(frame.y - maxY(element));
  }

  let bestX = 0;
  let bestY = 0;
  let bestDistance = Infinity;
  let bestKeeps = false;
  for (const dx of xs) {
    if (element.x + dx >= maxX(visible) || maxX(element) + dx <= visible.x)
      continue;
    for (const dy of ys) {
      if (
        (!dx && !dy) ||
        element.y + dy >= maxY(visible) ||
        maxY(element) + dy <= visible.y
      )
        continue;
      const keeps = keepsExtent(dx, dy);
      if (!keeps && bestKeeps) continue;
      const distance = Math.round(Math.hypot(dx, dy) / tolerance);
      if (
        keeps === bestKeeps &&
        (distance > bestDistance ||
          (distance === bestDistance &&
            (dy < bestY || (dy === bestY && dx <= bestX))))
      )
        continue;
      if (!clears(dx, dy)) continue;
      bestX = dx;
      bestY = dy;
      bestDistance = distance;
      bestKeeps = keeps;
    }
  }
  return bestDistance === Infinity ? initial : offset(bestX, bestY);
}
