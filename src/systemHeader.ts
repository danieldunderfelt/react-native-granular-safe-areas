import {
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { Platform } from 'react-native';
import { getVerticalBar } from './geometry';
import {
  autoHeaderBudget,
  collapseVerticalHeaderItems,
  headerItemsResult,
  verticalHeaderSlotBudget,
  type OverflowMenuOptions,
} from './headerOverflow';
import { useGranularSafeAreaStore } from './hooks';
import { useHeldShown } from './useHeldShown';
import { createHeaderHandlers, shapeKey } from './headerHandlers';
export { shapeKey, withLatestHandlers } from './headerHandlers';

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
  /** `false` selects `fallback`. A blurred route can keep its native header until focus returns. Defaults to `true`. */
  enabled?: boolean;
};

export type UseSystemHeaderItemsResult<Item = SystemHeaderItem> = {
  /**
   * Whether the native header is active. With automatic sizing, also check the omitted items
   * before hiding your own actions. A visible header can have no room left for a button.
   */
  readonly shown: boolean;
  /** Original left buttons and menus omitted when `'auto'` has no room for an overflow button. */
  readonly omittedLeftItems: readonly Item[];
  /** Original right buttons and menus omitted when `'auto'` has no room for an overflow button. */
  readonly omittedRightItems: readonly Item[];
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
  /** The shape of the installed items or fallback, ignoring handler identity. */
  key: string | null;
};

const NOTHING_APPLIED: Applied = {
  native: false,
  keys: new Set(),
  key: null,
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
 * const { shown, omittedRightItems } = useSystemHeaderItems(navigation, {
 *   maxVerticalItems: 'auto',
 *   headerRightItems: [{ type: 'button', label: 'Share', icon: { type: 'sfSymbol', name: 'square.and.arrow.up' }, onPress: share }],
 * });
 * return <MyHeader back={!shown} actions={!shown || omittedRightItems.length > 0} />;
 * ```
 *
 * It sets the screen's options, so don't set the same header options elsewhere for that screen; put them in `fallback`.
 * Where the screen has never had the system's header, it gets `fallback` as given, over its own options. Switching
 * from the system's header to the fallback resets each option the system's header set that `fallback` leaves out to
 * native-stack's default, and `headerShown` to `false`.
 */
export function useSystemHeaderItems<Nav extends HeaderNavigation>(
  navigation: Nav,
  options: UseSystemHeaderItemsOptions<
    HeaderItemOf<NavigationOptionsOf<Nav>>,
    NavigationOptionsOf<Nav>
  > = {}
): UseSystemHeaderItemsResult<HeaderItemOf<NavigationOptionsOf<Nav>>> {
  const store = useGranularSafeAreaStore();
  const { enabled = true } = options;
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
    return shown
      ? autoHeaderBudget(store.getSnapshot().metrics, options)
      : null;
  };
  const autoBudget = useSyncExternalStore(
    store.subscribe,
    getAutoBudget,
    getAutoBudget
  );

  const adapter = useMemo(
    () => createNavigationAdapter(navigation),
    [navigation]
  );
  useLayoutEffect(() => {
    adapter.commit(options, shown, autoBudget);
  });
  useLayoutEffect(() => adapter.dispose, [adapter]);
  return headerItemsResult({ options, shown, autoBudget });
}

/** Keep the options and live callbacks of each navigation object independent. */
function createNavigationAdapter(navigation: HeaderNavigation) {
  let applied = NOTHING_APPLIED;
  const handlers = createHeaderHandlers();
  return {
    commit(
      options: UseSystemHeaderItemsOptions<unknown, object>,
      shown: boolean,
      autoBudget: number | null
    ) {
      handlers.commit(options, shown && (options.enabled ?? true));
      const {
        headerBackVisible = true,
        headerLeftItems,
        headerRightItems,
        maxVerticalItems,
        overflowMenu,
        fallback,
      } = options;
      // Use the source items here. Collapsing a button drops its identifier,
      // which still distinguishes otherwise identical actions in an open menu.
      const key = shown
        ? shapeKey([
            headerBackVisible,
            headerLeftItems,
            headerRightItems,
            maxVerticalItems,
            overflowMenu,
            autoBudget,
          ])
        : shapeKey(fallback);
      if (applied.native === shown && applied.key === key) return;
      if (shown) {
        const { headerLeftItems: left, headerRightItems: right } =
          handlers.items(autoBudget);
        const installed = {
          ...NATIVE_HEADER,
          headerBackVisible,
          unstable_headerRightItems: right ? () => right : undefined,
          unstable_headerLeftItems: left ? () => left : undefined,
        };
        setOptions(navigation, installed);
        applied = {
          native: true,
          keys: new Set([...applied.keys, ...Object.keys(installed)]),
          key,
        };
      } else {
        const given = handlers.fallback();
        setOptions(navigation, fallbackOptions(given, applied));
        applied = {
          native: false,
          keys: new Set(Object.keys(given ?? DEFAULT_FALLBACK)),
          key,
        };
      }
    },
    // The screen can outlive the hook. Leave it on its fallback.
    dispose() {
      handlers.deactivate();
      if (applied.native)
        setOptions(navigation, fallbackOptions(handlers.fallback(), applied));
      applied = NOTHING_APPLIED;
    },
  };
}

/** Sets options on any navigation object: its own option types are only for callers. */
function setOptions(navigation: HeaderNavigation, options: object) {
  (navigation as unknown as { setOptions(options: object): void }).setOptions(
    options
  );
}
