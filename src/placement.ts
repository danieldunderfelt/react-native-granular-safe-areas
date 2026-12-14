import {
  activeEdges,
  edgeModes,
  placementToRect,
  safeAreaViewInsets,
  ZERO_INSETS,
  type GranularPlacement,
} from './geometry';
import type { SafeAreaInsetsForOptions } from './hooks';
import type { GranularSafeAreaSnapshot } from './store';
import type { EdgeInsets } from './types';

/** A placement has no host. Only the scope and the visible regions are known. */
export function placementInsets(
  { metrics, regions, bands }: GranularSafeAreaSnapshot,
  placement: GranularPlacement,
  options: SafeAreaInsetsForOptions
): EdgeInsets {
  if (!metrics) return ZERO_INSETS;
  return safeAreaViewInsets(placementToRect(placement, metrics), {
    regions,
    bands,
    granular: options.granular,
    avoidScrollingEdges: options.avoidScrollingEdges,
    scroll: {
      vertical: options.scrollable === 'vertical',
      horizontal: options.scrollable === 'horizontal',
    },
    edges: activeEdges(edgeModes(options.edges)),
    avoid: options.avoid,
    spacing: options.spacing,
    bounds: metrics,
  });
}
