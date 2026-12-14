import {
  createContext,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react';
import {
  insetsEqual,
  type GranularPlacement,
  type SystemBars,
} from './geometry';
import { fallbackInsetsContext } from './nativeBridge';
import {
  followWindow,
  getDefaultStore,
  updateFallbackInsets,
} from './defaultStore';
import { GranularSafeAreaContext } from './context';
import { placementInsets } from './placement';
import { useStoreSelector } from './selector';
import type { SafeAreaDeviceInfo } from './device';
import type { GranularSafeAreaSnapshot, GranularSafeAreaStore } from './store';
import type {
  EdgeInsets,
  Edges,
  GranularInsetsOptions,
  GranularSafeAreaMetrics,
  SafeAreaRegion,
} from './types';

const NoInsets = createContext<EdgeInsets | null>(null);

/**
 * The store of the nearest `SafeAreaScope`, or else the app's window's: no scope is needed, one only scopes a part of
 * the app (a mock device, a custom overlay).
 */
export function useGranularSafeAreaStore(): GranularSafeAreaStore {
  const scope = useContext(GranularSafeAreaContext);
  const store = scope ?? getDefaultStore();
  const fallback = useContext(
    !scope && fallbackInsetsContext ? fallbackInsetsContext : NoInsets
  );
  useLayoutEffect(() => (scope ? undefined : followWindow()), [scope]);
  useLayoutEffect(() => {
    if (fallback) updateFallbackInsets(fallback);
  }, [fallback]);
  return store;
}

/** The regions the OS draws over, in the nearest provider's coordinates. Re-renders whenever they change. */
export function useSafeAreaRegions(): readonly SafeAreaRegion[] {
  const store = useGranularSafeAreaStore();
  const getRegions = () => store.getSnapshot().regions;
  // The same snapshot when rendering on a server (a static web export): what the store has, as on the first frame.
  return useSyncExternalStore(store.subscribe, getRegions, getRegions);
}

function pickDevice(snapshot: GranularSafeAreaSnapshot) {
  return snapshot.device;
}

function pickSystemBars(snapshot: GranularSafeAreaSnapshot) {
  return snapshot.systemBars;
}

/**
 * The current device: its form factor (`type`), `posture`, `platform`, whether granular safe areas are supported and
 * active here, the edge of the iPhone Duo's vertical bar, the fold or hinge, whether it's a Split View half, and the
 * native model and OS version. Re-renders only when any of these change.
 *
 * Pass a selector to re-render only when the part you use changes (compared shallowly by default):
 *
 * ```tsx
 * const halfOpened = useSafeAreaDevice((device) => device.posture === 'half-opened');
 * ```
 */
export function useSafeAreaDevice(): SafeAreaDeviceInfo;
export function useSafeAreaDevice<T>(
  selector: (device: SafeAreaDeviceInfo) => T,
  isEqual?: (a: T, b: T) => boolean
): T;
export function useSafeAreaDevice<T>(
  selector?: (device: SafeAreaDeviceInfo) => T,
  isEqual?: (a: T, b: T) => boolean
): T | SafeAreaDeviceInfo {
  const store = useGranularSafeAreaStore();
  return useStoreSelector(store, pickDevice, selector, isEqual);
}

/**
 * The system chrome around the app, in the nearest provider's coordinates:
 *
 * - `tabBar`: the edge the system puts a tab bar on here (whether or not the app shows one), and the frame of the
 *   UIKit tab bar it shows, if any.
 * - `bottomBarInset`: iOS 27.1+, how far above the bottom edge UIKit floats a bottom bar so it lines up with the
 *   system tab bar.
 * - `sharedTopBand`: where a custom top bar can share the top band with a single corner status cluster.
 * - `controls`: the strip along one edge where the system puts its controls and yours may join (the iPhone Duo's
 *   vertical bar, an Android caption bar): what's in it, where it's free, the size of its items and their center line.
 *
 * Re-renders only when one of them changes. Pass a selector to re-render only when the part you use changes
 * (compared shallowly by default):
 *
 * ```tsx
 * const { edge, inset } = useSystemBars((bars) => ({ edge: bars.tabBar.edge, inset: bars.bottomBarInset }));
 * ```
 */
export function useSystemBars(): SystemBars;
export function useSystemBars<T>(
  selector: (bars: SystemBars) => T,
  isEqual?: (a: T, b: T) => boolean
): T;
export function useSystemBars<T>(
  selector?: (bars: SystemBars) => T,
  isEqual?: (a: T, b: T) => boolean
): T | SystemBars {
  const store = useGranularSafeAreaStore();
  return useStoreSelector(store, pickSystemBars, selector, isEqual);
}

/** The raw platform metrics of the nearest provider. Re-renders whenever they change. */
export function useGranularSafeAreaMetrics(): GranularSafeAreaMetrics | null {
  const store = useGranularSafeAreaStore();
  const getMetrics = () => store.getSnapshot().metrics;
  return useSyncExternalStore(store.subscribe, getMetrics, getMetrics);
}

const WHOLE_PROVIDER: GranularPlacement = {};

export type SafeAreaInsetsForOptions = GranularInsetsOptions & {
  /**
   * Avoid only the regions the element overlaps at the placement (the status cluster, a camera, a bar), instead of the
   * whole inset band on each edge it overlaps. Defaults to `false`.
   */
  granular?: boolean;
  /** Edges the element may be pushed in from. Defaults to all four. */
  edges?: Edges;
  /**
   * The scroll axis, when the element is in a scroll view: nothing is measured that could tell. The edges it scrolls
   * towards are then left to the scroll view's content inset, and it's treated as covering the whole axis.
   */
  scrollable?: 'vertical' | 'horizontal';
};

/**
 * The insets an element needs at a position you describe, for you to apply, like `useSafeAreaInsets()`. For layouts
 * `SafeAreaView` can't express, such as a header whose height depends on the insets. Nothing is measured, and the
 * component re-renders only when these insets change.
 *
 * Describe the position the way you would absolutely position the element on the screen (in the provider):
 *
 * ```tsx
 * const { top } = useSafeAreaInsets();
 * const header = useSafeAreaInsetsFor({ top: 0, height: top + 56 });
 * <View style={{ height: top + 56, paddingTop: header.top, paddingRight: 16 + header.right }} />
 * ```
 *
 * Like `SafeAreaView`, it avoids whole bands unless `granular` is set. With no placement it covers the whole screen,
 * which gives the same insets as `useSafeAreaInsets()`.
 */
export function useSafeAreaInsetsFor(
  placement: GranularPlacement = WHOLE_PROVIDER,
  options: SafeAreaInsetsForOptions = {}
): EdgeInsets {
  const store = useGranularSafeAreaStore();
  return useStoreSelector(
    store,
    pickSnapshot,
    (snapshot) => placementInsets(snapshot, placement, options),
    insetsEqual
  );
}

function pickSnapshot(snapshot: GranularSafeAreaSnapshot) {
  return snapshot;
}
