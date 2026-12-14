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
  insetsEqual,
  NO_SCROLL,
  removeOffset,
  safeAreaViewInsets,
  safeAreaViewOffset,
  withoutMargins,
  ZERO_INSETS,
} from './geometry';
import { measureRect, renderedPadding } from './measure';

import { useContentSizeGuard } from './contentSize';
import { useInsetsCallback } from './insetsCallback';
import { accessoryRegion, type AccessoryOptions } from './accessory';
import { accessoryCovers } from './drawOrder';
import {
  canTrackScrollFromJS,
  scrollAxesOf,
  subscribeToScroll,
} from './nativeBridge';
import type { trackingPolicy } from './resolveProps';
import { useLayoutStyle } from './direction';
import { useAvoidList } from './nativeRegions';
import { measureProviderNow, type GranularSafeAreaStore } from './store';
import { observeAccessory, visibleAccessory } from './webAccessory';
import { translate } from './rect';
import { marginCorrection, layoutAdjustment, offsetStyle } from './style';
import type {
  Edge,
  EdgeInsets,
  EdgeMode,
  GranularInsetsOptions,
  Rect,
  SafeAreaMode,
  ScrollAxes,
} from './types';

export type MeasuredSafeAreaOptions = GranularInsetsOptions & {
  store: GranularSafeAreaStore;
  policy: ReturnType<typeof trackingPolicy>;
  /** Also avoid app UI drawn beneath the element. */
  avoidUnderlying?: boolean;
  /** An accessory (`<SafeAreaView accessory>`): it reports where it's drawn, for the region it takes. */
  accessory?: AccessoryOptions;
  /** Memoized: a new object measures again. */
  modes: Readonly<Record<Edge, EdgeMode>>;
  mode: SafeAreaMode;
  offsetMode?: boolean;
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
  holdContentSize?: boolean | 'animated';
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
  store,
  modes,
  mode,
  offsetMode = mode === 'offset',
  avoid,
  spacing = 0,
  policy,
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
  const ref = useRef<HostInstance | null>(null);
  const [insets, setInsets] = useState<EdgeInsets>(ZERO_INSETS);
  const tracking = policy === 'dynamic' && canTrackScrollFromJS;

  const layoutStyle = useLayoutStyle(style);
  const margins =
    mode === 'margin'
      ? marginCorrection(
          layoutStyle,
          layoutAdjustment(layoutStyle, insets, 'margin', modes).added,
          modes
        )
      : ZERO_INSETS;
  // What the element shows right now, so its own adjustment can be taken out before measuring.
  const applied = useRef({ insets, margins, correction });
  useLayoutEffect(() => {
    applied.current = { insets, margins, correction };
  });
  const notify = useInsetsCallback(onInsetsChange);
  const guardContentSize = useContentSizeGuard();

  const kinds = useAvoidList(avoid);
  // Which way the elements around it scroll, read from the DOM on the web (a computed style per ancestor). Scrolling
  // doesn't change that, so measuring on a scroll frame reuses what the last measurement read.
  const scrollAxes = useRef<{ axes: ScrollAxes | null } | null>(null);
  const scrolling = useRef(false);

  // Measures the element. Reads which way the elements around it scroll unless measuring for a scroll frame.
  const measure = useCallback(() => {
    const { metrics, regions, bands, version } = store.getSnapshot();
    if (!metrics) return;
    const element = measureRect(ref.current);
    const provider = measureProviderNow(store);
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
    const covers = (owner: number) =>
      !node ||
      accessoryCovers(
        store.getAccessoryNode(owner),
        node,
        owner,
        accessory?.owner,
        avoidUnderlying
      );
    const compute = offsetMode ? safeAreaViewOffset : safeAreaViewInsets;
    const computed = compute(rect, {
      regions,
      bands,
      granular: policy !== 'bands',
      dynamic: tracking,
      avoidScrollingEdges,
      scroll: axes,
      covers,
      edges: activeEdges(modes),
      avoid: kinds,
      spacing,
      padding,
      bounds: metrics,
    });

    const next = guardContentSize(
      measured,
      version,
      current.insets,
      computed,
      mode === 'padding' || !!holdContentSize,
      // During a spring, a content-sized host grows by the padding actually drawn this frame.
      holdContentSize === 'animated' && node ? renderedPadding(node) : undefined
    );

    notify(next);
    setInsets((prev) => (insetsEqual(prev, next) ? prev : next));

    if (accessory) {
      // Where it's drawn, with its own offset: that's what covers the content beneath it.
      store.setAccessoryNode(accessory.owner, node);
      const frame = offsetMode
        ? translate(rect, next.left - next.right, next.top - next.bottom)
        : measured;
      const visible = visibleAccessory(node, frame, provider);
      store.setAccessory(
        accessory.owner,
        visible ? accessoryRegion(store, accessory, visible) : null
      );
    }
  }, [
    store,
    modes,
    kinds,
    offsetMode,
    spacing,
    policy,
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

  // Clipping and visibility can change without a layout event, even for static accessories.
  useEffect(
    () => (accessory ? observeAccessory(ref.current, measure) : undefined),
    [accessory, measure]
  );
  useEffect(() => {
    if (!tracking && !(accessory && canTrackScrollFromJS)) return undefined;
    return subscribeToScroll(() => {
      scrolling.current = true;
      try {
        measure();
      } finally {
        scrolling.current = false;
      }
    });
  }, [tracking, measure, accessory]);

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
        return layoutAdjustment(layoutStyle, insets, mode, modes).style;
      case 'offset':
        return offsetStyle(style, insets);
      case 'none':
        return null;
    }
  }, [style, layoutStyle, insets, mode, modes]);

  return {
    ref,
    onLayout: handleLayout,
    style: adjusted ? [style, adjusted] : style,
    insets,
  };
}
