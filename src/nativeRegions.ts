import { useCallback, useMemo } from 'react';
import { Platform } from 'react-native';
import {
  DEFAULT_AVOID,
  normalizeSpacing,
  trackedRegions,
  trackedCoverage,
  type TrackedRegion,
} from './geometry';
import { contains, ROUNDING_TOLERANCE } from './rect';
import { useStoreSelector } from './selector';
import type { GranularSafeAreaSnapshot, GranularSafeAreaStore } from './store';
import type { SafeAreaRegion, SafeAreaRegionKind } from './types';

// Snapshots are immutable. Share serialization across all hosts using the same options.
// Cap the per-snapshot cache because spacing can be continuously animated.
const serialized = new WeakMap<
  readonly SafeAreaRegion[],
  Map<string, TrackedRegion[]>
>();
const EMPTY: TrackedRegion[] = [];

function payload(
  regions: readonly SafeAreaRegion[],
  standIn: number,
  avoid?: readonly SafeAreaRegionKind[],
  spacing = 0
) {
  if (!regions.length) return EMPTY;
  const key = standIn + ':' + spacing + ':' + (avoid ? avoid.join(',') : '*');
  let cache = serialized.get(regions);
  if (!cache) {
    cache = new Map();
    serialized.set(regions, cache);
  }
  const cached = cache.get(key);
  if (cached) return cached;
  const result = avoid
    ? trackedRegions(regions, { avoid, spacing })
    : trackedCoverage(regions);
  // Android's mock back button is a JS overlay without a registered native owner.
  if (standIn)
    for (const item of result) if (item.owner === standIn) item.owner = 0;
  if (cache.size >= 16) cache.clear();
  cache.set(key, result);
  return result;
}

export function useAvoidList(
  avoid: readonly SafeAreaRegionKind[] = DEFAULT_AVOID
) {
  const key = avoid.join(',');
  // Inline lists are common. Keep the actual list, including an explicit empty one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => avoid, [key]);
}

export function useNativeRegions(
  store: GranularSafeAreaStore,
  avoid: readonly SafeAreaRegionKind[],
  rawSpacing: number,
  dynamic: boolean
) {
  const standIn = Platform.OS === 'android' ? store.backButtonOwnerId : 0;
  const spacing = normalizeSpacing(rawSpacing);
  const select = useCallback(
    (list: readonly SafeAreaRegion[]) => payload(list, standIn, avoid, spacing),
    [standIn, avoid, spacing]
  );
  const evidence = useCallback(
    (list: readonly SafeAreaRegion[]) => payload(list, standIn),
    [standIn]
  );
  const regions = useStoreSelector(
    store,
    pickRegions,
    select,
    trackedRegionsEqual
  );
  const bands = useStoreSelector(
    store,
    dynamic ? pickNoRegions : pickBands,
    select,
    trackedRegionsEqual
  );
  // Kind filtering and spacing must not change whether a real, visible owner justifies a whole band.
  const coverage = useStoreSelector(
    store,
    bands.some((band) => band.band) ? pickCoverage : pickNoRegions,
    evidence,
    trackedRegionsEqual
  );
  return { regions, bands, coverage };
}

const NO_REGIONS: readonly SafeAreaRegion[] = [];

// Only a frame inside an inset band can justify it. Ignore off-band accessory motion
// for views which do not otherwise avoid that accessory. No kind filtering or spacing here.
const coverageFrames = new WeakMap<
  GranularSafeAreaSnapshot,
  readonly SafeAreaRegion[]
>();
function pickCoverage(snapshot: GranularSafeAreaSnapshot) {
  const cached = coverageFrames.get(snapshot);
  if (cached) return cached;
  const bands = snapshot.bands.filter((b) => b.kind === 'inset');
  const inside = snapshot.regions.filter((r) =>
    bands.some((b) => contains(b.frame, r.frame, ROUNDING_TOLERANCE))
  );
  coverageFrames.set(snapshot, inside);
  return inside;
}

function pickRegions(snapshot: GranularSafeAreaSnapshot) {
  return snapshot.regions;
}

function pickBands(snapshot: GranularSafeAreaSnapshot) {
  return snapshot.bands;
}

/** A dynamic view avoids only the regions it overlaps, so it never needs the bands. */
function pickNoRegions() {
  return NO_REGIONS;
}

function trackedRegionsEqual(
  a: readonly TrackedRegion[],
  b: readonly TrackedRegion[]
) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((region, i) => {
        const other = b[i]!;
        return (
          region.x === other.x &&
          region.y === other.y &&
          region.width === other.width &&
          region.height === other.height &&
          region.edge === other.edge &&
          region.side === other.side &&
          region.owner === other.owner &&
          region.band === other.band
        );
      }))
  );
}
