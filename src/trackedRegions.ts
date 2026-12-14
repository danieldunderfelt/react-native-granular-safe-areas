import { DEFAULT_AVOID, isAvoided, normalizeSpacing } from './avoidance';
import { foldAxis } from './folds';
import { expand, rectOf } from './rect';
import type { Edge, Rect, SafeAreaRegion, SafeAreaRegionKind } from './types';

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

/** A floating fold's axis as the native side takes it: 2 moves off a vertical fold sideways, 1 off a horizontal one up or down. */
const FOLD_AXIS_CODES = { vertical: 2, horizontal: 1, none: 0 } as const;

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
    .map((region) => serialize(region, spacing));
}

/** Visibility is established before kind selection and spacing. Hidden owners are resolved at each native host. */
export function trackedCoverage(
  regions: readonly SafeAreaRegion[]
): TrackedRegion[] {
  return regions.map((region) => serialize(region, 0));
}

function serialize(region: SafeAreaRegion, spacing: number): TrackedRegion {
  return {
    ...(spacing > 0 ? expand(region.frame, spacing) : rectOf(region.frame)),
    edge: region.edge ? EDGE_CODES[region.edge] : 0,
    side: region.side
      ? EDGE_CODES[region.side]
      : !region.edge && region.kind === 'fold'
        ? FOLD_AXIS_CODES[foldAxis(region) ?? 'none']
        : 0,
    owner: region.owner ?? 0,
    band: region.kind === 'inset',
  };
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
