import {
  computeElementInsets,
  visibleArea,
  type ElementInsetsOptions,
} from './elementInsets';
import { computeElementOffset } from './elementOffset';
import { contains, EDGES, overlaps, ROUNDING_TOLERANCE } from './rect';
import type {
  Edge,
  EdgeInsets,
  Rect,
  SafeAreaRegion,
  ScrollAxes,
} from './types';

/** Regions on the edges content scrolls towards are the scroll view's content inset's job, not the element's. */
function withoutScrollingEdges(
  regions: readonly SafeAreaRegion[],
  axis: 'vertical' | 'horizontal'
): SafeAreaRegion[] {
  const scrollingEdges: readonly Edge[] =
    axis === 'vertical' ? ['top', 'bottom'] : ['left', 'right'];
  return regions.flatMap((r) => {
    if (r.edge && scrollingEdges.includes(r.edge)) return [];
    if (r.side && scrollingEdges.includes(r.side)) {
      // A corner region whose other way out is a scrolling edge: the element can only move away from `edge`.
      const { side: _side, ...rest } = r;
      return [rest];
    }
    return [r];
  });
}

/**
 * Stretches scrolling content along the scroll axis, over the whole area it can be seen in (its scroll view). Its
 * position along that axis isn't fixed, so it has to clear everything it can scroll under, and content measured while
 * it's out of view (further down a list) gets the inset it will need once it's on screen.
 */
function sweepElement(
  rect: Rect,
  axis: 'vertical' | 'horizontal',
  area: Rect
): Rect {
  return axis === 'vertical'
    ? { x: rect.x, y: area.y, width: rect.width, height: area.height }
    : { x: area.x, y: rect.y, width: area.width, height: rect.height };
}

export const NO_SCROLL: ScrollAxes = Object.freeze({
  vertical: false,
  horizontal: false,
});

export type SafeAreaViewInsetsOptions = ElementInsetsOptions & {
  /** The regions, broken down as far as the platform allows. */
  regions: readonly SafeAreaRegion[];
  /** The same, with every inset band whole: what a regular safe area avoids. */
  bands: readonly SafeAreaRegion[];
  granular?: boolean;
  dynamic?: boolean;
  /** Keep avoiding regions on a scroll view's scrolling edges instead of leaving them to content insets. */
  avoidScrollingEdges?: boolean;
  /** The scroll views around the element. */
  scroll?: ScrollAxes;
  /**
   * Whether the app UI drawn by `owner` (a bar, an accessory) is drawn on top of the element. Defaults to yes. System
   * UI has no owner and always is.
   */
  covers?: (owner: number) => boolean;
};

const ALWAYS = () => true;

/** Whether every requested edge lies on `axis` (so ignoring `axis` would make the view avoid nothing at all). */
function onlyAxisEdges(
  edges: readonly Edge[],
  axis: 'vertical' | 'horizontal'
): boolean {
  if (edges.length === 0) return false;
  const onAxis =
    axis === 'vertical'
      ? (e: Edge) => e === 'top' || e === 'bottom'
      : (e: Edge) => e === 'left' || e === 'right';
  return edges.every(onAxis);
}

/**
 * The insets a `SafeAreaView` needs at `element`. It avoids what can cover it: system UI, and app UI drawn on top of
 * it (a sheet ignores the tab bar beneath it). Only where it can be seen counts: `visible`, its clipping ancestors.
 *
 * - By default it avoids whole bands. A band runs the full length of its edge, so the view stays clear of the OS UI
 *   wherever it moves along it. A band only counts if something in it that covers the view reaches where the view can
 *   be seen: on the iPhone Duo, a sheet that starts below the status cluster has nothing to avoid in the column.
 * - `granular` avoids only the regions it overlaps where it is. In a scroll view its position along the scroll axis
 *   isn't fixed, so it avoids whole bands there.
 * - `dynamic` avoids only the regions it overlaps right now; it's measured again whenever it moves.
 *
 * In a scroll view, the regions on the edges it scrolls towards are left to the scroll view's content inset unless
 * `avoidScrollingEdges` is set or a `dynamic` view only asks for edges on that axis, and a view that isn't dynamic is
 * measured as if it covered the whole visible part of the scroll axis. With `avoidScrollingEdges`, such a view clears
 * the regions on both scrolling edges, as it can scroll under either.
 * GSASafeAreaView.mm does the same natively; keep the two in step.
 */
export function safeAreaViewInsets(
  element: Rect,
  options: SafeAreaViewInsetsOptions
): EdgeInsets {
  return measureView(element, options, computeElementInsets);
}

/** Translation preserves the size of the element. Only the contact test uses the clipped rectangle. */
export function safeAreaViewOffset(
  element: Rect,
  options: SafeAreaViewInsetsOptions
): EdgeInsets {
  return measureView(element, options, computeElementOffset);
}

function measureView(
  element: Rect,
  {
    regions,
    bands,
    granular = false,
    dynamic = false,
    avoidScrollingEdges = false,
    scroll = NO_SCROLL,
    covers = ALWAYS,
    ...options
  }: SafeAreaViewInsetsOptions,
  solve: typeof computeElementInsets
): EdgeInsets {
  const area = visibleArea(options);
  const covering = (region: SafeAreaRegion) =>
    region.owner === undefined || covers(region.owner);
  const scrolling = scroll.vertical || scroll.horizontal;
  let avoiding: SafeAreaRegion[];
  if (dynamic || (granular && !scrolling)) {
    avoiding = regions.filter(covering);
  } else {
    // A band counts when something in it that covers the element reaches where the element can be seen. Without a
    // breakdown, the band is all there is: the system draws it, on top of everything.
    const inside = regions.filter(
      (region) => covering(region) && overlaps(region.frame, area)
    );
    avoiding = bands.filter(
      (band) =>
        covering(band) &&
        (band.kind !== 'inset' ||
          inside.some((region) =>
            contains(band.frame, region.frame, ROUNDING_TOLERANCE)
          ))
    );
  }
  const active = options.edges ?? EDGES;
  let effectiveEdges: readonly Edge[] = active;
  let rect = element;
  for (const axis of ['vertical', 'horizontal'] as const) {
    if (!scroll[axis]) continue;
    const keepAxis =
      avoidScrollingEdges || (dynamic && onlyAxisEdges(active, axis));
    if (!keepAxis) {
      avoiding = withoutScrollingEdges(avoiding, axis);
      const axisEdges: readonly Edge[] =
        axis === 'vertical' ? ['top', 'bottom'] : ['left', 'right'];
      effectiveEdges = effectiveEdges.filter((e) => !axisEdges.includes(e));
    }
    if (!dynamic) rect = sweepElement(rect, axis, area);
  }
  return solve(rect, avoiding, {
    ...options,
    edges: effectiveEdges,
    visible: area,
  });
}
