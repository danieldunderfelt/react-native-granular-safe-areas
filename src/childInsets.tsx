// How a safe-area view hands its insets to what's inside it: `useParentSafeArea`, a function child, and the layout
// change that tells a view inside to measure again. Nothing here touches the native side, so the Jest mock shares it.
import {
  memo,
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { EDGES, edgeModes, ZERO_INSETS } from './geometry';
import { LayoutDirection, directionalStyle } from './direction';
import { shallowEqual } from './selector';
import { layoutAdjustment } from './style';
import type { Edge, EdgeInsets, EdgeMode, Edges } from './types';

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
 * Tells the views inside a safe-area view when a view around them changes the padding or margin it applies its insets
 * with, which moves everything inside it: a view that measured itself from JS before that happened measures again. A
 * subscription rather than a value that changes, so the views inside don't re-render whenever it does.
 */
export type EnclosingLayout = {
  /** Calls `listener` whenever a view around this point moves what's inside it, until the returned function is called. */
  subscribe: (listener: () => void) => () => void;
};

export const EnclosingLayoutContext = createContext<EnclosingLayout>(
  Object.freeze({ subscribe: () => () => {} })
);
EnclosingLayoutContext.displayName = 'EnclosingLayoutContext';

function createEnclosingLayout() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of [...listeners]) listener();
    },
  };
}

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
  const direction = useContext(LayoutDirection);
  const nextStyle = applied
    ? null
    : parentStyle(insets, modes, directionalStyle(style, direction), options);
  const cacheRef = useRef<ParentSafeArea | null>(null);
  const cached = cacheRef.current;
  const result =
    cached && cached.insets === insets && shallowEqual(cached.style, nextStyle)
      ? cached
      : { insets, style: nextStyle };
  useLayoutEffect(() => {
    cacheRef.current = result;
  });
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

/** Hands a view's insets to its children: through `useParentSafeArea`, and to a function child. */
export const ChildInsets = memo(function ChildInsetsProvider({
  insets,
  modes = DEFAULT_INSETS_CONTEXT.modes,
  applied = false,
  children,
}: {
  insets: EdgeInsets;
  modes?: Readonly<Record<Edge, EdgeMode>>;
  /** Whether the view applies `insets` to its own layout, as padding or margin, which moves what's inside it. */
  applied?: boolean;
  children?: ReactNode | ((context: SafeAreaRenderContext) => ReactNode);
}) {
  const value = useMemo(
    () => ({ insets, modes, applied }),
    [insets, modes, applied]
  );
  const direction = useContext(LayoutDirection);
  const render = useMemo(
    (): SafeAreaRenderContext => ({
      insets,
      style: (baseStyle, options) =>
        applied
          ? null
          : parentStyle(
              insets,
              modes,
              directionalStyle(baseStyle, direction),
              options
            ),
    }),
    [insets, modes, applied, direction]
  );
  // What moves the content: the views around this one, and the padding or margin this one applies. Layout effects run
  // inside out, so the views inside have subscribed by the time this one tells them.
  const enclosing = useContext(EnclosingLayoutContext);
  const [layout] = useState(createEnclosingLayout);
  useLayoutEffect(
    () => enclosing.subscribe(layout.notify),
    [enclosing, layout]
  );
  const layoutInsets = applied ? insets : ZERO_INSETS;
  const layoutInsetsRef = useRef(layoutInsets);
  useLayoutEffect(() => {
    if (layoutInsetsRef.current === layoutInsets) return;
    layoutInsetsRef.current = layoutInsets;
    layout.notify();
  }, [layout, layoutInsets]);
  return (
    <EnclosingLayoutContext.Provider value={layout}>
      <SafeAreaViewInsetsContext.Provider value={value}>
        {typeof children === 'function' ? children(render) : children}
      </SafeAreaViewInsetsContext.Provider>
    </EnclosingLayoutContext.Provider>
  );
});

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
