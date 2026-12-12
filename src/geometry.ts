import { buildAndroidRegions, getAndroidSystemControls } from './android';
import { wholeBand } from './bands';
import { layOutStrip } from './controls';
import { foldOrientation, foldRegions, isDivisionActive } from './folds';
import {
  bandRect,
  clip,
  CLEARANCE_TOLERANCE,
  contains,
  EDGE_TOLERANCE,
  EDGES,
  EQUALITY_EPSILON,
  expand,
  intersection,
  maxX,
  maxY,
  OPPOSITE,
  overlaps,
  rectOf,
  ROUNDING_TOLERANCE,
  translate,
} from './rect';
import type {
  Edge,
  EdgeInsets,
  EdgeMode,
  Edges,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
  ScrollAxes,
  SystemBarFrame,
} from './types';

export { EDGES, overlaps };

export const DEFAULT_AVOID: readonly SafeAreaRegionKind[] = [
  'inset',
  'status',
  'cutout',
  'controls',
  'accessory',
];

export const ZERO_INSETS: EdgeInsets = Object.freeze({
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
});

/**
 * The smallest width and height, in points, of a real status bar frame. A vertical status bar reports a placeholder
 * instead (466 x 2 pt at the top on the closed iPhone Duo), which says nothing about where the status items are.
 */
const MIN_STATUS_BAR_SIZE = 10;

/**
 * The smallest `barRegionInsets.top`, in points, that is a status cluster above the vertical bar's items. Less is
 * only UIKit's adaptation to the display's rounded corner (2.33 pt on the closed iPhone Duo).
 */
const MIN_STATUS_CLUSTER_DEPTH = 10;

/** How much narrower than the provider, in points, a status bar frame can be and still span its whole width. */
const FULL_WIDTH_TOLERANCE = 2;

/**
 * The edge a region hugs: one it touches, or whose inset band it sits against (a navigation bar right below the
 * status bar), preferring the edge it extends least from. A camera in the top-right corner that is wider than tall
 * hugs the top, so an element under it moves down, which is the shorter way out.
 */
function attachedEdge(
  frame: Rect,
  width: number,
  height: number,
  insets: EdgeInsets = ZERO_INSETS
): Edge | null {
  const tolerance = EDGE_TOLERANCE;
  const touching: [Edge, number][] = [];
  if (frame.y <= insets.top + tolerance) touching.push(['top', frame.height]);
  if (maxX(frame) >= width - insets.right - tolerance)
    touching.push(['right', frame.width]);
  if (maxY(frame) >= height - insets.bottom - tolerance)
    touching.push(['bottom', frame.height]);
  if (frame.x <= insets.left + tolerance) touching.push(['left', frame.width]);
  // Spanning a whole axis (a full-width navigation bar) says nothing about which of its two edges to move away from.
  const has = (edge: Edge) => touching.some(([e]) => e === edge);
  const spansX = has('left') && has('right');
  const spansY = has('top') && has('bottom');
  const candidates = touching.filter(
    ([edge]) =>
      !(
        ((edge === 'left' || edge === 'right') && spansX) ||
        ((edge === 'top' || edge === 'bottom') && spansY)
      )
  );
  candidates.sort((a, b) => a[1] - b[1]);
  if (candidates[0]) return candidates[0][0];
  // A full-width bar that doesn't touch the top or bottom still belongs to the nearer one. On the iPhone Duo the
  // navigation bar starts 24 pt down although the top inset is 0, and it's still a top bar.
  if (spansX && !spansY)
    return frame.y + frame.height / 2 <= height / 2 ? 'top' : 'bottom';
  if (spansY && !spansX)
    return frame.x + frame.width / 2 <= width / 2 ? 'left' : 'right';
  return null;
}

/** Width of the iPhone Duo's vertical bar column when the window's side inset is 0 (inner display, left Split View). */
const DEFAULT_VERTICAL_BAR_WIDTH = 84;
/** Default distance from the window edge to the center of vertical bar items when `barRegionInsets` is absent. */
const DEFAULT_VERTICAL_BAR_CENTER_OFFSET = 48;
/** Inner margin UIKit reserves beyond the 48 pt vertical bar glass capsules (`24 + 48 + 12 = 84`). */
const VERTICAL_BAR_INNER_MARGIN = 12;

/**
 * Whether a fold division hugs `edge` from inside the window: a Split View half, whose window UIKit cuts off at the
 * hinge, so the part of the hinge it reports ends at the window's edge. A view that only borders the hinge (a scope
 * over the left half of a full-screen window) sees the hinge carry on past its edge instead, which isn't one.
 */
export function hasEdgeDivision(
  metrics: GranularSafeAreaMetrics,
  edge: 'left' | 'right'
): boolean {
  const tolerance = EDGE_TOLERANCE;
  return metrics.divisions.some((d) => {
    if (d.width <= 0 || d.height <= 0) return false;
    if (maxX(d) <= 0 || d.x >= metrics.width) return false;
    if (d.x < -tolerance || maxX(d) > metrics.width + tolerance) return false;
    return edge === 'left'
      ? d.x <= tolerance && maxX(d) < metrics.width - tolerance
      : maxX(d) >= metrics.width - tolerance && d.x > tolerance;
  });
}

/**
 * Whether a vertical fold division (a book hinge) crosses the interior of the window rather than hugging one of its
 * side edges. A horizontal division is never one, whatever its extent.
 *
 * On the iPhone Duo inner display full-screen (`951 × 669`), the hinge division sits in the middle (`x = 455.5`,
 * `width = 40`). In Split View (`469 × 669`), each half window touches the hinge along one side edge (`x = 455.5`,
 * `width = 13.5` on the left half; `x = 0`, `width = 13.5` on the right half).
 */
export function hasVerticalInteriorDivision(
  metrics: GranularSafeAreaMetrics
): boolean {
  const tolerance = EDGE_TOLERANCE;
  return metrics.divisions.some(
    (d) =>
      d.width > 0 &&
      d.height > d.width &&
      d.x > tolerance &&
      maxX(d) < metrics.width - tolerance
  );
}

/**
 * Whether UIKit's bar layout region (`barRegionInsets`) is a narrow column that hugs `side`: closer to that edge than
 * its own width, and further than that from the other one. A region that spans the window, or sits in its middle,
 * says nothing about either side.
 */
function barRegionHugs(
  metrics: GranularSafeAreaMetrics,
  side: 'left' | 'right'
): boolean {
  const region = metrics.barRegionInsets;
  if (!region) return false;
  const { width } = metrics;
  const start = region.left;
  const end = width - region.right;
  const size = end - start;
  if (size <= 0 || size > width / 2) return false;
  const gap = side === 'left' ? start : width - end;
  const otherGap = side === 'left' ? width - end : start;
  return gap < size && otherGap > size;
}

/**
 * The physical side of an inset-less vertical bar column, from what UIKit shows on each side (the iPhone Duo inner
 * display in left Split View, where there is no status cluster on the leading edge so the window's side inset is 0,
 * yet UIKit still places vertical bars there). The trait can't say which side that is: Apple keeps the bars on the
 * same physical side in right-to-left languages.
 *
 * The evidence, strongest first: where UIKit laid out its tab bar, bar items in a column on one side, a bar layout
 * region hugging one side, and a fold hugging the other side (the bars are on the outer side of a Split View half).
 * The first that points to exactly one side decides; one that points to both falls to the side the trait maps to.
 * `null` when nothing points to a side.
 */
function insetlessVerticalBarEdge(
  metrics: GranularSafeAreaMetrics,
  mapped: 'left' | 'right'
): 'left' | 'right' | null {
  const { width, height } = metrics;
  if (width <= 0 || height <= 0) return null;
  const columnOn = (side: 'left' | 'right') =>
    bandRect(side, Math.min(width, DEFAULT_VERTICAL_BAR_WIDTH), width, height);
  const evidence: ((side: 'left' | 'right') => boolean)[] = [
    (side) => metrics.tabBarEdge === side,
    (side) => columnBars(columnOn(side), metrics).length > 0,
    (side) => barRegionHugs(metrics, side),
    (side) => hasEdgeDivision(metrics, side === 'left' ? 'right' : 'left'),
  ];
  for (const test of evidence) {
    const sides = (['left', 'right'] as const).filter(test);
    if (sides.length === 2) return mapped;
    if (sides[0]) return sides[0];
  }
  return null;
}

/**
 * The vertical bar column rectangle on `edge`. Uses `metrics.insets[edge]` when non-zero; otherwise (iPhone Duo inner
 * display in left Split View, where the window has no status cluster inset on that side) infers the column width from
 * `barRegionInsets`, column bars, or the default 84 pt column width.
 */
export function verticalBarColumn(
  edge: 'left' | 'right',
  metrics: GranularSafeAreaMetrics
): Rect {
  const { width, height, insets } = metrics;
  if (insets[edge] > 0) {
    return bandRect(edge, insets[edge], width, height);
  }
  let size = DEFAULT_VERTICAL_BAR_WIDTH;
  const region = metrics.barRegionInsets;
  if (region) {
    const start = region.left;
    const end = width - region.right;
    const center = (start + end) / 2;
    if (end > start && center >= 0 && center <= width) {
      const distFromEdge = edge === 'left' ? center : width - center;
      const fromCenter =
        distFromEdge + VERTICAL_BAR_ITEM_SIZE / 2 + VERTICAL_BAR_INNER_MARGIN;
      size = Math.max(size, fromCenter);
    }
  }
  const candidate = bandRect(edge, Math.min(width, size), width, height);
  const bars = columnBars(candidate, metrics);
  if (bars.length > 0) {
    const extent = Math.max(
      ...bars.map((bar) =>
        edge === 'left'
          ? maxX(bar) + VERTICAL_BAR_INNER_MARGIN
          : width - bar.x + VERTICAL_BAR_INNER_MARGIN
      )
    );
    size = Math.max(size, extent);
  }
  return bandRect(edge, Math.min(width, size), width, height);
}

/**
 * The physical edge that holds the system's vertical bars, if any.
 *
 * UIKit reports the edge as leading/trailing, but Apple says the bars stay on the same physical side in right-to-left
 * languages. So when the edge the trait maps to has no inset and the opposite one does, the inset wins. On the iPhone
 * Duo inner display in left Split View, neither side has a window safe-area inset (there is no status cluster on the
 * left), yet UIKit still places vertical bars along the leading edge: then what UIKit shows on each side decides.
 */
export function resolveVerticalBarEdge(
  metrics: GranularSafeAreaMetrics
): 'left' | 'right' | null {
  if (!metrics.verticalBarEdge) return null;
  const rtl = metrics.layoutDirection === 'rtl';
  const mapped: 'left' | 'right' =
    (metrics.verticalBarEdge === 'trailing') !== rtl ? 'right' : 'left';
  const other = OPPOSITE[mapped] as 'left' | 'right';
  if (metrics.insets[mapped] > 0) return mapped;
  if (metrics.insets[other] > 0) return other;
  return insetlessVerticalBarEdge(metrics, mapped);
}

export type BuildRegionsOptions = {
  /**
   * Break the bands down into the regions actually inside them where the platform allows it, such as the iPhone Duo's
   * vertical bar band. When `false`, every band stays whole, as in a regular safe area. Defaults to `true`.
   */
  granular?: boolean;
};

/**
 * Turns raw platform metrics into the regions elements should avoid.
 *
 * Each non-zero safe-area inset starts as a full-length band. The band that holds the system's vertical bars is
 * replaced by the regions inside it only when the platform reports where the status cluster ends. Otherwise it stays
 * whole, so a device the library doesn't understand behaves exactly like a regular safe area.
 */
export function buildRegions(
  metrics: GranularSafeAreaMetrics,
  { granular = true }: BuildRegionsOptions = {}
): SafeAreaRegion[] {
  if (metrics.platform === 'android') {
    return buildAndroidRegions(metrics, { granular });
  }
  const { width, height, insets } = metrics;
  const resolvedBarEdge = metrics.reservedRegionsSupported
    ? resolveVerticalBarEdge(metrics)
    : null;
  const barEdge = granular ? resolvedBarEdge : null;
  const issue = verticalBarBandIssue(metrics);

  const regions: SafeAreaRegion[] = [];
  const inColumn = new Set<Rect>();
  for (const edge of EDGES) {
    const size = insets[edge];
    if (size <= 0) continue;
    const band = bandRect(edge, size, width, height);
    const refined =
      edge === barEdge
        ? issue
          ? null
          : refineBand(edge, band, metrics)
        : granular &&
            edge === 'top' &&
            resolvedBarEdge === null &&
            metrics.reservedRegionsSupported
          ? refineTopBand(metrics)
          : null;
    if (refined) refined.bars.forEach((bar) => inColumn.add(bar));
    regions.push(
      ...(refined?.regions ?? [
        wholeBand(edge, band, bandKinds(edge, band, metrics, resolvedBarEdge)),
      ])
    );
  }

  // On the iPhone Duo inner display in left Split View, the window has no status cluster so `insets[edge]` is 0, yet
  // UIKit still places vertical bars (back button, header items, tab bar) in a side column on `resolvedBarEdge`. Claim
  // those bars across the full column width so they attach to `resolvedBarEdge` rather than the bottom edge. In band
  // mode (`granular: false`), emit a full-height column band when bars are present so non-granular views align with
  // the column while sheets covering the bars still ignore it via `covers`. Fall back to a whole column inset if UIKit
  // bar containers are visible without recognized floating items.
  if (resolvedBarEdge && insets[resolvedBarEdge] <= 0) {
    const column = verticalBarColumn(resolvedBarEdge, metrics);
    const verticalBars = columnBars(column, metrics);
    const unrecognized = issue?.reason === 'floating-bar-unrecognized';
    if (unrecognized || (!granular && verticalBars.length > 0)) {
      verticalBars.forEach((bar) => inColumn.add(bar));
      // Not a safe-area inset: the column holds UIKit's bars, and when they weren't recognized, whatever it put there.
      regions.push(
        wholeBand(
          resolvedBarEdge,
          column,
          unrecognized ? ['inset', 'controls'] : ['controls']
        )
      );
    } else {
      for (const bar of verticalBars) {
        inColumn.add(bar);
        const clipped = intersection(bar, column);
        if (!clipped) continue;
        regions.push({
          kind: 'controls',
          edge: resolvedBarEdge,
          frame: {
            x: column.x,
            y: clipped.y,
            width: column.width,
            height: clipped.height,
          },
          ...ownerOf(bar),
        });
      }
    }
  }

  // Anything inside a band (the Dynamic Island in the top inset, the Duo camera in its status cluster, a vertical bar
  // in a whole band) is already avoided through that band. Up to rounding, as `safeAreaViewInsets` decides what is
  // inside a band: a frame that lines up with a band's edge can be a fraction of a point past it.
  const covered = (frame: Rect) =>
    regions.some((region) => contains(region.frame, frame, ROUNDING_TOLERANCE));
  const bounds = { x: 0, y: 0, width, height };

  // Cameras, like everything else, only where they're inside the provider: one that reaches past its edge hugs that
  // edge, so an element moves away from it rather than towards it.
  for (const occlusion of metrics.occlusions) {
    const frame = occlusion.active ? intersection(occlusion, bounds) : null;
    if (!frame || covered(frame)) continue;
    regions.push({
      kind: 'cutout',
      edge: attachedEdge(frame, width, height),
      frame,
    });
  }

  // Bars outside a refined column, such as a navigation bar over a screen with a transparent header or a floating
  // bottom tab bar, are regions of their own. They follow the bar as it grows and shrinks.
  for (const bar of metrics.systemBars) {
    if (inColumn.has(bar)) continue;
    const frame = intersection(bar, bounds);
    if (!frame || covered(frame)) continue;
    regions.push({
      kind: 'controls',
      edge:
        attachedEdge(frame, width, height, insets) ??
        nearestBarEdge(frame, width, height),
      frame,
      ...ownerOf(bar),
    });
  }

  // The window controls in the top corner of an iPad window. A header level with them moves over; anything taller
  // moves below them.
  const controls =
    metrics.windowControls && intersection(metrics.windowControls, bounds);
  if (controls && !covered(controls)) {
    regions.push({
      kind: 'controls',
      edge: 'top',
      side: controls.x + controls.width / 2 <= width / 2 ? 'left' : 'right',
      frame: controls,
    });
  }

  regions.push(...foldRegions(metrics));
  return regions;
}

/**
 * What's known to be in a whole band on iOS besides the inset itself: the status bar, or the iPhone Duo's status
 * cluster, which the vertical bar's band and a corner-cluster top band hold; cameras; and UIKit's bars inside it. The
 * platform reports the Duo's status cluster as an occlusion too, one that spans the band's depth: it's no camera.
 */
function bandKinds(
  edge: Edge,
  band: Rect,
  metrics: GranularSafeAreaMetrics,
  barEdge: 'left' | 'right' | null
): SafeAreaRegionKind[] {
  const kinds: SafeAreaRegionKind[] = ['inset'];
  const { statusBar } = metrics;
  const holdsCluster =
    edge === barEdge || (edge === 'top' && topCornerCluster(metrics) !== null);
  if (
    holdsCluster ||
    (statusBar &&
      statusBar.width >= MIN_STATUS_BAR_SIZE &&
      statusBar.height >= MIN_STATUS_BAR_SIZE &&
      overlaps(statusBar, band))
  ) {
    kinds.push('status');
  }
  const depth = (r: Rect) =>
    edge === 'top' || edge === 'bottom' ? r.height : r.width;
  const isCamera = (o: Rect) => {
    const inside = intersection(o, band);
    return (
      inside !== null &&
      !(holdsCluster && depth(inside) >= depth(band) - EDGE_TOLERANCE)
    );
  };
  if (metrics.occlusions.some((o) => o.active && isCamera(o))) {
    kinds.push('cutout');
  }
  const bars =
    edge === barEdge
      ? columnBars(band, metrics)
      : metrics.systemBars.filter((bar) =>
          contains(band, bar, ROUNDING_TOLERANCE)
        );
  if (bars.length > 0) kinds.push('controls');
  return kinds;
}

/**
 * Whether `avoid` asks for a region: for its own kind, or for a band, for the kind of anything known to be in it.
 */
export function isAvoided(
  region: SafeAreaRegion,
  avoid: readonly SafeAreaRegionKind[]
): boolean {
  return region.kinds
    ? region.kinds.some((kind) => avoid.includes(kind))
    : avoid.includes(region.kind);
}

/** Why the band that holds the system's vertical bar stays whole instead of being broken down. */
export type VerticalBarBandIssue = {
  /** The physical edge of the vertical bar. */
  edge: 'left' | 'right';
  /**
   * - `status-cluster-unknown`: nothing that knows about the status bar (its frame, or the bar layout region) says
   *   where the status cluster ends. A camera region alone can stop above the time and signal icons.
   * - `floating-bar-unrecognized`: UIKit containers with bars are visible, but no bar was found in the column and the
   *   floating bar containers weren't found either, so the system put something there the native side didn't
   *   recognize. Not when UIKit doesn't use the column for bars (the iPhone Duo open in landscape, where the tab bar is
   *   at the bottom and the navigation bar at the top).
   */
  reason: 'status-cluster-unknown' | 'floating-bar-unrecognized';
};

/**
 * Why the band on the vertical bar edge (or, without a side inset there, the column UIKit puts its bars in) can't be
 * broken down, or `null` when it can or there's no vertical bar. `buildRegions` keeps the band whole then, and
 * `detectMetricsFallback` reports the reason, so the two can't disagree.
 */
export function verticalBarBandIssue(
  metrics: GranularSafeAreaMetrics
): VerticalBarBandIssue | null {
  if (!metrics.reservedRegionsSupported) return null;
  const edge = resolveVerticalBarEdge(metrics);
  if (!edge) return null;
  const column = verticalBarColumn(edge, metrics);
  if (statusCluster(edge, column, metrics) === null) {
    return { edge, reason: 'status-cluster-unknown' };
  }
  if (
    usesVerticalBarForControls(metrics) &&
    metrics.barContainersVisible &&
    !metrics.barItemsKnown &&
    columnBars(column, metrics).length === 0
  ) {
    return { edge, reason: 'floating-bar-unrecognized' };
  }
  return null;
}

/**
 * Splits the vertical bar band into the status/camera cluster (at the top or, in closed landscape-right on the Duo,
 * at the bottom) and the system bars in the column. Only called when {@link verticalBarBandIssue} finds nothing that
 * keeps the band whole, that is when the metrics account for everything in it.
 *
 * Each region spans the band's full width: the cluster's exact horizontal extent isn't known, and the band is narrow.
 */
function refineBand(
  edge: 'left' | 'right',
  band: Rect,
  metrics: GranularSafeAreaMetrics
): { regions: SafeAreaRegion[]; bars: Rect[] } | null {
  const cluster = statusCluster(edge, band, metrics);
  if (cluster === null) return null;
  const verticalBars = columnBars(band, metrics);

  const regions: SafeAreaRegion[] = cluster.frame
    ? [{ kind: 'status', edge, frame: cluster.frame }]
    : [];
  regions.push(...columnCorners(band, cluster, metrics));
  for (const bar of verticalBars) {
    const clipped = intersection(bar, band);
    if (!clipped) continue;
    regions.push({
      kind: 'controls',
      edge,
      frame: {
        x: band.x,
        y: clipped.y,
        width: band.width,
        height: clipped.height,
      },
      ...ownerOf(bar),
    });
  }
  return { regions, bars: verticalBars };
}

/**
 * The display's rounded corners at the ends of a vertical bar band, which the whole band kept clear of, where the
 * status cluster doesn't cover them. UIKit says how far its bar layout region keeps from each end (`barRegionInsets`:
 * 2.33 pt at the top of the closed iPhone Duo's column in landscape-right, with the cluster at the bottom), and the top
 * and bottom insets' bands cover what's within them: at the bottom of the column on the closed Duo in portrait, the
 * region stops right at the 34 pt bottom inset, so there's nothing left to add. A corner hugs the top or the bottom:
 * an element across the column's end moves down or up by that much, as UIKit's own bar items do, rather than out of
 * the whole column.
 */
function columnCorners(
  band: Rect,
  cluster: StatusCluster,
  metrics: GranularSafeAreaMetrics
): SafeAreaRegion[] {
  const region = metrics.barRegionInsets;
  if (!region) return [];
  const { insets } = metrics;
  const corners: SafeAreaRegion[] = [];
  const top = region.top - insets.top;
  if (cluster.edge !== 'start' && top > ROUNDING_TOLERANCE) {
    corners.push({
      kind: 'cutout',
      edge: 'top',
      frame: { x: band.x, y: insets.top, width: band.width, height: top },
    });
  }
  const bottom = region.bottom - insets.bottom;
  if (cluster.edge !== 'end' && bottom > ROUNDING_TOLERANCE) {
    corners.push({
      kind: 'cutout',
      edge: 'bottom',
      frame: {
        x: band.x,
        y: maxY(band) - region.bottom,
        width: band.width,
        height: bottom,
      },
    });
  }
  return corners;
}

/**
 * When the top safe area holds a single status cluster tucked into one corner (such as the iPhone Duo inner display
 * in portrait, or a closed Duo in horizontal-bar mode), returns the cluster's corner frame and side so granular top
 * bars can share the rest of the top band. `null` for full-width status bars (regular iPhones, iPads) or whenever
 * another active occlusion sits outside that corner in the top band.
 */
function topCornerCluster(
  metrics: GranularSafeAreaMetrics
): { side: 'left' | 'right'; frame: Rect } | null {
  if (metrics.platform !== 'ios' || !metrics.reservedRegionsSupported) {
    return null;
  }
  const { width, height, insets, statusBar } = metrics;
  if (width <= 0 || height <= 0 || insets.top <= 0) return null;
  if (resolveVerticalBarEdge(metrics) !== null) return null;
  // A full-width real status bar covers the whole top edge (regular iPhones, iPads).
  if (
    statusBar &&
    statusBar.height >= MIN_STATUS_BAR_SIZE &&
    statusBar.width >= width - FULL_WIDTH_TOLERANCE
  ) {
    return null;
  }
  const band = bandRect('top', insets.top, width, height);
  const blocks = metrics.occlusions.filter(
    (o) =>
      o.active &&
      o.width > 0 &&
      o.height > 0 &&
      o.y <= EDGE_TOLERANCE &&
      maxY(o) >= band.height - EDGE_TOLERANCE &&
      maxY(o) <= band.height + EDGE_TOLERANCE &&
      maxX(o) > 0 &&
      o.x < width
  );
  if (blocks.length !== 1) return null;
  const block = blocks[0]!;
  let side: 'left' | 'right';
  let frame: Rect;
  if (block.x > width / 2 && maxX(block) >= width - EDGE_TOLERANCE) {
    const x = Math.max(0, block.x);
    side = 'right';
    frame = { x, y: 0, width: width - x, height: band.height };
  } else if (block.x <= EDGE_TOLERANCE && maxX(block) < width / 2) {
    const endX = Math.min(width, maxX(block));
    side = 'left';
    frame = { x: 0, y: 0, width: endX, height: band.height };
  } else {
    return null;
  }
  // Ensure no other active occlusion overlapping the top band sits outside this corner cluster.
  const hasOtherTopOcclusion = metrics.occlusions.some((o) => {
    if (!o.active) return false;
    const clipped = intersection(o, band);
    return clipped !== null && !contains(frame, clipped, EDGE_TOLERANCE);
  });
  if (hasOtherTopOcclusion) return null;
  return { side, frame };
}

/**
 * Refines a corner-cluster top band (iPhone Duo inner portrait or closed horizontal-bar mode) into a corner `status`
 * region with `edge: 'top'` and `side: 'left' | 'right'`. Tall views still clear it vertically (`top: 82`), while
 * short granular headers level with the band move horizontally past the cluster via `cornerExit`.
 */
function refineTopBand(
  metrics: GranularSafeAreaMetrics
): { regions: SafeAreaRegion[]; bars: Rect[] } | null {
  const cluster = topCornerCluster(metrics);
  if (!cluster) return null;
  const regions: SafeAreaRegion[] = [
    {
      kind: 'status',
      edge: 'top',
      side: cluster.side,
      frame: cluster.frame,
    },
  ];
  // The display's rounded corner at the other end of the band, which the whole band kept clear of. UIKit says how far
  // its top bar layout region keeps from it (`topBarRegionInsets`: 16 pt on the left of the iPhone Duo inner display
  // in portrait, with the cluster on the right), so an element in the band's corner moves that far in, as UIKit's bar
  // items do, rather than below the whole band.
  const outer = OPPOSITE[cluster.side] as 'left' | 'right';
  const { width } = metrics;
  const corner = Math.min(
    metrics.topBarRegionInsets?.[outer] ?? 0,
    width - cluster.frame.width
  );
  if (corner > ROUNDING_TOLERANCE) {
    regions.push({
      kind: 'cutout',
      edge: 'top',
      side: outer,
      frame: {
        x: outer === 'left' ? 0 : width - corner,
        y: 0,
        width: corner,
        height: cluster.frame.height,
      },
    });
  }
  return { regions, bars: [] };
}

/**
 * Where a custom header or toolbar can share the top safe-area band alongside a corner status cluster (as on the
 * iPhone Duo inner display in portrait, or folded in horizontal-bar mode).
 */
export type SharedTopBand = {
  /** Height of the top safe-area band (`metrics.insets.top`). */
  height: number;
  /** Horizontal inset to leave clear on the left edge (non-zero when the status cluster sits in the top-left). */
  left: number;
  /** Horizontal inset to leave clear on the right edge (non-zero when the status cluster sits in the top-right). */
  right: number;
  /**
   * The vertical center line (y in provider coordinates) that UIKit aligns top-bar controls and the status items on.
   * Place a row of height `h` at `top = center - h / 2` to sit level with the status items.
   */
  center: number;
};

/**
 * Returns the shared top-band geometry when the top safe area only holds a single corner status cluster, or `null`
 * everywhere else (regular iPhones, iPads, vertical-bar Duo modes).
 */
export function getSharedTopBand(
  metrics: GranularSafeAreaMetrics | null
): SharedTopBand | null {
  if (!metrics) return null;
  const cluster = topCornerCluster(metrics);
  if (!cluster) return null;
  const height = metrics.insets.top;
  let center = height / 2;
  const region = metrics.topBarRegionInsets;
  if (region) {
    const start = region.top;
    const end = metrics.height - region.bottom;
    const mid = (start + end) / 2;
    if (end > start && mid >= 0 && mid <= height) {
      center = mid;
    }
  } else {
    // Fallback when `topBarRegionInsets` is absent (e.g. synthetic mocks): if an active camera occlusion sits inside
    // the corner cluster, UIKit centers the status items and top bar on its midline.
    const camera = metrics.occlusions.find(
      (o) =>
        o.active &&
        o.height > 0 &&
        o.height < cluster.frame.height - EDGE_TOLERANCE &&
        contains(cluster.frame, o, EDGE_TOLERANCE)
    );
    if (camera) {
      center = camera.y + camera.height / 2;
    }
  }
  return {
    height,
    left: cluster.side === 'left' ? maxX(cluster.frame) : 0,
    right: cluster.side === 'right' ? metrics.width - cluster.frame.x : 0,
    center,
  };
}

/**
 * How far above the bottom edge UIKit floats a 48 pt bottom bar so it aligns horizontally with the system tab bar
 * (`edgeInsets(for: .bar(onEdge: .bottom, extent: 48)).bottom`, iOS 27.1+), or `null` when unavailable.
 */
export function getBottomBarInset(
  metrics: GranularSafeAreaMetrics | null
): number | null {
  if (
    metrics?.platform !== 'ios' ||
    typeof metrics.bottomBarInset !== 'number' ||
    !Number.isFinite(metrics.bottomBarInset) ||
    metrics.bottomBarInset <= 0
  ) {
    return null;
  }
  return metrics.bottomBarInset;
}

/** Describes the primary display fold or hinge dividing or bordering the provider. */
export type SafeAreaFold = {
  /** The fold or hinge rectangle in the provider's coordinate space, clipped to the provider bounds. */
  frame: Rect;
  /** `'vertical'` for a book-like vertical hinge, `'horizontal'` for a tabletop horizontal hinge. */
  orientation: 'vertical' | 'horizontal';
  /** Whether the hinge is currently active (e.g. partially folded / book / tabletop posture). */
  active: boolean;
  /**
   * Where the fold sits in the provider: `'interior'` when it crosses the inside of the window, or the physical window
   * edge it hugs (`'left'`, `'right'`, `'top'`, `'bottom'`, such as an iPhone Duo Split View half).
   */
  placement: 'interior' | Edge;
};

/**
 * Returns the primary fold or hinge division intersecting the provider (preferring an active division when multiple
 * are present), or `null` when the display has no fold division.
 */
export function getSafeAreaFold(
  metrics: GranularSafeAreaMetrics | null
): SafeAreaFold | null {
  if (!metrics || metrics.width <= 0 || metrics.height <= 0) return null;
  const bounds = { x: 0, y: 0, width: metrics.width, height: metrics.height };
  const valid = metrics.divisions.flatMap((d) => {
    const clipped = clip(d, bounds);
    return clipped
      ? [
          {
            frame: clipped,
            active: isDivisionActive(metrics, d),
            // The whole fold's, as for its region: the part inside the provider can be wider than tall.
            orientation: foldOrientation(d) ?? 'vertical',
          },
        ]
      : [];
  });
  const chosen = valid.find((d) => d.active) ?? valid[0];
  if (!chosen) return null;
  // Active by the same rule as the fold regions and the device's `'half-opened'` posture.
  const { frame, active, orientation } = chosen;
  const tolerance = EDGE_TOLERANCE;
  let placement: 'interior' | Edge = 'interior';
  if (orientation === 'vertical') {
    if (frame.x <= tolerance && maxX(frame) < metrics.width - tolerance) {
      placement = 'left';
    } else if (
      maxX(frame) >= metrics.width - tolerance &&
      frame.x > tolerance
    ) {
      placement = 'right';
    }
  } else {
    if (frame.y <= tolerance && maxY(frame) < metrics.height - tolerance) {
      placement = 'top';
    } else if (
      maxY(frame) >= metrics.height - tolerance &&
      frame.y > tolerance
    ) {
      placement = 'bottom';
    }
  }
  return { frame, orientation, active, placement };
}

type StatusCluster = {
  /** Which end of the column the status/camera cluster sits at, or `null` when none overlaps this band. */
  edge: 'start' | 'end' | null;
  /** The cluster's frame across the column's width, or `null` when none overlaps this band. */
  frame: Rect | null;
  /** Where bar items start vertically in the column. */
  top: number;
  /** Where bar items end vertically in the column. */
  bottom: number;
};

/** Margin UIKit leaves from the top edge of the vertical column when no status cluster sits at the top (camera at bottom). */
const VERTICAL_BAR_TOP_MARGIN = 24;

/**
 * Where the status/camera cluster sits in the vertical bar band, and the vertical range `[top, bottom]` available for
 * bar items, or `null` when nothing that knows about the status bar says so.
 *
 * In portrait and landscape-left the cluster sits at the top (`edge: 'start'`); in landscape-right on the closed Duo,
 * the camera sits at the bottom (`edge: 'end'`) and UIKit places bar items from the top (starting at y = 24) down to
 * the top of the bottom camera cluster.
 */
function statusCluster(
  edge: 'left' | 'right',
  band: Rect,
  metrics: GranularSafeAreaMetrics
): StatusCluster | null {
  const { statusBar, barRegionInsets, insets } = metrics;
  const bandBottom = maxY(band);
  const bandMidY = band.y + band.height / 2;

  // A vertical status bar reports a placeholder frame (466 x 2 pt at the top on the Duo), which says nothing.
  const realStatusBar =
    statusBar &&
    statusBar.width >= MIN_STATUS_BAR_SIZE &&
    statusBar.height >= MIN_STATUS_BAR_SIZE &&
    overlaps(statusBar, band)
      ? statusBar
      : null;
  // 0 is a real answer: a view below the status cluster, such as a sheet, has nothing above its bar items.
  const barTop =
    barRegionInsets && barRegionInsets.top >= 0 ? barRegionInsets.top : null;
  const barBottomInset =
    barRegionInsets && barRegionInsets.bottom >= 0
      ? barRegionInsets.bottom
      : null;

  const usableBottom = Math.max(
    band.y,
    bandBottom - Math.max(insets.bottom, barBottomInset ?? 0)
  );

  // On the iPhone Duo inner display in left Split View, the window's side inset on `edge` is 0 because there is no
  // status cluster or camera in the column (`barRegionInsets.top` is only the rounded-corner adaptation, ~16 pt).
  // UIKit still places vertical bar items starting at y = 24 (`VERTICAL_BAR_TOP_MARGIN`).
  if (insets[edge] <= 0) {
    const top = Math.min(
      usableBottom,
      Math.max(band.y + (barTop ?? 0), band.y + VERTICAL_BAR_TOP_MARGIN)
    );
    return { edge: null, frame: null, top, bottom: usableBottom };
  }

  if (!realStatusBar && barTop === null) return null;

  const bandOcclusions = metrics.occlusions.filter(
    (o) => o.active && overlaps(o, band)
  );
  const isTopOcclusion = (o: Rect) =>
    (o.y <= band.y + EDGE_TOLERANCE && maxY(o) < bandBottom - EDGE_TOLERANCE) ||
    o.y + o.height / 2 <= bandMidY;
  const topOcclusions = bandOcclusions.filter(isTopOcclusion);
  const bottomOcclusions = bandOcclusions.filter((o) => !isTopOcclusion(o));

  const realStatusBarAtTop =
    realStatusBar !== null &&
    realStatusBar.y + realStatusBar.height / 2 <= bandMidY;
  // On the closed Duo in landscape-right (camera at bottom), there is no top status bar and `barRegionInsets.top` is
  // only the tiny corner-adaptation inset (~2.33 pt), while `barRegionInsets.bottom` (82 pt) and the occlusions sit at
  // the bottom of the column.
  const hasTopCluster =
    realStatusBarAtTop ||
    topOcclusions.length > 0 ||
    (barTop !== null && barTop >= MIN_STATUS_CLUSTER_DEPTH);
  const hasBottomExtra =
    barBottomInset !== null && barBottomInset > insets.bottom + EDGE_TOLERANCE;
  const hasBottomCluster =
    !hasTopCluster && (bottomOcclusions.length > 0 || hasBottomExtra);

  if (hasBottomCluster) {
    const occlusionTop =
      bottomOcclusions.length > 0
        ? Math.min(...bottomOcclusions.map((o) => o.y))
        : bandBottom;
    const barRegionBottomY =
      barBottomInset !== null ? bandBottom - barBottomInset : bandBottom;
    const clusterTop = Math.max(
      band.y,
      Math.min(barRegionBottomY, occlusionTop)
    );
    const frame: Rect | null =
      clusterTop < bandBottom
        ? {
            x: band.x,
            y: clusterTop,
            width: band.width,
            height: bandBottom - clusterTop,
          }
        : null;
    const bottom = Math.min(usableBottom, clusterTop);
    const top = Math.min(
      bottom,
      Math.max(band.y + (barTop ?? 0), band.y + VERTICAL_BAR_TOP_MARGIN)
    );
    return {
      edge: frame ? 'end' : null,
      frame,
      top,
      bottom,
    };
  }

  // Top cluster (or empty, e.g. a sheet below the cluster): a camera region alone can stop above the time and signal
  // icons, so it only extends the status bar / bar region top, e.g. a Dynamic Island grown by a Live Activity.
  const statusBottoms: number[] = [];
  if (realStatusBarAtTop) statusBottoms.push(maxY(realStatusBar));
  if (
    barTop !== null &&
    (barTop >= MIN_STATUS_CLUSTER_DEPTH ||
      topOcclusions.length > 0 ||
      realStatusBarAtTop)
  ) {
    statusBottoms.push(band.y + barTop);
  }
  const cameraBottoms = topOcclusions.map(maxY);
  const topEnd =
    statusBottoms.length > 0 || cameraBottoms.length > 0
      ? Math.min(Math.max(...statusBottoms, ...cameraBottoms), bandBottom)
      : band.y;
  const frame: Rect | null =
    topEnd > band.y
      ? { x: band.x, y: band.y, width: band.width, height: topEnd - band.y }
      : null;
  return {
    edge: frame ? 'start' : null,
    frame,
    top: topEnd,
    bottom: usableBottom,
  };
}

/** Whether a bar or bar item is in the vertical bar column: centered in it and no wider than it. Bars that cross it aren't. */
function isInColumn(bar: Rect, column: Rect): boolean {
  const centerX = bar.x + bar.width / 2;
  return (
    bar.width <= column.width + EDGE_TOLERANCE &&
    centerX >= column.x &&
    centerX <= maxX(column)
  );
}

/** The bars and bar items in the column. */
function columnBars(
  column: Rect,
  metrics: GranularSafeAreaMetrics
): SystemBarFrame[] {
  return metrics.systemBars.filter((bar) => isInColumn(bar, column));
}

/**
 * Fallback edge for a floating UIKit bar (such as a Liquid Glass tab bar pill floating above the home indicator) that
 * doesn't touch an edge or inset band directly: horizontal bars hug top/bottom, vertical bars hug left/right.
 */
function nearestBarEdge(frame: Rect, width: number, height: number): Edge {
  if (frame.width >= frame.height) {
    return frame.y + frame.height / 2 <= height / 2 ? 'top' : 'bottom';
  }
  return frame.x + frame.width / 2 <= width / 2 ? 'left' : 'right';
}

/** Whether `metrics.systemBars` contains a horizontal bar along the bottom outside the vertical column. */
function hasHorizontalBottomBar(
  metrics: GranularSafeAreaMetrics,
  column: Rect
): boolean {
  const bounds = { x: 0, y: 0, width: metrics.width, height: metrics.height };
  return metrics.systemBars.some((bar) => {
    const frame = intersection(bar, bounds);
    if (!frame || isInColumn(frame, column)) return false;
    return (
      frame.width > frame.height &&
      frame.y + frame.height / 2 > metrics.height / 2
    );
  });
}

/**
 * Whether UIKit uses the vertical bar column for navigation and tab bar controls, rather than only for the status
 * cluster. On the iPhone Duo closed (outer display) and in Split View on the inner display (left or right half),
 * UIKit places the back button, header items and tab bar in the side column. On the Duo open full-screen in landscape,
 * `verticalBarEdge` is still reported for the status cluster while UIKit places the tab bar along the bottom and the
 * navigation bar along the top.
 */
export function usesVerticalBarForControls(
  metrics: GranularSafeAreaMetrics
): boolean {
  if (metrics.platform !== 'ios' || !metrics.reservedRegionsSupported) {
    return false;
  }
  const edge = resolveVerticalBarEdge(metrics);
  if (!edge) return false;
  const column = verticalBarColumn(edge, metrics);
  // Direct observation from UIKit's visible tab bar wins.
  if (metrics.tabBarEdge && metrics.tabBarEdge !== edge) return false;
  if (metrics.tabBarEdge === edge) return true;
  // Direct observation from UIKit's visible bar items in the column.
  if (columnBars(column, metrics).length > 0) return true;
  // A horizontal bottom bar in `systemBars` (when `tabBarEdge` wasn't reported) proves bars are horizontal.
  if (hasHorizontalBottomBar(metrics, column)) return false;
  // Without visible bars to observe (e.g. pushed screen with hidden tab bar and custom header, or JS navigation):
  // - Outer display (`divisions.length === 0`) and inner Split View (division hugs one window edge) use the column
  //   for bars.
  // - Full-screen inner display in landscape has a division crossing the interior of the window and keeps the column
  //   for the status cluster only.
  return !hasVerticalInteriorDivision(metrics);
}

/** The system's vertical bar: the column on one side that holds the status cluster and any bar items. */
export type VerticalBar = {
  /** The physical edge the bar is on. */
  edge: 'left' | 'right';
  /** The whole column, the inset band on that edge, in the provider's coordinates. */
  column: Rect;
  /** Where bar items start: right below a top status cluster, or past the top margin when the cluster is at the bottom. */
  top: number;
  /** Where bar items end: above the bottom inset and any bottom camera cluster. */
  bottom: number;
  /** The status/camera cluster in the column across its full width, or `null` when none overlaps it. */
  status: Rect | null;
  /** Which end of the column `status` sits at: `'start'` (top), `'end'` (bottom), or `null` when `status` is `null`. */
  statusEdge: 'start' | 'end' | null;
  /** The horizontal center of the bar items. On the Duo it lines up with the camera, not with the column. */
  centerX: number;
  /** The bar items UIKit currently shows in the column (back button, header items, tab bar), top to bottom. */
  items: Rect[];
  /** The active cameras in the column, top to bottom. */
  cameras: Rect[];
  /**
   * Whether UIKit uses this column for navigation and tab bar controls. `false` when the column holds only the
   * status cluster (such as the iPhone Duo open in landscape).
   */
  acceptsControls: boolean;
};

/**
 * The vertical bar, if the platform has a side status/bar column where this provider is: the iPhone Duo closed, or
 * open in landscape. `null` everywhere else, and when the native side can't say where the status cluster ends.
 */
export function getVerticalBar(
  metrics: GranularSafeAreaMetrics
): VerticalBar | null {
  if (!metrics.reservedRegionsSupported) return null;
  const edge = resolveVerticalBarEdge(metrics);
  if (!edge) return null;
  const { width, insets } = metrics;
  const column = verticalBarColumn(edge, metrics);
  const cluster = statusCluster(edge, column, metrics);
  if (cluster === null) return null;

  const items = columnBars(column, metrics)
    .map(rectOf)
    .sort((a, b) => a.y - b.y);
  // The bar layout region is where UIKit lays out bar items. It's narrower than the column and centered on the camera
  // (48 pt from the window edge on the Duo, matching the left Split View column too).
  let centerX =
    insets[edge] > 0
      ? column.x + column.width / 2
      : items.length > 0
        ? items[0]!.x + items[0]!.width / 2
        : edge === 'left'
          ? Math.min(maxX(column), DEFAULT_VERTICAL_BAR_CENTER_OFFSET)
          : Math.max(column.x, width - DEFAULT_VERTICAL_BAR_CENTER_OFFSET);
  const region = metrics.barRegionInsets;
  if (region) {
    const start = region.left;
    const end = width - region.right;
    const center = (start + end) / 2;
    if (end > start && center >= column.x && center <= maxX(column)) {
      centerX = center;
    }
  }
  return {
    edge,
    column,
    top: cluster.top,
    bottom: cluster.bottom,
    status: cluster.frame,
    statusEdge: cluster.edge,
    centerX,
    items,
    cameras: columnCameras(column, metrics),
    acceptsControls: usesVerticalBarForControls(metrics),
  };
}

/**
 * The active cameras in the vertical bar column. The platform reports the whole status cluster as an occlusion too,
 * spanning the column; it's not a camera. The cameras are the narrower occlusions in the column.
 */
function columnCameras(column: Rect, metrics: GranularSafeAreaMetrics): Rect[] {
  return metrics.occlusions
    .filter(
      (o) =>
        o.active &&
        overlaps(o, column) &&
        o.width < column.width - EDGE_TOLERANCE
    )
    .map(rectOf)
    .sort((a, b) => a.y - b.y);
}

/**
 * The edge the system puts a tab bar on where these metrics are, whether or not the app shows one: where UIKit
 * actually laid out its visible tab bar when present, the vertical bar's edge when UIKit uses the column for bars
 * (the iPhone Duo closed), the top of an iPad window of regular width, and the bottom everywhere else (including the
 * Duo open in landscape and portrait, Android and the web). `bottom` without metrics.
 */
export function getTabBarEdge(metrics: GranularSafeAreaMetrics | null): Edge {
  if (metrics?.platform !== 'ios') return 'bottom';
  if (metrics.tabBarEdge) return metrics.tabBarEdge;
  if (usesVerticalBarForControls(metrics)) {
    const vertical = resolveVerticalBarEdge(metrics);
    if (vertical) return vertical;
  }
  if (metrics.idiom === 'pad' && metrics.horizontalSizeClass === 'regular') {
    return 'top';
  }
  return 'bottom';
}

/**
 * The frame of the currently visible UIKit tab bar (`UITabBar` or floating tab platter), in the provider's
 * coordinates, or `null` when no tab bar is visible (or outside iOS).
 *
 * Only UIKit knows which of its bars is the tab bar, so this is `metrics.tabBarFrame`, which the native side always
 * reports. Metrics without it (written by hand) have no tab bar: a bar in `metrics.systemBars` can as well be a
 * toolbar or a group of header items, and a guess would make room for a tab bar that isn't there.
 */
export function getTabBarFrame(
  metrics: GranularSafeAreaMetrics | null
): Rect | null {
  if (metrics?.platform !== 'ios' || !metrics.tabBarFrame) return null;
  return intersection(metrics.tabBarFrame, {
    x: 0,
    y: 0,
    width: metrics.width,
    height: metrics.height,
  });
}

/** The size of a vertical bar button: the glass circle UIKit draws for the back button and bar items. */
export const VERTICAL_BAR_ITEM_SIZE = 48;

/**
 * The vertical bar's back button slot (right below the status cluster), without checking whether UIKit currently draws
 * a bar item somewhere in the window at that position. `null` when UIKit doesn't use the column for bars (such as the
 * Duo open in landscape) or when there isn't room for a button.
 */
export function verticalBarBackButtonSlot(bar: VerticalBar): Rect | null {
  if (!bar.acceptsControls) return null;
  const size = VERTICAL_BAR_ITEM_SIZE;
  if (bar.bottom - bar.top < size) return null;
  return {
    x: bar.centerX - size / 2,
    y: bar.top,
    width: size,
    height: size,
  };
}

/**
 * Where a back button goes in the vertical bar: the top slot, right below the status cluster, where UIKit puts the
 * back button of a navigation controller. `null` when UIKit doesn't use the column for bars (such as the Duo open in
 * landscape), without a vertical bar, or when a UIKit bar item already sits there (a native header shows its own).
 */
export function verticalBarBackButtonFrame(bar: VerticalBar): Rect | null {
  const frame = verticalBarBackButtonSlot(bar);
  if (!frame) return null;
  return bar.items.some((item) => overlaps(item, frame)) ? null : frame;
}

/**
 * The strip along one edge where the system puts its controls and yours may join: the iPhone Duo's vertical bar, an
 * Android caption bar. What's in it, and where it's free.
 */
export type SystemControls = {
  /** The edge the strip runs along. */
  edge: Edge;
  /** The whole strip: the inset band on that edge. */
  strip: Rect;
  /**
   * What the system has in the strip: the status cluster, its controls, the end beyond where controls may go, and the
   * controls of your own in `extra`, from start to end. Ones that overlap (your back button over UIKit's) are one;
   * ones that only touch (the back button right below the status cluster) stay apart.
   */
  occupied: Rect[];
  /** The stretches of the strip nothing occupies, where your own controls may go, from start to end. */
  free: Rect[];
  /** The size of the system's own controls in the strip. */
  itemSize: number;
  /**
   * How many `itemSize` control buttons fit cleanly across `free` (assuming 8 pt inter-item spacing). Useful for
   * sizing custom vertical bar actions or collapsing overflow items before they collide with the tab bar.
   */
  availableSlots: number;
  /** The line the system centers its controls on, across the strip: an x for a vertical strip, a y for a horizontal one. */
  center: number;
  /**
   * The status/camera cluster in the strip (on the iPhone Duo: the camera, and the time and signal when shown), across
   * the strip's width, or `null` when there's none. Check `statusEdge` to tell whether it sits at the start (top) or
   * the end (bottom, as on the closed Duo in landscape-right).
   */
  status: Rect | null;
  /**
   * Which end of the strip `status` sits at: `'start'` (top of a vertical strip), `'end'` (bottom, as on the closed
   * iPhone Duo in landscape with the camera at the bottom), or `null` when `status` is `null`.
   */
  statusEdge: 'start' | 'end' | null;
  /**
   * Where the system's controls start along the strip: a y for a vertical strip, an x for a horizontal one. On the
   * iPhone Duo, the top of the back button's slot (below a top status cluster, or 24 pt from the top when the cluster
   * sits at the bottom). In an Android caption bar, where its first window button starts.
   */
  start: number;
  /**
   * Every active camera housing in the strip, top to bottom, in the provider's coordinates. On the iPhone Duo, the
   * system centers its controls horizontally on the camera, which sits at the top in portrait and landscape-left
   * (`statusEdge === 'start'`) and at the bottom in landscape-right (`statusEdge === 'end'`). Check
   * `statusEdge === 'start'` before aligning top-of-screen UI with `cameras[0]`. Empty where there's none or it's off.
   */
  cameras: Rect[];
  /**
   * Whether the system puts navigation/tab bar controls in this strip (`true` on the iPhone Duo closed and Android
   * desktop caption bars; `false` on the Duo open in landscape where the strip holds only the status cluster).
   */
  hasBars: boolean;
};

/**
 * The system controls strip where these metrics are, or `null` when there isn't one, or the platform can't say what's
 * in it. `extra` adds controls of your own that sit in the strip, such as the system back button.
 */
export function getSystemControls(
  metrics: GranularSafeAreaMetrics,
  extra: readonly Rect[] = []
): SystemControls | null {
  if (metrics.platform === 'android') {
    return getAndroidSystemControls(metrics, extra);
  }
  const bar = getVerticalBar(metrics);
  if (!bar) return null;
  const { column } = bar;
  const across = (y: number, height: number): Rect => ({
    x: column.x,
    y,
    width: column.width,
    height,
  });
  const taken: Rect[] = [];
  if (bar.top > column.y) taken.push(across(column.y, bar.top - column.y));
  for (const item of [...bar.items, ...extra]) {
    const clipped = intersection(item, column);
    if (clipped) taken.push(across(clipped.y, clipped.height));
  }
  if (bar.bottom < maxY(column))
    taken.push(across(bar.bottom, maxY(column) - bar.bottom));
  const { occupied, free, availableSlots } = layOutStrip(
    bar.edge,
    column,
    taken,
    VERTICAL_BAR_ITEM_SIZE
  );

  return {
    edge: bar.edge,
    strip: rectOf(column),
    occupied,
    free,
    itemSize: VERTICAL_BAR_ITEM_SIZE,
    availableSlots,
    center: bar.centerX,
    status: bar.status ? rectOf(bar.status) : null,
    statusEdge: bar.statusEdge,
    start: bar.top,
    cameras: bar.cameras,
    hasBars: bar.acceptsControls,
  };
}

/** The system tab bar: the edge the system puts one on here, and where UIKit draws the one it shows, if any. */
export type SystemTabBar = {
  /**
   * The edge the system puts a tab bar on here, whether or not the app shows one: where UIKit actually laid out its
   * visible tab bar, the vertical bar's edge when UIKit uses the column for bars (the iPhone Duo closed), the top of an
   * iPad window of regular width, and the bottom everywhere else.
   */
  edge: Edge;
  /** The frame of the visible UIKit tab bar in the provider's coordinates, or `null` when none is visible. */
  frame: Rect | null;
};

/** The system chrome around the app: the tab bar, the bottom bar line, the shared top band and the controls strip. */
export type SystemBars = {
  tabBar: SystemTabBar;
  /**
   * iOS 27.1+: how far above the bottom edge UIKit floats a 48 pt bottom bar so it lines up with the system tab bar,
   * or `null` when unavailable.
   */
  bottomBarInset: number | null;
  /**
   * Where a custom top bar can share the top safe-area band alongside a single corner status cluster (the iPhone Duo
   * inner display in portrait, or folded in horizontal-bar mode), or `null` everywhere else.
   */
  sharedTopBand: SharedTopBand | null;
  /** The strip where the system puts its controls (the iPhone Duo's vertical bar, an Android caption bar), or `null`. */
  controls: SystemControls | null;
};

const NO_SYSTEM_BARS: SystemBars = Object.freeze({
  tabBar: Object.freeze({ edge: 'bottom' as Edge, frame: null }),
  bottomBarInset: null,
  sharedTopBand: null,
  controls: null,
});

/**
 * The system chrome where these metrics are. `extra` adds controls of your own to the controls strip, such as the
 * system back button. Without metrics: a bottom tab bar edge and nothing else.
 */
export function getSystemBars(
  metrics: GranularSafeAreaMetrics | null,
  extra: readonly Rect[] = []
): SystemBars {
  if (!metrics) return NO_SYSTEM_BARS;
  return {
    tabBar: { edge: getTabBarEdge(metrics), frame: getTabBarFrame(metrics) },
    bottomBarInset: getBottomBarInset(metrics),
    sharedTopBand: getSharedTopBand(metrics),
    controls: getSystemControls(metrics, extra),
  };
}

function ownerOf(bar: SystemBarFrame): { owner?: number } {
  return bar.owner !== undefined ? { owner: bar.owner } : {};
}

/**
 * Re-expresses metrics measured for a larger view (usually the window) for a sub-rectangle of it, such as a provider
 * that doesn't start at the window's origin. `rect` is in the larger view's coordinates.
 */
export function metricsForSubrect(
  metrics: GranularSafeAreaMetrics,
  rect: Rect
): GranularSafeAreaMetrics {
  const dx = -rect.x;
  const dy = -rect.y;
  const move = (r: Rect) => translate(r, dx, dy);
  // Insets are measured from the larger view's edges: what's left of each inside the sub-rectangle.
  const shift = (i: EdgeInsets): EdgeInsets => ({
    top: Math.max(0, i.top - rect.y),
    left: Math.max(0, i.left - rect.x),
    bottom: Math.max(0, maxY(rect) - (metrics.height - i.bottom)),
    right: Math.max(0, maxX(rect) - (metrics.width - i.right)),
  });
  const clampInsets = (i: EdgeInsets): EdgeInsets => ({
    top: Math.min(i.top, rect.height),
    bottom: Math.min(i.bottom, rect.height),
    left: Math.min(i.left, rect.width),
    right: Math.min(i.right, rect.width),
  });
  const parentBarEdge = resolveVerticalBarEdge(metrics);
  const keepsVerticalBar =
    parentBarEdge !== null &&
    intersection(verticalBarColumn(parentBarEdge, metrics), rect) !== null;
  const { android } = metrics;
  return {
    ...metrics,
    width: rect.width,
    height: rect.height,
    insets: clampInsets(shift(metrics.insets)),
    verticalBarEdge: keepsVerticalBar ? metrics.verticalBarEdge : null,
    statusBar: metrics.statusBar ? move(metrics.statusBar) : null,
    barRegionInsets:
      keepsVerticalBar && metrics.barRegionInsets
        ? shift(metrics.barRegionInsets)
        : null,
    occlusions: metrics.occlusions.map((o) => ({
      ...move(o),
      active: o.active,
    })),
    divisions: metrics.divisions.map((d) => ({ ...move(d), active: d.active })),
    systemBars: metrics.systemBars.map(move),
    windowControls: metrics.windowControls
      ? move(metrics.windowControls)
      : null,
    ...(metrics.tabBarFrame !== undefined && {
      tabBarFrame: metrics.tabBarFrame ? move(metrics.tabBarFrame) : null,
    }),
    ...(metrics.bottomBarInset !== undefined && {
      bottomBarInset: Math.max(
        0,
        Math.min(
          rect.height,
          maxY(rect) - (metrics.height - metrics.bottomBarInset)
        )
      ),
    }),
    ...(metrics.topBarRegionInsets !== undefined && {
      topBarRegionInsets: metrics.topBarRegionInsets
        ? shift(metrics.topBarRegionInsets)
        : null,
    }),
    ...(android && {
      android: {
        ...android,
        bars: clampInsets(shift(android.bars)),
        caption: clampInsets(shift(android.caption)),
        cutout: clampInsets(shift(android.cutout)),
        corners: android.corners.map(move),
        ...(android.waterfall && {
          waterfall: clampInsets(shift(android.waterfall)),
        }),
      },
    }),
  };
}

/** Metrics with only regular insets, for platforms that report nothing else, such as the web. */
export function metricsFromInsets(
  width: number,
  height: number,
  insets: EdgeInsets,
  platform: GranularSafeAreaMetrics['platform'] = 'web'
): GranularSafeAreaMetrics {
  return {
    platform,
    width,
    height,
    insets,
    verticalBarEdge: null,
    layoutDirection: 'ltr',
    statusBar: null,
    barRegionInsets: null,
    occlusions: [],
    divisions: [],
    systemBars: [],
    barContainersVisible: false,
    barItemsKnown: false,
    reservedRegionsSupported: false,
  };
}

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
  {
    regions,
    bands,
    granular = false,
    dynamic = false,
    avoidScrollingEdges = false,
    scroll = NO_SCROLL,
    covers = ALWAYS,
    ...options
  }: SafeAreaViewInsetsOptions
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
  return computeElementInsets(rect, avoiding, {
    ...options,
    edges: effectiveEdges,
    visible: area,
  });
}

/** Where an element can be seen: its `visible` area, or else the whole provider. */
function visibleArea({ bounds, visible }: ElementInsetsOptions): Rect {
  const all = { x: 0, y: 0, width: bounds.width, height: bounds.height };
  return (visible && intersection(visible, all)) ?? (visible ? EMPTY : all);
}

const EMPTY: Rect = Object.freeze({ x: 0, y: 0, width: 0, height: 0 });

/**
 * A region as the native side takes it. `edge`: 0 floating, then 1 top, 2 right, 3 bottom, 4 left. `side`: for a
 * corner region (`edge > 0`), the other edge it hugs, coded the same way; for a floating fold (`edge === 0`), its
 * constrained avoidance axis (`1` vertical / top+bottom for a horizontal fold, `2` horizontal / left+right for a
 * vertical fold); `0` otherwise. `owner`: the view drawing it, 0 for system UI. `band`: a whole inset band.
 */
export type TrackedRegion = Rect & {
  edge: number;
  side: number;
  owner: number;
  band: boolean;
};

const EDGE_CODES: Record<Edge, number> = {
  top: 1,
  right: 2,
  bottom: 3,
  left: 4,
};

/** Which way a fold region runs: its own `orientation`, or else the longer side of its frame. */
function foldAxis(region: SafeAreaRegion): 'vertical' | 'horizontal' | null {
  return region.orientation ?? foldOrientation(region.frame);
}

/** A floating fold's axis as the native side takes it: 2 moves off a vertical fold sideways, 1 off a horizontal one up or down. */
const FOLD_AXIS_CODES = { vertical: 2, horizontal: 1, none: 0 } as const;

/**
 * `spacing` as the geometry takes it: a finite number of points, at least 0. Less clearance than none means none, and
 * anything else would make a view's own padding look like it clears a region it doesn't. The native views clamp the
 * prop the same way.
 */
export function normalizeSpacing(spacing: number | undefined): number {
  return typeof spacing === 'number' && Number.isFinite(spacing) && spacing > 0
    ? spacing
    : 0;
}

/** The regions to hand the native side: only the kinds in `avoid`, grown by `spacing`. */
export function trackedRegions(
  regions: readonly SafeAreaRegion[],
  {
    avoid = DEFAULT_AVOID,
    spacing: rawSpacing,
  }: { avoid?: readonly SafeAreaRegionKind[]; spacing?: number }
): TrackedRegion[] {
  const spacing = normalizeSpacing(rawSpacing);
  return regions
    .filter((region) => isAvoided(region, avoid))
    .map((region) => ({
      ...(spacing > 0 ? expand(region.frame, spacing) : rectOf(region.frame)),
      edge: region.edge ? EDGE_CODES[region.edge] : 0,
      side: region.side
        ? EDGE_CODES[region.side]
        : !region.edge && region.kind === 'fold'
          ? FOLD_AXIS_CODES[foldAxis(region) ?? 'none']
          : 0,
      owner: region.owner ?? 0,
      band: region.kind === 'inset',
    }));
}

/** The provider edge a rectangle is closest to: the one an accessory belongs to, unless it says otherwise. */
export function nearestEdge(
  frame: Rect,
  bounds: { width: number; height: number }
): Edge {
  const distances: [Edge, number][] = [
    ['bottom', bounds.height - maxY(frame)],
    ['top', frame.y],
    ['right', bounds.width - maxX(frame)],
    ['left', frame.x],
  ];
  return distances.reduce((best, next) => (next[1] < best[1] ? next : best))[0];
}

/**
 * Bit in the native `edges` mask telling the view to keep regions on edges a scroll view scrolls towards, instead of
 * leaving them to the scroll view's content inset.
 */
const AVOID_SCROLLING_EDGES_BIT = 16;

/** Edges as bits, for the native side: 1 top, 2 right, 4 bottom, 8 left, plus bit 16 for `avoidScrollingEdges`. */
export function edgeMask(
  edges: readonly Edge[],
  avoidScrollingEdges = false
): number {
  let mask = avoidScrollingEdges ? AVOID_SCROLLING_EDGES_BIT : 0;
  for (const edge of new Set(edges)) mask += 2 ** (EDGE_CODES[edge] - 1);
  return mask;
}

const ALL_ADDITIVE: Readonly<Record<Edge, EdgeMode>> = Object.freeze({
  top: 'additive',
  right: 'additive',
  bottom: 'additive',
  left: 'additive',
});

function isEdgeList(edges: Edges): edges is readonly Edge[] {
  return Array.isArray(edges);
}

/**
 * `edges` as react-native-safe-area-context takes them, on every edge: a list of edges (each `additive`), or an
 * object with `additive`, `maximum` or `off` per edge (missing ones `off`). All four are `additive` by default.
 */
export function edgeModes(edges?: Edges): Readonly<Record<Edge, EdgeMode>> {
  if (edges == null) return ALL_ADDITIVE;
  if (isEdgeList(edges)) {
    const modes: Record<Edge, EdgeMode> = {
      top: 'off',
      right: 'off',
      bottom: 'off',
      left: 'off',
    };
    for (const edge of edges) modes[edge] = 'additive';
    return modes;
  }
  return {
    top: edges.top ?? 'off',
    right: edges.right ?? 'off',
    bottom: edges.bottom ?? 'off',
    left: edges.left ?? 'off',
  };
}

/** The edges that are not `off`. */
export function activeEdges(modes: Readonly<Record<Edge, EdgeMode>>): Edge[] {
  return EDGES.filter((edge) => modes[edge] !== 'off');
}

/**
 * Where an element would be without the margin it got from `mode="margin"`, which moved each of its edges in by that
 * much. Measuring that instead keeps the margin from feeding back into the next result.
 */
export function withoutMargins(rect: Rect, margins: EdgeInsets): Rect {
  return {
    x: rect.x - margins.left,
    y: rect.y - margins.top,
    width: rect.width + margins.left + margins.right,
    height: rect.height + margins.top + margins.bottom,
  };
}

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
    const axis = region.kind === 'fold' ? foldAxis(region) : null;
    const candidates: readonly Edge[] =
      axis === 'vertical'
        ? ['left', 'right']
        : axis === 'horizontal'
          ? ['top', 'bottom']
          : EDGES;
    let best: Edge | null = null;
    for (const edge of candidates) {
      if (!edges.includes(edge)) continue;
      if (best === null || innerNeed[edge] < innerNeed[best]) best = edge;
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

/**
 * True when, after a padding change on `edge`, the element grew by exactly the change, all of it on that edge: that
 * edge moved outwards by the change and the opposite one stayed. Such an element is sized by its content and grows
 * towards the region it is avoiding: padding can't move its content, and recomputing from the grown box would only grow
 * it more.
 *
 * An element that grows the other way is fine, such as a content-sized bar pinned to the bottom getting bottom
 * padding: its top moves up, its bottom stays, and the padding moves its content. So is one that moves, such as a
 * dynamic view sliding towards a region (or away from it) as fast as its padding changes: its size stays the same.
 */
export function followsOwnPadding(
  previous: { rect: Rect; applied: EdgeInsets },
  rect: Rect,
  applied: EdgeInsets,
  edge: Edge
): boolean {
  const change = applied[edge] - previous.applied[edge];
  if (change === 0) return false;
  const moved = {
    top: previous.rect.y - rect.y,
    left: previous.rect.x - rect.x,
    bottom: maxY(rect) - maxY(previous.rect),
    right: maxX(rect) - maxX(previous.rect),
  }[edge];
  const grew =
    edge === 'left' || edge === 'right'
      ? rect.width - previous.rect.width
      : rect.height - previous.rect.height;
  return (
    Math.abs(moved - change) < ROUNDING_TOLERANCE &&
    Math.abs(grew - change) < ROUNDING_TOLERANCE
  );
}

/** Removes an `offset`-mode translation from a measured rectangle, so applying a result never feeds back into it. */
export function removeOffset(rect: Rect, applied: EdgeInsets): Rect {
  return translate(
    rect,
    -(applied.left - applied.right),
    -(applied.top - applied.bottom)
  );
}

/**
 * Where an element sits in the provider, described the way absolute positioning is: any of `top`, `right`, `bottom`,
 * `left`, `width` and `height`. Missing values stretch the element to the provider's edges, so `{ top: 0, height: 56 }`
 * is a full-width strip at the top and `{}` is the whole provider.
 */
export type GranularPlacement = {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
  width?: number;
  height?: number;
};

function placeAxis(
  start: number | undefined,
  end: number | undefined,
  size: number | undefined,
  total: number
): [number, number] {
  const origin =
    start ?? (end !== undefined && size !== undefined ? total - end - size : 0);
  return [origin, size ?? total - origin - (end ?? 0)];
}

export function placementToRect(
  placement: GranularPlacement,
  bounds: { width: number; height: number }
): Rect {
  const [x, width] = placeAxis(
    placement.left,
    placement.right,
    placement.width,
    bounds.width
  );
  const [y, height] = placeAxis(
    placement.top,
    placement.bottom,
    placement.height,
    bounds.height
  );
  return { x, y, width, height };
}

function kindsEqual(
  a: readonly SafeAreaRegionKind[] | undefined,
  b: readonly SafeAreaRegionKind[] | undefined
) {
  if (!a || !b) return a === b;
  return a.length === b.length && a.every((kind, i) => kind === b[i]);
}

export function regionsEqual(
  a: readonly SafeAreaRegion[],
  b: readonly SafeAreaRegion[]
) {
  return (
    a.length === b.length &&
    a.every((region, i) => {
      const other = b[i];
      return (
        other !== undefined &&
        region.kind === other.kind &&
        region.edge === other.edge &&
        region.side === other.side &&
        region.orientation === other.orientation &&
        kindsEqual(region.kinds, other.kinds) &&
        region.owner === other.owner &&
        rectsEqual(region.frame, other.frame)
      );
    })
  );
}

export function insetsEqual(
  a: EdgeInsets,
  b: EdgeInsets,
  epsilon = EQUALITY_EPSILON
) {
  return EDGES.every((edge) => Math.abs(a[edge] - b[edge]) < epsilon);
}

export function rectsEqual(
  a: Rect | null,
  b: Rect | null,
  epsilon = EQUALITY_EPSILON
) {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.x - b.x) < epsilon &&
    Math.abs(a.y - b.y) < epsilon &&
    Math.abs(a.width - b.width) < epsilon &&
    Math.abs(a.height - b.height) < epsilon
  );
}

export function sharedTopBandEqual(
  a: SharedTopBand | null,
  b: SharedTopBand | null,
  epsilon = EQUALITY_EPSILON
) {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.height - b.height) < epsilon &&
    Math.abs(a.left - b.left) < epsilon &&
    Math.abs(a.right - b.right) < epsilon &&
    Math.abs(a.center - b.center) < epsilon
  );
}

export function safeAreaFoldEqual(
  a: SafeAreaFold | null,
  b: SafeAreaFold | null,
  epsilon = EQUALITY_EPSILON
) {
  if (!a || !b) return a === b;
  return (
    a.orientation === b.orientation &&
    a.active === b.active &&
    a.placement === b.placement &&
    rectsEqual(a.frame, b.frame, epsilon)
  );
}

export function systemTabBarEqual(a: SystemTabBar, b: SystemTabBar) {
  return a.edge === b.edge && rectsEqual(a.frame, b.frame);
}

export function bottomBarInsetEqual(
  a: number | null,
  b: number | null,
  epsilon = EQUALITY_EPSILON
) {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < epsilon;
}

function rectListsEqual(a: readonly Rect[], b: readonly Rect[]) {
  return a.length === b.length && a.every((r, i) => rectsEqual(r, b[i]!));
}

export function systemControlsEqual(
  a: SystemControls | null,
  b: SystemControls | null
) {
  if (!a || !b) return a === b;
  return (
    a.edge === b.edge &&
    a.itemSize === b.itemSize &&
    a.availableSlots === b.availableSlots &&
    Math.abs(a.center - b.center) < EQUALITY_EPSILON &&
    Math.abs(a.start - b.start) < EQUALITY_EPSILON &&
    a.statusEdge === b.statusEdge &&
    a.hasBars === b.hasBars &&
    rectsEqual(a.strip, b.strip) &&
    rectsEqual(a.status, b.status) &&
    rectListsEqual(a.occupied, b.occupied) &&
    rectListsEqual(a.free, b.free) &&
    rectListsEqual(a.cameras, b.cameras)
  );
}
