import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type {
  HostInstance,
  LayoutChangeEvent,
  StyleProp,
  ViewStyle,
} from 'react-native';
import {
  activeEdges,
  DEFAULT_AVOID,
  insetsEqual,
  NO_SCROLL,
  removeOffset,
  safeAreaViewInsets,
  withoutMargins,
  ZERO_INSETS,
} from './geometry';
import { measureRect } from './measure';
import { useGranularSafeAreaStore } from './hooks';
import { useContentSizeGuard } from './contentSize';
import { useInsetsCallback } from './insetsCallback';
import { accessoryRegion, type AccessoryOptions } from './accessory';
import { areRelated, isDrawnAbove } from './drawOrder';
import {
  canTrackScrollFromJS,
  scrollAxesOf,
  subscribeToScroll,
} from './nativeBridge';
import { layoutAdjustment, offsetStyle } from './style';
import type {
  Edge,
  EdgeInsets,
  EdgeMode,
  GranularInsetsOptions,
  Rect,
  SafeAreaMode,
  SafeAreaRegionKind,
  ScrollAxes,
} from './types';

export type MeasuredSafeAreaOptions = GranularInsetsOptions & {
  /** Avoid only the regions the element overlaps, instead of whole bands. */
  granular: boolean;
  /** Follow the element as it moves. Implies `granular`. */
  dynamic: boolean;
  /** Also avoid app UI drawn beneath the element. */
  avoidUnderlying?: boolean;
  /** An accessory (`<SafeAreaView accessory>`): it reports where it's drawn, for the region it takes. */
  accessory?: AccessoryOptions;
  /** Memoized: a new object measures again. */
  modes: Readonly<Record<Edge, EdgeMode>>;
  mode: SafeAreaMode;
  /** From `ScrollView.Context`, where the platform has it. */
  scroll: ScrollAxes | null;
  style: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  onInsetsChange?: (insets: EdgeInsets) => void;
  /** `useSafeAreaStyle`'s probe: how far the insets moved the view it fills, taken out of what it measures. */
  correction?: EdgeInsets;
  /** The view's own numeric padding (`mode="padding"`), so corner regions skip sideways exit once cleared. */
  padding?: EdgeInsets;
  /** Whether the insets pad what it measures though it isn't in `mode="padding"` (`useSafeAreaStyle`'s probe). */
  holdContentSize?: boolean;
};

export type MeasuredSafeArea = {
  ref: RefObject<HostInstance | null>;
  onLayout: (event: LayoutChangeEvent) => void;
  style: StyleProp<ViewStyle>;
  insets: EdgeInsets;
};

/**
 * `SafeAreaView` where there's no native view (the web): the element measures itself with
 * `getBoundingClientRect` when it mounts, when its layout changes and when the system UI changes. A dynamic one also
 * measures again on every frame something scrolls, where JS can see that (the web, where it's a plain DOM read).
 * Elsewhere a dynamic element behaves like a granular one.
 */
export function useMeasuredSafeArea({
  modes,
  mode,
  avoid,
  spacing = 0,
  granular,
  dynamic,
  avoidScrollingEdges = false,
  avoidUnderlying = false,
  scroll,
  style,
  onLayout,
  onInsetsChange,
  accessory,
  correction,
  padding = ZERO_INSETS,
  holdContentSize = false,
}: MeasuredSafeAreaOptions): MeasuredSafeArea {
  const store = useGranularSafeAreaStore();
  const ref = useRef<HostInstance | null>(null);
  const [insets, setInsets] = useState<EdgeInsets>(ZERO_INSETS);
  const tracking = dynamic && canTrackScrollFromJS;

  const margins =
    mode === 'margin'
      ? layoutAdjustment(style, insets, 'margin', modes).added
      : ZERO_INSETS;
  // What the element shows right now, so its own adjustment can be taken out before measuring.
  const applied = useRef({ insets, margins, correction });
  useLayoutEffect(() => {
    applied.current = { insets, margins, correction };
  });
  const notify = useInsetsCallback(onInsetsChange);
  const guardContentSize = useContentSizeGuard();

  // A string, so callers can pass an inline list without measuring again on every render.
  const avoidKey = (avoid ?? DEFAULT_AVOID).join(',');
  // Which way the elements around it scroll, read from the DOM on the web (a computed style per ancestor). Scrolling
  // doesn't change that, so measuring on a scroll frame reuses what the last measurement read.
  const scrollAxes = useRef<{ axes: ScrollAxes | null } | null>(null);
  const scrolling = useRef(false);

  // Measures the element. Reads which way the elements around it scroll unless measuring for a scroll frame.
  const measure = useCallback(() => {
    const { metrics, regions, bands, version } = store.getSnapshot();
    if (!metrics) return;
    const element = measureRect(ref.current);
    const provider = store.getProviderRect();
    if (!element || !provider) return;

    const current = applied.current;
    const measured: Rect = {
      x: element.x - provider.x,
      y: element.y - provider.y,
      width: element.width,
      height: element.height,
    };
    let rect = measured;
    if (mode === 'offset') rect = removeOffset(rect, current.insets);
    if (mode === 'margin') rect = withoutMargins(rect, current.margins);
    if (current.correction) rect = withoutMargins(rect, current.correction);

    if (!scrolling.current || !scrollAxes.current) {
      scrollAxes.current = {
        axes: scrollAxesOf(ref.current, store.getProviderNode()),
      };
    }
    const axes = scrollAxes.current.axes ?? scroll ?? NO_SCROLL;
    const node = ref.current;
    // App UI covers the element only when it's drawn on top of it. JS can tell that for accessories, from the order of
    // the tree; anything else is assumed to.
    const covers = (owner: number) => {
      const other = store.getAccessoryNode(owner);
      if (!other || !node) return true;
      return avoidUnderlying
        ? !areRelated(other, node)
        : isDrawnAbove(other, node);
    };
    const computed = safeAreaViewInsets(rect, {
      regions,
      bands,
      granular: granular || dynamic,
      dynamic: tracking,
      avoidScrollingEdges,
      scroll: axes,
      covers,
      edges: activeEdges(modes),
      avoid: avoidKey.split(',') as SafeAreaRegionKind[],
      spacing,
      padding,
      bounds: metrics,
    });

    const next = guardContentSize(
      measured,
      version,
      current.insets,
      computed,
      mode === 'padding' || holdContentSize
    );

    notify(next);
    setInsets((prev) => (insetsEqual(prev, next) ? prev : next));

    if (accessory) {
      // Where it's drawn, with its own offset: that's what covers the content beneath it.
      store.setAccessoryNode(accessory.owner, node);
      store.setAccessory(
        accessory.owner,
        accessoryRegion(store, accessory, measured)
      );
    }
  }, [
    store,
    modes,
    avoidKey,
    spacing,
    granular,
    dynamic,
    avoidScrollingEdges,
    tracking,
    mode,
    scroll,
    avoidUnderlying,
    accessory,
    padding,
    notify,
    guardContentSize,
    holdContentSize,
  ]);

  // Measure before the first paint, then whenever the regions or the provider change: the store's version says so.
  // Anything else in the snapshot (the device, the system bars, a back button) changes nothing here.
  useLayoutEffect(() => {
    measure();
    let version = store.getSnapshot().version;
    return store.subscribe(() => {
      const next = store.getSnapshot().version;
      if (next === version) return;
      version = next;
      measure();
    });
  }, [store, measure]);

  // A dynamic element also measures again as things scroll, where JS can see that.
  useEffect(() => {
    if (!tracking) return undefined;
    return subscribeToScroll(() => {
      scrolling.current = true;
      try {
        measure();
      } finally {
        scrolling.current = false;
      }
    });
  }, [tracking, measure]);

  // New elements usually mean navigation, which can change the system bars. Not in a scroll view, though: there
  // they're mostly list rows mounting as it scrolls.
  const inScrollView = scroll !== null;
  useEffect(() => {
    if (!inScrollView) store.requestMountRefresh();
  }, [store, inScrollView]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      measure();
      onLayout?.(event);
    },
    [measure, onLayout]
  );

  const adjusted = useMemo(() => {
    switch (mode) {
      case 'padding':
      case 'margin':
        return layoutAdjustment(style, insets, mode, modes).style;
      case 'offset':
        return offsetStyle(style, insets);
      case 'none':
        return null;
    }
  }, [style, insets, mode, modes]);

  return {
    ref,
    onLayout: handleLayout,
    style: adjusted ? [style, adjusted] : style,
    insets,
  };
}
