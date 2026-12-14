import { ZERO_INSETS } from './avoidance';
import { wholeBand, type BuildRegionsOptions } from './bands';
import { foldRegions } from './folds';
import {
  MIN_STATUS_BAR_SIZE,
  columnBars,
  resolveVerticalBarEdge,
  statusCluster,
  verticalBarBandIssue,
  verticalBarColumn,
  type StatusCluster,
} from './iosBars';
import {
  bandRect,
  contains,
  EDGE_TOLERANCE,
  EDGES,
  intersection,
  maxX,
  maxY,
  OPPOSITE,
  overlaps,
  ROUNDING_TOLERANCE,
} from './rect';
import type {
  Edge,
  EdgeInsets,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
  SystemBarFrame,
} from './types';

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

// Web metrics contain ordinary insets only. Without reserved regions all bands stay whole.
export function buildIOSRegions(
  metrics: GranularSafeAreaMetrics,
  { granular = true }: BuildRegionsOptions = {}
): SafeAreaRegion[] {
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
        wholeBand(
          edge,
          band,
          bandKinds(
            edge,
            band,
            metrics,
            resolvedBarEdge,
            issue?.reason === 'floating-bar-unrecognized'
          )
        ),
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

  // Only a band representing this kind can stand in for it. In particular, overlapping bars from two
  // presentations must retain both owners until the host can resolve which one covers it.
  const covered = (frame: Rect, kind: 'cutout' | 'controls') =>
    regions.some(
      (region) =>
        ((region.kind === 'inset' &&
          (kind === 'cutout' || region.kinds?.includes(kind))) ||
          (kind === 'cutout' && region.kind === 'status')) &&
        contains(region.frame, frame, ROUNDING_TOLERANCE)
    );
  const bounds = { x: 0, y: 0, width, height };

  // Cameras, like everything else, only where they're inside the provider: one that reaches past its edge hugs that
  // edge, so an element moves away from it rather than towards it.
  for (const occlusion of metrics.occlusions) {
    const frame = occlusion.active ? intersection(occlusion, bounds) : null;
    if (!frame || covered(frame, 'cutout')) continue;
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
    if (!frame || covered(frame, 'controls')) continue;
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
  if (controls && !covered(controls, 'controls')) {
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
  barEdge: 'left' | 'right' | null,
  unknownItems: boolean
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
  if (bars.length > 0 || (edge === barEdge && unknownItems))
    kinds.push('controls');
  return kinds;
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
export type SharedTopBand = Readonly<{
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
}>;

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

function ownerOf(bar: SystemBarFrame): { owner?: number } {
  return bar.owner !== undefined ? { owner: bar.owner } : {};
}
