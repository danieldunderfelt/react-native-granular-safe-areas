import { rectOf } from './rect';
import type {
  GranularSafeAreaMetrics,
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

/** The regions of the folds that divide the app. They float: an element moves off them the cheapest allowed way. */
export function foldRegions(
  metrics: GranularSafeAreaMetrics
): SafeAreaRegion[] {
  return metrics.divisions.flatMap((division) =>
    isDivisionActive(metrics, division)
      ? [{ kind: 'fold', edge: null, frame: rectOf(division) }]
      : []
  );
}
