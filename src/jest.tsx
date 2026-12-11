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
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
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
  edgeModes,
  getVerticalBar,
  insetsEqual,
  placementToRect,
  safeAreaViewInsets,
  ZERO_INSETS,
  type GranularPlacement,
  type SafeAreaFold,
  type SharedTopBand,
  type SystemBars,
  type SystemControls,
  type SystemTabBar,
} from './geometry';
import type { SafeAreaInsetsForOptions } from './hooks';
import { createBackButtonId } from './backButtonId';
import { MockSafeAreaContext } from './mockContext';
import type { AnimatedSafeAreaViewProps } from './reanimated';
import {
  mergeDefaults,
  resolveSafeAreaProps,
  type SafeAreaDefaultsOptions,
} from './resolveProps';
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
import { shallowEqual, useStoreSelector } from './selector';
import { backButtonSystemImage, GranularSafeAreaStore } from './store';
import { layoutAdjustment, offsetStyle, ownEdgeNumbers } from './style';
import {
  collapseVerticalHeaderItems,
  isSpacingHeaderItem,
  verticalHeaderSlotBudget,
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
  SafeAreaGranularMode,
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
export { fixtures };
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

const KEPT_SPACE = { opacity: 0 };

/**
 * Lays out every hook and component outside a `SafeAreaScope` for these metrics, such as one of `fixtures`,
 * until it's called again. `null` goes back to a device with nothing to avoid, and forgets the header items of every
 * screen, in a scope or not, so a tree a test left mounted can't show its items in later tests; call it in `afterEach`.
 */
export function mockSafeAreaMetrics(metrics: GranularSafeAreaMetrics | null) {
  if (metrics === null) headerEntries.length = 0;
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

const SafeAreaDefaultsContext = createContext<SafeAreaDefaultsOptions>({});

export function SafeAreaDefaults({
  children,
  ...defaults
}: SafeAreaDefaultsOptions & { children?: ReactNode }) {
  const parent = useContext(SafeAreaDefaultsContext);
  const key = JSON.stringify(defaults);
  const value = useMemo(
    () => mergeDefaults(parent, defaults),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parent, key]
  );
  return (
    <SafeAreaDefaultsContext.Provider value={value}>
      {children}
    </SafeAreaDefaultsContext.Provider>
  );
}

type SafeAreaViewInsetsContextValue = {
  insets: EdgeInsets;
  modes: Readonly<Record<Edge, EdgeMode>>;
};

const DEFAULT_INSETS_CONTEXT: SafeAreaViewInsetsContextValue = Object.freeze({
  insets: ZERO_INSETS,
  modes: edgeModes(undefined),
});

const SafeAreaViewInsetsContext = createContext<SafeAreaViewInsetsContextValue>(
  DEFAULT_INSETS_CONTEXT
);

function computeBandInsets(
  metrics: GranularSafeAreaMetrics | null,
  regions: readonly SafeAreaRegion[],
  bands: readonly SafeAreaRegion[],
  {
    edges,
    avoid,
    spacing = 0,
    mode = 'padding',
    style,
  }: {
    edges: readonly Edge[];
    avoid?: readonly SafeAreaRegionKind[];
    spacing?: number;
    mode?: SafeAreaMode;
    style?: StyleProp<ViewStyle>;
  }
): EdgeInsets {
  if (!metrics) return ZERO_INSETS;
  let rect = placementToRect({}, metrics);
  if (mode === 'margin' && style) {
    // On device, a view's own margin sits outside its laid-out box, so the overlap is measured from inside it.
    // Shrinking the simulated box by the view's own margin gives the exact same result here (including `spacing`).
    const { left, top, right, bottom } = ownEdgeNumbers(style, 'margin');
    rect = {
      x: left,
      y: top,
      width: Math.max(0, metrics.width - left - right),
      height: Math.max(0, metrics.height - top - bottom),
    };
  }
  return safeAreaViewInsets(rect, {
    regions,
    bands,
    granular: false,
    edges,
    ...(avoid !== undefined && { avoid }),
    spacing,
    bounds: metrics,
  });
}

function useMockBandStyle({
  edges,
  mode = 'padding',
  avoid,
  spacing = 0,
  style,
  onInsetsChange,
}: Pick<
  SafeAreaViewProps,
  'edges' | 'mode' | 'avoid' | 'spacing' | 'style' | 'onInsetsChange'
>) {
  const { metrics, regions, bands } = useSnapshot();
  const modes = edgeModes(edges);
  const insets = computeBandInsets(metrics, regions, bands, {
    edges: activeEdges(modes),
    avoid,
    spacing,
    mode,
    style,
  });
  const reported = useRef<EdgeInsets | null>(null);
  const onInsetsChangeRef = useRef(onInsetsChange);
  useLayoutEffect(() => {
    onInsetsChangeRef.current = onInsetsChange;
  });
  useLayoutEffect(() => {
    if (!metrics && !reported.current) return;
    if (reported.current && insetsEqual(reported.current, insets)) return;
    reported.current = insets;
    onInsetsChangeRef.current?.(insets);
  }, [metrics, insets]);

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
  granular: _granular,
  avoidScrollingEdges: _avoidScrollingEdges,
  avoidUnderlying: _avoidUnderlying,
  accessory: _accessory,
  onInsetsChange: _onInsetsChange,
  children: _children,
  ...props
}: SafeAreaViewProps): ViewProps {
  return props;
}

function parentStyle(
  insets: EdgeInsets,
  modes: Readonly<Record<Edge, EdgeMode>>,
  style: StyleProp<ViewStyle> | undefined,
  options: ParentSafeAreaStyleOptions | undefined
): ViewStyle | null {
  const resolvedModes =
    options?.edges !== undefined ? edgeModes(options.edges) : modes;
  return layoutAdjustment(
    style,
    insets,
    options?.mode ?? 'padding',
    resolvedModes,
    true
  ).style;
}

/** As on the device, with the mocked metrics' band insets. `accessory` adds no region here. */
export function SafeAreaView(props: SafeAreaViewProps) {
  const resolved = resolveSafeAreaProps(
    props,
    useContext(SafeAreaDefaultsContext)
  );
  const { mode = 'padding', style, children } = resolved;
  const { insets, modes, adjusted } = useMockBandStyle(resolved);
  const childInsets = mode === 'offset' ? ZERO_INSETS : insets;
  const contextValue = useMemo(
    () => ({ insets: childInsets, modes }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      childInsets.top,
      childInsets.right,
      childInsets.bottom,
      childInsets.left,
      modes.top,
      modes.right,
      modes.bottom,
      modes.left,
    ]
  );
  const viewProps = stripViewProps(resolved);
  const content =
    typeof children === 'function'
      ? children({
          insets: contextValue.insets,
          style: (baseStyle, options) =>
            parentStyle(
              contextValue.insets,
              contextValue.modes,
              baseStyle,
              options
            ),
        } satisfies SafeAreaRenderContext)
      : children;
  return (
    <View {...viewProps} style={adjusted ? [style, adjusted] : style}>
      <SafeAreaViewInsetsContext.Provider value={contextValue}>
        {content}
      </SafeAreaViewInsetsContext.Provider>
    </View>
  );
}

export function useParentSafeArea(
  style?: StyleProp<ViewStyle>,
  options?: ParentSafeAreaStyleOptions
): ParentSafeArea {
  const { insets, modes } = useContext(SafeAreaViewInsetsContext);
  const nextStyle = parentStyle(insets, modes, style, options);
  const cacheRef = useRef<ParentSafeArea | null>(null);
  const cached = cacheRef.current;
  if (
    cached &&
    cached.insets === insets &&
    shallowEqual(cached.style, nextStyle)
  ) {
    return cached;
  }
  const result: ParentSafeArea = { insets, style: nextStyle };
  cacheRef.current = result;
  return result;
}

/**
 * `AnimatedSafeAreaView` from `/reanimated`: a `SafeAreaView` that also writes its insets to `insets` (a shared value,
 * or anything with a `value`), with no animation.
 */
export function AnimatedSafeAreaView({
  transition: _transition,
  insets: shared,
  onInsetsChange,
  ...props
}: AnimatedSafeAreaViewProps) {
  return (
    <SafeAreaView
      {...props}
      onInsetsChange={(next) => {
        if (shared) shared.value = next;
        onInsetsChange?.(next);
      }}
    />
  );
}

const EMPTY_PROBE: ReactElement = <></>;

export function useSafeAreaStyle(
  options: UseSafeAreaStyleOptions = {}
): SafeAreaStyle {
  const resolved = resolveSafeAreaProps(
    options,
    useContext(SafeAreaDefaultsContext)
  );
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
  const { metrics, regions, bands } = useSnapshot();
  const { top, right, bottom, left, width, height } = placement;
  const edgesKey = activeEdges(edgeModes(options.edges)).join(',');
  const avoidKey = (options.avoid ?? []).join(',');
  const hasAvoid = options.avoid !== undefined;
  const {
    spacing = 0,
    granular = false,
    avoidScrollingEdges = false,
    scrollable,
  } = options;
  return useMemo(() => {
    if (!metrics) return ZERO_INSETS;
    return safeAreaViewInsets(
      placementToRect({ top, right, bottom, left, width, height }, metrics),
      {
        regions,
        bands,
        granular,
        avoidScrollingEdges,
        scroll: {
          vertical: scrollable === 'vertical',
          horizontal: scrollable === 'horizontal',
        },
        edges: edgesKey ? (edgesKey.split(',') as Edge[]) : [],
        ...(hasAvoid && {
          avoid: (avoidKey ? avoidKey.split(',') : []) as SafeAreaRegionKind[],
        }),
        spacing,
        bounds: metrics,
      }
    );
  }, [
    metrics,
    regions,
    bands,
    top,
    right,
    bottom,
    left,
    width,
    height,
    edgesKey,
    avoidKey,
    hasAvoid,
    spacing,
    granular,
    avoidScrollingEdges,
    scrollable,
  ]);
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
  optionsRef.current = options;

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

type MockBackButtonOptions = Pick<
  SystemBackButtonProps,
  'onPress' | 'enabled' | 'icon' | 'accessibilityLabel'
>;

/**
 * As on the device: the most recently mounted enabled one is shown where the mocked metrics have a place for it. Every
 * mounted screen counts as showing; use `enabled` for one that isn't.
 */
function useSystemBackButton({
  onPress,
  enabled = true,
  icon = 'back',
  accessibilityLabel = icon === 'close' ? 'Close' : 'Back',
}: MockBackButtonOptions): { shown: boolean; button: ReactElement } {
  const store = useStore();
  // From the same counter as the real button's, so a store change can't hand it another button's id.
  const [id] = useState(createBackButtonId);
  const onPressRef = useRef(onPress);
  useLayoutEffect(() => {
    onPressRef.current = onPress;
  });
  const initial = useRef({ enabled, icon, accessibilityLabel });
  useLayoutEffect(() => {
    store.registerBackButton(id, {
      ...initial.current,
      onPress: () => onPressRef.current(),
      inWindow: true,
    });
    return () => store.unregisterBackButton(id);
  }, [store, id]);
  useLayoutEffect(() => {
    store.updateBackButton(id, { enabled, icon, accessibilityLabel });
  }, [store, id, enabled, icon, accessibilityLabel]);
  const getButton = () => {
    const button = store.getSnapshot().backButton;
    return button?.owner === id ? button : null;
  };
  const state = useSyncExternalStore(store.subscribe, getButton, getButton);
  const button: ReactElement = state ? (
    <Pressable
      testID="SystemBackButton"
      accessibilityRole="button"
      accessibilityLabel={state.accessibilityLabel}
      onPress={store.pressBackButton}
      // What the system would draw, for tests to check: passed through to the host view.
      {...({
        icon: state.icon,
        systemImage: backButtonSystemImage(state.icon),
      } as object)}
    />
  ) : (
    <View />
  );
  return { shown: state !== null, button };
}

export function SystemBackButton({
  children,
  keepSpace = false,
  ...options
}: SystemBackButtonProps) {
  const { shown, button } = useSystemBackButton(options);
  if (typeof children === 'function') {
    return (
      <>
        {button}
        {children(shown)}
      </>
    );
  }
  if (keepSpace) {
    return (
      <>
        {button}
        <View
          style={shown ? KEPT_SPACE : undefined}
          pointerEvents={shown ? 'none' : 'auto'}
          accessibilityElementsHidden={shown}
          importantForAccessibility={shown ? 'no-hide-descendants' : 'auto'}
        >
          {children}
        </View>
      </>
    );
  }
  return (
    <>
      {button}
      {shown ? null : children}
    </>
  );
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
  const content = defaults ? (
    <SafeAreaDefaults {...defaults}>{children}</SafeAreaDefaults>
  ) : (
    children
  );
  return (
    <StoreContext.Provider value={store}>
      <View {...rest} style={[FILL, style]}>
        <MockSafeAreaContext mock={mock}>{content}</MockSafeAreaContext>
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

type MockHeaderOptions = {
  headerRightItems?: readonly unknown[];
  headerLeftItems?: readonly unknown[];
  headerBackVisible?: boolean;
  maxVerticalItems?: number | 'auto';
  overflowMenu?: OverflowMenuOptions;
  enabled?: boolean;
};

type HeaderEntry = {
  options: MockHeaderOptions;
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
): UseSystemHeaderItemsResult {
  const store = useStore();
  const { metrics, fallbackToBands } = useSnapshot();
  const bar = !fallbackToBands && metrics ? getVerticalBar(metrics) : null;
  const shown =
    (options.enabled ?? true) && bar !== null && bar.acceptsControls;
  // Registered once the render is committed, as on the device: a render that throws or suspends never shows its
  // items, so it can't leave them behind for later tests.
  const [entry] = useState<HeaderEntry>(() => ({ options, shown, store }));
  useLayoutEffect(() => {
    entry.options = options;
    entry.shown = shown;
    entry.store = store;
    // Again after `mockSafeAreaMetrics(null)` forgot it while still mounted.
    if (!headerEntries.includes(entry)) headerEntries.push(entry);
  });
  useLayoutEffect(
    () => () => {
      const index = headerEntries.indexOf(entry);
      if (index !== -1) headerEntries.splice(index, 1);
    },
    [entry]
  );
  return { shown };
}

function isHeaderEntryActive(entry: HeaderEntry): boolean {
  if (!entry.shown) return false;
  const { metrics, fallbackToBands } = entry.store.getSnapshot();
  const bar = !fallbackToBands && metrics ? getVerticalBar(metrics) : null;
  return bar !== null && bar.acceptsControls;
}

function wrapHeaderItem<Item>(item: Item): Item {
  if (!item || typeof item !== 'object') return item;
  const record = item as Record<string, unknown>;
  let changed = false;
  const copy: Record<string, unknown> = { ...record };
  if (typeof record.onPress === 'function') {
    const fn = record.onPress as (...args: unknown[]) => unknown;
    // Returns what the handler returns, so a test can await an async one: `await act(() => item.onPress())`. Call a
    // synchronous one in a block, `act(() => { item.onPress(); })`, as an un-awaited promise returned to `act` would
    // leave it open for the rest of the file.
    copy.onPress = (...args: unknown[]): unknown => fn(...args);
    changed = true;
  }
  if (record.menu && typeof record.menu === 'object') {
    const menu = record.menu as Record<string, unknown>;
    if (Array.isArray(menu.items)) {
      copy.menu = { ...menu, items: menu.items.map(wrapHeaderItem) };
      changed = true;
    }
  }
  if (Array.isArray(record.items)) {
    copy.items = record.items.map(wrapHeaderItem);
    changed = true;
  }
  return changed ? (copy as Item) : item;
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
    const budget =
      typeof options.maxVerticalItems === 'number'
        ? Math.max(1, Math.floor(options.maxVerticalItems))
        : options.maxVerticalItems === 'auto' && metrics
          ? verticalHeaderSlotBudget(metrics, headerBackVisible)
          : null;
    const hasRight =
      options.headerRightItems !== undefined &&
      options.headerRightItems.some((item) => !isSpacingHeaderItem(item));
    const leftBudget =
      budget != null && hasRight && budget > 1 ? budget - 1 : budget;
    const leftCollapsed =
      collapseVerticalHeaderItems(
        options.headerLeftItems,
        leftBudget,
        options.overflowMenu
      ) ?? [];
    const leftUsed = leftCollapsed.filter(
      (item) => !isSpacingHeaderItem(item)
    ).length;
    // As on the device: under 'auto' the left side's items leave the right side less room, possibly none.
    const rightBudget =
      budget != null && leftUsed > 0
        ? Math.max(
            typeof options.maxVerticalItems === 'number' ? 1 : 0,
            budget - leftUsed
          )
        : budget;
    const rightCollapsed =
      collapseVerticalHeaderItems(
        options.headerRightItems,
        rightBudget,
        options.overflowMenu
      ) ?? [];
    return {
      headerRightItems: rightCollapsed.map((item) =>
        wrapHeaderItem(item as Item)
      ),
      headerLeftItems: leftCollapsed.map((item) =>
        wrapHeaderItem(item as Item)
      ),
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
  type SafeAreaGranularMode,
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
