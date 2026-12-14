import type { Edge, Rect } from './types';

// Rectangle math shared by the geometry of every platform, and the tolerances it compares with. Each tolerance has
// one role; reuse the constant for that role rather than writing the number again.

export const EDGES: readonly Edge[] = ['top', 'right', 'bottom', 'left'];

export const OPPOSITE: Readonly<Record<Edge, Edge>> = {
  top: 'bottom',
  right: 'left',
  bottom: 'top',
  left: 'right',
};

/**
 * How close, in points, a frame has to come to an edge, a band or another frame to count as touching it. UIKit lays
 * things out on a sub-point grid (a camera at y 29.33) and rounds the frames it reports, so frames that line up can
 * be a fraction of a point apart.
 */
export const EDGE_TOLERANCE = 1;

/**
 * How far apart, in points, two values that should be the same can be after the native side converts them (pixels to
 * dp on Android, view to view on iOS) or after floating-point arithmetic: a frame inside a band up to rounding, a
 * view that moved by exactly the padding it was given.
 */
export const ROUNDING_TOLERANCE = 0.5;

/** Below this, in points, two measurements are the same for the purpose of re-rendering. The native views use it too. */
export const EQUALITY_EPSILON = 0.25;

/**
 * Floating-point noise, in points, when checking whether a view's content already clears a region it is level with.
 * Kept tiny: a view padded to exactly the region's edge clears it, one a fraction of a point short doesn't.
 */
export const CLEARANCE_TOLERANCE = 0.01;

export const maxX = (r: Rect) => r.x + r.width;
export const maxY = (r: Rect) => r.y + r.height;

/** Also counts a fold line crossing a rectangle. Touching edges don't count. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < maxX(b) && b.x < maxX(a) && a.y < maxY(b) && b.y < maxY(a);
}

export function contains(outer: Rect, inner: Rect, tolerance = 0): boolean {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    maxX(inner) <= maxX(outer) + tolerance &&
    maxY(inner) <= maxY(outer) + tolerance
  );
}

/** The part the two rectangles share, or `null` when they share no area. */
export function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(maxX(a), maxX(b)) - x;
  const height = Math.min(maxY(a), maxY(b)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * The part of `r` inside `bounds`, like {@link intersection}, except that a line (no width or no height, such as a fold
 * without a hinge) that crosses `bounds` is kept as the part of it inside them. A line along their outer edge isn't.
 */
export function clip(r: Rect, bounds: Rect): Rect | null {
  const x = Math.max(r.x, bounds.x);
  const y = Math.max(r.y, bounds.y);
  const width = Math.min(maxX(r), maxX(bounds)) - x;
  const height = Math.min(maxY(r), maxY(bounds)) - y;
  if (width < 0 || height < 0 || (width === 0 && height === 0)) return null;
  if (width === 0 && (x <= bounds.x || x >= maxX(bounds))) return null;
  if (height === 0 && (y <= bounds.y || y >= maxY(bounds))) return null;
  return { x, y, width, height };
}

export function expand(r: Rect, by: number): Rect {
  return {
    x: r.x - by,
    y: r.y - by,
    width: r.width + by * 2,
    height: r.height + by * 2,
  };
}

/** The full-length band a safe-area inset covers on one edge. */
export function bandRect(
  edge: Edge,
  size: number,
  width: number,
  height: number
): Rect {
  switch (edge) {
    case 'top':
      return { x: 0, y: 0, width, height: size };
    case 'bottom':
      return { x: 0, y: height - size, width, height: size };
    case 'left':
      return { x: 0, y: 0, width: size, height };
    case 'right':
      return { x: width - size, y: 0, width: size, height };
  }
}

/** A copy with only the rectangle's own fields, without anything else the value carries (an owner, `active`). */
export function rectOf(r: Rect): Rect {
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/** Preserve metadata such as system bar ownership and fold activity across changes of origin. */
export function translate<T extends Rect>(r: T, dx: number, dy: number): T {
  return { ...r, x: r.x + dx, y: r.y + dy };
}

/** The part of `band` level with `frame` along its edge, across the band's whole depth. */
export function acrossBand(edge: Edge, band: Rect, frame: Rect): Rect | null {
  const clipped = intersection(frame, band);
  if (!clipped) return null;
  return edge === 'top' || edge === 'bottom'
    ? { x: clipped.x, y: band.y, width: clipped.width, height: band.height }
    : { x: band.x, y: clipped.y, width: band.width, height: clipped.height };
}

/**
 * Frames along a band on `edge`, sorted along it, with the ones that overlap merged into one, and those that only
 * touch too unless `touching` is `false`. The frames span the band's depth, as {@link acrossBand} makes them.
 */
export function mergeAlong(
  edge: Edge,
  frames: readonly Rect[],
  touching = true
): Rect[] {
  const horizontal = edge === 'top' || edge === 'bottom';
  const start = (r: Rect) => (horizontal ? r.x : r.y);
  const end = (r: Rect) => (horizontal ? maxX(r) : maxY(r));
  const sorted = [...frames].sort((a, b) => start(a) - start(b));
  const out: Rect[] = [];
  for (const frame of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      (touching ? start(frame) <= end(last) : start(frame) < end(last))
    ) {
      const to = Math.max(end(last), end(frame));
      out[out.length - 1] = horizontal
        ? { ...last, width: to - last.x }
        : { ...last, height: to - last.y };
    } else {
      out.push(frame);
    }
  }
  return out;
}
