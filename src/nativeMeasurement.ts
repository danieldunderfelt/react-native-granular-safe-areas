import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type {
  HostInstance,
  NativeSyntheticEvent,
  StyleProp,
  ViewStyle,
} from 'react-native';
import {
  activeEdges,
  edgeMask,
  insetsEqual,
  NO_SCROLL,
  normalizeSpacing,
  safeAreaViewInsets,
  safeAreaViewOffset,
  withoutMargins,
  ZERO_INSETS,
  type TrackedRegion,
} from './geometry';
import type { ImplProps } from './SafeAreaView';
import type { Edge, EdgeInsets, EdgeMode, Rect } from './types';
import type { AccessoryChangeEvent } from './specs/GranularSafeAreaViewNativeComponent';
import { measureRect } from './measure';
import { EnclosingLayoutContext, useEdgeModes } from './childInsets';
import { accessoryRegion } from './accessory';
import { accessoryCovers } from './drawOrder';
import { useGranularSafeAreaStore } from './hooks';
import { useContentSizeGuard } from './contentSize';
import { useInsetsCallback } from './insetsCallback';
import { trackingPolicy } from './resolveProps';
import { useScrollViewAxes } from './scrollContext';
import { useNativeRegions } from './nativeRegions';
import { useAvoidList, useAccessoryCleanup, useMergedRef } from './viewHooks';
import { marginCorrection, layoutAdjustment } from './style';

/** What `useNativeSafeArea` needs: everything about a view except how it applies its insets. */
type NativeSafeAreaOptions = Pick<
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
  | 'offsetMode'
  | 'correction'
  | 'ref'
> & {
  /**
   * Whether the view reads `insets` (applies them, or hands them to its children). One that doesn't, such as one the
   * native side translates in `offset` mode, only passes them on to `onInsetsChange`, so the native side's reports
   * don't re-render it. Defaults to `true`.
   */
  keepInsets?: boolean;
  marginStyle?: StyleProp<ViewStyle>;
  /**
   * Whether the view applies the insets as its own padding, which grows a view sized by its content: such a view is
   * kept from chasing its own padding (see `useContentSizeGuard`). Defaults to `false`.
   */
  holdContentSize?: boolean;
};

type NativeSafeArea = {
  /** Props for the native view, except how it applies the insets (`applyOffset`, `reportInsets`, `margins`). */
  props: {
    ref: (node: HostInstance | null) => void;
    regions: TrackedRegion[];
    bands: TrackedRegion[];
    coverage: TrackedRegion[];
    offsetMode: boolean;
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
  /**
   * The latest insets JS has, from its own measurement or `report`, whether or not they're kept in `insets`. Read it
   * outside of rendering.
   */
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
  marginStyle,
  offsetMode = false,
  correction,
  holdContentSize = false,
}: NativeSafeAreaOptions): NativeSafeArea {
  const policy = trackingPolicy(granularMode);
  const dynamic = policy === 'dynamic';
  const granular = policy !== 'bands';
  const store = useGranularSafeAreaStore();
  const modes = useEdgeModes(edges);
  const kinds = useAvoidList(avoid);
  const payload = useNativeRegions(store, kinds, spacing, dynamic);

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
    const covers = (owner: number) =>
      accessoryCovers(
        store.getAccessoryNode(owner),
        node,
        owner,
        accessoryOwner,
        underlying
      );
    const rect = {
      ...element,
      x: element.x - provider.x,
      y: element.y - provider.y,
    };
    const compute = offsetMode ? safeAreaViewOffset : safeAreaViewInsets;
    const margins =
      correction ??
      (marginStyle !== undefined
        ? marginCorrection(
            marginStyle,
            layoutAdjustment(marginStyle, insets, 'margin', modes).added,
            modes
          )
        : undefined);
    const computed = compute(margins ? withoutMargins(rect, margins) : rect, {
      regions: snapshot.regions,
      bands: snapshot.bands,
      granular,
      dynamic,
      avoidScrollingEdges,
      covers,
      scroll: scroll ?? NO_SCROLL,
      edges: activeEdges(modes),
      avoid: kinds,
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
    kinds,
    accessoryOwner,
    offsetMode,
    correction,
    marginStyle,
    insets,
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
    const remeasure = () => {
      if (settling.current && !nativeReported.current) measureRef.current();
    };
    const unsubscribeStore = store.subscribe(remeasure);
    const unsubscribeLayout = enclosingLayout.subscribe(remeasure);
    const stop = () => {
      unsubscribeStore();
      unsubscribeLayout();
    };
    const timer = setTimeout(() => {
      settling.current = false;
      stop();
    }, 0);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [store, enclosingLayout]);

  // New elements usually mean navigation, which can change the system bars. Not in a scroll view, though: there
  // they're mostly list rows mounting as it scrolls.
  const inScrollView = scroll !== null;
  useEffect(() => {
    if (!inScrollView) store.requestMountRefresh();
  }, [store, inScrollView]);

  return {
    props: {
      ref: setRef,
      ...payload,
      offsetMode,
      edges: edgeMask(activeEdges(modes), avoidScrollingEdges),
      granular,
      dynamic,
      underlying,
      paddings: padding,
      // As the geometry takes it: below 0, or not a finite number, it's none.
      spacing: normalizeSpacing(spacing),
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
