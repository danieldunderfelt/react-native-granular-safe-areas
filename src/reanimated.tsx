import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useEvent,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { insetsEqual, ZERO_INSETS } from './geometry';
import { LayoutDirection, useDirection, useLayoutStyle } from './direction';
import { useInsetsCallback } from './insetsCallback';
import { NativeSafeAreaView } from './nativeBridge';
import { ChildInsets, useEdgeModes, useStableInsets } from './childInsets';
import { SafeAreaViewImpl, type SafeAreaViewProps } from './SafeAreaView';
import { useResolvedProps } from './defaults';
import { useNativeSafeArea } from './nativeMeasurement';
import {
  useOwnPadding,
  useAccessoryOption,
  offsetCorrection,
} from './viewHooks';
import type {
  InsetsChangeEvent,
  NativeProps,
} from './specs/GranularSafeAreaViewNativeComponent';

type NativeInsetsHandler = NonNullable<NativeProps['onInsetsChange']>;
import {
  marginCorrection,
  layoutAdjustment,
  ownEdges,
  warnUnaddable,
} from './style';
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
  return (
    <LayoutDirection.Provider value={useDirection(props.style)}>
      {AnimatedNativeView ? (
        <NativeAnimatedSafeAreaView {...resolved} />
      ) : (
        <MeasuredAnimatedSafeAreaView {...resolved} />
      )}
    </LayoutDirection.Provider>
  );
}

/**
 * What the animated style needs from the view's own style: its padding on each edge and the key that sets it (`start`,
 * `end` and right-to-left included), and its transform. A padding that isn't a number (a percentage) is kept as
 * `raw`: an inset can't be added to it.
 */
function useOwnStyle(style: SafeAreaViewProps['style']) {
  return useMemo(() => {
    const flat: ViewStyle = StyleSheet.flatten(style) ?? {};
    const own = ownEdges(flat, 'padding');
    const side = (edge: Edge) => {
      const { value, key } = own[edge];
      return typeof value === 'number' || value === undefined
        ? { value: value ?? 0, key, raw: undefined }
        : { value: 0, key, raw: value };
    };
    return {
      padding: {
        top: side('top'),
        right: side('right'),
        bottom: side('bottom'),
        left: side('left'),
      },
      transform: Array.isArray(flat.transform) ? flat.transform : [],
      unsupported: typeof flat.transform === 'string',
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
  useEffect(() => {
    if (
      typeof __DEV__ !== 'undefined' &&
      __DEV__ &&
      mode === 'offset' &&
      own.unsupported
    )
      console.warn(
        'react-native-granular-safe-areas: mode="offset" cannot combine with a string transform. Use the array form.'
      );
  }, [mode, own.unsupported]);
  // Reanimated keeps properties that disappear from the worklet result. Explicitly
  // relinquish the previous keys when the mode or a logical padding key changes.
  const written = useMemo(() => {
    if (mode === 'offset') return own.unsupported ? [] : ['transform'];
    if (mode !== 'padding' && mode !== undefined) return [];
    return (['top', 'right', 'bottom', 'left'] as const)
      .filter((edge) => modes[edge] !== 'off')
      .map((edge) => own.padding[edge].key);
  }, [own, mode, modes]);
  const committed = useRef<string[]>([]);
  const reset = committed.current.filter((key) => !written.includes(key));
  useLayoutEffect(() => {
    committed.current = written;
  }, [written]);
  return useAnimatedStyle(() => {
    const cleared: Record<string, undefined> = {};
    for (const key of reset) cleared[key] = undefined;
    const current = insets.value;
    const animate = (value: number) => (transition ? transition(value) : value);
    if (mode === 'offset') {
      if (own.unsupported) return cleared;
      return {
        ...cleared,
        transform: [
          { translateX: animate(current.left - current.right) },
          { translateY: animate(current.top - current.bottom) },
          ...own.transform,
        ],
      } as ViewStyle;
    }
    if (mode === 'padding' || mode === undefined) {
      const out: Record<string, ViewStyle['padding']> = cleared;
      const edges = ['top', 'right', 'bottom', 'left'] as const;
      for (const edge of edges) {
        const edgeMode = modes[edge];
        if (edgeMode === 'off') continue;
        const { value: base, key, raw } = own.padding[edge];
        if (raw !== undefined && current[edge] <= 0) {
          // Nothing to add, so the view's own percentage stays. With an inset, it's replaced like the non-animated
          // view replaces it (and warns), since the two can't be added up.
          out[key] = raw;
          continue;
        }
        out[key] = animate(
          edgeMode === 'maximum'
            ? Math.max(base, current[edge])
            : base + current[edge]
        );
      }
      return out as ViewStyle;
    }
    return cleared;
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
  const layoutStyle = useLayoutStyle(style);
  const ownPadding = useOwnPadding(layoutStyle, mode === 'padding');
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
    offsetMode: mode === 'offset',
    holdContentSize: mode === 'padding',
    marginStyle: mode === 'margin' ? (layoutStyle ?? null) : undefined,
    ref,
    // Reanimated applies an offset on the UI thread: JS only passes the insets on.
    keepInsets: mode !== 'offset',
  });
  const own = useSharedValue<EdgeInsets>(ZERO_INSETS);
  const insets = external ?? own;

  const { report } = native;
  // JS only needs the insets to apply margin, to hand them to the children, or for `onInsetsChange`: an offset applied
  // on the UI thread doesn't make a trip to JS for nothing.
  const toJS = mode !== 'offset' || onInsetsChange !== undefined;

  // Start from what JS measured before the first frame, without overwriting UI-thread writes on ordinary re-renders.
  // After that, the shared value has every report from the native side, and JS only the ones it needed: a newly swapped
  // `insets` shared value takes over from the one before, and JS catches up when it starts needing them. The native
  // side only reports changes, so it wouldn't say again.
  const { initialInsets } = native.props;
  const { latest } = native;
  const synced = useRef<{
    insets: SharedValue<EdgeInsets>;
    initialInsets: EdgeInsets;
    toJS: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const previous = synced.current;
    synced.current = { insets, initialInsets, toJS };
    if (!previous || previous.initialInsets !== initialInsets) {
      insets.value = latest.current;
      return;
    }
    const carried =
      previous.insets !== insets ? previous.insets.value : undefined;
    if (carried) insets.value = carried;
    if (toJS && !previous.toJS) {
      // Read from the one before when it was just swapped: a write from JS reaches the UI thread later.
      const current = carried ?? insets.value;
      if (!insetsEqual(current, latest.current)) report(current);
    }
  }, [insets, initialInsets, latest, toJS, report]);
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
      if (toJS) scheduleOnRN(report, next);
    },
    ['onInsetsChange'],
    // Reanimated keeps the first handler it's given unless told to rebuild it, which would keep writing to the first
    // `insets` shared value after it's swapped.
    useChanged([insets, report, toJS])
  );
  useUnaddablePaddingWarning(style, native.insets, mode, native.modes);

  // Margin moves the view's own box, which the native side measures, so it isn't animated: it's applied from JS.
  const animatedMode = mode === 'margin' ? 'none' : mode;
  const animatedStyle = useInsetsStyle(
    insets,
    animatedMode,
    native.modes,
    transition,
    layoutStyle
  );
  const margin =
    mode === 'margin'
      ? layoutAdjustment(layoutStyle, native.insets, 'margin', native.modes)
      : null;

  return (
    <NativeView
      {...rest}
      {...native.props}
      applyOffset={false}
      guardPadding={mode === 'padding'}
      reportInsets
      margins={
        margin
          ? marginCorrection(layoutStyle, margin.added, native.modes)
          : ZERO_INSETS
      }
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

/** Whether any of `deps` differs from what the last committed render had. */
function useChanged(deps: readonly unknown[]): boolean {
  const committed = useRef<readonly unknown[] | null>(null);
  const previous = committed.current;
  useLayoutEffect(() => {
    committed.current = deps;
  });
  return (
    previous !== null && deps.some((dep, i) => !Object.is(dep, previous[i]))
  );
}

/** Warns, as the non-animated view does, when an inset has to replace a padding that isn't a number. */
function useUnaddablePaddingWarning(
  style: SafeAreaViewProps['style'],
  insets: EdgeInsets,
  mode: AnimatedSafeAreaViewProps['mode'],
  modes: Readonly<Record<Edge, EdgeMode>>
) {
  useEffect(() => {
    if (mode === 'padding') warnUnaddable(style, insets, 'padding', modes);
  }, [style, insets, mode, modes]);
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
  // A replacement value needs the last measurement even when the host rectangle is unchanged.
  const latest = useRef<EdgeInsets>(ZERO_INSETS);
  useLayoutEffect(() => {
    insets.value = latest.current;
  }, [insets]);
  const handleInsetsChange = useCallback(
    (next: EdgeInsets) => {
      latest.current = next;
      insets.value = next;
      setMeasuredInsets((prev) => (insetsEqual(prev, next) ? prev : next));
      notify(next);
    },
    [insets, notify]
  );

  // In offset mode, Reanimated applies translateX/Y directly to this view while the inner view runs in `mode="none"`,
  // so pass a correction to cancel the view's own transform out of `getBoundingClientRect()`.
  const correction = useStableInsets(
    mode === 'offset' ? offsetCorrection(measuredInsets) : ZERO_INSETS
  );

  const layoutStyle = useLayoutStyle(style);
  const ownPadding = useOwnPadding(layoutStyle, mode === 'padding');
  const animatedStyle = useInsetsStyle(
    insets,
    mode === 'margin' ? 'none' : mode,
    modes,
    transition,
    layoutStyle
  );
  useUnaddablePaddingWarning(style, measuredInsets, mode, modes);
  // The view inside applies margin itself, and leaves the rest to this one: in offset mode, the view moves as a whole;
  // in padding mode, Reanimated applies them, which leaves nothing for the content to apply.
  const content =
    mode === 'offset' ? (
      <ChildInsets insets={ZERO_INSETS} modes={modes}>
        {children}
      </ChildInsets>
    ) : mode === 'padding' ? (
      <ChildInsets insets={measuredInsets} modes={modes} applied>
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
      correction={correction}
      offsetMode={mode === 'offset'}
      holdContentSize={mode === 'padding' ? 'animated' : false}
      padding={ownPadding}
      mode={mode === 'margin' ? 'margin' : 'none'}
      onInsetsChange={handleInsetsChange}
      style={[style, animatedStyle]}
    >
      {content}
    </AnimatedMeasuredView>
  );
}
