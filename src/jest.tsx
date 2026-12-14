// A stand-in for the library in Jest tests, where there's no native side:
//
//   jest.mock('react-native-granular-safe-areas', () => require('react-native-granular-safe-areas/jest'));
//   jest.mock('react-native-granular-safe-areas/reanimated', () => require('react-native-granular-safe-areas/jest'));
//   jest.mock('react-native-granular-safe-areas/diagnostics', () => require('react-native-granular-safe-areas/jest'));
//   jest.mock('react-native-granular-safe-areas/testing', () => require('react-native-granular-safe-areas/jest'));
//
// This entry also ships as CommonJS (the others are ES modules only), so Jest can load it without transforming it.
// It has `/testing`'s geometry, metrics and fixtures as they are, and its hooks read the mock's store.
//
// By default it's a device with nothing to avoid: views render as plain `View`s with no insets, hooks return no regions
// and zero insets, and the system back button shows your own. Give it recorded metrics to test a layout such as the
// iPhone Duo's, for one subtree or for the whole test:
//
//   <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>…</SafeAreaScope>
//   mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait); // from 'react-native-granular-safe-areas/jest'
//
// Then the hooks compute what they would on that device (regions, `useSystemBars`, `useSafeAreaDevice`,
// `useSafeAreaInsetsFor`), `SafeAreaView`, `AnimatedSafeAreaView`, `SafeAreaDefaults`, `useSafeAreaStyle` and
// `useParentSafeArea` apply the mocked metrics' band insets (supporting `padding`, `margin`, `offset`, `none`,
// `spacing`, function children and `onInsetsChange`), and `SystemBackButton` hides your button where the system shows
// its own, rendering a pressable stand-in with the test ID `SystemBackButton` that calls the `onPress` of the screen
// that would get it, and carries its `icon` and the SF Symbol the system would draw (`systemImage`).
// `useSystemHeaderItems` returns `shown`, and `getSystemHeaderItems()` gives the items the system would show, to check
// and press. Inside `<SafeAreaScope mock>`, react-native-safe-area-context's `useSafeAreaInsets()` and
// `useSafeAreaFrame()` follow the mock too.
//
// The drop-ins from react-native-safe-area-context come through as they are; mock that library as its README says.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import {
  Pressable,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import {
  checkDiagnostics,
  type CheckDiagnosticsOptions,
  type DiagnosticCheck,
  type DiagnosticCheckStatus,
  type SafeAreaDiagnosticReport,
} from './diagnosticsCheck';
import type {
  SafeAreaDeviceInfo,
  SafeAreaDevicePosture,
  SafeAreaDeviceType,
} from './device';
import type {
  UseSafeAreaDiagnosticsOptions,
  UseSafeAreaDiagnosticsResult,
} from './diagnosticsHook';
import {
  detectMetricsFallback,
  type SafeAreaUnavailableReason,
} from './fallback';
import { fixtures, type FixtureName } from './fixtures';
import {
  activeEdges,
  buildRegions,
  getVerticalBar,
  insetsEqual,
  placementToRect,
  safeAreaViewInsets,
  safeAreaViewOffset,
  ZERO_INSETS,
  type GranularPlacement,
  type SafeAreaFold,
  type SharedTopBand,
  type SystemBars,
  type SystemControls,
  type SystemTabBar,
} from './geometry';
import type { SafeAreaInsetsForOptions } from './hooks';
import { renderBackButton, useBackButtonRegistration } from './backButton';
import { ChildInsets, useEdgeModes, useStableInsets } from './childInsets';
import { MockSafeAreaContext } from './mockContext';
import {
  SafeAreaDefaults,
  useResolvedProps,
  type SafeAreaDefaultsOptions,
} from './defaults';
import { placementInsets } from './placement';
import { useInsetsCallback } from './insetsCallback';
import { createHeaderHandlers } from './headerHandlers';
import type {
  ParentSafeArea,
  ParentSafeAreaStyleOptions,
  SafeAreaRenderContext,
  SafeAreaStyle,
  SafeAreaViewProps,
  UseSafeAreaStyleOptions,
} from './SafeAreaView';
import type { SafeAreaScopeProps } from './SafeAreaScope';
import type { ScrollEdgeBleedProps } from './ScrollEdgeBleed';
import { useStoreSelector } from './selector';
import { backButtonSystemImage, GranularSafeAreaStore } from './store';
import { LayoutDirection, useDirection, useLayoutStyle } from './direction';
import { layoutAdjustment, offsetStyle, ownEdgeNumbers } from './style';
import {
  autoHeaderBudget,
  headerItemsResult,
  type OverflowMenuOptions,
} from './headerOverflow';
import type {
  SystemBackButtonIcon,
  SystemBackButtonProps,
} from './SystemBackButton';
import type {
  HeaderItemOf,
  HeaderNavigation,
  NavigationOptionsOf,
  SystemHeaderItem,
  UseSystemHeaderItemsOptions,
  UseSystemHeaderItemsResult,
} from './systemHeader';
import type {
  AndroidInsetSources,
  Edge,
  EdgeInsets,
  EdgeMode,
  Edges,
  GranularInsetsOptions,
  GranularSafeAreaMetrics,
  ReservedRegionFrame,
  SafeAreaScrollEdges,
  SafeAreaTracking,
  SafeAreaMode,
  SafeAreaRegion,
  SafeAreaRegionKind,
  ScrollAxes,
  SystemBarFrame,
} from './types';

// The same drop-ins from react-native-safe-area-context as the main entry.
export {
  initialWindowMetrics,
  SafeAreaProvider,
  useSafeAreaFrame,
  useSafeAreaInsets,
  type EdgeRecord,
  type Metrics,
  type Rect,
  type SafeAreaProviderProps,
} from 'react-native-safe-area-context';
export { fixtures, SafeAreaDefaults };
// The real one: it reads what the mock's views hand their content, as the real views do.
export { useParentSafeArea } from './childInsets';
// What `/testing` has, as it is: none of it touches the native side.
export {
  computeElementInsets,
  getSystemBars,
  getSystemControls,
  metricsForSubrect,
  metricsFromInsets,
  type BuildRegionsOptions,
  type ElementInsetsOptions,
  type SafeAreaViewInsetsOptions,
} from './geometry';
export { getDeviceInfo, type GetDeviceInfoOptions } from './device';
export { detectMetricsFallback, type SafeAreaFallbackInfo } from './fallback';
export { parseMetrics } from './metrics';
export type { GranularSafeAreaSnapshot } from './store';

function createStore(metrics: GranularSafeAreaMetrics | null) {
  const store = new GranularSafeAreaStore(
    () => null,
    () => {}
  );
  publish(store, metrics);
  return store;
}

function publish(
  store: GranularSafeAreaStore,
  metrics: GranularSafeAreaMetrics | null,
  granular = true
) {
  store.publish(
    metrics ? buildRegions(metrics, { granular }) : [],
    metrics,
    metrics ? buildRegions(metrics, { granular: false }) : []
  );
}

const defaultStore = createStore(null);

/**
 * Lays out every hook and component outside a `SafeAreaScope` for these metrics, such as one of `fixtures`,
 * until it's called again. `null` goes back to a device with nothing to avoid, and forgets the header items of every
 * screen, in a scope or not, so a tree a test left mounted can't show its items in later tests; call it in `afterEach`.
 */
export function mockSafeAreaMetrics(metrics: GranularSafeAreaMetrics | null) {
  if (metrics === null) {
    for (const entry of headerEntries) entry.handlers.deactivate();
    headerEntries.length = 0;
  }
  publish(defaultStore, metrics);
}

const StoreContext = createContext<GranularSafeAreaStore>(defaultStore);

function useStore() {
  return useContext(StoreContext);
}

function useSnapshot() {
  const store = useStore();
  // The getter is the server snapshot too, as in the real hooks, so components render with react-dom/server.
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot
  );
}

function computeBandInsets(
  metrics: GranularSafeAreaMetrics | null,
  regions: readonly SafeAreaRegion[],
  bands: readonly SafeAreaRegion[],
  {
    modes,
    avoid,
    spacing = 0,
    mode = 'padding',
    style,
  }: {
    modes: Readonly<Record<Edge, EdgeMode>>;
    avoid?: readonly SafeAreaRegionKind[];
    spacing?: number;
    mode?: SafeAreaMode;
    style?: StyleProp<ViewStyle>;
  }
): EdgeInsets {
  if (!metrics) return ZERO_INSETS;
  let rect = placementToRect({}, metrics);
  if (mode === 'margin' && style) {
    // Maximum needs only the overlap left after the app's own margin.
    // Additive measures from the outer edge so the full inset is added.
    const own = ownEdgeNumbers(style, 'margin');
    const margin = (edge: Edge) => (modes[edge] === 'additive' ? 0 : own[edge]);
    const left = margin('left');
    const right = margin('right');
    const top = margin('top');
    const bottom = margin('bottom');
    rect = {
      x: left,
      y: top,
      width: Math.max(0, metrics.width - left - right),
      height: Math.max(0, metrics.height - top - bottom),
    };
  }
  const compute = mode === 'offset' ? safeAreaViewOffset : safeAreaViewInsets;
  return compute(rect, {
    regions,
    bands,
    tracking: 'bands',
    edges: activeEdges(modes),
    ...(avoid !== undefined && { avoid }),
    spacing,
    bounds: metrics,
  });
}

function useMockBandStyle(
  {
    edges,
    mode = 'padding',
    avoid,
    spacing = 0,
    style: inputStyle,
    onInsetsChange,
  }: Pick<
    SafeAreaViewProps,
    'edges' | 'mode' | 'avoid' | 'spacing' | 'style' | 'onInsetsChange'
  >,
  shared?: AnimatedSafeAreaViewProps['insets']
) {
  const style = useLayoutStyle(inputStyle);
  const { metrics, regions, bands } = useSnapshot();
  const modes = useEdgeModes(edges);
  const insets = useStableInsets(
    computeBandInsets(metrics, regions, bands, {
      modes,
      avoid,
      spacing,
      mode,
      style,
    })
  );
  const notify = useInsetsCallback(onInsetsChange);
  const measured = useRef(false);
  useLayoutEffect(() => {
    if (!metrics && !measured.current) return;
    measured.current = true;
    if (shared) shared.value = insets;
    notify(insets);
  }, [metrics, insets, notify, shared]);

  const adjusted =
    mode === 'padding' || mode === 'margin'
      ? layoutAdjustment(style, insets, mode, modes).style
      : mode === 'offset'
        ? offsetStyle(style, insets)
        : null;

  return { insets, modes, adjusted };
}

function stripViewProps({
  edges: _edges,
  mode: _mode,
  avoid: _avoid,
  spacing: _spacing,
  tracking: _tracking,
  scrollEdges: _scrollEdges,
  avoidUnderlying: _avoidUnderlying,
  accessory: _accessory,
  onInsetsChange: _onInsetsChange,
  children: _children,
  ...props
}: SafeAreaViewProps): ViewProps {
  return props;
}

/**
 * As on the device, with the mocked metrics' band insets. `accessory` adds no region here. Its content gets the insets
 * as the real one's does, through the same `useParentSafeArea` and function child.
 */
export function SafeAreaView(props: SafeAreaViewProps) {
  return useMockView(props);
}

function useMockView(
  props: SafeAreaViewProps,
  shared?: AnimatedSafeAreaViewProps['insets']
) {
  const resolved = useResolvedProps(props);
  const { mode = 'padding', style, children } = resolved;
  const { insets, modes, adjusted } = useMockBandStyle(resolved, shared);
  const viewProps = stripViewProps(resolved);
  return (
    <LayoutDirection.Provider value={useDirection(style)}>
      <View {...viewProps} style={adjusted ? [style, adjusted] : style}>
        <ChildInsets
          insets={mode === 'offset' ? ZERO_INSETS : insets}
          modes={modes}
          applied={mode === 'padding' || mode === 'margin'}
        >
          {children}
        </ChildInsets>
      </View>
    </LayoutDirection.Provider>
  );
}

// The public type stays structurally identical to Reanimated's SharedValue.
// jestMockTypes.test.ts checks parity without making consumers install that optional peer.
interface MockSharedValue<T> {
  value: T;
  get(): T;
  set(value: T | ((value: T) => T)): void;
  addListener: (id: number, listener: (value: T) => void) => void;
  removeListener: (id: number) => void;
  modify: (modifier?: (value: T) => T, forceUpdate?: boolean) => void;
}

type AnimatedSafeAreaViewProps = SafeAreaViewProps & {
  transition?: (toValue: number) => number;
  insets?: MockSharedValue<EdgeInsets>;
};

/** Writes the same measured insets to a replacement value without another change notification. */
export function AnimatedSafeAreaView({
  transition: _transition,
  insets: shared,
  ...props
}: AnimatedSafeAreaViewProps) {
  return useMockView(props, shared);
}

const EMPTY_PROBE: ReactElement = <></>;

export function useSafeAreaStyle(
  options: UseSafeAreaStyleOptions = {}
): SafeAreaStyle {
  const resolved = useResolvedProps(options);
  const { insets, adjusted } = useMockBandStyle(resolved);
  return {
    style: adjusted,
    insets,
    probe: EMPTY_PROBE,
  };
}

/** Computed from the mocked metrics, as on the device; zero without any. */
export function useSafeAreaInsetsFor(
  placement: GranularPlacement = {},
  options: SafeAreaInsetsForOptions = {}
): EdgeInsets {
  return useStoreSelector(
    useStore(),
    (snapshot) => snapshot,
    (snapshot) => placementInsets(snapshot, placement, options),
    insetsEqual
  );
}

export function useSafeAreaRegions(): readonly SafeAreaRegion[] {
  return useSnapshot().regions;
}

/** `/testing`'s: the store the mock's hooks read, the nearest `SafeAreaScope`'s or the one `mockSafeAreaMetrics` sets. */
export function useGranularSafeAreaStore(): GranularSafeAreaStore {
  return useStore();
}

/** `/testing`'s: the mocked metrics the hooks lay out for, or `null` without any. */
export function useGranularSafeAreaMetrics(): GranularSafeAreaMetrics | null {
  const store = useStore();
  const getMetrics = () => store.getSnapshot().metrics;
  return useSyncExternalStore(store.subscribe, getMetrics, getMetrics);
}

function pickDevice(snapshot: { device: SafeAreaDeviceInfo }) {
  return snapshot.device;
}

function pickSystemBars(snapshot: { systemBars: SystemBars }) {
  return snapshot.systemBars;
}

export function useSafeAreaDevice(): SafeAreaDeviceInfo;
export function useSafeAreaDevice<T>(
  selector: (device: SafeAreaDeviceInfo) => T,
  isEqual?: (a: T, b: T) => boolean
): T;
export function useSafeAreaDevice<T>(
  selector?: (device: SafeAreaDeviceInfo) => T,
  isEqual?: (a: T, b: T) => boolean
): T | SafeAreaDeviceInfo {
  return useStoreSelector(useStore(), pickDevice, selector, isEqual);
}

export function useSystemBars(): SystemBars;
export function useSystemBars<T>(
  selector: (bars: SystemBars) => T,
  isEqual?: (a: T, b: T) => boolean
): T;
export function useSystemBars<T>(
  selector?: (bars: SystemBars) => T,
  isEqual?: (a: T, b: T) => boolean
): T | SystemBars {
  return useStoreSelector(useStore(), pickSystemBars, selector, isEqual);
}

export function ScrollEdgeBleed({
  enabled: _enabled,
  ...props
}: ScrollEdgeBleedProps) {
  return <View {...props} />;
}

/** Whether views avoid whole bands, as the real hook's `fallbackActive` says: forced, or all the mocked OS has. */
function avoidsBands(snapshot: {
  fallbackToBands: boolean;
  metrics: GranularSafeAreaMetrics | null;
}): boolean {
  return (
    snapshot.fallbackToBands ||
    (snapshot.metrics !== null &&
      detectMetricsFallback(snapshot.metrics)?.isIssue === false)
  );
}

export function useSafeAreaDiagnostics(
  options: UseSafeAreaDiagnosticsOptions = {}
): UseSafeAreaDiagnosticsResult {
  const store = useStore();
  const fallbackActive = avoidsBands(useSnapshot());
  const [report, setReport] = useState<SafeAreaDiagnosticReport | null>(null);
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const checkNow = useCallback((): Promise<SafeAreaDiagnosticReport> => {
    const current = store.getSnapshot();
    const next: SafeAreaDiagnosticReport = {
      ok: true,
      reason: null,
      summary: 'Jest mock active; native diagnostics skipped.',
      platform: current.device.platform,
      device: current.device,
      regions: [...current.regions],
      fallbackToBands: avoidsBands(current),
      checks: [],
      failedChecks: [],
      timestamp: new Date().toISOString(),
      ...(optionsRef.current.includeDiagnostics ? { diagnostics: null } : {}),
    };
    setReport(next);
    optionsRef.current.onCheck?.(next);
    return Promise.resolve(next);
  }, [store]);

  return { report, fallbackActive, checkNow };
}

/** Every mounted screen counts as visible in Jest. */
export function SystemBackButton(props: SystemBackButtonProps) {
  const store = useStore();
  const { primaryButton: state, id } = useBackButtonRegistration(
    store,
    props,
    false
  );
  const button: ReactElement = state ? (
    <Pressable
      testID="SystemBackButton"
      accessibilityRole="button"
      accessibilityLabel={state.accessibilityLabel}
      onPress={() => store.pressBackButton(id)}
      // What the system would draw, for tests to check: passed through to the host view.
      {...({
        icon: state.icon,
        systemImage: backButtonSystemImage(state.icon),
      } as object)}
    />
  ) : (
    <View />
  );
  return renderBackButton(props, { shown: state !== null, button });
}

const FILL: ViewStyle = { flex: 1 };

/**
 * Lays out what's inside for `mock`, or else for the metrics around it, with `defaults` for the views inside. With
 * `mock`, react-native-safe-area-context's hooks inside follow it too. Like the real one, it's a `View` that fills its
 * parent and takes the other view props (`testID`, `style`, `onLayout`, ...); `debug` draws nothing.
 */
export function SafeAreaScope({
  children,
  mock,
  refine = true,
  active = true,
  debug: _debug,
  defaults,
  style,
  ...rest
}: SafeAreaScopeProps) {
  const outer = useStore();
  const getInherited = () => outer.getSnapshot().metrics;
  const inherited = useSyncExternalStore(
    outer.subscribe,
    getInherited,
    getInherited
  );
  const metrics = mock ?? inherited;
  // Created with the metrics, so the first render is already right; changes are published as they come while active.
  const [store] = useState(() => {
    const created = createStore(null);
    publish(created, metrics, refine);
    return created;
  });
  useLayoutEffect(() => {
    if (!active) return;
    publish(store, metrics, refine);
  }, [store, metrics, refine, active]);
  return (
    <StoreContext.Provider value={store}>
      <View {...rest} style={[FILL, style]}>
        <MockSafeAreaContext mock={mock}>
          <LayoutDirection.Provider
            value={useDirection(style, mock?.layoutDirection)}
          >
            <SafeAreaDefaults {...defaults}>{children}</SafeAreaDefaults>
          </LayoutDirection.Provider>
        </MockSafeAreaContext>
      </View>
    </StoreContext.Provider>
  );
}

/** An item as the mock sees it: whatever you passed, loosely typed so tests can read labels and call handlers. */
export type MockSystemHeaderItem = {
  type?: string;
  label?: string;
  /** Calls the screen's handler, and returns what it returns: a promise to await for an async one. */
  onPress?: () => unknown;
  [key: string]: any;
};

/** What `getSystemHeaderItems()` returns: the controls the system would show for the screen. */
export type MockSystemHeaderItems<Item = MockSystemHeaderItem> = {
  headerRightItems: readonly Item[];
  headerLeftItems: readonly Item[];
  /** Whether UIKit's back button would show (where there's a screen to go back to). */
  headerBackVisible: boolean;
};

type HeaderEntry = {
  handlers: ReturnType<typeof createHeaderHandlers>;
  options: UseSystemHeaderItemsOptions<unknown, object>;
  shown: boolean;
  store: GranularSafeAreaStore;
};

/** Every mounted `useSystemHeaderItems`, oldest first. */
const headerEntries: HeaderEntry[] = [];

/**
 * `shown` where the mocked metrics have a vertical bar. It leaves the screen's options alone (`navigation` isn't
 * touched); read what the system would show with `getSystemHeaderItems()`.
 */
export function useSystemHeaderItems<Nav extends HeaderNavigation>(
  _navigation: Nav,
  options: UseSystemHeaderItemsOptions<
    HeaderItemOf<NavigationOptionsOf<Nav>>,
    NavigationOptionsOf<Nav>
  > = {}
): UseSystemHeaderItemsResult<HeaderItemOf<NavigationOptionsOf<Nav>>> {
  const store = useStore();
  const { metrics, fallbackToBands } = useSnapshot();
  const bar = !fallbackToBands && metrics ? getVerticalBar(metrics) : null;
  const shown =
    (options.enabled ?? true) && bar !== null && bar.acceptsControls;
  // Registered once the render is committed, as on the device: a render that throws or suspends never shows its
  // items, so it can't leave them behind for later tests.
  const [entry] = useState<HeaderEntry>(() => ({
    handlers: createHeaderHandlers(),
    options,
    shown,
    store,
  }));
  useLayoutEffect(() => {
    entry.handlers.commit(options, shown);
    entry.options = options;
    entry.shown = shown;
    entry.store = store;
    // Again after `mockSafeAreaMetrics(null)` forgot it while still mounted.
    if (!headerEntries.includes(entry)) headerEntries.push(entry);
  });
  useLayoutEffect(
    () => () => {
      entry.handlers.deactivate();
      const index = headerEntries.indexOf(entry);
      if (index !== -1) headerEntries.splice(index, 1);
    },
    [entry]
  );
  const autoBudget = shown ? autoHeaderBudget(metrics, options) : null;
  return headerItemsResult({ options, shown, autoBudget });
}

function isHeaderEntryActive(entry: HeaderEntry): boolean {
  if (!entry.shown) return false;
  const { metrics, fallbackToBands } = entry.store.getSnapshot();
  const bar = !fallbackToBands && metrics ? getVerticalBar(metrics) : null;
  return bar !== null && bar.acceptsControls;
}

/**
 * The items the system would show in its own controls, as the screen passed them to `useSystemHeaderItems`, with its
 * latest handlers: from the most recently mounted screen whose items are shown. `null` when none is, such as without
 * Duo metrics. Call a handler in `act`:
 *
 * ```tsx
 * mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
 * render(<TripDetails />);
 * const share = getSystemHeaderItems()?.headerRightItems.find((item) => item.label === 'Share');
 * act(() => {
 *   share!.onPress!();
 * });
 * ```
 */
export function getSystemHeaderItems<
  Item = MockSystemHeaderItem,
>(): MockSystemHeaderItems<Item> | null {
  for (let i = headerEntries.length - 1; i >= 0; i--) {
    const entry = headerEntries[i]!;
    if (!isHeaderEntryActive(entry)) continue;
    const { options } = entry;
    const headerBackVisible = options.headerBackVisible ?? true;
    const { metrics } = entry.store.getSnapshot();
    const budget = autoHeaderBudget(metrics, options);
    const { headerRightItems, headerLeftItems } = entry.handlers.items(budget);
    return {
      headerRightItems: (headerRightItems ?? []) as readonly Item[],
      headerLeftItems: (headerLeftItems ?? []) as readonly Item[],
      headerBackVisible,
    };
  }
  return null;
}

/** `SafeAreaDebugOverlay` from `/diagnostics`: draws nothing. An element, as the real one's type promises. */
export function SafeAreaDebugOverlay(): ReactElement {
  return <></>;
}

export function refreshSafeAreas() {}

export function getDiagnostics(): Promise<Record<string, unknown> | null> {
  return Promise.resolve(null);
}

export {
  buildRegions,
  checkDiagnostics,
  placementToRect,
  safeAreaViewInsets,
  type AndroidInsetSources,
  type AnimatedSafeAreaViewProps,
  type CheckDiagnosticsOptions,
  type DiagnosticCheck,
  type DiagnosticCheckStatus,
  type Edge,
  type EdgeInsets,
  type EdgeMode,
  type Edges,
  type FixtureName,
  type GranularInsetsOptions,
  type GranularPlacement,
  type GranularSafeAreaMetrics,
  type GranularSafeAreaStore,
  type HeaderItemOf,
  type HeaderNavigation,
  type NavigationOptionsOf,
  type OverflowMenuOptions,
  type ParentSafeArea,
  type ParentSafeAreaStyleOptions,
  type ReservedRegionFrame,
  type SafeAreaDefaultsOptions,
  type SafeAreaDeviceInfo,
  type SafeAreaDevicePosture,
  type SafeAreaDeviceType,
  type SafeAreaDiagnosticReport,
  type SafeAreaFold,
  type SafeAreaScrollEdges,
  type SafeAreaTracking,
  type SafeAreaInsetsForOptions,
  type SafeAreaMode,
  type SafeAreaRegion,
  type SafeAreaRegionKind,
  type SafeAreaRenderContext,
  type SafeAreaScopeProps,
  type SafeAreaStyle,
  type SafeAreaUnavailableReason,
  type SafeAreaViewProps,
  type ScrollAxes,
  type ScrollEdgeBleedProps,
  type SharedTopBand,
  type SystemBackButtonIcon,
  type SystemBackButtonProps,
  type SystemBarFrame,
  type SystemBars,
  type SystemControls,
  type SystemHeaderItem,
  type SystemTabBar,
  type UseSafeAreaDiagnosticsOptions,
  type UseSafeAreaDiagnosticsResult,
  type UseSafeAreaStyleOptions,
  type UseSystemHeaderItemsOptions,
  type UseSystemHeaderItemsResult,
};
