import type { EdgeInsets, SafeAreaRegion, SafeAreaRegionKind } from './types';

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

/**
 * Whether `avoid` asks for a region: for its own kind, or for a band, for the kind of anything known to be in it.
 */
export function isAvoided(
  region: SafeAreaRegion,
  avoid: readonly SafeAreaRegionKind[]
): boolean {
  return region.kinds
    ? region.kinds.some((kind) => avoid.includes(kind))
    : avoid.includes(region.kind);
}

/**
 * `spacing` as the geometry takes it: a finite number of points, at least 0. Less clearance than none means none, and
 * anything else would make a view's own padding look like it clears a region it doesn't. The native views clamp the
 * prop the same way.
 */
export function normalizeSpacing(spacing: number | undefined): number {
  return typeof spacing === 'number' && Number.isFinite(spacing) && spacing > 0
    ? spacing
    : 0;
}
