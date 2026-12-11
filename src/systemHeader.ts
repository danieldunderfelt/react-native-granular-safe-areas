import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { Platform } from 'react-native';
import { getVerticalBar } from './geometry';
import {
  collapseVerticalHeaderItems,
  isSpacingHeaderItem,
  verticalHeaderSlotBudget,
  type OverflowMenuOptions,
} from './headerOverflow';
import { useGranularSafeAreaStore } from './hooks';

export {
  collapseVerticalHeaderItems,
  verticalHeaderSlotBudget,
  type OverflowMenuOptions,
};

/**
 * What the hook needs from a navigation object: React Navigation's and Expo Router's both have it. Typed ones
 * (`NativeStackNavigationProp`) also tell the hook their header options and items.
 */
export type HeaderNavigation = {
  setOptions(options: never): void;
};

/**
 * A header item, as for native-stack's `unstable_headerRightItems`, when the navigation object doesn't say which type
 * its items have: a button, a menu, spacing, or a custom element.
 */
export type SystemHeaderItem =
  | {
      type: 'button';
      label?: string;
      icon?: unknown;
      onPress: () => void;
      [key: string]: unknown;
    }
  | {
      type: 'menu';
      label?: string;
      icon?: unknown;
      menu: { items: readonly unknown[]; [key: string]: unknown };
      [key: string]: unknown;
    }
  | { type: 'spacing'; spacing: number; [key: string]: unknown }
  | { type: 'custom'; element: ReactElement; [key: string]: unknown };

/** The screen options `Nav.setOptions` takes, or a plain record for an untyped navigation object. */
export type NavigationOptionsOf<Nav> = Nav extends {
  setOptions(options: infer Options): void;
}
  ? unknown extends Options
    ? Record<string, unknown>
    : [Options] extends [never]
      ? Record<string, unknown>
      : Options extends object
        ? keyof Options extends never
          ? Record<string, unknown>
          : Options
        : Record<string, unknown>
  : Record<string, unknown>;

/** The header item type of `Options.unstable_headerRightItems`, or {@link SystemHeaderItem} where it has none. */
export type HeaderItemOf<Options> = Options extends {
  unstable_headerRightItems?: infer Items;
}
  ? NonNullable<Items> extends (...args: never[]) => ReadonlyArray<infer Item>
    ? Item
    : SystemHeaderItem
  : SystemHeaderItem;

export type UseSystemHeaderItemsOptions<
  Item = SystemHeaderItem,
  Options = Record<string, unknown>,
> = {
  /**
   * Items for the system's controls, as for `unstable_headerRightItems`: buttons, menus and spacing, with SF Symbols,
   * badges and the rest. On the iPhone Duo they go in the vertical bar, below the back button.
   */
  headerRightItems?: readonly Item[];
  /** Items as for `unstable_headerLeftItems`. */
  headerLeftItems?: readonly Item[];
  /**
   * Show UIKit's back button where there's a screen to go back to. Defaults to `true`. It pops the screen natively; use
   * React Navigation's `usePreventRemove` to intercept it.
   */
  headerBackVisible?: boolean;
  /**
   * Maximum number of interactive items to show in the vertical bar before collapsing excess items into an overflow
   * menu (an ellipsis `UIMenu` button). Pass a positive integer for a fixed cap, or `'auto'` to compute the stable
   * vertical-bar slot capacity from the column height, status cluster, back button, and vertical tab bar so items never
   * collide with the tab bar in compact orientations. Omit to pass all items through unchanged.
   */
  maxVerticalItems?: number | 'auto';
  /** Customizes the overflow menu button created when `maxVerticalItems` collapses excess items. */
  overflowMenu?: OverflowMenuOptions;
  /**
   * The screen's header options where the system has no place for its controls (everywhere except the iPhone Duo
   * closed, or inner-display Split View). Defaults to `{ headerShown: false }`: your own header.
   */
  fallback?: Partial<Options>;
  /** `false` always uses `fallback`. Defaults to `true`. */
  enabled?: boolean;
};

export type UseSystemHeaderItemsResult = {
  /**
   * `true` while the system shows the back button and the items in its own controls. Hide your own back button and
   * header buttons then: the screen has a native header, transparent and empty, whose controls UIKit puts in the
   * vertical bar.
   */
  shown: boolean;
};

/**
 * The options that make a native-stack header transparent and empty, so only the controls UIKit takes out of it are
 * left: on the iPhone Duo, the back button and the items in the vertical bar. Touches go through the empty bar.
 */
const NATIVE_HEADER = {
  headerShown: true,
  headerTransparent: true,
  title: '',
  headerTitle: '',
  headerLargeTitleEnabled: false,
  headerShadowVisible: false,
  headerBackButtonDisplayMode: 'minimal',
  headerStyle: { backgroundColor: 'transparent' },
  headerBlurEffect: 'none',
  scrollEdgeEffects: { top: 'hidden' },
  headerLeft: undefined,
  headerRight: undefined,
  headerBackground: undefined,
  headerSearchBarOptions: undefined,
} as const;

const DEFAULT_FALLBACK = { headerShown: false };

/** Every key the native header sets, so switching to the fallback leaves none of them behind. */
const NATIVE_KEYS = [
  ...Object.keys(NATIVE_HEADER),
  'headerBackVisible',
  'unstable_headerRightItems',
  'unstable_headerLeftItems',
];

/** The fallback, with every key the native header sets cleared, so none of them is left behind. */
function fallbackOptions(fallback: object | undefined): object {
  const reset: Record<string, unknown> = {};
  for (const key of NATIVE_KEYS) reset[key] = undefined;
  return { ...reset, ...(fallback ?? DEFAULT_FALLBACK) };
}

/**
 * Whether the system puts navigation/header controls in the vertical bar column where the screen is (the iPhone Duo
 * closed, or wherever UIKit actually uses the column for bars — not open in landscape where the navigation bar sits
 * at the top). Only iOS draws UIKit's bar items there; a mocked Duo layout elsewhere doesn't count.
 */
function useHasVerticalBar(): boolean {
  const store = useGranularSafeAreaStore();
  const hasVerticalBar = () => {
    const { metrics, fallbackToBands } = store.getSnapshot();
    if (Platform.OS !== 'ios' || !metrics || fallbackToBands) return false;
    const bar = getVerticalBar(metrics);
    return bar !== null && bar.acceptsControls;
  };
  // Also the server snapshot: without one, React throws while rendering on the server or for a static export.
  return useSyncExternalStore(store.subscribe, hasVerticalBar, hasVerticalBar);
}

type FocusAwareNavigation = HeaderNavigation & {
  isFocused?: () => boolean;
  addListener?: (event: string, listener: () => void) => (() => void) | void;
};

/**
 * Header buttons drawn by the system, for native-stack screens (React Navigation or Expo Router) with a header of
 * their own (`headerShown: false`). Pass the screen's `navigation`: from React Navigation's or Expo Router's
 * `useNavigation()`, or the screen's props. A typed one (`NativeStackNavigationProp`) types the items and `fallback`.
 *
 * Where the system has a place for its controls (the iPhone Duo closed, or inner-display Split View), the screen gets a
 * native header that is transparent and empty, with your items: UIKit puts its back button and the items in the
 * vertical bar, as Liquid Glass, exactly as for a screen with a native header. Touches go through the empty header, and
 * your own header still reaches the top. Everywhere else the screen gets `fallback` (by default `{ headerShown: false }`),
 * and your own header shows its own buttons.
 *
 * ```tsx
 * const navigation = useNavigation();
 * const { shown } = useSystemHeaderItems(navigation, {
 *   headerRightItems: [{ type: 'button', label: 'Share', icon: { type: 'sfSymbol', name: 'square.and.arrow.up' }, onPress: share }],
 * });
 * return <MyHeader back={!shown} actions={!shown} />;
 * ```
 *
 * It sets the screen's options, so don't set the same header options elsewhere for that screen; put them in `fallback`.
 */
export function useSystemHeaderItems<Nav extends HeaderNavigation>(
  navigation: Nav,
  {
    headerRightItems,
    headerLeftItems,
    headerBackVisible = true,
    maxVerticalItems,
    overflowMenu,
    fallback,
    enabled = true,
  }: UseSystemHeaderItemsOptions<
    HeaderItemOf<NavigationOptionsOf<Nav>>,
    NavigationOptionsOf<Nav>
  > = {}
): UseSystemHeaderItemsResult {
  const store = useGranularSafeAreaStore();
  const hasVerticalBar = useHasVerticalBar();
  const nav = navigation as FocusAwareNavigation;
  const isFocused =
    typeof nav.isFocused === 'function' ? nav.isFocused() : true;

  // If the system header was already showing and `enabled` turns off while the route is blurred (for example,
  // `enabled: isFocused` during a push or modal open/close), keep the system header active until the route unmounts or
  // regains focus so buttons don't jump to their fallback locations while the user is still looking at the view.
  const [heldWhileBlurred, setHeldWhileBlurred] = useState(false);
  const [wasShown, setWasShown] = useState(false);
  const [, setFocusTick] = useState(0);

  let effectiveHeld = heldWhileBlurred;
  if (enabled && hasVerticalBar) {
    if (effectiveHeld) {
      effectiveHeld = false;
      setHeldWhileBlurred(false);
    }
    if (!wasShown) {
      setWasShown(true);
    }
  } else if (!hasVerticalBar) {
    if (effectiveHeld) {
      effectiveHeld = false;
      setHeldWhileBlurred(false);
    }
    if (wasShown) {
      setWasShown(false);
    }
  } else if (!enabled) {
    if (isFocused) {
      if (effectiveHeld) {
        effectiveHeld = false;
        setHeldWhileBlurred(false);
      }
      if (wasShown) {
        setWasShown(false);
      }
    } else if (wasShown) {
      if (!effectiveHeld) {
        effectiveHeld = true;
        setHeldWhileBlurred(true);
      }
      setWasShown(false);
    }
  }

  useLayoutEffect(() => {
    if (!effectiveHeld || typeof nav.addListener !== 'function') return;
    const unsubscribe = nav.addListener('focus', () => {
      setFocusTick((tick) => tick + 1);
    });
    return typeof unsubscribe === 'function' ? unsubscribe : undefined;
  }, [nav, effectiveHeld]);

  const shown = (enabled || effectiveHeld) && hasVerticalBar;
  const getAutoBudget = () => {
    if (maxVerticalItems !== 'auto') return null;
    const { metrics, fallbackToBands } = store.getSnapshot();
    if (Platform.OS !== 'ios' || !metrics || fallbackToBands) return null;
    return verticalHeaderSlotBudget(metrics, headerBackVisible);
  };
  const autoBudget = useSyncExternalStore(
    store.subscribe,
    getAutoBudget,
    getAutoBudget
  );

  const budget =
    typeof maxVerticalItems === 'number'
      ? Math.max(1, Math.floor(maxVerticalItems))
      : maxVerticalItems === 'auto'
        ? autoBudget
        : null;
  const hasRight =
    headerRightItems !== undefined &&
    headerRightItems.some((item) => !isSpacingHeaderItem(item));
  const leftBudget =
    budget != null && hasRight && budget > 1 ? budget - 1 : budget;
  const effectiveLeftItems = shown
    ? collapseVerticalHeaderItems(headerLeftItems, leftBudget, overflowMenu)
    : headerLeftItems;
  const leftUsed = effectiveLeftItems
    ? effectiveLeftItems.filter((item) => !isSpacingHeaderItem(item)).length
    : 0;
  const rightBudget =
    budget != null && leftUsed > 0 ? Math.max(1, budget - leftUsed) : budget;
  const effectiveRightItems = shown
    ? collapseVerticalHeaderItems(headerRightItems, rightBudget, overflowMenu)
    : headerRightItems;

  // The latest items and fallback, for handlers called after they were set. The header is only set again when what
  // it shows changes, so inline items and handlers don't set it on every render.
  const latest = useRef({
    headerRightItems: effectiveRightItems,
    headerLeftItems: effectiveLeftItems,
    fallback,
  });
  useLayoutEffect(() => {
    latest.current = {
      headerRightItems: effectiveRightItems,
      headerLeftItems: effectiveLeftItems,
      fallback,
    };
  });
  const rightKey = shapeKey(effectiveRightItems);
  const leftKey = shapeKey(effectiveLeftItems);
  const fallbackKey = shapeKey(fallback);

  // Whether the screen has the native header now, so it can be taken off when the hook goes away.
  const nativeHeaderSet = useRef(false);

  // In a layout effect, so the header is right before the screen is first drawn.
  useLayoutEffect(() => {
    const items = (key: 'headerRightItems' | 'headerLeftItems') => {
      if (!latest.current[key]) return undefined;
      const current = withLatestHandlers(
        latest.current[key] as readonly unknown[],
        () => latest.current[key] as readonly unknown[] | undefined
      );
      return () => current;
    };
    if (shown) {
      setOptions(navigation, {
        ...NATIVE_HEADER,
        headerBackVisible,
        unstable_headerRightItems: items('headerRightItems'),
        unstable_headerLeftItems: items('headerLeftItems'),
      });
    } else {
      setOptions(navigation, fallbackOptions(latest.current.fallback));
    }
    nativeHeaderSet.current = shown;
  }, [navigation, shown, headerBackVisible, rightKey, leftKey, fallbackKey]);

  // When the component unmounts while its screen stays (it's behind a feature flag, say), or the navigation object
  // changes, the screen goes back to the fallback, so the system's controls don't outlive the hook. When the whole
  // screen goes, React Navigation drops its options anyway.
  useLayoutEffect(
    () => () => {
      if (!nativeHeaderSet.current) return;
      nativeHeaderSet.current = false;
      setOptions(navigation, fallbackOptions(latest.current.fallback));
    },
    [navigation]
  );

  return { shown };
}

/** Sets options on any navigation object: its own option types are only for callers. */
function setOptions(navigation: HeaderNavigation, options: object) {
  (navigation as unknown as { setOptions(options: object): void }).setOptions(
    options
  );
}

/**
 * What items or options show, as a string: everything but their functions (handlers), which are called through to
 * the latest ones instead. React elements count by their type and key.
 */
export function shapeKey(value: unknown): string {
  const elements = new Map<unknown, number>();
  return (
    JSON.stringify(value ?? null, (_key, v: unknown) => {
      if (typeof v === 'function') return '[function]';
      if (isElement(v)) {
        const type = v.type as { displayName?: string; name?: string } | string;
        let id = elements.get(v.type);
        if (id === undefined) elements.set(v.type, (id = elements.size));
        return `[element ${typeof type === 'string' ? type : (type?.displayName ?? type?.name ?? id)} ${String(v.key)}]`;
      }
      return v;
    }) ?? ''
  );
}

function isElement(value: unknown): value is { type: unknown; key: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    'type' in value
  );
}

/**
 * A copy of `items` whose functions call the function at the same place in `latest()`, so a handler set once still
 * runs the most recent code. Falls back to the original where the latest items no longer have one there.
 */
export function withLatestHandlers<T>(
  items: readonly T[],
  latest: () => readonly unknown[] | undefined
): T[] {
  const copy = (value: unknown, path: (string | number)[]): unknown => {
    if (typeof value === 'function') {
      const original = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        let current: unknown = latest();
        for (const step of path) {
          current =
            current != null
              ? (current as Record<string | number, unknown>)[step]
              : undefined;
        }
        return (typeof current === 'function' ? current : original)(...args);
      };
    }
    if (Array.isArray(value)) {
      return value.map((item, index) => copy(item, [...path, index]));
    }
    if (isPlainObject(value)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        out[key] = copy(item, [...path, key]);
      }
      return out;
    }
    return value;
  };
  return items.map((item, index) => copy(item, [index]) as T);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || isElement(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
