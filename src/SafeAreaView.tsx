import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import {
  StyleSheet,
  View,
  type HostInstance,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import {
  activeEdges,
  DEFAULT_AVOID,
  edgeMask,
  edgeModes,
  EDGES,
  insetsEqual,
  NO_SCROLL,
  safeAreaViewInsets,
  trackedRegions,
  ZERO_INSETS,
  type TrackedRegion,
} from './geometry';
import { measureRect } from './measure';
import { accessoryRegion, type AccessoryOptions } from './accessory';
import { areRelated, isDrawnAbove } from './drawOrder';
import { useGranularSafeAreaStore } from './hooks';
import { useContentSizeGuard } from './contentSize';
import { useInsetsCallback } from './insetsCallback';
import { useMeasuredSafeArea } from './measured';
import { NativeSafeAreaView } from './nativeBridge';
import { createOwnerId } from './owners';
import { useScrollViewAxes } from './scrollContext';
import { shallowEqual, useStoreSelector } from './selector';
import type {
  AccessoryChangeEvent,
  InsetsChangeEvent,
} from './specs/GranularSafeAreaViewNativeComponent';
import type { GranularSafeAreaSnapshot, GranularSafeAreaStore } from './store';
import {
  mergeDefaults,
  resolveSafeAreaProps,
  type SafeAreaDefaultsOptions,
} from './resolveProps';
import { layoutAdjustment, offsetStyle, ownEdgeNumbers } from './style';
import type {
  Edge,
  EdgeInsets,
  EdgeMode,
  Edges,
  GranularInsetsOptions,
  Rect,
  SafeAreaGranularMode,
  SafeAreaMode,
  SafeAreaRegion,
  SafeAreaRegionKind,
} from './types';

/** What a `SafeAreaView` hands a function child: its insets, and a way to combine them with a style of your own. */
export type SafeAreaRenderContext = {
  /**
   * The view's insets: zero until measured, in `offset` mode, and wherever nothing needs avoiding. In `padding` and
   * `margin` modes the view has already applied them; they're here to read, not to apply again.
   */
  insets: EdgeInsets;
  /**
   * Combines the insets with `baseStyle`, like `useParentSafeArea(baseStyle, options).style`: the padding (or margin)
   * to put after `baseStyle`, respecting the view's edge modes, shorthands and right-to-left layouts. `null` when
   * nothing changes, which includes a view in `padding` or `margin` mode: it applied them itself, so there's nothing
   * left for its content to apply.
   */
  style: (
    baseStyle?: StyleProp<ViewStyle>,
    options?: ParentSafeAreaStyleOptions
  ) => ViewStyle | null;
};

export type SafeAreaViewProps = Omit<ViewProps, 'children'> &
  GranularInsetsOptions & {
    ref?: Ref<HostInstance>;
    /**
     * Edges the view may be pushed in from, as in react-native-safe-area-context: a list of edges, or an object with
     * `'additive'` (add the inset to the view's own padding or margin), `'maximum'` (use whichever is larger) or
     * `'off'` per edge. Defaults to all four, additive.
     */
    edges?: Edges;
    /** How the insets are applied: `padding` (default), `margin`, `offset` or `none`. */
    mode?: SafeAreaMode;
    /**
     * What the view avoids:
     *
     * - `false` (default): the whole inset band on each edge it overlaps, like a regular safe area. A band runs the
     *   full length of its edge, so the view stays clear of the OS UI wherever it moves along it.
     * - `true`: only the regions it overlaps where it's laid out: a header next to the iPhone Duo's status cluster
     *   moves in, a button in the free stretch of the column stays at the edge. In a scroll view, where its position
     *   along the scroll axis isn't fixed, it avoids whole bands anyway.
     * - `'dynamic'`: follows the view as it moves and avoids only the regions it overlaps right now: a badge on a
     *   scrolling card moves in while it passes the OS UI. On iOS and Android the view follows itself natively, in the
     *   same frame as whatever moved it (scrolling, layout, gestures, transitions, Reanimated, Animated). `offset` is
     *   applied natively too; `padding` and `margin` change layout, so they follow a frame or two later.
     */
    granular?: SafeAreaGranularMode;
    /**
     * Keep the content at least this far from what it avoids, wherever the padding lives. On each edge the view gets
     * the larger of its own padding (or margin) and the overlap plus `spacing`, so the content ends up `spacing` from
     * the OS UI whether the view or its parent owns the padding, and a view clear of everything keeps its own padding.
     *
     * With `edges` as a list (or left out), every edge becomes `'maximum'`; edge modes given as an object
     * (`{ right: 'additive' }`) are kept, so an additive edge gets its own padding plus the overlap plus `spacing`.
     * Defaults to 0.
     */
    spacing?: number;
    /**
     * Also avoid app UI drawn beneath the view: bars and accessories of the screen under a sheet or overlay. By default
     * a view only avoids what's drawn on top of it, so a sheet's content ignores the tab bar it covers. Set this for a
     * transparent overlay that should keep clear of it anyway, such as a toast that sits above the tab bar.
     */
    avoidUnderlying?: boolean;
    /**
     * Makes the view app UI floating over the content that other views avoid where it's drawn on top of them: a
     * boarding pass button, a mini player, a tab bar you draw yourself. Content in the same screen moves clear of it,
     * while a sheet or modal on top of it ignores it. `true` belongs it to the screen edge it's closest to; pass an
     * edge to say which one content beneath it moves away from.
     */
    accessory?: boolean | Edge;
    /** Called with the view's insets, once measured and whenever they change. */
    onInsetsChange?: (insets: EdgeInsets) => void;
    /**
     * The view's content. A function gets the view's insets and a `style` helper, for content that applies them
     * itself, such as a list's `contentContainerStyle`.
     */
    children?: ReactNode | ((context: SafeAreaRenderContext) => ReactNode);
  };

/**
 * A drop-in for react-native-safe-area-context's `SafeAreaView` that measures where it is and insets itself only as
 * much as it needs there, from what can actually cover it: system UI (the status bar, cameras, the home indicator),
 * and app UI drawn on top of it (bars, accessories). A sheet or modal is drawn on top of the screen beneath it, so its
 * content ignores that screen's tab bar.
 *
 * - By default it avoids the whole inset band on each edge it overlaps, like a regular safe area.
 * - `granular` avoids only the regions it overlaps where it's laid out.
 * - `granular="dynamic"` follows the view as it moves and avoids only what it overlaps right now.
 * - `accessory` makes it app UI that other views avoid.
 *
 * ```tsx
 * <SafeAreaView accessory granular mode="offset" style={styles.boardingPass}>
 *   <BoardingPassButton />
 * </SafeAreaView>
 * ```
 *
 * It measures when it mounts, when its layout changes and when the OS UI changes. In a scroll view, the edges it
 * scrolls towards are left to the scroll view's content inset. Its children can read its insets with
 * `useParentSafeArea`, or take them as a function child.
 */
export function SafeAreaView(props: SafeAreaViewProps) {
  const { accessory, ...rest } = useResolvedProps(props);
  return (
    <SafeAreaViewImpl {...rest} accessory={useAccessoryOption(accessory)} />
  );
}

/**
 * The accessory options for an `accessory` prop: an owner id made once for the component, and the edge. `undefined`
 * when it isn't an accessory, so turning it off takes its region out of the store.
 */
export function useAccessoryOption(
  accessory: boolean | Edge | undefined
): AccessoryOptions | undefined {
  const [owner] = useState(createOwnerId);
  const enabled = accessory !== undefined && accessory !== false;
  const edge = typeof accessory === 'string' ? accessory : undefined;
  return useMemo(
    () => (enabled ? { owner, edge } : undefined),
    [enabled, owner, edge]
  );
}

/** `granular` as the native view and the measurements take it. */
export function granularFlags(granular: SafeAreaGranularMode | undefined) {
  const dynamic = granular === 'dynamic';
  return { granular: granular === true || dynamic, dynamic };
}

const SafeAreaDefaultsContext = createContext<SafeAreaDefaultsOptions>({});
SafeAreaDefaultsContext.displayName = 'SafeAreaDefaultsContext';

/**
 * Defaults for every `SafeAreaView`, `AnimatedSafeAreaView` and `useSafeAreaStyle` inside it. A
 * view's own props win; nested defaults add to the ones around them. It only sets props: it measures nothing and isn't
 * a provider.
 *
 * ```tsx
 * // Adopting in an app that already handles the top and bottom with useSafeAreaInsets(): only the side columns.
 * <SafeAreaDefaults edges={['left', 'right']} granular>
 *   <App />
 * </SafeAreaDefaults>
 * ```
 */
export function SafeAreaDefaults({
  children,
  ...defaults
}: SafeAreaDefaultsOptions & { children?: ReactNode }) {
  const parent = useContext(SafeAreaDefaultsContext);
  const key = JSON.stringify(defaults);
  const value = useMemo(
    () => mergeDefaults(parent, defaults),
    // `key` stands for `defaults`, which is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parent, key]
  );
  return (
    <SafeAreaDefaultsContext.Provider value={value}>
      {children}
    </SafeAreaDefaultsContext.Provider>
  );
}

/**
 * The props a view goes by: its own, then the nearest `SafeAreaDefaults`, with `spacing` making listed edges
 * `'maximum'`.
 */
export function useResolvedProps<P extends SafeAreaDefaultsOptions>(
  props: P
): P {
  return resolveSafeAreaProps(props, useContext(SafeAreaDefaultsContext));
}

type SafeAreaViewInsetsContextValue = {
  insets: EdgeInsets;
  modes: Readonly<Record<Edge, EdgeMode>>;
  /** Whether the view applied the insets itself, as padding or margin: then its content has nothing left to apply. */
  applied: boolean;
};

const DEFAULT_INSETS_CONTEXT: SafeAreaViewInsetsContextValue = Object.freeze({
  insets: ZERO_INSETS,
  modes: edgeModes(undefined),
  applied: false,
});

const SafeAreaViewInsetsContext = createContext<SafeAreaViewInsetsContextValue>(
  DEFAULT_INSETS_CONTEXT
);
SafeAreaViewInsetsContext.displayName = 'SafeAreaViewInsetsContext';

/**
 * A new object whenever a view around the component changes the padding or margin it applies its insets with, which
 * moves everything inside it. A view that measured itself from JS before that happened measures again.
 */
const EnclosingLayoutContext = createContext<object>(Object.freeze({}));
EnclosingLayoutContext.displayName = 'EnclosingLayoutContext';

export type ParentSafeAreaStyleOptions = {
  /**
   * Edges to apply from the enclosing `SafeAreaView`. Defaults to the enclosing view's own edge modes (including
   * `'maximum'` from its `spacing`). Pass `edges` to pick a subset or override `'additive'` / `'maximum'`.
   */
  edges?: Edges;
  /** Whether to apply the insets as `'padding'` (default) or `'margin'`. */
  mode?: 'padding' | 'margin';
};

export type ParentSafeArea = {
  /**
   * The enclosing `SafeAreaView`'s insets. Zero outside one, and for one in `offset` mode, which moves as a whole. One
   * in `padding` or `margin` mode has already applied them: they're here to read, not to apply again.
   */
  insets: EdgeInsets;
  /**
   * The padding (or margin) that applies them on top of `style`. Put it after `style`. `null` when nothing changes,
   * which includes inside a `SafeAreaView` in `padding` or `margin` mode, since it applied them itself.
   */
  style: ViewStyle | null;
};

/**
 * The insets of the nearest `SafeAreaView` around the component, and a style that applies them on top of the
 * component's own, for content that applies them itself — such as a `ScrollView` or `FlatList`'s
 * `contentContainerStyle`:
 *
 * ```tsx
 * <SafeAreaView mode="none" edges={['right', 'bottom']} spacing={16} style={{ flex: 1 }}>
 *   <TripList />
 * </SafeAreaView>
 *
 * function TripList() {
 *   const safeArea = useParentSafeArea(styles.content);
 *   return <FlatList contentContainerStyle={[styles.content, safeArea.style]} ... />;
 * }
 * ```
 *
 * The view measures its own box, so its insets fit what's around the list: in a sheet only the home indicator, in a
 * tab screen the tab bar and any accessories too. The style respects the enclosing view's `spacing`, `'maximum'` /
 * `'additive'` edge modes, shorthands (`paddingHorizontal`, `paddingStart`, `paddingEnd`) and right-to-left layouts.
 *
 * Only a view that leaves the insets to its content (`mode="none"`) gives a style. One in `padding` or `margin` mode
 * already applied them, so a component that pads itself with `useParentSafeArea` can sit in either without padding
 * twice: there `style` is `null`, and `insets` says what the view applied.
 */
export function useParentSafeArea(
  style?: StyleProp<ViewStyle>,
  options?: ParentSafeAreaStyleOptions
): ParentSafeArea {
  const { insets, modes, applied } = useContext(SafeAreaViewInsetsContext);
  const nextStyle = applied ? null : parentStyle(insets, modes, style, options);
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

export type { SafeAreaDefaultsOptions };

export type ImplProps = Omit<SafeAreaViewProps, 'accessory'> & {
  accessory?: AccessoryOptions;
  /**
   * `useSafeAreaStyle`'s probe: what to take out of its measurement, as margins, because the insets moved the view it
   * fills (`margin`, or `offset` where it's measured as drawn).
   */
  correction?: EdgeInsets;
  /**
   * `useSafeAreaStyle`'s probe (and `MeasuredAnimatedSafeAreaView`): the host view's own padding (`mode="padding"`),
   * so corner regions skip the sideways exit when the view's padding already clears them.
   */
  padding?: EdgeInsets;
  /**
   * `useSafeAreaStyle`'s probe in `mode="padding"`: the root it fills is padded with its insets, so it grows with them
   * when it's sized by its content, as a `SafeAreaView` in `mode="padding"` does.
   */
  holdContentSize?: boolean;
};

export function SafeAreaViewImpl(props: ImplProps) {
  return NativeSafeAreaView ? (
    <NativeBackedSafeAreaView {...props} />
  ) : (
    <MeasuredSafeAreaView {...props} />
  );
}

/** The edge modes for `edges`, the same object for as long as they don't change. */
export function useEdgeModes(edges: Edges | undefined) {
  const modes = edgeModes(edges);
  const key = EDGES.map((edge) => modes[edge]).join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => modes, [key]);
}

/** `value`, the same object for as long as its four edges don't change, so it can go in a memo or a prop as it is. */
export function useStableInsets(value: EdgeInsets): EdgeInsets {
  const { top, right, bottom, left } = value;
  return useMemo(
    () =>
      top === 0 && right === 0 && bottom === 0 && left === 0
        ? ZERO_INSETS
        : { top, right, bottom, left },
    [top, right, bottom, left]
  );
}

/** The view's own numeric padding from `style` (when `enabled`), stable while its four edge values don't change. */
export function useOwnPadding(
  style: StyleProp<ViewStyle> | undefined,
  enabled: boolean,
  override?: EdgeInsets
): EdgeInsets {
  return useStableInsets(
    override ?? (enabled ? ownEdgeNumbers(style, 'padding') : ZERO_INSETS)
  );
}

/**
 * How far translating a view by `insets` (`mode="offset"`) moved its edges, as margins: what a view filling it takes
 * out of what it measures, so the offset doesn't feed back into the insets.
 */
export function offsetCorrection(insets: EdgeInsets): EdgeInsets {
  const dx = insets.left - insets.right;
  const dy = insets.top - insets.bottom;
  return { top: dy, right: -dx, bottom: -dy, left: dx };
}

/** Takes an accessory's region out of the store when it unmounts. */
function useAccessoryCleanup(
  store: GranularSafeAreaStore,
  accessory: AccessoryOptions | undefined
) {
  const owner = accessory?.owner;
  useEffect(() => {
    if (owner === undefined) return undefined;
    return () => {
      store.setAccessory(owner, null);
      store.setAccessoryNode(owner, null);
    };
  }, [store, owner]);
}

/** What `useNativeSafeArea` needs: everything about a view except how it applies its insets. */
export type NativeSafeAreaOptions = Pick<
  ImplProps,
  | 'edges'
  | 'avoid'
  | 'spacing'
  | 'granular'
  | 'avoidScrollingEdges'
  | 'avoidUnderlying'
  | 'onInsetsChange'
  | 'accessory'
  | 'padding'
  | 'ref'
> & {
  /**
   * Whether the view reads `insets` (applies them, or hands them to its children). One that doesn't, such as one the
   * native side translates in `offset` mode, only passes them on to `onInsetsChange`, so the native side's reports
   * don't re-render it. Defaults to `true`.
   */
  keepInsets?: boolean;
  /**
   * Whether the view applies the insets as its own padding, which grows a view sized by its content: such a view is
   * kept from chasing its own padding (see `useContentSizeGuard`). Defaults to `false`.
   */
  holdContentSize?: boolean;
};

export type NativeSafeArea = {
  /** Props for the native view, except how it applies the insets (`applyOffset`, `reportInsets`, `margins`). */
  props: {
    ref: (node: HostInstance | null) => void;
    regions: TrackedRegion[];
    bands: TrackedRegion[];
    edges: number;
    granular: boolean;
    dynamic: boolean;
    underlying: boolean;
    paddings: EdgeInsets;
    spacing: number;
    initialInsets: EdgeInsets;
    ownerId: number;
    scopeId: number;
    onAccessoryChange?: (
      event: NativeSyntheticEvent<AccessoryChangeEvent>
    ) => void;
  };
  /** The edge modes `edges` asks for. */
  modes: Readonly<Record<Edge, EdgeMode>>;
  /**
   * The insets: the first measurement from JS, then what the native side reports. Zero while `keepInsets` is off: see
   * `latest`.
   */
  insets: EdgeInsets;
  /** The latest insets, whether or not they're kept in `insets`. Read it outside of rendering. */
  latest: { readonly current: EdgeInsets };
  /** Takes the insets the native side reported. */
  report: (insets: EdgeInsets) => void;
};

/**
 * Everything a native-backed view needs from JS: the regions it avoids, its first measurement from React Native's
 * layout (so the first frame is right before the native side can measure), and its accessory region. `SafeAreaView`
 * and `AnimatedSafeAreaView` differ only in how they apply the insets.
 */
export function useNativeSafeArea({
  edges,
  avoid,
  spacing = 0,
  granular: granularMode,
  avoidScrollingEdges = false,
  avoidUnderlying: underlying = false,
  onInsetsChange,
  accessory,
  padding = ZERO_INSETS,
  ref: forwardedRef,
  keepInsets = true,
  holdContentSize = false,
}: NativeSafeAreaOptions): NativeSafeArea {
  const { granular, dynamic } = granularFlags(granularMode);
  const store = useGranularSafeAreaStore();
  const modes = useEdgeModes(edges);
  const avoidKey = (avoid ?? DEFAULT_AVOID).join(',');

  // The regions tell even a view that avoids whole bands which bands have something in them that covers it. Only
  // what the view avoids is handed over, and it re-renders only when that changes: an accessory moving doesn't
  // re-render the views that don't avoid accessories.
  const selectTracked = useCallback(
    (regions: readonly SafeAreaRegion[]) =>
      trackedRegions(regions, {
        avoid: avoidKey.split(',') as SafeAreaRegionKind[],
        spacing,
      }),
    [avoidKey, spacing]
  );
  const nativeRegions = useStoreSelector(
    store,
    pickRegions,
    selectTracked,
    trackedRegionsEqual
  );
  const nativeBands = useStoreSelector(
    store,
    dynamic ? pickNoRegions : pickBands,
    selectTracked,
    trackedRegionsEqual
  );

  const [insets, setInsets] = useState<EdgeInsets>(ZERO_INSETS);
  const latest = useRef<EdgeInsets>(ZERO_INSETS);
  const notify = useInsetsCallback(onInsetsChange);
  const apply = useCallback(
    (next: EdgeInsets) => {
      latest.current = next;
      if (keepInsets) {
        setInsets((previous) =>
          insetsEqual(previous, next) ? previous : next
        );
      }
      notify(next);
    },
    [keepInsets, notify]
  );
  const ref = useRef<HostInstance | null>(null);
  const guardContentSize = useContentSizeGuard();
  /** Where the view is in the provider, for the content-size guard. */
  const locate = useCallback((): Rect | null => {
    const element = measureRect(ref.current);
    const provider = store.getProviderRect();
    if (!element || !provider) return null;
    return { ...element, x: element.x - provider.x, y: element.y - provider.y };
  }, [store]);

  // Once the native side has reported, it's the one source of truth.
  const nativeReported = useRef(false);
  const report = useCallback(
    (next: EdgeInsets) => {
      nativeReported.current = true;
      // The native side measures the view as laid out with the padding it has: a view sized by its content has grown.
      const rect = holdContentSize ? locate() : null;
      apply(
        rect
          ? guardContentSize(
              rect,
              store.getSnapshot().version,
              latest.current,
              next,
              true
            )
          : next
      );
    },
    [apply, holdContentSize, locate, guardContentSize, store]
  );
  // A view that starts reading its insets (out of `offset` mode) catches up with the latest.
  useLayoutEffect(() => {
    if (!keepInsets) return;
    const next = latest.current;
    setInsets((previous) => (insetsEqual(previous, next) ? previous : next));
  }, [keepInsets]);

  // An accessory tells the store where it's drawn, for the region it takes.
  useAccessoryCleanup(store, accessory);
  const handleAccessoryChange = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<AccessoryChangeEvent>) => {
      if (!accessory) return;
      const { visible, x, y, width, height } = nativeEvent;
      store.setAccessory(
        accessory.owner,
        visible
          ? accessoryRegion(store, accessory, { x, y, width, height })
          : null
      );
    },
    [store, accessory]
  );

  const setRef = useMergedRef(ref, forwardedRef);
  const scroll = useScrollViewAxes();
  const [initialInsets, setInitialInsets] = useState<EdgeInsets>(ZERO_INSETS);
  const enclosingLayout = useContext(EnclosingLayoutContext);

  // Register the accessory host node whenever the view becomes an accessory (including after mount), and re-tag an
  // already-reported region immediately if `accessory`'s edge changes without the native view moving.
  const accessoryOwner = accessory?.owner;
  useLayoutEffect(() => {
    if (accessoryOwner !== undefined) {
      store.setAccessoryNode(accessoryOwner, ref.current);
    }
  }, [store, accessoryOwner]);
  useLayoutEffect(() => {
    if (!accessory) return;
    const existing = store.getAccessory(accessory.owner);
    if (existing) {
      store.setAccessory(
        accessory.owner,
        accessoryRegion(store, accessory, existing.frame)
      );
    }
  }, [store, accessory]);

  // Measures from JS, from React Native's layout, so the first frame is already right. The native side starts from
  // this, and takes over as soon as it can measure itself: in a screen that's still transitioning in, that's once the
  // transition is done.
  const measure = useCallback(() => {
    const snapshot = store.getSnapshot();
    const node = ref.current;
    const element = measureRect(node);
    const provider = store.getProviderRect();
    if (!snapshot.metrics || !node || !element || !provider) return;
    // Accessories cover the view only when they're drawn on top of it, which the order of the tree tells. UIKit bars
    // are assumed to; the native side knows for sure.
    const covers = (owner: number) => {
      const other = store.getAccessoryNode(owner);
      if (!other) return true;
      return underlying ? !areRelated(other, node) : isDrawnAbove(other, node);
    };
    const rect = {
      ...element,
      x: element.x - provider.x,
      y: element.y - provider.y,
    };
    const computed = safeAreaViewInsets(rect, {
      regions: snapshot.regions,
      bands: snapshot.bands,
      granular,
      dynamic,
      avoidScrollingEdges,
      covers,
      scroll: scroll ?? NO_SCROLL,
      edges: activeEdges(modes),
      avoid: avoidKey.split(',') as SafeAreaRegionKind[],
      spacing,
      padding,
      bounds: snapshot.metrics,
    });
    const initial = guardContentSize(
      rect,
      snapshot.version,
      latest.current,
      computed,
      holdContentSize
    );
    setInitialInsets((previous) =>
      insetsEqual(previous, initial) ? previous : initial
    );
    apply(initial);
  }, [
    store,
    underlying,
    granular,
    dynamic,
    avoidScrollingEdges,
    scroll,
    modes,
    avoidKey,
    spacing,
    padding,
    apply,
    guardContentSize,
    holdContentSize,
  ]);
  const measureRef = useRef(measure);
  useLayoutEffect(() => {
    measureRef.current = measure;
  });

  // What the view measured on mount can still change before the first frame is painted: inside a `SafeAreaScope`
  // that mounted with it, the scope only publishes its regions after the views inside have mounted, and a view around
  // this one applies its padding only once it has measured too. Both happen in layout effects, so React Native lays
  // them out before painting, and measuring again then is still in time. Afterwards (from the next turn of the event
  // loop, or once the native side has reported) only the native side measures: JS could only fight it.
  const settling = useRef(true);
  useLayoutEffect(() => {
    settling.current = true;
    if (!nativeReported.current) measureRef.current();
    const unsubscribe = store.subscribe(() => {
      if (settling.current && !nativeReported.current) measureRef.current();
    });
    const timer = setTimeout(() => {
      settling.current = false;
      unsubscribe();
    }, 0);
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [store]);
  const enclosingLayoutRef = useRef(enclosingLayout);
  useLayoutEffect(() => {
    if (enclosingLayoutRef.current === enclosingLayout) return;
    enclosingLayoutRef.current = enclosingLayout;
    if (settling.current && !nativeReported.current) measureRef.current();
  }, [enclosingLayout]);

  // New elements usually mean navigation, which can change the system bars. Not in a scroll view, though: there
  // they're mostly list rows mounting as it scrolls.
  const inScrollView = scroll !== null;
  useEffect(() => {
    if (!inScrollView) store.requestMountRefresh();
  }, [store, inScrollView]);

  return {
    props: {
      ref: setRef,
      regions: nativeRegions,
      bands: nativeBands,
      edges: edgeMask(activeEdges(modes), avoidScrollingEdges),
      granular,
      dynamic,
      underlying,
      paddings: padding,
      spacing,
      initialInsets,
      ownerId: accessory?.owner ?? 0,
      // The regions are in the store's space, so the view measures itself there.
      scopeId: store.scopeId,
      onAccessoryChange: accessory ? handleAccessoryChange : undefined,
    },
    modes,
    insets,
    latest,
    report,
  };
}

/** iOS and Android: measures itself natively. JS hands it the regions, and applies padding and margin when told to. */
function NativeBackedSafeAreaView({
  edges,
  mode = 'padding',
  avoid,
  spacing,
  granular,
  avoidScrollingEdges,
  avoidUnderlying,
  onInsetsChange,
  accessory,
  correction,
  padding,
  holdContentSize = false,
  style,
  children,
  ref,
  ...rest
}: ImplProps) {
  const NativeView = NativeSafeAreaView!;
  const ownPadding = useOwnPadding(style, mode === 'padding', padding);
  const native = useNativeSafeArea({
    edges,
    avoid,
    spacing,
    granular,
    avoidScrollingEdges,
    avoidUnderlying,
    onInsetsChange,
    accessory,
    padding: ownPadding,
    ref,
    // The native side translates the view itself: JS only passes the insets on.
    keepInsets: mode !== 'offset',
    holdContentSize: mode === 'padding' || holdContentSize,
  });
  const { report } = native;
  const handleInsetsChange = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<InsetsChangeEvent>) => {
      const { top, right, bottom, left } = nativeEvent;
      report({ top, right, bottom, left });
    },
    [report]
  );

  // Padding, margin and none: the native side reports the insets, JS applies them or hands them to the children.
  const reported = mode !== 'offset';
  const adjustment =
    mode === 'padding' || mode === 'margin'
      ? layoutAdjustment(style, native.insets, mode, native.modes)
      : null;
  return (
    <NativeView
      {...rest}
      {...native.props}
      applyOffset={mode === 'offset'}
      reportInsets={reported || onInsetsChange !== undefined}
      margins={
        correction ??
        (mode === 'margin' ? adjustment?.added : undefined) ??
        ZERO_INSETS
      }
      onInsetsChange={handleInsetsChange}
      style={adjustment?.style ? [style, adjustment.style] : style}
    >
      <ChildInsets
        insets={reported ? native.insets : ZERO_INSETS}
        modes={native.modes}
        applied={mode === 'padding' || mode === 'margin'}
      >
        {children}
      </ChildInsets>
    </NativeView>
  );
}

/** Web (or fallback when the native view is unavailable): measured from JS. */
function MeasuredSafeAreaView({
  edges,
  mode = 'padding',
  avoid,
  spacing,
  granular: granularMode,
  avoidScrollingEdges = false,
  avoidUnderlying = false,
  onInsetsChange,
  accessory,
  correction,
  padding,
  holdContentSize,
  style,
  onLayout,
  children,
  ref: forwardedRef,
  ...rest
}: ImplProps) {
  const store = useGranularSafeAreaStore();
  const modes = useEdgeModes(edges);
  const scroll = useScrollViewAxes();
  const { granular, dynamic } = granularFlags(granularMode);
  const ownPadding = useOwnPadding(style, mode === 'padding', padding);
  useAccessoryCleanup(store, accessory);
  const measured = useMeasuredSafeArea({
    modes,
    mode,
    avoid,
    spacing,
    granular,
    dynamic,
    avoidScrollingEdges,
    avoidUnderlying,
    scroll,
    style,
    onLayout,
    onInsetsChange,
    accessory,
    correction,
    padding: ownPadding,
    holdContentSize,
  });
  const setRef = useMergedRef(measured.ref, forwardedRef);
  return (
    <View
      {...rest}
      ref={setRef}
      onLayout={measured.onLayout}
      style={measured.style}
    >
      <ChildInsets
        insets={mode === 'offset' ? ZERO_INSETS : measured.insets}
        modes={modes}
        applied={mode === 'padding' || mode === 'margin'}
      >
        {children}
      </ChildInsets>
    </View>
  );
}

/** Hands a view's insets to its children: through `useParentSafeArea`, and to a function child. */
export function ChildInsets({
  insets,
  modes = DEFAULT_INSETS_CONTEXT.modes,
  applied = false,
  children,
}: {
  insets: EdgeInsets;
  modes?: Readonly<Record<Edge, EdgeMode>>;
  /** Whether the view applies `insets` to its own layout, as padding or margin, which moves what's inside it. */
  applied?: boolean;
  children?: SafeAreaViewProps['children'];
}) {
  const value = useMemo(
    () => ({ insets, modes, applied }),
    [insets, modes, applied]
  );
  const render = useMemo(
    (): SafeAreaRenderContext => ({
      insets,
      style: (baseStyle, options) =>
        applied ? null : parentStyle(insets, modes, baseStyle, options),
    }),
    [insets, modes, applied]
  );
  const enclosing = useContext(EnclosingLayoutContext);
  const layoutInsets = applied ? insets : ZERO_INSETS;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => ({}), [enclosing, layoutInsets]);
  return (
    <EnclosingLayoutContext.Provider value={layout}>
      <SafeAreaViewInsetsContext.Provider value={value}>
        {typeof children === 'function' ? children(render) : children}
      </SafeAreaViewInsetsContext.Provider>
    </EnclosingLayoutContext.Provider>
  );
}

const NO_REGIONS: readonly SafeAreaRegion[] = [];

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
    a.length === b.length &&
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
    })
  );
}

/**
 * One ref callback that fills the library's ref and the caller's. It returns a cleanup, so React calls that instead of
 * calling it with `null`, and a callback ref of the caller's that returns a cleanup of its own (React 19) gets that
 * cleanup called, not itself with `null`.
 */
function useMergedRef(
  own: { current: HostInstance | null },
  forwarded: Ref<HostInstance> | undefined
) {
  return useCallback(
    (node: HostInstance | null) => {
      own.current = node;
      let cleanup: (() => void) | undefined;
      if (typeof forwarded === 'function') {
        const result = forwarded(node);
        if (typeof result === 'function') cleanup = result;
      } else if (forwarded) {
        forwarded.current = node;
      }
      return () => {
        own.current = null;
        if (cleanup) cleanup();
        else if (typeof forwarded === 'function') forwarded(null);
        else if (forwarded) forwarded.current = null;
      };
    },
    [own, forwarded]
  );
}

export type UseSafeAreaStyleOptions = Pick<
  SafeAreaViewProps,
  | 'edges'
  | 'mode'
  | 'granular'
  | 'avoidScrollingEdges'
  | 'avoid'
  | 'spacing'
  | 'avoidUnderlying'
  | 'onInsetsChange'
> & {
  /**
   * The component's own style, so `additive` and `maximum` edges can build on its padding or margin, and `offset` on
   * its transform. Leave out what changes with state (`pressed`) unless it changes those.
   */
  style?: StyleProp<ViewStyle>;
};

export type SafeAreaStyle = {
  /** Put this after the component's own style: the padding, margin or transform that applies the insets. */
  style: ViewStyle | null;
  /** The insets, once measured. Zero until then, and wherever nothing needs avoiding. */
  insets: EdgeInsets;
  /**
   * Render this as a child of the component's root. It's an invisible view that fills the root (absolutely
   * positioned, so it takes no part in layout) and measures it, the way a `SafeAreaView` measures itself.
   */
  probe: ReactElement;
};

/**
 * `SafeAreaView` for a component whose root you don't control, such as a `Pressable`, where a wrapper view would break
 * the layout (`flex: 1`, stretching, alignment). Render `probe` inside the root and add `style` to it:
 *
 * ```tsx
 * function Button({ style, children, ...props }: ButtonProps) {
 *   const safeArea = useSafeAreaStyle({ edges: ['left', 'right'], granular: true, style: styles.button });
 *   return (
 *     <Pressable {...props} style={(state) => [styles.button, resolve(style, state), safeArea.style]}>
 *       {safeArea.probe}
 *       {children}
 *     </Pressable>
 *   );
 * }
 * ```
 *
 * It takes `SafeAreaView`'s options and measures natively the same way: scroll views, clipping, what's drawn on top,
 * transitions. The root's border isn't part of what's measured.
 */
export function useSafeAreaStyle(
  options: UseSafeAreaStyleOptions = {}
): SafeAreaStyle {
  const {
    mode = 'padding',
    style,
    onInsetsChange,
    ...measure
  } = useResolvedProps(options);
  const modes = useEdgeModes(measure.edges);
  const [insets, setInsets] = useState<EdgeInsets>(ZERO_INSETS);
  const notify = useInsetsCallback(onInsetsChange);
  const handleInsets = useCallback(
    (next: EdgeInsets) => {
      setInsets((previous) => (insetsEqual(previous, next) ? previous : next));
      notify(next);
    },
    [notify]
  );

  const adjustment =
    mode === 'padding' || mode === 'margin'
      ? layoutAdjustment(style, insets, mode, modes)
      : null;
  const offset = mode === 'offset' ? offsetStyle(style, insets) : null;
  // The probe sits in the root, so whatever moves the root moves it. Margin always does; offset only where the probe
  // is measured as drawn (a dynamic view, or measured from JS), since a static native view leaves transforms out.
  const correction = useStableInsets(
    mode === 'margin'
      ? adjustment!.added
      : mode === 'offset' &&
          (measure.granular === 'dynamic' || !NativeSafeAreaView)
        ? offsetCorrection(insets)
        : ZERO_INSETS
  );

  const probePadding = useOwnPadding(style, mode === 'padding');

  const probe = (
    <SafeAreaViewImpl
      {...measure}
      edges={modes}
      mode="none"
      correction={correction}
      padding={probePadding}
      holdContentSize={mode === 'padding'}
      onInsetsChange={handleInsets}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={styles.probe}
    />
  );
  return {
    style: adjustment?.style ?? offset ?? null,
    insets,
    probe,
  };
}

const styles = StyleSheet.create({
  probe: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
});
