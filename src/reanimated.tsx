import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useEvent,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { EDGES, insetsEqual, ZERO_INSETS } from './geometry';
import { useInsetsCallback } from './insetsCallback';
import { NativeSafeAreaView } from './nativeBridge';
import {
  ChildInsets,
  SafeAreaViewImpl,
  useAccessoryOption,
  useEdgeModes,
  useNativeSafeArea,
  useOwnPadding,
  useResolvedProps,
  type SafeAreaViewProps,
} from './SafeAreaView';
import type {
  InsetsChangeEvent,
  NativeProps,
} from './specs/GranularSafeAreaViewNativeComponent';

type NativeInsetsHandler = NonNullable<NativeProps['onInsetsChange']>;
import { layoutAdjustment, ownEdges } from './style';
import type { Edge, EdgeInsets, EdgeMode } from './types';

/**
 * `SafeAreaView`'s props (`granular`, `spacing`, `accessory`, `avoidUnderlying`, function children and all), and how
 * the insets animate.
 */
export type AnimatedSafeAreaViewProps = SafeAreaViewProps & {
  /**
   * Animates every change of the insets with a Reanimated animation. A worklet that takes the value to go to and
   * returns the animation: `(to) => { 'worklet'; return withSpring(to); }`. Applies to `offset` and `padding`; `margin`
   * changes layout around the view, so it changes without animating.
   */
  transition?: (toValue: number) => number;
  /**
   * A shared value the view writes its insets to on the UI thread, for animations of your own. Use it with
   * `mode="none"` to apply them yourself.
   */
  insets?: SharedValue<EdgeInsets>;
};

const AnimatedNativeView = NativeSafeAreaView
  ? Animated.createAnimatedComponent(NativeSafeAreaView)
  : null;
const AnimatedMeasuredView = Animated.createAnimatedComponent(SafeAreaViewImpl);

/**
 * A `SafeAreaView` whose insets Reanimated applies, so they can animate: a badge slides in as it passes the OS UI
 * instead of jumping. Everything else is `SafeAreaView`'s, `granular="dynamic"` and `accessory` included.
 *
 * ```tsx
 * <AnimatedSafeAreaView granular="dynamic" mode="offset" transition={(to) => { 'worklet'; return withSpring(to); }}>
 * ```
 *
 * On iOS and Android, the native view's reports go straight to the UI thread, the way `useAnimatedScrollHandler` gets
 * scroll events, so the animation starts on the next frame without a trip through JavaScript. Elsewhere they come from
 * JS.
 */
export function AnimatedSafeAreaView(props: AnimatedSafeAreaViewProps) {
  const resolved = useResolvedProps(props);
  return AnimatedNativeView ? (
    <NativeAnimatedSafeAreaView {...resolved} />
  ) : (
    <MeasuredAnimatedSafeAreaView {...resolved} />
  );
}

/**
 * What the animated style needs from the view's own style: its padding on each edge and the key that sets it (`start`,
 * `end` and right-to-left included), and its transform.
 */
function useOwnStyle(style: SafeAreaViewProps['style']) {
  return useMemo(() => {
    const flat: ViewStyle = StyleSheet.flatten(style) ?? {};
    const own = ownEdges(flat, 'padding');
    const side = (edge: Edge) => {
      const { value, key } = own[edge];
      return { value: typeof value === 'number' ? value : 0, key };
    };
    return {
      padding: {
        top: side('top'),
        right: side('right'),
        bottom: side('bottom'),
        left: side('left'),
      },
      transform: Array.isArray(flat.transform) ? flat.transform : [],
    };
  }, [style]);
}

/** The style that applies the insets in `insets`, animated with `transition`. */
function useInsetsStyle(
  insets: SharedValue<EdgeInsets>,
  mode: AnimatedSafeAreaViewProps['mode'],
  modes: Readonly<Record<Edge, EdgeMode>>,
  transition: AnimatedSafeAreaViewProps['transition'],
  style: SafeAreaViewProps['style']
) {
  const own = useOwnStyle(style);
  return useAnimatedStyle(() => {
    const current = insets.value;
    const animate = (value: number) => (transition ? transition(value) : value);
    if (mode === 'offset') {
      return {
        transform: [
          { translateX: animate(current.left - current.right) },
          { translateY: animate(current.top - current.bottom) },
          ...own.transform,
        ],
      } as ViewStyle;
    }
    if (mode === 'padding' || mode === undefined) {
      const out: Record<string, number> = {};
      const edges = ['top', 'right', 'bottom', 'left'] as const;
      for (const edge of edges) {
        const edgeMode = modes[edge];
        if (edgeMode === 'off') continue;
        const { value: base, key } = own.padding[edge];
        out[key] = animate(
          edgeMode === 'maximum'
            ? Math.max(base, current[edge])
            : base + current[edge]
        );
      }
      return out;
    }
    return {};
  });
}

/** iOS and Android: the native view reports to the UI thread, where Reanimated applies the insets. */
function NativeAnimatedSafeAreaView({
  edges,
  mode = 'padding',
  avoid,
  spacing,
  granular,
  avoidScrollingEdges,
  avoidUnderlying,
  accessory,
  onInsetsChange,
  transition,
  insets: external,
  style,
  children,
  ref,
  ...rest
}: AnimatedSafeAreaViewProps) {
  const NativeView = AnimatedNativeView!;
  const ownPadding = useOwnPadding(style, mode === 'padding');
  const native = useNativeSafeArea({
    edges,
    avoid,
    spacing,
    granular,
    avoidScrollingEdges,
    avoidUnderlying,
    onInsetsChange,
    accessory: useAccessoryOption(accessory),
    padding: ownPadding,
    ref,
    // Reanimated applies an offset on the UI thread: JS only passes the insets on.
    keepInsets: mode !== 'offset',
  });
  const own = useSharedValue<EdgeInsets>(ZERO_INSETS);
  const insets = external ?? own;

  // Start from what JS measured before the first frame, and keep a newly swapped `insets` shared value up to date
  // without overwriting UI-thread writes on ordinary re-renders.
  const { initialInsets } = native.props;
  const { latest } = native;
  useLayoutEffect(() => {
    insets.value = latest.current;
  }, [insets, initialInsets, latest]);

  const { report } = native;
  const handleInsetsChange = useEvent<InsetsChangeEvent>(
    (event) => {
      'worklet';
      const next = {
        top: event.top,
        right: event.right,
        bottom: event.bottom,
        left: event.left,
      };
      insets.value = next;
      scheduleOnRN(report, next);
    },
    ['onInsetsChange']
  );

  // Margin moves the view's own box, which the native side measures, so it isn't animated: it's applied from JS.
  const animatedMode = mode === 'margin' ? 'none' : mode;
  const animatedStyle = useInsetsStyle(
    insets,
    animatedMode,
    native.modes,
    transition,
    style
  );
  const margin =
    mode === 'margin'
      ? layoutAdjustment(style, native.insets, 'margin', native.modes)
      : null;

  return (
    <NativeView
      {...rest}
      {...native.props}
      applyOffset={false}
      reportInsets
      margins={margin?.added ?? ZERO_INSETS}
      // Reanimated's worklet handler poses as a plain function; it registers it on the UI thread.
      onInsetsChange={handleInsetsChange as unknown as NativeInsetsHandler}
      style={[style, margin?.style, animatedStyle]}
    >
      <ChildInsets
        insets={mode === 'offset' ? ZERO_INSETS : native.insets}
        modes={native.modes}
        applied={mode === 'padding' || mode === 'margin'}
      >
        {children}
      </ChildInsets>
    </NativeView>
  );
}

/** Web (or fallback when the native view is unavailable): measured from JS and handed to Reanimated. */
function MeasuredAnimatedSafeAreaView({
  mode = 'padding',
  transition,
  insets: external,
  onInsetsChange,
  style,
  edges,
  granular,
  accessory,
  children,
  ...rest
}: AnimatedSafeAreaViewProps) {
  const own = useSharedValue<EdgeInsets>(ZERO_INSETS);
  const insets = external ?? own;
  const modes = useEdgeModes(edges);
  const accessoryOption = useAccessoryOption(accessory);
  const [measuredInsets, setMeasuredInsets] = useState<EdgeInsets>(ZERO_INSETS);
  const notify = useInsetsCallback(onInsetsChange);
  const handleInsetsChange = useCallback(
    (next: EdgeInsets) => {
      insets.value = next;
      setMeasuredInsets((prev) => (insetsEqual(prev, next) ? prev : next));
      notify(next);
    },
    [insets, notify]
  );

  // In offset mode, Reanimated applies translateX/Y directly to this view while the inner view runs in `mode="none"`,
  // so pass a correction to cancel the view's own transform out of `getBoundingClientRect()`.
  const dx = measuredInsets.left - measuredInsets.right;
  const dy = measuredInsets.top - measuredInsets.bottom;
  const correction =
    mode === 'offset'
      ? { top: dy, right: -dx, bottom: -dy, left: dx }
      : ZERO_INSETS;
  const correctionKey = EDGES.map((edge) => correction[edge]).join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableCorrection = useMemo(() => correction, [correctionKey]);

  const ownPadding = useOwnPadding(style, mode === 'padding');
  const animatedStyle = useInsetsStyle(
    insets,
    mode === 'margin' ? 'none' : mode,
    modes,
    transition,
    style
  );
  const content =
    mode === 'offset' ? (
      <ChildInsets insets={ZERO_INSETS} modes={modes}>
        {children}
      </ChildInsets>
    ) : (
      children
    );
  return (
    <AnimatedMeasuredView
      {...rest}
      edges={edges}
      granular={granular}
      accessory={accessoryOption}
      correction={stableCorrection}
      padding={ownPadding}
      mode={mode === 'margin' ? 'margin' : 'none'}
      onInsetsChange={handleInsetsChange}
      style={[style, animatedStyle]}
    >
      {content}
    </AnimatedMeasuredView>
  );
}
