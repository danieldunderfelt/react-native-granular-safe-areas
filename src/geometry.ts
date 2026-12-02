import { buildAndroidRegions, getAndroidSystemControls } from './android';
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

export const EDGES: readonly Edge[] = ['top', 'right', 'bottom', 'left'];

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

const OPPOSITE: Record<Edge, Edge> = {
  top: 'bottom',
  right: 'left',
  bottom: 'top',
  left: 'right',
};

const maxX = (r: Rect) => r.x + r.width;
const maxY = (r: Rect) => r.y + r.height;

/** True when the two rectangles share a positive area. Touching edges don't count. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < maxX(b) && b.x < maxX(a) && a.y < maxY(b) && b.y < maxY(a);
}

function contains(outer: Rect, inner: Rect, tolerance = 0): boolean {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    maxX(inner) <= maxX(outer) + tolerance &&
    maxY(inner) <= maxY(outer) + tolerance
  );
}

function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(maxX(a), maxX(b)) - x;
  const height = Math.min(maxY(a), maxY(b)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function expand(r: Rect, by: number): Rect {
  return {
    x: r.x - by,
    y: r.y - by,
    width: r.width + by * 2,
    height: r.height + by * 2,
  };
}

/** The full-length band a safe-area inset covers on one edge. */
function bandRect(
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
  const tolerance = 1;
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

/** Whether a fold division hugs `edge` inside the window (Split View half touching the hinge along one side). */
function hasEdgeDivision(
  metrics: GranularSafeAreaMetrics,
  edge: 'left' | 'right'
): boolean {
  const tolerance = 1;
  return metrics.divisions.some((d) => {
    if (d.width <= 0 || d.height <= 0) return false;
    if (maxX(d) <= 0 || d.x >= metrics.width) return false;
    return edge === 'left'
      ? d.x <= tolerance && maxX(d) < metrics.width - tolerance
      : maxX(d) >= metrics.width - tolerance && d.x > tolerance;
  });
}

/**
 * Whether a fold division crosses the interior of the window rather than hugging one edge.
 *
 * On the iPhone Duo inner display full-screen (`951 × 669`), the hinge division sits in the middle (`x = 455.5`,
 * `width = 40`). In Split View (`469 × 669`), each half window touches the hinge along one side edge (`x = 455.5`,
 * `width = 13.5` on the left half; `x = 0`, `width = 13.5` on the right half).
 */
function hasInteriorDivision(metrics: GranularSafeAreaMetrics): boolean {
  const tolerance = 1;
  return metrics.divisions.some(
    (d) =>
      d.width > 0 &&
      d.height > 0 &&
      d.x > tolerance &&
      maxX(d) < metrics.width - tolerance
  );
}

/**
 * Whether `metrics` has an inset-less vertical bar column on `mapped` (iPhone Duo inner display in left Split View,
 * where there is no status cluster on the leading edge so the window's side inset is 0, yet UIKit still places
 * vertical bars there).
 */
function hasInsetlessVerticalBar(
  metrics: GranularSafeAreaMetrics,
  mapped: 'left' | 'right'
): boolean {
  if (metrics.width <= 0 || metrics.height <= 0) return false;
  if (metrics.tabBarEdge === mapped) return true;
  const region = metrics.barRegionInsets;
  if (region) {
    const start = region.left;
    const end = metrics.width - region.right;
    const center = (start + end) / 2;
    if (
      end > start &&
      center >= 0 &&
      center <= metrics.width &&
      (mapped === 'left'
        ? center <= metrics.width / 2
        : center >= metrics.width / 2)
    ) {
      return true;
    }
  }
  if (hasEdgeDivision(metrics, OPPOSITE[mapped] as 'left' | 'right')) {
    return true;
  }
  const column = bandRect(
    mapped,
    Math.min(metrics.width, DEFAULT_VERTICAL_BAR_WIDTH),
    metrics.width,
    metrics.height
  );
  return columnBars(column, metrics).length > 0;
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
 * left), yet UIKit still places vertical bars along the leading edge.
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
  return hasInsetlessVerticalBar(metrics, mapped) ? mapped : null;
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

  const regions: SafeAreaRegion[] = [];
  const inColumn = new Set<Rect>();
  for (const edge of EDGES) {
    const size = insets[edge];
    if (size <= 0) continue;
    const band = bandRect(edge, size, width, height);
    const refined = edge === barEdge ? refineBand(edge, band, metrics) : null;
    if (refined) refined.bars.forEach((bar) => inColumn.add(bar));
    regions.push(
      ...(refined?.regions ?? [{ kind: 'inset', edge, frame: band }])
    );
  }

  // On the iPhone Duo inner display in left Split View, the window has no status cluster so `insets[edge]` is 0, yet
  // UIKit still places vertical bars (back button, header items, tab bar) in a side column on `resolvedBarEdge`. Claim
  // those bars across the full column width so they attach to `resolvedBarEdge` rather than the bottom edge, and fall
  // back to a whole column inset if UIKit bar containers are visible without recognized floating items.
  if (resolvedBarEdge && insets[resolvedBarEdge] <= 0) {
    const column = verticalBarColumn(resolvedBarEdge, metrics);
    const verticalBars = columnBars(column, metrics);
    const unrecognized =
      usesVerticalBarForControls(metrics) &&
      metrics.barContainersVisible &&
      !metrics.barItemsKnown &&
      verticalBars.length === 0;
    if (unrecognized) {
      regions.push({ kind: 'inset', edge: resolvedBarEdge, frame: column });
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
  // in a whole band) is already avoided through that band.
  const covered = (frame: Rect) =>
    regions.some((region) => contains(region.frame, frame));
  const bounds = { x: 0, y: 0, width, height };

  for (const occlusion of metrics.occlusions) {
    if (!occlusion.active || covered(occlusion)) continue;
    const frame = rectOf(occlusion);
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

  for (const division of metrics.divisions) {
    if (!division.active) continue;
    regions.push({ kind: 'fold', edge: null, frame: rectOf(division) });
  }

  return regions;
}

/**
 * Splits the vertical bar band into the status/camera cluster (at the top or, in closed landscape-right on the Duo,
 * at the bottom) and the system bars in the column. Returns `null`, which keeps the band whole, unless the metrics
 * account for everything in the band:
 *
 * - The cluster must come from a source that knows about the status bar: its frame, or the bar layout region. A camera
 *   region alone can stop above the time and signal icons.
 * - When UIKit containers with bars are visible, at least one vertical bar must have been found in the band.
 *   Otherwise the system put something there the native side didn't recognize.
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
  // Without the floating bar containers, a visible bar container with no bar found in the column means the system
  // put something there the native side didn't recognize — unless UIKit isn't using the column for bars (e.g. Duo
  // open in landscape, where the tab bar is at the bottom and the navigation bar is at the top).
  if (
    usesVerticalBarForControls(metrics) &&
    metrics.barContainersVisible &&
    !metrics.barItemsKnown &&
    verticalBars.length === 0
  ) {
    return null;
  }

  const regions: SafeAreaRegion[] = cluster.frame
    ? [{ kind: 'status', edge, frame: cluster.frame }]
    : [];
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
    statusBar.width >= 10 &&
    statusBar.height >= 10 &&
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
    (o.y <= band.y + 1 && maxY(o) < bandBottom - 1) ||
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
    (barTop !== null && barTop >= 10);
  const hasBottomExtra =
    barBottomInset !== null && barBottomInset > insets.bottom + 1;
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
    (barTop >= 10 || topOcclusions.length > 0 || realStatusBarAtTop)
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

/** The bars and bar items in the column: centered in the band and no wider than it. Bars that cross it are not. */
function columnBars(
  band: Rect,
  metrics: GranularSafeAreaMetrics
): SystemBarFrame[] {
  return metrics.systemBars.filter((bar) => {
    const centerX = bar.x + bar.width / 2;
    return (
      bar.width <= band.width + 1 && centerX >= band.x && centerX <= maxX(band)
    );
  });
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
    if (!frame) return false;
    const centerX = frame.x + frame.width / 2;
    const inColumn =
      frame.width <= column.width + 1 &&
      centerX >= column.x &&
      centerX <= maxX(column);
    if (inColumn) return false;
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
  return !hasInteriorDivision(metrics);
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
      (o) => o.active && overlaps(o, column) && o.width < column.width - 1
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
 * Uses `metrics.tabBarFrame` reported directly by UIKit when present, falling back to matching a tab bar in
 * `metrics.systemBars` (for recorded fixtures and mocks that omit `tabBarFrame`).
 */
export function getTabBarFrame(
  metrics: GranularSafeAreaMetrics | null
): Rect | null {
  if (metrics?.platform !== 'ios') return null;
  const bounds = { x: 0, y: 0, width: metrics.width, height: metrics.height };
  if (metrics.tabBarFrame !== undefined) {
    return metrics.tabBarFrame
      ? intersection(metrics.tabBarFrame, bounds)
      : null;
  }
  const edge = getTabBarEdge(metrics);
  const barEdge = resolveVerticalBarEdge(metrics);
  const column = barEdge ? verticalBarColumn(barEdge, metrics) : null;
  for (const bar of metrics.systemBars) {
    const frame = intersection(bar, bounds);
    if (!frame) continue;
    const centerX = frame.x + frame.width / 2;
    const centerY = frame.y + frame.height / 2;
    const inColumn =
      column !== null &&
      frame.width <= column.width + 1 &&
      centerX >= column.x &&
      centerX <= maxX(column);
    if ((edge === 'left' || edge === 'right') && inColumn) {
      // A vertical tab bar platter is taller than wide and sits in the lower half of the column (distinguishing it
      // from a square back button or stacked header items at the top of the column).
      if (frame.height > frame.width + 1 && centerY > metrics.height / 2) {
        return frame;
      }
    } else if (edge === 'bottom' && !inColumn) {
      if (frame.width > frame.height && centerY > metrics.height / 2) {
        return frame;
      }
    } else if (
      edge === 'top' &&
      metrics.tabBarEdge === 'top' &&
      !inColumn &&
      frame.width > frame.height &&
      centerY <= metrics.height / 2
    ) {
      return frame;
    }
  }
  return null;
}

/** The size of a vertical bar button: the glass circle UIKit draws for the back button and bar items. */
export const VERTICAL_BAR_ITEM_SIZE = 48;

/**
 * Where a back button goes in the vertical bar: the top slot, right below the status cluster, where UIKit puts the
 * back button of a navigation controller. `null` when UIKit doesn't use the column for bars (such as the Duo open in
 * landscape), without a vertical bar, or when a UIKit bar item already sits there (a native header shows its own).
 */
export function verticalBarBackButtonFrame(bar: VerticalBar): Rect | null {
  if (!bar.acceptsControls) return null;
  const size = VERTICAL_BAR_ITEM_SIZE;
  if (bar.bottom - bar.top < size) return null;
  const frame = {
    x: bar.centerX - size / 2,
    y: bar.top,
    width: size,
    height: size,
  };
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
  /** What the system has in the strip: the status cluster, its controls, and the end beyond where controls may go. */
  occupied: Rect[];
  /** The stretches of the strip nothing occupies, where your own controls may go, from start to end. */
  free: Rect[];
  /** The size of the system's own controls in the strip. */
  itemSize: number;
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
   * sits at the bottom).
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
  const occupied: Rect[] = [];
  if (bar.top > column.y) occupied.push(across(column.y, bar.top - column.y));
  for (const item of [...bar.items, ...extra]) {
    const clipped = intersection(item, column);
    if (clipped) occupied.push(across(clipped.y, clipped.height));
  }
  if (bar.bottom < maxY(column))
    occupied.push(across(bar.bottom, maxY(column) - bar.bottom));
  occupied.sort((a, b) => a.y - b.y);

  const free: Rect[] = [];
  let start = column.y;
  for (const taken of occupied) {
    if (taken.y > start) free.push(across(start, taken.y - start));
    start = Math.max(start, maxY(taken));
  }
  if (start < maxY(column)) free.push(across(start, maxY(column) - start));

  return {
    edge: bar.edge,
    strip: rectOf(column),
    occupied,
    free,
    itemSize: VERTICAL_BAR_ITEM_SIZE,
    center: bar.centerX,
    status: bar.status ? rectOf(bar.status) : null,
    statusEdge: bar.statusEdge,
    start: bar.top,
    cameras: bar.cameras,
    hasBars: bar.acceptsControls,
  };
}

function ownerOf(bar: SystemBarFrame): { owner?: number } {
  return bar.owner !== undefined ? { owner: bar.owner } : {};
}

function rectOf(r: Rect): Rect {
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

function translate(r: Rect, dx: number, dy: number): Rect {
  return { x: r.x + dx, y: r.y + dy, width: r.width, height: r.height };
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
    ...(android && {
      android: {
        ...android,
        bars: clampInsets(shift(android.bars)),
        caption: clampInsets(shift(android.caption)),
        cutout: clampInsets(shift(android.cutout)),
        corners: android.corners.map(move),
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
export function withoutScrollingEdges(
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
export function sweepElement(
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
 * measured as if it covered the whole visible part of the scroll axis.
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
          inside.some((region) => contains(band.frame, region.frame, 0.5)))
    );
  }
  const active = options.edges ?? EDGES;
  let rect = element;
  for (const axis of ['vertical', 'horizontal'] as const) {
    if (!scroll[axis]) continue;
    const keepAxis =
      avoidScrollingEdges || (dynamic && onlyAxisEdges(active, axis));
    if (!keepAxis) avoiding = withoutScrollingEdges(avoiding, axis);
    if (!dynamic) rect = sweepElement(rect, axis, area);
  }
  return computeElementInsets(rect, avoiding, { ...options, visible: area });
}

/** Where an element can be seen: its `visible` area, or else the whole provider. */
function visibleArea({ bounds, visible }: ElementInsetsOptions): Rect {
  const all = { x: 0, y: 0, width: bounds.width, height: bounds.height };
  return (visible && intersection(visible, all)) ?? (visible ? EMPTY : all);
}

const EMPTY: Rect = Object.freeze({ x: 0, y: 0, width: 0, height: 0 });

/**
 * A region as the native side takes it. `edge`: 0 floating, then 1 top, 2 right, 3 bottom, 4 left. `side`: the other
 * edge of a corner region, coded the same way, or 0. `owner`: the view drawing it, 0 for system UI. `band`: a whole
 * inset band.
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

/** The regions to hand the native side: only the kinds in `avoid`, grown by `spacing`. */
export function trackedRegions(
  regions: readonly SafeAreaRegion[],
  {
    avoid = DEFAULT_AVOID,
    spacing = 0,
  }: { avoid?: readonly SafeAreaRegionKind[]; spacing?: number }
): TrackedRegion[] {
  return regions
    .filter((region) => avoid.includes(region.kind))
    .map((region) => ({
      ...(spacing > 0 ? expand(region.frame, spacing) : rectOf(region.frame)),
      edge: region.edge ? EDGE_CODES[region.edge] : 0,
      side: region.side ? EDGE_CODES[region.side] : 0,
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
export const AVOID_SCROLLING_EDGES_BIT = 16;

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
  spacing?: number;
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
 */
export function computeElementInsets(
  element: Rect,
  regions: readonly SafeAreaRegion[],
  {
    edges = EDGES,
    avoid = DEFAULT_AVOID,
    spacing = 0,
    bounds,
    visible,
  }: ElementInsetsOptions
): EdgeInsets {
  const out: EdgeInsets = { ...ZERO_INSETS };
  // Clipping makes the result independent of any part of the element that can't be seen, and bounds every inset by
  // the provider's size, so padding applied to an auto-sized element can't keep growing it.
  const el = intersection(element, visibleArea({ bounds, visible }));
  if (!el) return out;

  for (const region of regions) {
    if (!avoid.includes(region.kind)) continue;
    const frame = spacing > 0 ? expand(region.frame, spacing) : region.frame;
    if (!overlaps(el, frame)) continue;

    const need: EdgeInsets = {
      top: maxY(frame) - el.y,
      right: maxX(el) - frame.x,
      bottom: maxY(el) - frame.y,
      left: maxX(frame) - el.x,
    };
    const candidates: readonly Edge[] = !region.edge
      ? EDGES
      : region.side
        ? [cornerExit(region.edge, region.side, el, need, edges)]
        : [region.edge];
    let best: Edge | null = null;
    for (const edge of candidates) {
      if (!edges.includes(edge)) continue;
      if (best === null || need[edge] < need[best]) best = edge;
    }
    if (best === null) continue;
    out[best] = Math.max(out[best], need[best]);
  }
  return out;
}

/**
 * The way out of a corner region (an iPad window's controls) for an element: away from the region's `edge`, below the
 * controls, unless that takes more than half of the element's size along that axis or isn't allowed. Then away from
 * its `side`, past the controls, the way a toolbar's items move over. A header level with the controls moves over; a
 * whole screen or a sidebar starts below them.
 */
function cornerExit(
  edge: Edge,
  side: Edge,
  element: Rect,
  need: EdgeInsets,
  edges: readonly Edge[]
): Edge {
  const size =
    edge === 'top' || edge === 'bottom' ? element.height : element.width;
  const away = edges.includes(edge) && need[edge] <= size / 2;
  return away || !edges.includes(side) ? edge : side;
}

/**
 * True when, after a padding change on `edge`, that edge of the element moved outwards by exactly the change. Such an
 * element is sized by its content and grows towards the region it is avoiding: padding can't move its content, and
 * recomputing from the grown box would only grow it more.
 *
 * An element that grows the other way is fine, such as a content-sized bar pinned to the bottom getting bottom
 * padding: its top moves up, its bottom stays, and the padding moves its content.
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
  return Math.abs(moved - change) < 0.5;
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
        region.owner === other.owner &&
        rectsEqual(region.frame, other.frame)
      );
    })
  );
}

export function insetsEqual(a: EdgeInsets, b: EdgeInsets, epsilon = 0.25) {
  return EDGES.every((edge) => Math.abs(a[edge] - b[edge]) < epsilon);
}

export function rectsEqual(a: Rect | null, b: Rect | null, epsilon = 0.25) {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.x - b.x) < epsilon &&
    Math.abs(a.y - b.y) < epsilon &&
    Math.abs(a.width - b.width) < epsilon &&
    Math.abs(a.height - b.height) < epsilon
  );
}
