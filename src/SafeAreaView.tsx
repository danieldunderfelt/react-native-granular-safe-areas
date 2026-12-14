import {
  useCallback,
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
import { insetsEqual, ZERO_INSETS } from './geometry';
import {
  ChildInsets,
  useEdgeModes,
  useStableInsets,
  type SafeAreaRenderContext,
} from './childInsets';
import type { AccessoryOptions } from './accessory';
import { useGranularSafeAreaStore } from './hooks';
import { useInsetsCallback } from './insetsCallback';
import { trackingPolicy } from './resolveProps';
import { useMeasuredSafeArea } from './measured';
import { NativeSafeAreaView } from './nativeBridge';
import { useScrollViewAxes } from './scrollContext';
import { useNativeSafeArea } from './nativeMeasurement';
import {
  useAccessoryCleanup,
  useMergedRef,
  useAccessoryOption,
  useOwnPadding,
  offsetCorrection,
} from './viewHooks';
import type { InsetsChangeEvent } from './specs/GranularSafeAreaViewNativeComponent';
import { useLayoutStyle, useDirection, LayoutDirection } from './direction';
import { useResolvedProps } from './defaults';
export { SafeAreaDefaults, type SafeAreaDefaultsOptions } from './defaults';
import { marginCorrection, layoutAdjustment, offsetStyle } from './style';
import type {
  Edge,
  EdgeInsets,
  Edges,
  GranularInsetsOptions,
  SafeAreaGranularMode,
  SafeAreaMode,
} from './types';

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
    <LayoutDirection.Provider value={useDirection(rest.style)}>
      <SafeAreaViewImpl {...rest} accessory={useAccessoryOption(accessory)} />
    </LayoutDirection.Provider>
  );
}

export {
  useParentSafeArea,
  type ParentSafeArea,
  type ParentSafeAreaStyleOptions,
  type SafeAreaRenderContext,
} from './childInsets';

export type ImplProps = Omit<SafeAreaViewProps, 'accessory'> & {
  accessory?: AccessoryOptions;
  /**
   * `useSafeAreaStyle`'s probe: what to take out of its measurement, as margins, because the insets moved the view it
   * fills (`margin`, or `offset` where it's measured as drawn).
   */
  correction?: EdgeInsets;
  offsetMode?: boolean;
  /**
   * `useSafeAreaStyle`'s probe (and `MeasuredAnimatedSafeAreaView`): the host view's own padding (`mode="padding"`),
   * so corner regions skip the sideways exit when the view's padding already clears them.
   */
  padding?: EdgeInsets;
  /**
   * `useSafeAreaStyle`'s probe in `mode="padding"`: the root it fills is padded with its insets, so it grows with them
   * when it's sized by its content, as a `SafeAreaView` in `mode="padding"` does.
   */
  holdContentSize?: boolean | 'animated';
};

export function SafeAreaViewImpl(props: ImplProps) {
  return NativeSafeAreaView ? (
    <NativeBackedSafeAreaView {...props} />
  ) : (
    <MeasuredSafeAreaView {...props} />
  );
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
  offsetMode = mode === 'offset',
  correction,
  padding,
  holdContentSize = false,
  style,
  children,
  ref,
  ...rest
}: ImplProps) {
  const NativeView = NativeSafeAreaView!;
  const layoutStyle = useLayoutStyle(style);
  const ownPadding = useOwnPadding(layoutStyle, mode === 'padding', padding);

  const native = useNativeSafeArea({
    edges,
    avoid,
    spacing,
    granular,
    avoidScrollingEdges,
    avoidUnderlying,
    onInsetsChange,
    accessory,
    offsetMode,
    correction,
    marginStyle: mode === 'margin' ? (layoutStyle ?? null) : undefined,
    padding: ownPadding,
    ref,
    // The native side translates the view itself: JS only passes the insets on.
    keepInsets: mode !== 'offset',
    holdContentSize: mode === 'padding' || !!holdContentSize,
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
      ? layoutAdjustment(layoutStyle, native.insets, mode, native.modes)
      : null;
  return (
    <NativeView
      {...rest}
      {...native.props}
      applyOffset={mode === 'offset'}
      reportInsets={reported || onInsetsChange !== undefined}
      margins={
        correction ??
        (mode === 'margin'
          ? marginCorrection(layoutStyle, adjustment!.added, native.modes)
          : undefined) ??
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
  offsetMode = mode === 'offset',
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

  const ownPadding = useOwnPadding(
    useLayoutStyle(style),
    mode === 'padding',
    padding
  );
  const measured = useMeasuredSafeArea({
    store,
    modes,
    mode,
    avoid,
    spacing,
    policy: trackingPolicy(granularMode),
    avoidScrollingEdges,
    avoidUnderlying,
    scroll,
    style,
    onLayout,
    onInsetsChange,
    accessory,
    offsetMode,
    correction,
    padding: ownPadding,
    holdContentSize,
  });
  // Unsubscribe the measurement before removing its region, or the old listener can put it straight back.
  useAccessoryCleanup(store, accessory);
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
    style: hostStyle,
    onInsetsChange,
    ...measure
  } = useResolvedProps(options);
  const style = useLayoutStyle(hostStyle);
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
      ? marginCorrection(style, adjustment!.added, modes)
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
      offsetMode={mode === 'offset'}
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
