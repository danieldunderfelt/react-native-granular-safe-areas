import { nearestEdge } from './geometry';
import type { GranularSafeAreaStore } from './store';
import type {
  Edge,
  Rect,
  GranularSafeAreaMetrics,
  SafeAreaRegion,
} from './types';

// Keep automatic ownership private, without adding flags to public region snapshots.
const automatic = new WeakSet<SafeAreaRegion>();

export function resizeAccessory(
  region: SafeAreaRegion,
  metrics: GranularSafeAreaMetrics
) {
  if (!automatic.has(region)) return region;
  const edge = nearestEdge(region.frame, metrics);
  if (edge === region.edge) return region;
  const resized = { ...region, edge };
  automatic.add(resized);
  return resized;
}

/** What `accessory` adds to a `SafeAreaView`: the owner id its region carries, and the edge it belongs to. */
export type AccessoryOptions = { owner: number; edge: Edge | undefined };

/** The region an accessory drawn at `frame` (in the provider's coordinates) takes. */
export function accessoryRegion(
  store: GranularSafeAreaStore,
  accessory: AccessoryOptions,
  frame: Rect
): SafeAreaRegion {
  const metrics = store.getSnapshot().metrics;
  const region: SafeAreaRegion = {
    kind: 'accessory',
    edge: accessory.edge ?? (metrics ? nearestEdge(frame, metrics) : 'bottom'),
    frame,
    owner: accessory.owner,
  };
  if (!accessory.edge) automatic.add(region);
  return region;
}
