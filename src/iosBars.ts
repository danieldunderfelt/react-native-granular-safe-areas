import {
  bandRect,
  EDGE_TOLERANCE,
  intersection,
  maxX,
  maxY,
  OPPOSITE,
  overlaps,
  rectOf,
} from './rect';
import type {
  Edge,
  GranularSafeAreaMetrics,
  Rect,
  SystemBarFrame,
} from './types';

/**
 * The smallest width and height, in points, of a real status bar frame. A vertical status bar reports a placeholder
 * instead (466 x 2 pt at the top on the closed iPhone Duo), which says nothing about where the status items are.
 */
export const MIN_STATUS_BAR_SIZE = 10;

/**
 * The smallest `barRegionInsets.top`, in points, that is a status cluster above the vertical bar's items. Less is
 * only UIKit's adaptation to the display's rounded corner (2.33 pt on the closed iPhone Duo).
 */
const MIN_STATUS_CLUSTER_DEPTH = 10;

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
 * Whether a vertical fold division (a book hinge) crosses the interior of the window. This distinguishes a full-screen
 * window from a Split View pane. UIKit can put controls in a side column in either layout.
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

/** An unrecognized container can hold controls anywhere along the column. Never offer its slots as free. */
function hasUnknownItems(metrics: GranularSafeAreaMetrics): boolean {
  return (
    metrics.barContainersVisible &&
    !metrics.barItemsKnown &&
    usesVerticalBarForControls(metrics)
  );
}

/** Why the band that holds the system's vertical bar stays whole instead of being broken down. */
export type VerticalBarBandIssue = {
  /** The physical edge of the vertical bar. */
  edge: 'left' | 'right';
  /**
   * - `status-cluster-unknown`: nothing that knows about the status bar (its frame, or the bar layout region) says
   *   where the status cluster ends. A camera region alone can stop above the time and signal icons.
   * - `floating-bar-unrecognized`: at least one visible UIKit container may hold unrecognized controls.
   *   Another container in the same column can still report recognized items.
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
  if (hasUnknownItems(metrics)) {
    return { edge, reason: 'floating-bar-unrecognized' };
  }
  return null;
}

export type StatusCluster = {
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
export function statusCluster(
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
export function columnBars(
  column: Rect,
  metrics: GranularSafeAreaMetrics
): SystemBarFrame[] {
  return metrics.systemBars.filter((bar) => isInColumn(bar, column));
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
 * Whether UIKit uses the side column for the back button, header items and tab bar. On the Duo this includes the
 * outer display, Split View and the full-screen inner display in landscape, where controls sit below the status
 * cluster on the right. When a push hides the bars, the vertical bar edge still identifies the controls column.
 */
export function usesVerticalBarForControls(
  metrics: GranularSafeAreaMetrics
): boolean {
  if (metrics.platform !== 'ios' || !metrics.reservedRegionsSupported) {
    return false;
  }
  const edge = resolveVerticalBarEdge(metrics);
  if (!edge) return false;
  // Direct observation from UIKit's visible tab bar wins.
  if (metrics.tabBarEdge) return metrics.tabBarEdge === edge;
  if (metrics.systemBars.length === 0) return true;
  const column = verticalBarColumn(edge, metrics);
  if (metrics.systemBars.some((bar) => isInColumn(bar, column))) return true;
  return !hasHorizontalBottomBar(metrics, column);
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
   * Whether UIKit uses this column for navigation and tab bar controls, including when those bars are hidden.
   */
  acceptsControls: boolean;
};

/**
 * The vertical bar, if the platform has a side status/bar column where this provider is: the iPhone Duo closed, or
 * open in landscape. `null` everywhere else, and when the native side cannot account for the status cluster or controls.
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
  if (cluster === null || hasUnknownItems(metrics)) return null;
  const items = columnBars(column, metrics)
    .map(rectOf)
    .sort((a, b) => a.y - b.y);
  const firstItem = items[0];
  // The bar layout region is where UIKit lays out bar items. It's narrower than the column and centered on the camera
  // (48 pt from the window edge on the Duo, matching the left Split View column too).
  let centerX =
    insets[edge] > 0
      ? column.x + column.width / 2
      : firstItem
        ? firstItem.x + firstItem.width / 2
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
 * The edge of the visible UIKit tab bar, or where one would go. The Duo uses the vertical bar edge when closed or
 * open in landscape (the right edge full-screen, the outer edge in Split View). A regular-width iPad window uses
 * the top. Defaults to the bottom elsewhere, including the Duo open in portrait and when metrics are unavailable.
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

/**
 * The y the bottom edge of a tab bar in the side column sits on, in the provider's coordinates, whether or not one
 * is showing: the same on a tab screen and on a pushed screen that hides the tabs, and the visible tab bar's
 * `y + height` while it shows. `null` where the tab bar doesn't go in a side column (`getTabBarEdge` is `'top'` or
 * `'bottom'`, as on iPad, Android and the iPhone Duo open in portrait), and where the metrics don't say where UIKit
 * floats bars (no `bottomBarInset`: before iOS 27.1, an older native side, or a scope that ends above that line).
 *
 * UIKit has no API for where it puts the tab bar in the vertical bar: the bar layout region of the column
 * (`barRegionInsets`) stops at the bottom safe-area inset, 10 pt above the tab bar. The tab bar sits on the line
 * UIKit floats a bottom bar on (`bottomBarInset` above the bottom edge), and stops above a camera cluster at the
 * bottom of the column (the closed iPhone Duo with its camera at the bottom). Checked against the tab bar UIKit draws
 * on the iPhone Duo simulator (iOS 27.2) in every pose with a side column: closed in portrait and in both landscapes,
 * open full-screen, half-open, and in either half of Split View.
 *
 * During a swipe back, UIKit lays the incoming tabs out along the bottom for a moment (`tabBarInTransition`). They
 * still belong in the column, so the line stays put.
 */
export function getTabBarBottom(
  metrics: GranularSafeAreaMetrics | null
): number | null {
  if (metrics?.platform !== 'ios' || !metrics.reservedRegionsSupported) {
    return null;
  }
  const column = resolveVerticalBarEdge(metrics);
  if (!column) return null;
  const edge =
    metrics.tabBarInTransition && metrics.tabBarEdge === 'bottom'
      ? column
      : getTabBarEdge(metrics);
  if (edge !== 'left' && edge !== 'right') return null;
  const { height, bottomBarInset } = metrics;
  if (
    typeof bottomBarInset !== 'number' ||
    !(bottomBarInset > 0) ||
    bottomBarInset >= height
  ) {
    return null;
  }
  const cluster = statusCluster(
    column,
    verticalBarColumn(column, metrics),
    metrics
  );
  if (!cluster) return null;
  const line = height - bottomBarInset;
  return cluster.edge === 'end' && cluster.frame
    ? Math.min(line, cluster.frame.y)
    : line;
}

/** The size of a vertical bar button: the glass circle UIKit draws for the back button and bar items. */
export const VERTICAL_BAR_ITEM_SIZE = 48;

/**
 * The vertical bar's back button slot (right below the status cluster), without checking whether UIKit currently draws
 * a bar item somewhere in the window at that position. `null` when UIKit uses horizontal bars or there isn't room.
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
 * back button of a navigation controller. `null` when the slot is unavailable or a UIKit bar item already sits there
 * (a native header shows its own).
 */
export function verticalBarBackButtonFrame(bar: VerticalBar): Rect | null {
  const frame = verticalBarBackButtonSlot(bar);
  if (!frame) return null;
  return bar.items.some((item) => overlaps(item, frame)) ? null : frame;
}
