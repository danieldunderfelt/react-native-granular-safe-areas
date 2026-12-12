import {
  useLayoutEffect,
  useRef,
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
import { useHeldShown } from './useHeldShown';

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
   * collide with the tab bar in compact orientations. With `'auto'`, where the column has no room left for an item,
   * the items that can go into a menu are left out instead of an overflow button drawn over the tab bar; a number keeps
   * the overflow button. Items that can't go into a menu (custom elements, a `menu` item without its `menu`) always
   * stay. Omit to pass all items through unchanged.
   */
  maxVerticalItems?: number | 'auto';
  /** Customizes the overflow menu button created when `maxVerticalItems` collapses excess items. */
  overflowMenu?: OverflowMenuOptions;
  /**
   * The screen's header options where the system has no place for its controls (everywhere except the iPhone Duo
   * closed, or inner-display Split View). Defaults to `{ headerShown: false }`: your own header. Where the screen has
   * never had the system's header, it's set as given, over the screen's own options. Switching to it from the system's
   * header resets each option that header set and `fallback` leaves out to native-stack's default, and `headerShown`
   * to `false`.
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

const DEFAULT_FALLBACK: Record<string, unknown> = { headerShown: false };

/**
 * What the hook has set on the screen. React Navigation lays every option given to `setOptions` over the screen's own
 * (`screenOptions`, `<Stack.Screen options>`) key by key and keeps it, `undefined` included, so the hook only touches
 * keys it has to and tracks which ones it set.
 */
type Applied = {
  /** The native header is set. */
  native: boolean;
  /** The keys the hook set, so it can reset them when it stops setting them. */
  keys: ReadonlySet<string>;
  /** The `shapeKey` of the fallback set, while the fallback is set. */
  fallbackKey: string | null;
};

const NOTHING_APPLIED: Applied = {
  native: false,
  keys: new Set(),
  fallbackKey: null,
};

/**
 * The fallback, with every other key the hook set before (the native header's, or an earlier fallback's) reset so
 * none is left behind. Keys it never set are left out, so the screen's own options for them still apply. A reset key
 * goes back to the default fallback's value (`headerShown: false`, as the hook is for screens with a header of their
 * own) or else to `undefined`, native-stack's default: the screen's own value for it can't come back, as React
 * Navigation keeps what `setOptions` set.
 */
function fallbackOptions(
  fallback: object | undefined,
  applied: Applied
): Record<string, unknown> {
  const options: Record<string, unknown> = {
    ...(fallback ?? DEFAULT_FALLBACK),
  };
  for (const key of applied.keys) {
    if (!(key in options)) options[key] = DEFAULT_FALLBACK[key];
  }
  return options;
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
 * Where the screen has never had the system's header, it gets `fallback` as given, over its own options. Switching
 * from the system's header to the fallback resets each option the system's header set that `fallback` leaves out to
 * native-stack's default, and `headerShown` to `false`.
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
  const { shown, held, release } = useHeldShown(
    enabled,
    hasVerticalBar,
    isFocused
  );

  useLayoutEffect(() => {
    if (!held || typeof nav.addListener !== 'function') return;
    const unsubscribe = nav.addListener('focus', release);
    return typeof unsubscribe === 'function' ? unsubscribe : undefined;
  }, [nav, held, release]);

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
  // Under 'auto' the budget is the room in the column, so what the left side used is gone: an overflow button on the
  // right would land on the tab bar. A number you pass keeps at least the overflow button.
  const rightBudget =
    budget != null && leftUsed > 0
      ? Math.max(
          typeof maxVerticalItems === 'number' ? 1 : 0,
          budget - leftUsed
        )
      : budget;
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

  // What the hook has set on the screen, so it can be taken off when the hook goes away.
  const applied = useRef(NOTHING_APPLIED);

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
      const options = {
        ...NATIVE_HEADER,
        headerBackVisible,
        unstable_headerRightItems: items('headerRightItems'),
        unstable_headerLeftItems: items('headerLeftItems'),
      };
      setOptions(navigation, options);
      applied.current = {
        native: true,
        keys: new Set([...applied.current.keys, ...Object.keys(options)]),
        fallbackKey: null,
      };
    } else {
      // The items don't show in the fallback, so a change to them doesn't set it again.
      const { native, fallbackKey: setKey } = applied.current;
      if (!native && setKey === fallbackKey) return;
      const { fallback: given } = latest.current;
      setOptions(navigation, fallbackOptions(given, applied.current));
      applied.current = {
        native: false,
        keys: new Set(Object.keys(given ?? DEFAULT_FALLBACK)),
        fallbackKey,
      };
    }
  }, [navigation, shown, headerBackVisible, rightKey, leftKey, fallbackKey]);

  // When the component unmounts while its screen stays (it's behind a feature flag, say), or the navigation object
  // changes, the screen goes back to the fallback, so the system's controls don't outlive the hook. The hook can't
  // tell that from its whole screen going, so it sets the fallback then too; React Navigation deletes a route's
  // options when its screen unmounts, so that only costs the navigator a render at most.
  useLayoutEffect(
    () => () => {
      const set = applied.current;
      applied.current = NOTHING_APPLIED;
      if (set.native) {
        setOptions(navigation, fallbackOptions(latest.current.fallback, set));
      }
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
 * the latest ones instead. React elements count by their type, key and props, so an element in a custom item that
 * gets new props (a badge's count, say) sets the header again, and an inline one whose props are the same doesn't.
 */
export function shapeKey(value: unknown): string {
  const elements = new Map<unknown, number>();
  return (
    JSON.stringify(value ?? null, (_key, v: unknown) => {
      if (typeof v === 'function') return '[function]';
      if (typeof v === 'bigint') return `${v}n`;
      if (isElement(v)) {
        const type = v.type as { displayName?: string; name?: string } | string;
        let id = elements.get(v.type);
        if (id === undefined) elements.set(v.type, (id = elements.size));
        // Nested elements in the props (children) are described in turn by this replacer.
        return [
          `[element ${typeof type === 'string' ? type : (type?.displayName ?? type?.name ?? id)} ${String(v.key)}]`,
          elementProps(v.props),
        ];
      }
      return v;
    }) ?? ''
  );
}

function isElement(
  value: unknown
): value is { type: unknown; key: unknown; props?: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    'type' in value
  );
}

/**
 * An element's props as data `shapeKey` can describe: arrays and plain objects copied, elements and primitives kept,
 * and anything else (an instance of a class, such as an animated value or a native view) standing for itself by its
 * class's name. Leaves out `ref`, whose `current` changes once mounted without changing what shows, and cuts cycles.
 */
function elementProps(props: unknown): unknown {
  const ancestors = new Set<object>();
  const copy = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || isElement(value)) {
      return value;
    }
    if (ancestors.has(value)) return '[circular]';
    if (!Array.isArray(value) && !isPlainObject(value)) {
      return `[object ${value.constructor?.name ?? 'Object'}]`;
    }
    ancestors.add(value);
    const out = Array.isArray(value)
      ? value.map(copy)
      : Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, copy(item)])
        );
    ancestors.delete(value);
    return out;
  };
  if (!isPlainObject(props)) return copy(props);
  const { ref: _ref, ...rest } = props;
  return copy(rest);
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
