import { clip } from './rect';
import type {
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
