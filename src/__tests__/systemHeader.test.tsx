import {
  StrictMode,
  createRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import { View, type HostInstance } from 'react-native';
import { act, create } from 'react-test-renderer';
import { GranularSafeAreaContext } from '../context';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import { GranularSafeAreaStore } from '../store';
import {
  collapseVerticalHeaderItems,
  shapeKey,
  useSystemHeaderItems,
  verticalHeaderSlotBudget,
  withLatestHandlers,
  type UseSystemHeaderItemsOptions,
  type UseSystemHeaderItemsResult,
} from '../systemHeader';
import type { GranularSafeAreaMetrics } from '../types';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  View: 'View',
  Pressable: 'Pressable',
  Dimensions: {
    get: () => ({ width: 0, height: 0 }),
    addEventListener: () => ({ remove() {} }),
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  initialWindowMetrics: null,
}));

// react-test-renderer is deprecated, but it's the lightest way to run hooks in Jest here.
const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Item = { type: 'button'; label: string; onPress: () => void };

function storeFor(metrics: GranularSafeAreaMetrics) {
  const store = new GranularSafeAreaStore(
    () => null,
    () => {}
  );
  store.publish(
    buildRegions(metrics),
    metrics,
    buildRegions(metrics, { granular: false })
  );
  return store;
}

function Screen({
  navigation,
  options,
  onResult,
}: {
  navigation: { setOptions: jest.Mock };
  options: UseSystemHeaderItemsOptions;
  onResult: (result: UseSystemHeaderItemsResult) => void;
}) {
  onResult(useSystemHeaderItems(navigation, options));
  return null;
}

function setup(
  metrics: GranularSafeAreaMetrics,
  navigation: { setOptions: jest.Mock } = { setOptions: jest.fn() }
) {
  const store = storeFor(metrics);
  const shown = jest.fn();
  let latest!: UseSystemHeaderItemsResult;
  let renderer!: ReturnType<typeof create>;
  const render = (options: UseSystemHeaderItemsOptions | null) =>
    act(() => {
      const element = (
        <GranularSafeAreaContext.Provider value={store}>
          {options ? (
            <Screen
              navigation={navigation}
              options={options}
              onResult={(result) => {
                latest = result;
                shown(result.shown);
              }}
            />
          ) : null}
        </GranularSafeAreaContext.Provider>
      );
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
  return { store, navigation, shown, render, result: () => latest };
}

const lastOptions = (navigation: { setOptions: jest.Mock }) =>
  navigation.setOptions.mock.calls.at(-1)![0] as Record<string, unknown>;

/**
 * A screen in a navigator, with its options worked out as React Navigation 7 does (core's useDescriptors and
 * useNavigationCache): the navigator's `screenOptions`, then the screen's `options`, then everything given to
 * `setOptions`, merged key by key and kept. Each is laid over the last with Object.assign, so `undefined` overrides too.
 */
function navigatorScreen(
  screenOptions: Record<string, unknown>,
  screen: Record<string, unknown>
) {
  let overrides: Record<string, unknown> = {};
  const navigation = {
    setOptions: jest.fn((options: Record<string, unknown>) => {
      overrides = { ...overrides, ...options };
    }),
  };
  const options = (): Record<string, unknown> =>
    Object.assign({}, screenOptions, screen, overrides);
  return { navigation, options };
}

function publish(
  store: GranularSafeAreaStore,
  metrics: GranularSafeAreaMetrics
) {
  act(() =>
    store.publish(
      buildRegions(metrics),
      metrics,
      buildRegions(metrics, { granular: false })
    )
  );
}

describe('useSystemHeaderItems', () => {
  it('uses the screen fallback while floating controls are unrecognized', () => {
    const { navigation, render, shown } = setup({
      ...fixtures.iPhoneDuoOuterPortrait,
      barContainersVisible: true,
      barItemsKnown: false,
      systemBars: [],
    });
    render({
      maxVerticalItems: 'auto',
      headerRightItems: [{ type: 'button', label: 'A', onPress() {} }],
    });
    expect(shown).toHaveBeenLastCalledWith(false);
    expect(lastOptions(navigation)).toEqual({ headerShown: false });
  });

  it('keeps installed custom element callbacks live without installing inline options again', () => {
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    const update = (selected: string) =>
      render({
        headerRightItems: [
          { type: 'custom', element: <View onTouchStart={() => selected} /> },
        ],
      });
    update('a');
    const installed =
      navigation.setOptions.mock.lastCall![0].unstable_headerRightItems()[0]
        .element;
    update('b');
    expect(installed.props.onTouchStart()).toBe('b');
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
  });

  it('transfers a mounted custom item to the new ref', () => {
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    const first = createRef<HostInstance>();
    const second = createRef<HostInstance>();
    const update = (ref: typeof first) =>
      render({
        headerRightItems: [{ type: 'custom', element: <View ref={ref} /> }],
      });
    update(first);
    const installed =
      navigation.setOptions.mock.lastCall![0].unstable_headerRightItems()[0]
        .element;
    let tree!: ReturnType<typeof create>;
    const host = {};
    act(() => {
      tree = create(installed, { createNodeMock: () => host });
    });
    expect(first.current).toBe(host);
    update(second);
    expect(first.current).toBeNull();
    expect(second.current).toBe(host);
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('rerenders mounted fallback content and calls the latest fallback function', () => {
    const { navigation, render } = setup(fixtures.iPhone18ProPortrait);
    const update = (selected: string) =>
      render({
        fallback: {
          headerRight: () => <View onTouchStart={() => selected} />,
          headerTitle: () => selected,
        },
      });
    update('a');
    const installed = navigation.setOptions.mock.lastCall![0];
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(installed.headerRight());
    });
    update('b');
    expect(installed.headerTitle()).toBe('b');
    expect(tree.root.findByType(View).props.onTouchStart()).toBe('b');
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('dispatches the same action after reordering or expanding overflow and ignores disabled or removed actions', () => {
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    const first = jest.fn();
    const next = jest.fn();
    const other = jest.fn();
    const a = { type: 'button' as const, label: 'A', onPress: first };
    const b = { type: 'button' as const, label: 'B', onPress: other };
    render({ maxVerticalItems: 1, headerRightItems: [a, b] });
    const press =
      navigation.setOptions.mock.lastCall![0].unstable_headerRightItems()[0]
        .menu.items[0].onPress;
    render({ headerRightItems: [b, { ...a, onPress: next }] });
    press();
    render({ headerRightItems: [b, { ...a, disabled: true, onPress: next }] });
    press();
    render({ headerRightItems: [b] });
    press();
    expect(first).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });
  it('gives the screen a transparent, empty native header with the items on the iPhone Duo', () => {
    const onPress = jest.fn();
    const { navigation, shown, render } = setup(
      fixtures.iPhoneDuoOuterPortrait
    );
    render({ headerRightItems: [{ type: 'button', label: 'Share', onPress }] });
    expect(shown).toHaveBeenLastCalledWith(true);
    const options = lastOptions(navigation);
    expect(options).toMatchObject({
      headerShown: true,
      headerTransparent: true,
      title: '',
      headerBackVisible: true,
      scrollEdgeEffects: { top: 'hidden' },
    });
    const items = (options.unstable_headerRightItems as () => Item[])();
    expect(items).toEqual([
      { type: 'button', label: 'Share', onPress: expect.any(Function) },
    ]);
    items[0]!.onPress();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('uses the fallback where the system has no place for its controls', () => {
    const { navigation, shown, render } = setup(fixtures.iPhone18ProPortrait);
    render({
      headerRightItems: [{ type: 'button', label: 'Share', onPress() {} }],
    });
    expect(shown).toHaveBeenLastCalledWith(false);
    // Only the fallback: no other key, not even an undefined one, which would override the screen's own options.
    expect(Object.keys(lastOptions(navigation))).toEqual(['headerShown']);
    expect(lastOptions(navigation)).toEqual({ headerShown: false });
  });

  it('applies a fallback of your own, and turns off with enabled', () => {
    const { navigation, shown, render } = setup(
      fixtures.iPhoneDuoOuterPortrait
    );
    render({ enabled: false, fallback: { headerShown: true, title: 'Trip' } });
    expect(shown).toHaveBeenLastCalledWith(false);
    expect(Object.keys(lastOptions(navigation))).toEqual([
      'headerShown',
      'title',
    ]);
    expect(lastOptions(navigation)).toEqual({
      headerShown: true,
      title: 'Trip',
    });
  });

  it('keeps the vertical header when the Duo opens in landscape and switches back for horizontal bars', () => {
    const { store, navigation, shown, render } = setup(
      fixtures.iPhoneDuoOuterPortrait
    );
    render({});
    expect(shown).toHaveBeenLastCalledWith(true);

    // The full-screen inner display still has a column for header items without a visible tab bar.
    const inner = fixtures.iPhoneDuoInnerLandscape;
    publish(store, inner);
    expect(shown).toHaveBeenLastCalledWith(true);
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);

    // A visible horizontal tab bar overrides the column.
    publish(store, {
      ...inner,
      tabBarEdge: 'bottom',
      systemBars: [{ x: 250, y: 585, width: 451, height: 60 }],
    });
    expect(shown).toHaveBeenLastCalledWith(false);
    expect(lastOptions(navigation)).toMatchObject({ headerShown: false });

    publish(store, fixtures.iPhoneDuoInnerPortrait);
    expect(shown).toHaveBeenLastCalledWith(false);
    expect(lastOptions(navigation)).toMatchObject({ headerShown: false });
  });

  it('keeps the outgoing header and its item budget while a swipe reveals temporary bottom tabs', () => {
    const inner = fixtures.iPhoneDuoInnerLandscape;
    const { store, navigation, shown, render } = setup(inner);
    render({
      maxVerticalItems: 'auto',
      headerRightItems: Array.from({ length: 12 }, (_, i): Item => ({
        type: 'button',
        label: `Action ${i}`,
        onPress() {},
      })),
    });
    const items = () =>
      (lastOptions(navigation).unstable_headerRightItems as () => unknown[])();
    expect(items().at(-1)).toMatchObject({ type: 'menu', label: 'More' });
    const slot = store.getBackButtonSlot();
    const bottomTabs = {
      ...inner,
      tabBarEdge: 'bottom',
      tabBarFrame: { x: -285, y: 586, width: 951, height: 83 },
      systemBars: [{ x: 0, y: 586, width: 666, height: 83 }],
      barContainersVisible: true,
    } satisfies GranularSafeAreaMetrics;
    publish(store, { ...bottomTabs, tabBarInTransition: true });
    // The temporary tabs are reported where UIKit draws them, but the column's tab bar line doesn't move.
    expect(store.getSnapshot().systemBars.tabBar).toEqual({
      edge: 'bottom',
      frame: bottomTabs.systemBars[0],
      bottom: 645,
    });
    expect(store.getSnapshot().systemBars.controls?.hasBars).toBe(false);
    expect(store.getBackButtonSlot()).toBe(slot);
    expect(shown).toHaveBeenLastCalledWith(true);
    expect(items().at(-1)).toMatchObject({ type: 'menu', label: 'More' });

    // Canceling the swipe leaves the header untouched. Settled bottom tabs still take precedence.
    publish(store, inner);
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
    publish(store, bottomTabs);
    expect(store.getBackButtonSlot()).toBeNull();
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it('sets the header again only when what it shows changes, and calls the latest handlers', () => {
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    const first = jest.fn();
    const second = jest.fn();
    render({
      headerRightItems: [{ type: 'button', label: 'Share', onPress: first }],
    });
    render({
      headerRightItems: [{ type: 'button', label: 'Share', onPress: second }],
    });
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
    const items = (
      lastOptions(navigation).unstable_headerRightItems as () => Item[]
    )();
    items[0]!.onPress();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    render({
      headerRightItems: [{ type: 'button', label: 'Save', onPress: second }],
    });
    expect(navigation.setOptions).toHaveBeenCalledTimes(2);
  });
  it('sets the header again when a custom element gets new props', () => {
    function Badge(_props: { count: number }) {
      return null;
    }
    const custom = (count: number) =>
      ({
        type: 'custom',
        element: <Badge count={count} />,
      }) as unknown as Item;
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    render({ headerRightItems: [custom(3)] });
    // A new inline element with the same props.
    render({ headerRightItems: [custom(3)] });
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);

    render({ headerRightItems: [custom(4)] });
    expect(navigation.setOptions).toHaveBeenCalledTimes(2);
    const [item] = (
      lastOptions(navigation).unstable_headerRightItems as () => {
        element: ReactElement<{ count: number }>;
      }[]
    )();
    expect(item!.element.props.count).toBe(4);
  });

  it.each([
    ['', false],
    [' under StrictMode', true],
  ])(
    'holds the system header while blurred if enabled flips off on blur, and releases on focus or posture change%s',
    (_name, strict) => {
      const store = storeFor(fixtures.iPhoneDuoOuterPortrait);
      let focused = true;
      const focusListeners = new Set<() => void>();
      const navigation = {
        setOptions: jest.fn(),
        isFocused: () => focused,
        addListener: (event: string, listener: () => void) => {
          if (event === 'focus') focusListeners.add(listener);
          return () => focusListeners.delete(listener);
        },
      };
      const shown = jest.fn();
      let renderer!: ReturnType<typeof create>;
      const render = (
        options: UseSystemHeaderItemsOptions<Item, Record<string, unknown>>
      ) =>
        act(() => {
          const screen: ReactElement = (
            <GranularSafeAreaContext.Provider value={store}>
              <Screen
                navigation={navigation}
                options={options}
                onResult={(result) => shown(result.shown)}
              />
            </GranularSafeAreaContext.Provider>
          );
          const element = strict ? <StrictMode>{screen}</StrictMode> : screen;
          if (renderer) renderer.update(element);
          else renderer = create(element);
        });

      const items: Item[] = [{ type: 'button', label: 'Share', onPress() {} }];
      render({ enabled: true, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(true);
      // StrictMode runs the layout effects twice on mount, so it sets the header more than once then.
      const mountCalls = navigation.setOptions.mock.calls.length;
      expect(lastOptions(navigation)).toMatchObject({
        headerTransparent: true,
      });

      // Route blurs (e.g. pushing another route or opening a modal) and `enabled={isFocused}` flips to false.
      focused = false;
      render({ enabled: false, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(true);
      expect(navigation.setOptions).toHaveBeenCalledTimes(mountCalls);

      // Route regains focus with `enabled={true}`: never flickered or re-set options.
      focused = true;
      render({ enabled: true, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(true);
      expect(navigation.setOptions).toHaveBeenCalledTimes(mountCalls);

      // Blur again, then regain focus while `enabled` stays false -> releases once focused.
      focused = false;
      render({ enabled: false, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(true);
      focused = true;
      act(() => {
        for (const listener of focusListeners) listener();
      });
      expect(shown).toHaveBeenLastCalledWith(false);
      expect(lastOptions(navigation)).toMatchObject({ headerShown: false });

      // Re-enable while focused, then explicitly disable while STILL focused -> releases immediately.
      render({ enabled: true, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(true);
      render({ enabled: false, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(false);

      // Re-enable, blur, and unfold the Duo -> real device posture change still turns `shown` off immediately.
      render({ enabled: true, headerRightItems: items });
      focused = false;
      render({ enabled: false, headerRightItems: items });
      expect(shown).toHaveBeenLastCalledWith(true);
      act(() =>
        store.publish(
          buildRegions(fixtures.iPhoneDuoInnerPortrait),
          fixtures.iPhoneDuoInnerPortrait,
          buildRegions(fixtures.iPhoneDuoInnerPortrait, { granular: false })
        )
      );
      expect(shown).toHaveBeenLastCalledWith(false);
    }
  );
});

describe("useSystemHeaderItems and the screen's own options", () => {
  const share: Item = { type: 'button', label: 'Share', onPress() {} };

  it("leaves the screen's own options alone where it never had the system header", () => {
    const screen = navigatorScreen(
      { headerShown: false },
      {
        title: 'Trip',
        headerStyle: { backgroundColor: 'red' },
        headerBackVisible: false,
      }
    );
    const { render } = setup(fixtures.iPhone18ProPortrait, screen.navigation);
    render({ headerRightItems: [share] });
    expect(screen.options()).toEqual({
      headerShown: false,
      title: 'Trip',
      headerStyle: { backgroundColor: 'red' },
      headerBackVisible: false,
    });
  });

  it("keeps the navigator's headerShown under a fallback of your own without one", () => {
    const screen = navigatorScreen({ headerShown: false }, {});
    const { render } = setup(fixtures.iPhone18ProPortrait, screen.navigation);
    render({ headerRightItems: [share], fallback: { title: 'Trip' } });
    expect(screen.options()).toEqual({ headerShown: false, title: 'Trip' });
  });

  it('resets only what the system header set, going from it to the fallback and back', () => {
    const screen = navigatorScreen(
      { headerShown: false, animation: 'fade' },
      { headerTintColor: 'red' }
    );
    const { store, render } = setup(
      fixtures.iPhoneDuoOuterPortrait,
      screen.navigation
    );
    render({ headerRightItems: [share], fallback: { title: 'Trip' } });
    expect(screen.options()).toMatchObject({
      headerShown: true,
      headerTransparent: true,
      title: '',
      animation: 'fade',
      headerTintColor: 'red',
    });

    // Opened: no place for the system's controls.
    publish(store, fixtures.iPhoneDuoInnerPortrait);
    const fallback = screen.options();
    expect(fallback).toMatchObject({
      // Not given by the fallback, so back to the default fallback's rather than native-stack's default (shown).
      headerShown: false,
      title: 'Trip',
      animation: 'fade',
      headerTintColor: 'red',
    });
    expect(fallback.headerTransparent).toBeUndefined();
    expect(fallback.headerStyle).toBeUndefined();
    expect(fallback.headerBackButtonDisplayMode).toBeUndefined();
    expect(fallback.unstable_headerRightItems).toBeUndefined();

    // Closed again.
    publish(store, fixtures.iPhoneDuoOuterPortrait);
    expect(screen.options()).toMatchObject({
      headerShown: true,
      headerTransparent: true,
      title: '',
      animation: 'fade',
      headerTintColor: 'red',
    });
    expect(
      (screen.options().unstable_headerRightItems as () => Item[])()
    ).toHaveLength(1);
  });

  it('takes the system header off when it unmounts, keeping your own options', () => {
    const screen = navigatorScreen(
      { headerShown: false },
      { headerTintColor: 'red' }
    );
    const { render } = setup(
      fixtures.iPhoneDuoOuterPortrait,
      screen.navigation
    );
    render({ headerRightItems: [share], fallback: { title: 'Trip' } });
    render(null);
    const options = screen.options();
    expect(options).toMatchObject({
      headerShown: false,
      title: 'Trip',
      headerTintColor: 'red',
    });
    expect(options.headerTransparent).toBeUndefined();
    expect(options.unstable_headerRightItems).toBeUndefined();
  });

  it('sets the fallback again only when it changes, resetting what an earlier one set', () => {
    const { navigation, render } = setup(fixtures.iPhone18ProPortrait);
    render({
      headerRightItems: [share],
      fallback: { headerShown: true, title: 'Trip' },
    });
    // The items don't show in the fallback.
    render({
      headerRightItems: [{ ...share, label: 'Send' }],
      fallback: { headerShown: true, title: 'Trip' },
    });
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);

    render({ headerRightItems: [share], fallback: { headerShown: true } });
    expect(navigation.setOptions).toHaveBeenCalledTimes(2);
    expect(Object.keys(lastOptions(navigation)).sort()).toEqual([
      'headerShown',
      'title',
    ]);
    expect(lastOptions(navigation)).toEqual({ headerShown: true });
  });
});

describe('useSystemHeaderItems going away', () => {
  it('takes the native header off when it unmounts while the screen stays', () => {
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    render({
      headerRightItems: [{ type: 'button', label: 'Share', onPress() {} }],
      fallback: { headerShown: true, title: 'Trip' },
    });
    expect(lastOptions(navigation)).toMatchObject({ headerTransparent: true });
    render(null);
    expect(navigation.setOptions).toHaveBeenCalledTimes(2);
    expect(lastOptions(navigation)).toMatchObject({
      headerShown: true,
      title: 'Trip',
      headerTransparent: undefined,
      unstable_headerRightItems: undefined,
    });
  });

  it('leaves the fallback alone when it unmounts without the native header', () => {
    const { navigation, render } = setup(fixtures.iPhone18ProPortrait);
    render({});
    render(null);
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
  });
});

describe('shapeKey', () => {
  it('ignores handlers and sees everything else', () => {
    const a = shapeKey([
      { label: 'A', onPress: () => 1, menu: { items: [{ onPress() {} }] } },
    ]);
    const b = shapeKey([
      { label: 'A', onPress: () => 2, menu: { items: [{ onPress() {} }] } },
    ]);
    expect(a).toBe(b);
    expect(shapeKey([{ label: 'B', onPress: () => 1 }])).not.toBe(a);
  });

  it('describes React elements without walking into them', () => {
    const element = {
      $$typeof: Symbol.for('react.element'),
      type: 'View',
      key: 'x',
      props: {},
    };
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    (element as Record<string, unknown>)._owner = circular;
    expect(shapeKey([{ element }])).toContain('[element View x]');
  });

  it("sees an element's props, but not its handlers or ref", () => {
    function Badge(_props: {
      count: number;
      style?: object;
      onPress?: () => void;
      children?: ReactNode;
    }) {
      return null;
    }
    const key = (element: ReactElement) =>
      shapeKey([{ type: 'custom', element }]);
    const three = key(<Badge count={3} style={{ opacity: 1 }} />);
    expect(key(<Badge count={3} style={{ opacity: 1 }} />)).toBe(three);
    expect(key(<Badge count={4} style={{ opacity: 1 }} />)).not.toBe(three);
    expect(key(<Badge count={3} style={{ opacity: 0.5 }} />)).not.toBe(three);
    expect(
      key(<Badge count={3} style={{ opacity: 1 }} onPress={() => {}} />)
    ).toBe(key(<Badge count={3} style={{ opacity: 1 }} onPress={() => {}} />));

    // Children are elements too.
    const label = (text: string) =>
      key(
        <Badge count={3}>
          <Badge count={1}>{text}</Badge>
        </Badge>
      );
    expect(label('New')).toBe(label('New'));
    expect(label('New')).not.toBe(label('Old'));

    // A ref's `current` changes once mounted, without changing what shows.
    const ref = { current: null as unknown };
    const withRef = key(<View ref={ref as never} />);
    ref.current = { self: ref };
    expect(key(<View ref={ref as never} />)).toBe(withRef);
  });

  it("doesn't throw on props it can't copy", () => {
    class Animated {
      self = this;
    }
    const circular: Record<string, unknown> = { size: 1 };
    circular.self = circular;
    function Icon(_props: Record<string, unknown>) {
      return null;
    }
    const element = (
      <Icon value={new Animated()} data={circular} big={BigInt(1)} />
    );
    expect(shapeKey([{ element }])).toContain('[object Animated]');
    expect(shapeKey([{ element }])).toContain('[circular]');
  });
});

describe('withLatestHandlers', () => {
  it('calls the handler at the same place in the latest items, nested ones too', () => {
    const old = jest.fn();
    const next = jest.fn();
    let latest: unknown[] = [{ menu: { items: [{ onPress: old }] } }];
    const wrapped = withLatestHandlers(latest, () => latest) as {
      menu: { items: { onPress: () => void }[] };
    }[];
    latest = [{ menu: { items: [{ onPress: next }] } }];
    wrapped[0]!.menu.items[0]!.onPress();
    expect(next).toHaveBeenCalledTimes(1);
    expect(old).not.toHaveBeenCalled();
  });
});

describe('vertical overflow support', () => {
  it('reports the current original actions only while auto has no room, even across a held blur', () => {
    const platter = { x: 24, y: 150, width: 48, height: 270 };
    const crowded: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoOuterLandscape,
      tabBarEdge: 'left',
      tabBarFrame: platter,
      systemBars: [platter],
    };
    const navigation = { setOptions: jest.fn(), isFocused: () => false };
    const { store, render, result } = setup(crowded, navigation);
    const left: Item = { type: 'button', label: 'Edit', onPress: jest.fn() };
    const right = {
      type: 'menu' as const,
      label: 'Filter',
      menu: { items: [] },
    };
    const options: UseSystemHeaderItemsOptions = {
      maxVerticalItems: 'auto',
      headerLeftItems: [left, { type: 'spacing', spacing: 4 }],
      headerRightItems: [right],
    };
    render(options);
    expect(result()).toEqual({
      shown: true,
      omittedLeftItems: [left],
      omittedRightItems: [right],
    });
    expect(result().omittedLeftItems[0]).toBe(left);
    expect(result().omittedRightItems[0]).toBe(right);
    const updated = { ...left, onPress: jest.fn() };
    render({ ...options, headerLeftItems: [updated] });
    expect(result().omittedLeftItems[0]).toBe(updated);

    render({ ...options, enabled: false });
    expect(result()).toEqual({
      shown: true,
      omittedLeftItems: [],
      omittedRightItems: [],
    });
    const empty = result().omittedLeftItems;
    render({ ...options, maxVerticalItems: 1 });
    expect(result().omittedLeftItems).toBe(empty);
    expect(result().omittedRightItems).toBe(empty);

    render(options);
    publish(store, fixtures.iPhoneDuoOuterPortrait);
    expect(result()).toEqual({
      shown: true,
      omittedLeftItems: [],
      omittedRightItems: [],
    });
    publish(store, fixtures.iPhone18ProPortrait);
    expect(result()).toEqual({
      shown: false,
      omittedLeftItems: [],
      omittedRightItems: [],
    });
    expect(result().omittedRightItems).toBe(empty);
  });

  it('collapses excess buttons and menus into a trailing overflow menu and preserves latest handlers', () => {
    const a = jest.fn();
    const b1 = jest.fn();
    const b2 = jest.fn();
    const c = jest.fn();
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);

    render({
      maxVerticalItems: 2,
      headerRightItems: [
        { type: 'button', label: 'Search', onPress: a },
        { type: 'button', label: 'Share', onPress: b1 },
        { type: 'button', label: 'Archive', onPress: c },
      ],
    });
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
    const items = (
      lastOptions(navigation).unstable_headerRightItems as () => Record<
        string,
        unknown
      >[]
    )();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ type: 'button', label: 'Search' });
    expect(items[1]).toMatchObject({
      type: 'menu',
      label: 'More',
      icon: { type: 'sfSymbol', name: 'ellipsis' },
      menu: {
        items: [
          { type: 'action', label: 'Share' },
          { type: 'action', label: 'Archive' },
        ],
      },
    });

    // Updating only the handler inside the collapsed overflow menu does NOT re-call setOptions, yet invokes b2.
    render({
      maxVerticalItems: 2,
      headerRightItems: [
        { type: 'button', label: 'Search', onPress: a },
        { type: 'button', label: 'Share', onPress: b2 },
        { type: 'button', label: 'Archive', onPress: c },
      ],
    });
    expect(navigation.setOptions).toHaveBeenCalledTimes(1);
    const menuItems = (items[1]!.menu as { items: { onPress: () => void }[] })
      .items;
    menuItems[0]!.onPress();
    expect(b2).toHaveBeenCalledTimes(1);
    expect(b1).not.toHaveBeenCalled();
  });

  it('supports maxVerticalItems: 1, custom overflowMenu, submenu conversion, and auto slot budget', () => {
    const fn = jest.fn();
    const collapsed = collapseVerticalHeaderItems(
      [
        { type: 'button', label: 'New', selected: true, onPress: fn },
        {
          type: 'menu',
          label: 'Filter',
          menu: { items: [{ type: 'action', label: 'Open', onPress: fn }] },
        },
      ],
      1,
      { label: 'Actions', icon: { type: 'sfSymbol', name: 'ellipsis.circle' } }
    ) as Record<string, unknown>[];
    expect(collapsed).toEqual([
      {
        type: 'menu',
        label: 'Actions',
        icon: { type: 'sfSymbol', name: 'ellipsis.circle' },
        menu: {
          items: [
            { type: 'action', label: 'New', state: 'on', onPress: fn },
            {
              type: 'submenu',
              label: 'Filter',
              items: [{ type: 'action', label: 'Open', onPress: fn }],
            },
          ],
        },
      },
    ]);

    // Stable auto budget in compact landscape with a 4-tab vertical tab bar (space between y=82 and y=232 is 150 pt -> 2 slots - 1 back = 1).
    const compactLandscapeWithTabs: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoOuterLandscape,
      tabBarEdge: 'left',
      tabBarFrame: { x: 24, y: 232, width: 48, height: 200 },
      systemBars: [{ x: 24, y: 232, width: 48, height: 200 }],
    };
    expect(verticalHeaderSlotBudget(compactLandscapeWithTabs, true)).toBe(1);
    expect(verticalHeaderSlotBudget(compactLandscapeWithTabs, false)).toBe(2);

    const { store, navigation, render } = setup(
      fixtures.iPhoneDuoOuterPortraitWithTabBar
    );
    render({
      maxVerticalItems: 'auto',
      headerRightItems: [
        { type: 'button', label: 'One', onPress: fn },
        { type: 'button', label: 'Two', onPress: fn },
        { type: 'button', label: 'Three', onPress: fn },
      ],
    });
    // Portrait with tab bar has 4 slots -> all 3 items stay expanded.
    expect(
      (lastOptions(navigation).unstable_headerRightItems as () => unknown[])()
    ).toHaveLength(3);

    // Rotate to compact landscape with tall tab bar -> collapses automatically to 1 overflow menu.
    act(() =>
      store.publish(
        buildRegions(compactLandscapeWithTabs),
        compactLandscapeWithTabs,
        buildRegions(compactLandscapeWithTabs, { granular: false })
      )
    );
    const landscapeItems = (
      lastOptions(navigation).unstable_headerRightItems as () => Record<
        string,
        unknown
      >[]
    )();
    expect(landscapeItems).toHaveLength(1);
    expect(landscapeItems[0]).toMatchObject({ type: 'menu', label: 'More' });
  });

  it("gives the right side no overflow menu under 'auto' when the left side took the column's only slot", () => {
    const fn = jest.fn();
    // One slot below the back button, above a tall vertical tab bar.
    const compactLandscapeWithTabs: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoOuterLandscape,
      tabBarEdge: 'left',
      tabBarFrame: { x: 24, y: 232, width: 48, height: 200 },
      systemBars: [{ x: 24, y: 232, width: 48, height: 200 }],
    };
    const items = (navigation: ReturnType<typeof setup>['navigation']) =>
      (['unstable_headerLeftItems', 'unstable_headerRightItems'] as const).map(
        (key) =>
          (lastOptions(navigation)[key] as () => Record<string, unknown>[])()
      );
    function Badge() {
      return null;
    }
    const badge = { type: 'custom', element: <Badge /> } as unknown as Item;
    const options = {
      headerLeftItems: [badge],
      headerRightItems: [
        { type: 'button' as const, label: 'R1', onPress: fn },
        { type: 'button' as const, label: 'R2', onPress: fn },
      ],
    };

    // An overflow button would land on the tab bar: the column has no room left for it.
    const auto = setup(compactLandscapeWithTabs);
    auto.render({ maxVerticalItems: 'auto', ...options });
    const [autoLeft, autoRight] = items(auto.navigation);
    expect(autoLeft).toEqual([badge]);
    expect(autoRight).toEqual([]);

    // A number you pass still keeps an overflow menu on each side.
    const capped = setup(compactLandscapeWithTabs);
    capped.render({ maxVerticalItems: 1, ...options });
    const [, cappedRight] = items(capped.navigation);
    expect(cappedRight).toHaveLength(1);
    expect(cappedRight![0]).toMatchObject({ type: 'menu', label: 'More' });
  });

  it('respects maxVerticalItems across combined left and right items when budget >= 2', () => {
    const fn = jest.fn();
    const { navigation, render } = setup(fixtures.iPhoneDuoOuterPortrait);
    render({
      maxVerticalItems: 2,
      headerLeftItems: [
        { type: 'button', label: 'L1', onPress: fn },
        { type: 'button', label: 'L2', onPress: fn },
      ],
      headerRightItems: [
        { type: 'button', label: 'R1', onPress: fn },
        { type: 'button', label: 'R2', onPress: fn },
      ],
    });
    const left = (
      lastOptions(navigation).unstable_headerLeftItems as () => Record<
        string,
        unknown
      >[]
    )();
    const right = (
      lastOptions(navigation).unstable_headerRightItems as () => Record<
        string,
        unknown
      >[]
    )();
    expect(left).toHaveLength(1);
    expect(right).toHaveLength(1);
    expect(left.length + right.length).toBe(2);
  });
});
