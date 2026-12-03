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
  getInitialWindowMetricsJSON,
  isNativeModuleAvailable,
  nativeHostsBackButton,
  NativeProviderView,
  refreshNativeProvider,
} from './nativeBridge';
import { GranularSafeAreaDebugOverlay } from './GranularSafeAreaDebugOverlay';
import { GranularSafeAreaContext } from './context';
import { registerStore } from './refresh';
import type { MetricsChangeEvent } from './specs/GranularSafeAreaProviderViewNativeComponent';
import { GranularSafeAreaStore } from './store';
import type { GranularSafeAreaMetrics, Rect } from './types';

export { GranularSafeAreaContext };

export type GranularSafeAreaProviderProps = ViewProps & {
  children?: ReactNode;
  /**
   * Use recorded metrics instead of the platform's, in the provider's coordinate space: lay out for the iPhone Duo on
   * any device or in a browser. For previews and tests; see `fixtures`.
   */
  mock?: GranularSafeAreaMetrics | null;
  /**
   * Break inset bands down into the regions inside them where the platform allows it. `false` makes every region a
   * whole band, so every view inside behaves like a regular safe area, `granular` and `dynamic` ones too. For
   * comparing. Defaults to `true`.
   */
  granular?: boolean;
  /**
   * When `false`, pauses incoming native metric updates (keeping the last active metrics) so hidden screens or
   * background tabs don't recompute layouts from detached or obscured view hierarchies. When `active` becomes `true`
   * again, refreshes metrics from the native view. Defaults to `true`.
   */
  active?: boolean;
  /** Draw the regions over the app, to see what views avoid. */
  debug?: boolean;
};

let initialWindowMetrics: GranularSafeAreaMetrics | null | undefined;
function getInitialWindowMetrics() {
  if (initialWindowMetrics === undefined) {
    initialWindowMetrics = parseMetrics(getInitialWindowMetricsJSON());
  }
  return initialWindowMetrics;
}

export function measureRect(node: HostInstance | null): Rect | null {
  if (!node || typeof node.getBoundingClientRect !== 'function') return null;
  const { x, y, width, height } = node.getBoundingClientRect();
  return { x, y, width, height };
}

/**
 * Measures where the OS draws over this view and shares it with the granular safe-area views and hooks inside it.
 *
 * Render one near the root, inside react-native-safe-area-context's `SafeAreaProvider`, and one inside each modal.
 */
export function GranularSafeAreaProvider({
  children,
  mock,
  granular = true,
  active = true,
  debug = false,
  style,
  onLayout,
  ...rest
}: GranularSafeAreaProviderProps) {
  const providerRef = useRef<HostInstance | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const wasActiveRef = useRef(active);
  const [store] = useState(
    () =>
      new GranularSafeAreaStore(
        () => measureRect(providerRef.current),
        () => refreshNativeProvider(providerRef.current),
        () => providerRef.current
      )
  );
  const [nativeMetrics, setNativeMetrics] =
    useState<GranularSafeAreaMetrics | null>(null);
  const [layout, setLayout] = useState<Rect | null>(null);
  const safeAreaInsets = useContext(SafeAreaInsetsContext);
  const safeAreaFrame = useContext(SafeAreaFrameContext);
  // A nested provider (a custom overlay) can sit anywhere, so the key window's metrics can't stand in for its first
  // frame.
  const isNested = useContext(GranularSafeAreaContext) !== null;
  useEffect(() => registerStore(store), [store]);

  const measureSelf = useCallback(() => {
    const rect = measureRect(providerRef.current);
    if (rect) setLayout((prev) => (rectsEqual(prev, rect) ? prev : rect));
  }, []);
  useLayoutEffect(measureSelf, [measureSelf]);

  useLayoutEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (active && !wasActive) {
      measureSelf();
      store.invalidateLayout();
      refreshNativeProvider(providerRef.current);
    }
  }, [active, measureSelf, store]);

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
      if (!activeRef.current) return;
      const next = parseMetrics(event.nativeEvent.payload);
      if (next) setNativeMetrics(next);
    },
    []
  );

  const metrics = useMemo((): GranularSafeAreaMetrics | null => {
    if (mock) return mock;
    // Reported by the provider's own native view, already in its coordinates.
    if (nativeMetrics) return nativeMetrics;
    if (!layout) return null;
    // Until the native view reports, use the key window's metrics so the first frame is already right. This assumes
    // the root view sits at the window's origin, which holds for the main app view.
    const windowMetrics = isNested ? null : getInitialWindowMetrics();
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
  }, [mock, nativeMetrics, layout, isNested, safeAreaInsets, safeAreaFrame]);

  const regions = useMemo(
    () => (metrics ? buildRegions(metrics, { granular: granular }) : []),
    [metrics, granular]
  );
  const bands = useMemo(
    () => (metrics ? buildRegions(metrics, { granular: false }) : []),
    [metrics]
  );

  // Children's layout effects run before this one, so on mount they measure, then measure again here. Both happen
  // before the first frame is painted.
  useLayoutEffect(() => {
    store.setMocked(Boolean(mock));
    store.publish(regions, metrics, bands);
  }, [store, mock, regions, metrics, bands]);

  useEffect(() => {
    if (mock) return;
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

  return (
    <GranularSafeAreaContext.Provider value={store}>
      <NativeProviderView
        {...rest}
        ref={providerRef}
        style={[styles.fill, style]}
        onLayout={handleLayout}
        onMetricsChange={handleMetricsChange}
      >
        {children}
        {nativeHostsBackButton ? null : <BackButtonStandInHost store={store} />}
        {debug ? <GranularSafeAreaDebugOverlay store={store} /> : null}
      </NativeProviderView>
    </GranularSafeAreaContext.Provider>
  );
}

/**
 * Where the system back button isn't drawn natively (mocked layouts on the web), draws a stand-in for the one a screen
 * offers with `SystemBackButton`, over everything else.
 */
function BackButtonStandInHost({ store }: { store: GranularSafeAreaStore }) {
  const button = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().backButton
  );
  if (!button) return null;
  return (
    <BackButtonStandIn
      systemImage={button.icon === 'close' ? 'xmark' : 'chevron.backward'}
      label={button.accessibilityLabel}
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
