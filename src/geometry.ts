import { buildAndroidRegions, getAndroidSystemControls } from './android';
import type { BuildRegionsOptions } from './bands';
import { layOutStrip } from './controls';
import {
  getVerticalBar,
  getTabBarBottom,
  getTabBarEdge,
  getTabBarFrame,
  VERTICAL_BAR_ITEM_SIZE,
} from './iosBars';
import {
  buildIOSRegions,
  getSharedTopBand,
  getBottomBarInset,
  type SharedTopBand,
} from './iosRegions';
import type { SafeAreaFold } from './folds';
import {
  EDGES,
  EQUALITY_EPSILON,
  intersection,
  maxX,
  maxY,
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
} from './types';

export {
  DEFAULT_AVOID,
  ZERO_INSETS,
  normalizeSpacing,
  isAvoided,
} from './avoidance';
export { getSafeAreaFold, type SafeAreaFold } from './folds';
export {
  hasEdgeDivision,
  hasVerticalInteriorDivision,
  verticalBarColumn,
  resolveVerticalBarEdge,
  verticalBarBandIssue,
  type VerticalBarBandIssue,
  usesVerticalBarForControls,
  getVerticalBar,
  getTabBarBottom,
  getTabBarEdge,
  getTabBarFrame,
  VERTICAL_BAR_ITEM_SIZE,
  type VerticalBar,
  verticalBarBackButtonFrame,
  verticalBarBackButtonSlot,
} from './iosBars';
export {
  getSharedTopBand,
  getBottomBarInset,
  type SharedTopBand,
} from './iosRegions';
export { metricsForSubrect, metricsFromInsets } from './windowMetrics';
export {
  edgeMask,
  trackedRegions,
  trackedCoverage,
  type TrackedRegion,
} from './trackedRegions';
export {
  safeAreaViewInsets,
  safeAreaViewOffset,
  NO_SCROLL,
  type SafeAreaViewInsetsOptions,
} from './viewGeometry';
export {
  computeElementInsets,
  type ElementInsetsOptions,
} from './elementInsets';
export { EDGES, overlaps };
export type { BuildRegionsOptions } from './bands';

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
  return metrics.platform === 'android'
    ? buildAndroidRegions(metrics, { granular })
    : buildIOSRegions(metrics, { granular });
}

/**
 * The strip along one edge where the system puts its controls and yours may join: the iPhone Duo's vertical bar, an
 * Android caption bar. What's in it, and where it's free.
 */
export type SystemControls = Readonly<{
  /** The edge the strip runs along. */
  edge: Edge;
  /** The whole strip: the inset band on that edge. */
  strip: Readonly<Rect>;
  /**
   * What the system has in the strip: the status cluster, its controls, the end beyond where controls may go, and the
   * controls of your own in `extra`, from start to end. Ones that overlap (your back button over UIKit's) are one;
   * ones that only touch (the back button right below the status cluster) stay apart.
   */
  occupied: readonly Readonly<Rect>[];
  /** The stretches of the strip nothing occupies, where your own controls may go, from start to end. */
  free: readonly Readonly<Rect>[];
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
  status: Readonly<Rect> | null;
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
  cameras: readonly Readonly<Rect>[];
  /**
   * Whether the system puts controls in this strip, even when hidden. This includes the Duo's vertical bar
   * (closed or open in landscape) and Android desktop caption bars.
   */
  hasBars: boolean;
}>;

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

/**
 * The system tab bar: the edge the system puts one on here, where UIKit draws the one it shows, if any, and the line
 * a tab bar in the side column sits on.
 */
export type SystemTabBar = Readonly<{
  /**
   * The visible tab bar's edge, or where the system would put one. The Duo uses its vertical bar edge when closed
   * or open in landscape. A regular-width iPad window uses the top. Defaults to the bottom elsewhere.
   */
  edge: Edge;
  /** The frame of the visible UIKit tab bar in the provider's coordinates, or `null` when none is visible. */
  frame: Readonly<Rect> | null;
  /**
   * Where `edge` is `'left'` or `'right'` (the iPhone Duo's vertical bar): the y the tab bar's bottom edge sits on,
   * in the provider's coordinates, whether or not it's showing. It stays the same on a pushed screen that hides the
   * tabs and through push and pop transitions, and equals `frame.y + frame.height` while the tab bar shows. `null`
   * for tab bars on the top or bottom edge, and where the platform doesn't say (before iOS 27.1).
   */
  bottom: number | null;
}>;

/** The system chrome around the app: the tab bar, the bottom bar line, the shared top band and the controls strip. */
export type SystemBars = Readonly<{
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
}>;

const NO_SYSTEM_BARS: SystemBars = Object.freeze({
  tabBar: Object.freeze({ edge: 'bottom' as Edge, frame: null, bottom: null }),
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
    tabBar: {
      edge: getTabBarEdge(metrics),
      frame: getTabBarFrame(metrics),
      bottom: getTabBarBottom(metrics),
    },
    bottomBarInset: getBottomBarInset(metrics),
    sharedTopBand: getSharedTopBand(metrics),
    controls: getSystemControls(metrics, extra),
  };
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

/** Two lengths or positions that may be unknown: both unknown, or both known and within `epsilon`. */
function optionalNumbersEqual(
  a: number | null,
  b: number | null,
  epsilon = EQUALITY_EPSILON
) {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < epsilon;
}

export function systemTabBarEqual(a: SystemTabBar, b: SystemTabBar) {
  return (
    a.edge === b.edge &&
    rectsEqual(a.frame, b.frame) &&
    optionalNumbersEqual(a.bottom, b.bottom)
  );
}

export function bottomBarInsetEqual(
  a: number | null,
  b: number | null,
  epsilon = EQUALITY_EPSILON
) {
  return optionalNumbersEqual(a, b, epsilon);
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
