import {
  DEFAULT_AVOID,
  ZERO_INSETS,
  isAvoided,
  normalizeSpacing,
} from './avoidance';
import { foldAxis } from './folds';
import {
  CLEARANCE_TOLERANCE,
  EDGES,
  expand,
  intersection,
  maxX,
  maxY,
  overlaps,
} from './rect';
import type {
  Edge,
  EdgeInsets,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
} from './types';

/** Where an element can be seen: its `visible` area, or else the whole provider. */
export function visibleArea({ bounds, visible }: ElementInsetsOptions): Rect {
  const all = { x: 0, y: 0, width: bounds.width, height: bounds.height };
  return (visible && intersection(visible, all)) ?? (visible ? EMPTY : all);
}

const EMPTY: Rect = Object.freeze({ x: 0, y: 0, width: 0, height: 0 });

export type ElementInsetsOptions = {
  edges?: readonly Edge[];
  avoid?: readonly SafeAreaRegionKind[];
  /** Extra clearance around each region, in points. Negative, `NaN` and infinite values count as 0. */
  spacing?: number;
  /**
   * The element's own padding on each edge (`mode="padding"`). When it already clears a corner region along its
   * primary `edge`, the element skips the sideways exit along `side`.
   */
  padding?: EdgeInsets;
  /** The provider's size. The element is clipped to it first, so the result stays bounded. */
  bounds: { width: number; height: number };
  /**
   * Where the element can be seen at all: inside its clipping ancestors, such as a sheet or a scroll view. Only that
   * part of it counts. Defaults to the whole provider.
   */
  visible?: Rect;
};

/** Physical left is the first choice on a vertical fold and top on a horizontal fold, even in RTL. */
export function floatingExits(region: SafeAreaRegion): readonly Edge[] {
  const axis = region.kind === 'fold' ? foldAxis(region) : null;
  if (axis === 'vertical') return ['left', 'right'];
  if (axis === 'horizontal') return ['top', 'bottom'];
  return EDGES;
}

/**
 * The safe-area insets for one element: on each edge, how far its content has to move in to clear the regions it
 * overlaps. Zero on edges where it overlaps nothing.
 *
 * Evaluated in two passes: edge-hugging and corner regions first, then floating/fold regions (`edge === null`)
 * against the remaining inner box so a fold chooses the wider usable half after subtracting side/vertical insets and
 * respects fold axis constraints (vertical folds move horizontally; horizontal folds move vertically).
 * `GSASafeAreaView.mm` and `GSASafeAreaView.kt` do the same natively; keep them in step.
 */
export function computeElementInsets(
  element: Rect,
  regions: readonly SafeAreaRegion[],
  {
    edges = EDGES,
    avoid = DEFAULT_AVOID,
    spacing: rawSpacing,
    padding = ZERO_INSETS,
    bounds,
    visible,
  }: ElementInsetsOptions
): EdgeInsets {
  const out: EdgeInsets = { ...ZERO_INSETS };
  const spacing = normalizeSpacing(rawSpacing);
  // Clipping makes the result independent of any part of the element that can't be seen, and bounds every inset by
  // the provider's size, so padding applied to an auto-sized element can't keep growing it.
  const el = intersection(element, visibleArea({ bounds, visible }));
  if (!el) return out;

  const floating: { region: SafeAreaRegion; frame: Rect }[] = [];
  for (const region of regions) {
    if (!isAvoided(region, avoid)) continue;
    const frame = spacing > 0 ? expand(region.frame, spacing) : region.frame;
    if (!overlaps(el, frame)) continue;

    if (!region.edge) {
      floating.push({ region, frame });
      continue;
    }

    const need: EdgeInsets = {
      top: maxY(frame) - el.y,
      right: maxX(el) - frame.x,
      bottom: maxY(el) - frame.y,
      left: maxX(frame) - el.x,
    };
    const edge = region.side
      ? cornerExit(
          region.edge,
          region.side,
          element,
          el,
          frame,
          need,
          edges,
          padding,
          spacing
        )
      : region.edge;
    if (!edges.includes(edge)) continue;
    out[edge] = Math.max(out[edge], need[edge]);
  }

  for (const { region, frame } of floating) {
    const inner: Rect = {
      x: el.x + out.left,
      y: el.y + out.top,
      width: el.width - out.left - out.right,
      height: el.height - out.top - out.bottom,
    };
    if (inner.width <= 0 || inner.height <= 0) break;
    if (!overlaps(inner, frame)) continue;

    const need: EdgeInsets = {
      top: maxY(frame) - el.y,
      right: maxX(el) - frame.x,
      bottom: maxY(el) - frame.y,
      left: maxX(frame) - el.x,
    };
    const innerNeed: EdgeInsets = {
      top: maxY(frame) - inner.y,
      right: maxX(inner) - frame.x,
      bottom: maxY(inner) - frame.y,
      left: maxX(frame) - inner.x,
    };
    let best: Edge | null = null;
    for (const edge of floatingExits(region)) {
      if (!edges.includes(edge)) continue;
      if (
        best === null ||
        innerNeed[edge] < innerNeed[best] - CLEARANCE_TOLERANCE
      )
        best = edge;
    }
    if (best === null) continue;
    out[best] = Math.max(out[best], need[best]);
  }
  return out;
}

/**
 * Whether the element's content (accounting for its own padding on `edge` and its clipped visible bounds) already
 * clears the unexpanded corner region along `edge`. When true, there is no reason to push the element sideways along
 * `side`.
 */
function clearsCornerEdge(
  edge: Edge,
  element: Rect,
  visible: Rect,
  expandedFrame: Rect,
  padding: EdgeInsets,
  spacing: number
): boolean {
  const tolerance = CLEARANCE_TOLERANCE;
  switch (edge) {
    case 'top':
      return (
        Math.max(visible.y, element.y + Math.max(0, padding.top)) >=
        maxY(expandedFrame) - spacing - tolerance
      );
    case 'right':
      return (
        Math.min(maxX(visible), maxX(element) - Math.max(0, padding.right)) <=
        expandedFrame.x + spacing + tolerance
      );
    case 'bottom':
      return (
        Math.min(maxY(visible), maxY(element) - Math.max(0, padding.bottom)) <=
        expandedFrame.y + spacing + tolerance
      );
    case 'left':
      return (
        Math.max(visible.x, element.x + Math.max(0, padding.left)) >=
        maxX(expandedFrame) - spacing - tolerance
      );
  }
}

/**
 * The way out of a corner region (an iPad window's controls, or the iPhone Duo's top-corner status cluster) for an
 * element: away from the region's `edge`, below the cluster/controls, when the element's own padding or position
 * already clears the unexpanded region there, or when moving away from `edge` takes at most half of the element's size
 * along that axis. Otherwise away from its `side`, past them, the way a toolbar's items move over. A header level with
 * the cluster moves over; a whole screen, a sidebar, or a header padded below the band stays at full width.
 */
function cornerExit(
  edge: Edge,
  side: Edge,
  element: Rect,
  visible: Rect,
  expandedFrame: Rect,
  need: EdgeInsets,
  edges: readonly Edge[],
  padding: EdgeInsets,
  spacing: number
): Edge {
  if (clearsCornerEdge(edge, element, visible, expandedFrame, padding, spacing))
    return edge;
  const size =
    edge === 'top' || edge === 'bottom' ? visible.height : visible.width;
  const away = edges.includes(edge) && need[edge] <= size / 2;
  return away || !edges.includes(side) ? edge : side;
}
