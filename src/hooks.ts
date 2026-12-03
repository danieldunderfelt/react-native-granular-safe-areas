import {
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  activeEdges,
  DEFAULT_AVOID,
  edgeModes,
  getTabBarEdge,
  insetsEqual,
  placementToRect,
  safeAreaViewInsets,
  ZERO_INSETS,
  type GranularPlacement,
  type SafeAreaFold,
  type SharedTopBand,
  type SystemControls,
} from './geometry';
import { getDefaultStore } from './defaultStore';
import { GranularSafeAreaContext } from './context';
import type { SafeAreaDeviceInfo } from './device';
import type { GranularSafeAreaStore } from './store';
import type {
  Edge,
  EdgeInsets,
  Edges,
  GranularInsetsOptions,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
} from './types';

/**
 * The store of the nearest `GranularSafeAreaProvider`, or else the app's window's: no provider is needed, one only
 * scopes a part of the app (a mock device, a custom overlay).
 */
export function useGranularSafeAreaStore(): GranularSafeAreaStore {
  return useContext(GranularSafeAreaContext) ?? getDefaultStore();
}

/** The regions the OS draws over, in the nearest provider's coordinates. Re-renders whenever they change. */
export function useSafeAreaRegions(): readonly SafeAreaRegion[] {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().regions
  );
}

/**
 * The strip along one edge where the system puts its controls and yours may join, or `null` where there isn't one:
 * the iPhone Duo's vertical bar (closed, or open in landscape). What's in it, where it's free, the size of the system's
 * items and the line they're centered on, for laying out controls of your own there. Re-renders when it changes.
 */
export function useSystemControls(): SystemControls | null {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().systemControls
  );
}

/**
 * The edge the system puts a tab bar on here, whether or not the app shows one: where UIKit actually laid out its
 * visible tab bar when present, the vertical bar's edge when UIKit uses the column for bars (the iPhone Duo closed),
 * the top of an iPad window of regular width, and the bottom everywhere else (including the Duo open in landscape and
 * portrait). For a tab bar of your own that should sit where the system's would, or to know which way is "past the
 * tab bar". Re-renders when it changes, such as when the Duo opens.
 *
 * To keep floating UI clear of whichever tab bar there is, you don't need it: a `granular` `SafeAreaView` already
 * avoids UIKit's tab bar wherever it is, and your own if it's a `SafeAreaAccessory`.
 */
export function useTabBarEdge(): Edge {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(store.subscribe, () =>
    getTabBarEdge(store.getSnapshot().metrics)
  );
}

/**
 * The frame of the currently visible UIKit tab bar (`UITabBar` or floating tab platter), in the nearest provider's
 * coordinates, or `null` when no tab bar is visible (for example on a pushed screen with the tab bar hidden, with JS
 * tabs, or outside iOS). Re-renders only when the tab bar appears, disappears, moves, or resizes.
 *
 * Use this to position floating UI tightly above a bottom tab bar without hardcoding portrait heights:
 *
 * ```tsx
 * const { height } = useSafeAreaFrame();
 * const tabBarFrame = useTabBarFrame();
 * const tabBarEdge = useTabBarEdge();
 * const bottomOffset = tabBarFrame && tabBarEdge === 'bottom' ? height - tabBarFrame.y : insets.bottom;
 * ```
 */
export function useTabBarFrame(): Rect | null {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().tabBarFrame
  );
}

/**
 * iOS 27.1+: how far above the bottom edge UIKit floats a 48 pt bottom bar so it lines up horizontally with the
 * system tab bar (`edgeInsets(for: .bar(onEdge: .bottom, extent: 48)).bottom`), or `null` when unavailable.
 * Re-renders only when the value changes.
 */
export function useBottomBarInset(): number | null {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().bottomBarInset
  );
}

/**
 * When the top safe-area band only holds a single corner status cluster (as on the iPhone Duo inner display in
 * portrait, or folded in horizontal-bar mode), returns `{ height, left, right }` describing where a custom top bar can
 * share that band alongside the status cluster. `null` everywhere else (regular iPhones, iPads, vertical-bar modes).
 * Re-renders only when the shared top band changes.
 */
export function useSharedTopBand(): SharedTopBand | null {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().sharedTopBand
  );
}

/**
 * The primary display fold or hinge dividing or bordering the nearest provider (`frame`, `orientation`, `active`,
 * `placement`), or `null` on non-foldable or un-split displays. Re-renders only when the fold state changes.
 */
export function useSafeAreaFold(): SafeAreaFold | null {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(store.subscribe, () => store.getSnapshot().fold);
}

/**
 * The current device's form factor (`'phone'`, `'tablet'`, `'foldable'`, `'desktop'`, `'web'`, or `'unknown'`),
 * posture (`'standard'`, `'folded'`, `'unfolded'`, `'half-opened'`, `'windowed'`), native hardware/OS identifiers, and
 * whether granular safe areas are currently supported and active. Re-renders only when any of these fields change.
 */
export function useSafeAreaDevice(): SafeAreaDeviceInfo {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().device
  );
}

/** The raw platform metrics of the nearest provider. Re-renders whenever they change. */
export function useGranularSafeAreaMetrics(): GranularSafeAreaMetrics | null {
  const store = useGranularSafeAreaStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().metrics
  );
}

const WHOLE_PROVIDER: GranularPlacement = {};

export type SafeAreaInsetsForOptions = GranularInsetsOptions & {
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
  const { top, right, bottom, left, width, height } = placement;
  const edgesKey = activeEdges(edgeModes(options.edges)).join(',');
  const avoidKey = (options.avoid ?? DEFAULT_AVOID).join(',');
  const {
    spacing = 0,
    granular = false,
    avoidScrollingEdges = false,
    scrollable,
  } = options;

  const compute = useCallback((): EdgeInsets => {
    const { metrics, regions, bands } = store.getSnapshot();
    if (!metrics) return ZERO_INSETS;
    const rect = placementToRect(
      { top, right, bottom, left, width, height },
      metrics
    );
    return safeAreaViewInsets(rect, {
      regions,
      bands,
      granular,
      avoidScrollingEdges,
      scroll: {
        vertical: scrollable === 'vertical',
        horizontal: scrollable === 'horizontal',
      },
      edges: edgesKey ? (edgesKey.split(',') as Edge[]) : [],
      avoid: avoidKey.split(',') as SafeAreaRegionKind[],
      spacing,
      bounds: metrics,
    });
  }, [
    store,
    top,
    right,
    bottom,
    left,
    width,
    height,
    edgesKey,
    avoidKey,
    spacing,
    granular,
    avoidScrollingEdges,
    scrollable,
  ]);

  const [insets, setInsets] = useState(compute);
  // Recompute when the regions or the placement change. Keep the same object while the result is the same, so the
  // component doesn't re-render and anything memoized on it doesn't re-run.
  useLayoutEffect(() => {
    const update = () =>
      setInsets((previous) => {
        const next = compute();
        return insetsEqual(previous, next) ? previous : next;
      });
    update();
    return store.subscribe(update);
  }, [store, compute]);
  return insets;
}
