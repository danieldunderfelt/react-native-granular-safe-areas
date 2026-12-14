import type { Edge, Rect, SafeAreaRegion, SafeAreaRegionKind } from './types';

export type BuildRegionsOptions = {
  /**
   * Break the bands down into the regions actually inside them where the platform allows it, such as the iPhone Duo's
   * vertical bar band. When `false`, every band stays whole, as in a regular safe area. Defaults to `true`.
   */
  granular?: boolean;
};

/**
 * A band kept whole, with the kinds of what's known to be in it when that's more than the inset itself, so `avoid`
 * can single the band out by what it holds.
 */
export function wholeBand(
  edge: Edge,
  frame: Rect,
  kinds: readonly SafeAreaRegionKind[]
): SafeAreaRegion {
  return kinds.length === 1 && kinds[0] === 'inset'
    ? { kind: 'inset', edge, frame }
    : { kind: 'inset', edge, frame, kinds };
}
