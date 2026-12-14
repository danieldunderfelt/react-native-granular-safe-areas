import { clip, EDGE_TOLERANCE, maxX, maxY } from './rect';
import type {
  Edge,
  GranularSafeAreaMetrics,
  Rect,
  ReservedRegionFrame,
  SafeAreaRegion,
} from './types';

// Whether a fold divides the app, decided once for every platform: the regions, `getSafeAreaFold` and the device's
// posture all go by it, so a fold region exists exactly when the fold is active and the posture is `half-opened`.

/**
 * Whether a fold division divides the app right now. A half-open hinge makes it active even where the division itself
 * doesn't say so yet, and a closed hinge never leaves it active.
 */
export function isDivisionActive(
  metrics: GranularSafeAreaMetrics,
  division: ReservedRegionFrame
): boolean {
  if (metrics.hingeStatus === 'closed') return false;
  return division.active || metrics.hingeStatus === 'partially-open';
}

/** Whether the device is folded partway: the hinge says it's half open, or one of its folds divides the app. */
export function isFoldActive(metrics: GranularSafeAreaMetrics): boolean {
  return (
    metrics.hingeStatus === 'partially-open' ||
    metrics.divisions.some((division) => isDivisionActive(metrics, division))
  );
}

/** Which way a whole fold runs: along its longer side. `null` for a square, which says neither. */
export function foldOrientation(fold: Rect): 'vertical' | 'horizontal' | null {
  if (fold.height > fold.width) return 'vertical';
  if (fold.width > fold.height) return 'horizontal';
  return null;
}

/**
 * The regions of the folds that divide the app, inside the provider. They float: an element moves off them across
 * the fold, whichever way is cheapest. Their orientation is the whole fold's, which the part inside the provider can't
 * always tell.
 */
export function foldRegions(
  metrics: GranularSafeAreaMetrics
): SafeAreaRegion[] {
  const bounds = { x: 0, y: 0, width: metrics.width, height: metrics.height };
  return metrics.divisions.flatMap((division): SafeAreaRegion[] => {
    if (!isDivisionActive(metrics, division)) return [];
    const frame = clip(division, bounds);
    if (!frame) return [];
    const orientation = foldOrientation(division);
    return [
      { kind: 'fold', edge: null, frame, ...(orientation && { orientation }) },
    ];
  });
}

/** Which way a fold region runs: its own `orientation`, or else the longer side of its frame. */
export function foldAxis(
  region: SafeAreaRegion
): 'vertical' | 'horizontal' | null {
  return region.orientation ?? foldOrientation(region.frame);
}

/** Describes the primary display fold or hinge dividing or bordering the provider. */
export type SafeAreaFold = Readonly<{
  /** The fold or hinge rectangle in the provider's coordinate space, clipped to the provider bounds. */
  frame: Readonly<Rect>;
  /** `'vertical'` for a book-like vertical hinge, `'horizontal'` for a tabletop horizontal hinge. */
  orientation: 'vertical' | 'horizontal';
  /** Whether the hinge is currently active (e.g. partially folded / book / tabletop posture). */
  active: boolean;
  /**
   * Where the fold sits in the provider: `'interior'` when it crosses the inside of the window, or the physical window
   * edge it hugs (`'left'`, `'right'`, `'top'`, `'bottom'`, such as an iPhone Duo Split View half).
   */
  placement: 'interior' | Edge;
}>;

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
