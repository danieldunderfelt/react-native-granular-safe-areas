import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Platform,
  StyleSheet,
  type HostInstance,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from 'react-native-safe-area-context';
import { detectMetricsFallback, warnGranularUnavailable } from './fallback';
import {
  buildRegions,
  metricsForSubrect,
  metricsFromInsets,
  rectsEqual,
  ZERO_INSETS,
} from './geometry';
import { parseMetrics } from './metrics';
import {
  BackButtonStandIn,
  isNativeModuleAvailable,
  nativeHostsBackButton,
  NativeProviderView,
  refreshNativeProvider,
  subscribeToScroll,
} from './nativeBridge';
import { SafeAreaDebugOverlay } from './SafeAreaDebugOverlay';
import { GranularSafeAreaContext } from './context';
import {
  followWindow,
  getDefaultStore,
  getWindowMetrics,
} from './defaultStore';
import { measureRect } from './measure';
import { MockSafeAreaContext } from './mockContext';
import { registerStore } from './refresh';
import type { SafeAreaDefaultsOptions } from './resolveProps';
import { createScopeId } from './scopeId';
import { SafeAreaDefaults } from './defaults';
import { LayoutDirection, useDirection } from './direction';
import type { MetricsChangeEvent } from './specs/GranularSafeAreaProviderViewNativeComponent';
import { GranularSafeAreaStore } from './store';
import type { GranularSafeAreaMetrics, Rect } from './types';

export type SafeAreaScopeProps = ViewProps & {
  children?: ReactNode;
  /**
   * Use recorded metrics instead of the platform's, in the scope's coordinate space: lay out for the iPhone Duo on any
   * device or in a browser. For previews and tests; see `fixtures` in `react-native-granular-safe-areas/testing`.
   * react-native-safe-area-context's `useSafeAreaInsets()` and `useSafeAreaFrame()` inside follow the mock too.
   */
  mock?: GranularSafeAreaMetrics | null;
  /**
   * Break inset bands down into the regions inside them where the platform allows it. `false` makes every region a
   * whole band, so every view inside behaves like a regular safe area regardless of its tracking policy. For comparing. Defaults
   * to `true`.
   */
  refine?: boolean;
  /**
   * When `false`, pauses incoming native metric updates (keeping the last active metrics) so hidden screens or
   * background tabs don't recompute layouts from detached or obscured view hierarchies. When `active` becomes `true`
   * again, resumes the monitor and refreshes. Defaults to `true`.
   */
  active?: boolean;
  /** Draw the regions over the scope, to see what views avoid. Defaults to `false`. */
  debug?: boolean;
  /** `SafeAreaDefaults` for every view inside the scope. */
  defaults?: SafeAreaDefaultsOptions;
};

/**
 * Optional: measures where the OS draws over this view and shares it with the granular safe-area views and hooks
 * inside it, instead of the window's. It is never needed at the root of the app or in native modals: views and hooks
 * outside any scope already follow the window they're in. Use one to scope a part of the app:
 *
 * - `mock` lays out for a recorded device, for previews and tests.
 * - A custom overlay that doesn't fill the window, such as a sheet drawn in JS, gets regions in its own coordinates.
 *   Only views and hooks inside the scope in React measure relative to it, also where a portal or a modal presented
 *   from inside it takes them; views outside it, other views in the same window included, keep using the window.
 * - `refine={false}` compares with regular safe areas, `debug` draws the regions, `active={false}` pauses a hidden
 *   screen, and `defaults` sets `SafeAreaDefaults` for the views inside.
 */
export function SafeAreaScope({
  children,
  mock,
  refine = true,
  active = true,
  debug = false,
  defaults,
  style,
  onLayout,
  ...rest
}: SafeAreaScopeProps) {
  const providerRef = useRef<HostInstance | null>(null);
  // Kept in step in a layout effect rather than while rendering, so a render React throws away can't leave them wrong.
  const activeRef = useRef(active);
  const followingRef = useRef(active && !mock);

  const [store] = useState(
    () =>
      new GranularSafeAreaStore(
        () => measureRect(providerRef.current),
        () => refreshNativeProvider(providerRef.current),
        () => providerRef.current,
        createScopeId()
      )
  );
  const [nativeMetrics, setNativeMetrics] =
    useState<GranularSafeAreaMetrics | null>(null);
  // A final event may already be queued when the provider pauses.
  const pending = useRef<string | null>(null);
  const [layout, setLayout] = useState<Rect | null>(null);
  const safeAreaInsets = useContext(SafeAreaInsetsContext);
  const safeAreaFrame = useContext(SafeAreaFrameContext);
  // A nested provider (a custom overlay) can sit anywhere, so the key window's metrics can't stand in for its first
  // frame.
  const isNested = useContext(GranularSafeAreaContext) !== null;
  useEffect(() => registerStore(store), [store]);
  const webStore =
    Platform.OS === 'web' && !mock && !(safeAreaInsets && safeAreaFrame)
      ? getDefaultStore()
      : null;
  const getWebMetrics = () => webStore?.getSnapshot().metrics ?? null;
  const webMetrics = useSyncExternalStore(
    active && webStore ? webStore.subscribe : noSubscription,
    getWebMetrics,
    getWebMetrics
  );
  useLayoutEffect(
    () => (active && webStore ? followWindow() : undefined),
    [active, webStore]
  );

  const measureSelf = useCallback(() => {
    const rect = measureRect(providerRef.current);
    if (rect) setLayout((prev) => (rectsEqual(prev, rect) ? prev : rect));
  }, []);
  useLayoutEffect(measureSelf, [measureSelf]);

  useLayoutEffect(() => {
    activeRef.current = active;
    const following = active && !mock;
    const resumed = following && !followingRef.current;
    followingRef.current = following;
    if (resumed) {
      if (pending.current) {
        const next = parseMetrics(pending.current);
        if (next) setNativeMetrics(next);
        pending.current = null;
      }
      measureSelf();
      store.invalidateLayout();
      refreshNativeProvider(providerRef.current);
    }
  }, [active, mock, measureSelf, store]);
  useEffect(
    () =>
      Platform.OS === 'web' && active && !mock
        ? subscribeToScroll(measureSelf)
        : undefined,
    [measureSelf, active, mock]
  );

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (activeRef.current) {
        measureSelf();
        store.invalidateLayout();
      }
      onLayout?.(event);
    },
    [measureSelf, store, onLayout]
  );

  const handleMetricsChange = useCallback(
    (event: NativeSyntheticEvent<MetricsChangeEvent>) => {
      if (!followingRef.current) {
        pending.current = event.nativeEvent.payload;
        return;
      }
      const next = parseMetrics(event.nativeEvent.payload);
      if (!next) return;
      setNativeMetrics(next);
    },
    []
  );

  const metrics = useMemo((): GranularSafeAreaMetrics | null => {
    if (mock) return mock;
    // Reported by the provider's own native view, already in its coordinates.
    if (nativeMetrics) return nativeMetrics;
    if (!layout) return null;
    if (webMetrics && webMetrics.width > 0 && webMetrics.height > 0)
      return metricsForSubrect(webMetrics, layout);
    // Until the native view reports, use the window's metrics as they are now (after rotating or folding too), so the
    // first frame is already right. Reading them doesn't start following the window. This assumes the root view sits
    // at the window's origin, which holds for the main app view.
    const windowMetrics =
      isNested || !isNativeModuleAvailable ? null : getWindowMetrics();
    if (windowMetrics) return metricsForSubrect(windowMetrics, layout);
    // Platforms without granular metrics: plain bands from react-native-safe-area-context.
    const fallbackPlatform: GranularSafeAreaMetrics['platform'] =
      Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';
    if (safeAreaInsets && safeAreaFrame) {
      return metricsForSubrect(
        metricsFromInsets(
          safeAreaFrame.width,
          safeAreaFrame.height,
          safeAreaInsets,
          fallbackPlatform
        ),
        {
          ...layout,
          x: layout.x - safeAreaFrame.x,
          y: layout.y - safeAreaFrame.y,
        }
      );
    }
    return metricsFromInsets(
      layout.width,
      layout.height,
      ZERO_INSETS,
      fallbackPlatform
    );
  }, [
    mock,
    nativeMetrics,
    layout,
    webMetrics,
    isNested,
    safeAreaInsets,
    safeAreaFrame,
  ]);

  const regions = useMemo(
    () => (metrics ? buildRegions(metrics, { granular: refine }) : []),
    [metrics, refine]
  );
  const bands = useMemo(
    () => (metrics ? buildRegions(metrics, { granular: false }) : []),
    [metrics]
  );

  // Children's layout effects run before this one, so on mount they find no regions yet, and measure again when they
  // are published here. Both happen before the first frame is painted.
  useLayoutEffect(() => {
    store.setMocked(Boolean(mock));
    store.publish(regions, metrics, bands);
  }, [store, mock, regions, metrics, bands]);

  // Warnings, which only development builds show.
  useEffect(() => {
    if (typeof __DEV__ === 'undefined' || !__DEV__ || mock) return;
    if (
      !isNativeModuleAvailable &&
      (Platform.OS === 'ios' || Platform.OS === 'android')
    ) {
      warnGranularUnavailable(
        'native-unavailable',
        `Native GranularSafeAreas module is unavailable on ${Platform.OS} (not linked or unsupported runtime).`
      );
      return;
    }
    if (!metrics) return;
    const fallback = detectMetricsFallback(metrics);
    if (fallback) warnGranularUnavailable(fallback.reason, fallback.message);
  }, [mock, metrics]);

  const resolvedDirection = useDirection(style, mock?.layoutDirection);
  const content = <SafeAreaDefaults {...defaults}>{children}</SafeAreaDefaults>;

  return (
    <GranularSafeAreaContext.Provider value={store}>
      <NativeProviderView
        {...rest}
        ref={providerRef}
        // Views inside are measured in this view because they're given this id, not because they're inside it: a
        // portal or a modal can take them anywhere.
        scopeId={store.scopeId}
        paused={!active || !!mock}
        style={[styles.fill, style]}
        onLayout={handleLayout}
        onMetricsChange={handleMetricsChange}
      >
        <LayoutDirection.Provider value={resolvedDirection}>
          <MockSafeAreaContext mock={mock}>{content}</MockSafeAreaContext>
        </LayoutDirection.Provider>
        {nativeHostsBackButton ? null : (
          <BackButtonStandInHost store={store} direction={resolvedDirection} />
        )}
        {debug ? <SafeAreaDebugOverlay /> : null}
      </NativeProviderView>
    </GranularSafeAreaContext.Provider>
  );
}

/**
 * Where the system back button isn't drawn natively (mocked layouts on the web), draws a stand-in for the one a screen
 * offers with `SystemBackButton`, over everything else.
 */
function BackButtonStandInHost({
  store,
  direction,
}: {
  store: GranularSafeAreaStore;
  direction?: 'ltr' | 'rtl';
}) {
  const getButton = () => store.getSnapshot().backButton;
  const button = useSyncExternalStore(store.subscribe, getButton, getButton);
  if (!button) return null;
  return (
    <BackButtonStandIn
      systemImage={button.icon === 'close' ? 'xmark' : 'chevron.backward'}
      label={button.accessibilityLabel}
      direction={direction}
      onPress={store.pressBackButton}
      style={[
        styles.barButton,
        {
          left: button.frame.x,
          top: button.frame.y,
          width: button.frame.width,
          height: button.frame.height,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  barButton: { position: 'absolute' },
});

function noSubscription() {
  return () => {};
}
