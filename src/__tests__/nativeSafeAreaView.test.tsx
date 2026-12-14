// The real components and hooks on the path iOS and Android take: the native views are host components here, so their
// props can be read and their events fired. Host views are measured through `createNodeMock`, the way React Native's
// layout answers `getBoundingClientRect`.
jest.mock('react-native', () => {
  const { createContext, createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, props);
  const flatten = (style: unknown): unknown =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatten))
      : (style ?? undefined);
  return {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten,
      hairlineWidth: 1,
      absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0 },
    },
    Platform: { OS: 'ios' },
    Dimensions: {
      get: () => ({ width: 0, height: 0 }),
      addEventListener: () => ({ remove() {} }),
    },
    I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true },
    ScrollView: { Context: createContext(null) },
  };
});

jest.mock('react-native-safe-area-context', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const SafeAreaInsetsContext = createContext(null);
  const SafeAreaFrameContext = createContext(null);
  return {
    initialWindowMetrics: null,
    SafeAreaInsetsContext,
    SafeAreaFrameContext,
    useSafeAreaInsets: () => useContext(SafeAreaInsetsContext),
    useSafeAreaFrame: () => useContext(SafeAreaFrameContext),
  };
});

/** What the mocked native side was asked to do, and the window metrics it reports. */
const native = {
  windowMetrics: null as string | null,
  windowListener: null as ((metrics: GranularSafeAreaMetrics) => void) | null,
  windowRefreshes: 0,
  providerRefreshes: 0,
};

/** The props each native view with a test ID rendered with last, which is what it's laid out with. */
const mockRendered: Record<string, Record<string, unknown>> = {};

jest.mock('../nativeBridge', () => {
  const { createElement } = jest.requireActual('react');
  const host = (name: string) => (props: Record<string, unknown>) => {
    if (typeof props.testID === 'string') mockRendered[props.testID] = props;
    return createElement(name, props);
  };
  return {
    isNativeModuleAvailable: true,
    NativeProviderView: host('NativeProvider'),
    NativeSafeAreaView: host('NativeSafeArea'),
    AnchorView: host('NativeAnchor'),
    nativeHostsBackButton: true,
    NativeScrollEdgeBleedView: host('View'),
    BackButtonStandIn: () => null,
    canTrackScrollFromJS: false,
    subscribeToScroll: () => () => {},
    scrollAxesOf: () => null,
    refreshNativeProvider: () => {
      native.providerRefreshes++;
    },
    getInitialWindowMetricsJSON: () => native.windowMetrics,
    observeWindowMetrics: (
      listener: (metrics: GranularSafeAreaMetrics) => void
    ) => {
      native.windowListener = listener;
      return () => {
        native.windowListener = null;
      };
    },
    refreshWindowMetrics: () => {
      native.windowRefreshes++;
    },
    getDiagnosticsJSON: () => Promise.resolve(null),
  };
});

import {
  memo,
  Profiler,
  StrictMode,
  useState,
  type Context,
  type ReactElement,
} from 'react';
import { Platform, ScrollView } from 'react-native';
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';
import { GranularSafeAreaContext } from '../context';
import { followWindow } from '../defaultStore';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import { useSafeAreaInsetsFor, useSafeAreaRegions } from '../hooks';
import { SafeAreaScope } from '../SafeAreaScope';
import {
  SafeAreaView,
  useParentSafeArea,
  useSafeAreaStyle,
} from '../SafeAreaView';
import { GranularSafeAreaStore } from '../store';
import type { EdgeInsets, GranularSafeAreaMetrics, Rect } from '../types';

const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

const globals = globalThis as {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
  __DEV__?: boolean;
};
globals.IS_REACT_ACT_ENVIRONMENT = true;
globals.__DEV__ = true;

const duo = fixtures.iPhoneDuoOuterPortrait;
const SCREEN: Rect = { x: 0, y: 0, width: duo.width, height: duo.height };
const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

/** The window the default store starts from. Set before anything reads it. */
native.windowMetrics = JSON.stringify(duo);

/**
 * Where each host view is on screen, by test ID (`probe` for `useSafeAreaStyle`'s): a rectangle, or a function that
 * lays it out.
 */
let rects: Record<string, Rect | (() => Rect)> = {};
const mounted: ReactTestRenderer[] = [];

function render(element: ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element, {
      createNodeMock: (node) => {
        const props = node.props as {
          testID?: string;
          importantForAccessibility?: string;
        };
        const testID =
          props.testID ??
          (props.importantForAccessibility === 'no-hide-descendants'
            ? 'probe'
            : undefined);
        return {
          getBoundingClientRect: () => {
            const rect = testID ? rects[testID] : undefined;
            return (typeof rect === 'function' ? rect() : rect) ?? SCREEN;
          },
        };
      },
    });
  });
  mounted.push(renderer);
  return renderer;
}

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
  rects = {};
});

const isHost = (node: ReactTestInstance, name: string) =>
  (node.type as unknown) === name;

/** The native view of the `SafeAreaView` with `testID`. */
function nativeView(tree: ReactTestRenderer, testID: string) {
  return tree.root.find(
    (node) => isHost(node, 'NativeSafeArea') && node.props.testID === testID
  );
}

/** Sends `insets` from the native side of the view with `testID`, the way it reports them. */
function reportFromNative(
  tree: ReactTestRenderer,
  testID: string,
  insets: EdgeInsets
) {
  act(() => {
    (
      nativeView(tree, testID).props.onInsetsChange as (event: {
        nativeEvent: EdgeInsets;
      }) => void
    )({ nativeEvent: insets });
  });
}

/** The padding (or margin) JS applied on top of the view's own style, if any. */
function applied(tree: ReactTestRenderer, testID: string) {
  const style = nativeView(tree, testID).props.style;
  return Array.isArray(style) ? style[style.length - 1] : undefined;
}

function storeWith(metrics: GranularSafeAreaMetrics) {
  const store = new GranularSafeAreaStore(
    () => SCREEN,
    () => {}
  );
  store.publish(buildRegions(metrics), metrics);
  return store;
}

describe('SafeAreaView on iOS and Android', () => {
  it('measures itself from JS before the first frame, and hands the result to the native side', () => {
    const onInsetsChange = jest.fn();
    const tree = render(
      <SafeAreaView
        testID="view"
        edges={['right', 'bottom']}
        style={{ paddingBottom: 8 }}
        onInsetsChange={onInsetsChange}
      />
    );
    const insets = { top: 0, right: 84, bottom: 34, left: 0 };
    const props = nativeView(tree, 'view').props;
    expect(props.initialInsets).toEqual(insets);
    expect(onInsetsChange).toHaveBeenCalledWith(insets);
    expect(props.style).toEqual([
      { paddingBottom: 8 },
      { paddingRight: 84, paddingBottom: 42 },
    ]);
    // Padding is applied by JS, so the native side reports; the view isn't translated.
    expect(props).toEqual(
      expect.objectContaining({
        reportInsets: true,
        applyOffset: false,
        margins: ZERO,
        paddings: { top: 0, right: 0, bottom: 8, left: 0 },
        edges: 2 + 4,
        granular: false,
        dynamic: false,
        underlying: false,
        ownerId: 0,
        scopeId: 0,
      })
    );
  });

  it('applies what the native side reports from then on', () => {
    const onInsetsChange = jest.fn();
    const tree = render(
      <SafeAreaView
        testID="view"
        edges={['right']}
        onInsetsChange={onInsetsChange}
      />
    );
    reportFromNative(tree, 'view', { top: 0, right: 40, bottom: 0, left: 0 });
    expect(applied(tree, 'view')).toEqual({ paddingRight: 40 });
    expect(onInsetsChange).toHaveBeenLastCalledWith({
      top: 0,
      right: 40,
      bottom: 0,
      left: 0,
    });
  });

  it('applies margins from JS and tells the native side, so it measures without them', () => {
    const tree = render(
      <SafeAreaView testID="view" edges={['right']} mode="margin" />
    );
    const props = nativeView(tree, 'view').props;
    expect(props.margins).toEqual({ top: 0, right: 84, bottom: 0, left: 0 });
    expect(props.style).toEqual([undefined, { marginRight: 84 }]);
    expect(props.paddings).toEqual(ZERO);
    expect(props.reportInsets).toBe(true);
  });

  it('lets the native side translate the view in offset mode, and only asks it to report for onInsetsChange', () => {
    const tree = render(
      <SafeAreaView testID="view" edges={['right']} mode="offset" />
    );
    const props = nativeView(tree, 'view').props;
    expect(props.applyOffset).toBe(true);
    expect(props.reportInsets).toBe(false);
    expect(props.style).toBeUndefined();
    expect(props.initialInsets).toEqual({
      top: 0,
      right: 84,
      bottom: 0,
      left: 0,
    });
    const reporting = render(
      <SafeAreaView
        testID="reporting"
        edges={['right']}
        mode="offset"
        onInsetsChange={() => {}}
      />
    );
    expect(nativeView(reporting, 'reporting').props.reportInsets).toBe(true);
  });

  it("hands the regions over with avoid and spacing applied, and the probe of useSafeAreaStyle the root's correction", () => {
    let style!: ReturnType<typeof useSafeAreaStyle>;
    function Button() {
      style = useSafeAreaStyle({ edges: ['right'], mode: 'margin' });
      return style.probe;
    }
    rects = { pill: { x: 380, y: 40, width: 60, height: 30 } };
    const tree = render(
      <>
        <SafeAreaView
          testID="pill"
          tracking="regions"
          edges={['right']}
          avoid={['status']}
          spacing={4}
        />
        <Button />
      </>
    );
    const regions = nativeView(tree, 'pill').props.regions as {
      x: number;
      width: number;
    }[];
    expect(regions).toEqual([
      expect.objectContaining({ x: 378, width: 92, edge: 2, owner: 0 }),
    ]);
    const probe = tree.root.find(
      (node) =>
        isHost(node, 'NativeSafeArea') && node.props.testID === undefined
    );
    expect(probe.props.margins).toEqual({
      top: 0,
      right: 84,
      bottom: 0,
      left: 0,
    });
    expect(style.style).toEqual({ marginRight: 84 });
  });

  it('hands the native view a spacing below 0 or not a finite number as none, and keeps its edges additive', () => {
    rects = { pill: { x: 380, y: 40, width: 60, height: 30 } };
    for (const spacing of [-4, NaN, Infinity]) {
      const tree = render(
        <SafeAreaView
          testID="pill"
          edges={['right']}
          spacing={spacing}
          style={{ paddingRight: 8 }}
        />
      );
      expect(nativeView(tree, 'pill').props.spacing).toBe(0);
      // Additive, as without spacing: the 58 pt overlap goes on top of the view's own padding.
      expect(nativeView(tree, 'pill').props.style).toEqual([
        { paddingRight: 8 },
        { paddingRight: 66 },
      ]);
      act(() => tree.unmount());
    }
  });

  it('takes a region other views avoid when the native side says where an accessory is drawn, and gives it back', () => {
    const kinds = jest.fn();
    function Regions() {
      kinds(
        useSafeAreaRegions().filter((region) => region.kind === 'accessory')
      );
      return null;
    }
    const scope = (show: boolean) => (
      <SafeAreaScope mock={duo}>
        <Regions />
        {show ? (
          <SafeAreaView testID="bar" accessory mode="none" edges={[]} />
        ) : null}
      </SafeAreaScope>
    );
    const tree = render(scope(true));
    const props = nativeView(tree, 'bar').props;
    expect(props.ownerId).toBeLessThan(0);
    const frame = { x: 12, y: 600, width: 442, height: 78 };
    act(() =>
      (props.onAccessoryChange as (event: unknown) => void)({
        nativeEvent: { visible: true, ...frame },
      })
    );
    expect(kinds).toHaveBeenLastCalledWith([
      expect.objectContaining({
        kind: 'accessory',
        edge: 'bottom',
        frame,
        owner: props.ownerId,
      }),
    ]);
    act(() =>
      (nativeView(tree, 'bar').props.onAccessoryChange as (e: unknown) => void)(
        { nativeEvent: { visible: false, x: 0, y: 0, width: 0, height: 0 } }
      )
    );
    expect(kinds).toHaveBeenLastCalledWith([]);
    act(() =>
      (nativeView(tree, 'bar').props.onAccessoryChange as (e: unknown) => void)(
        { nativeEvent: { visible: true, ...frame } }
      )
    );
    expect(kinds.mock.lastCall![0]).toHaveLength(1);
    // Unmounting it takes the region away too.
    act(() => tree.update(scope(false)));
    expect(kinds).toHaveBeenLastCalledWith([]);
  });

  it('passes its host view to every kind of ref, and calls a ref callback cleanup instead of the ref with null', () => {
    const events: string[] = [];
    const withCleanup = (node: unknown) => {
      events.push(node ? 'attach' : 'null');
      return () => {
        events.push('cleanup');
      };
    };
    const plain = jest.fn();
    const object: { current: unknown } = { current: null };
    const tree = render(
      <>
        <SafeAreaView testID="cleanup" ref={withCleanup} />
        <SafeAreaView testID="plain" ref={plain} />
        <SafeAreaView testID="object" ref={object as never} />
      </>
    );
    expect(events).toEqual(['attach']);
    expect(plain).toHaveBeenCalledWith(
      expect.objectContaining({ getBoundingClientRect: expect.any(Function) })
    );
    expect(object.current).toEqual(
      expect.objectContaining({ getBoundingClientRect: expect.any(Function) })
    );
    act(() => tree.unmount());
    expect(events).toEqual(['attach', 'cleanup']);
    expect(plain).toHaveBeenLastCalledWith(null);
    expect(object.current).toBeNull();
  });

  it('lets go of the store when it unmounts', () => {
    const store = storeWith(duo);
    const subscribe = store.subscribe;
    let listening = 0;
    store.subscribe = (listener) => {
      listening++;
      const unsubscribe = subscribe(listener);
      return () => {
        listening--;
        unsubscribe();
      };
    };
    function Styled() {
      return useSafeAreaStyle({ tracking: 'dynamic' }).probe;
    }
    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <SafeAreaView testID="plain" />
        <SafeAreaView testID="dynamic" tracking="dynamic" />
        <SafeAreaView testID="bar" accessory mode="none" edges={[]} />
        <Styled />
      </GranularSafeAreaContext.Provider>
    );
    const owner = nativeView(tree, 'bar').props.ownerId as number;
    act(() =>
      (nativeView(tree, 'bar').props.onAccessoryChange as (e: unknown) => void)(
        { nativeEvent: { visible: true, x: 0, y: 600, width: 466, height: 78 } }
      )
    );
    expect(listening).toBeGreaterThan(0);
    expect(store.getAccessoryNode(owner)).toBeDefined();
    act(() => tree.unmount());
    expect(listening).toBe(0);
    expect(store.getAccessory(owner)).toBeUndefined();
    expect(store.getAccessoryNode(owner)).toBeUndefined();
  });

  it('measures and cleans up the same way under StrictMode', () => {
    const onInsetsChange = jest.fn();
    const scoped = jest.fn();
    const kinds = jest.fn();
    function Regions() {
      kinds(
        useSafeAreaRegions().filter((region) => region.kind === 'accessory')
      );
      return null;
    }
    const app = (showBar: boolean) => (
      <StrictMode>
        <SafeAreaView
          testID="view"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        />
        <SafeAreaScope mock={duo}>
          <Regions />
          <SafeAreaView
            testID="scoped"
            edges={['right']}
            onInsetsChange={scoped}
          />
          {showBar ? (
            <SafeAreaView testID="bar" accessory mode="none" edges={[]} />
          ) : null}
        </SafeAreaScope>
      </StrictMode>
    );
    const tree = render(app(true));
    const right84 = { top: 0, right: 84, bottom: 0, left: 0 };
    expect(applied(tree, 'view')).toEqual({ paddingRight: 84 });
    expect(onInsetsChange).toHaveBeenCalledTimes(1);
    expect(onInsetsChange).toHaveBeenLastCalledWith(right84);
    expect(applied(tree, 'scoped')).toEqual({ paddingRight: 84 });
    expect(scoped).toHaveBeenCalledTimes(1);
    expect(scoped).toHaveBeenLastCalledWith(right84);

    act(() =>
      (nativeView(tree, 'bar').props.onAccessoryChange as (e: unknown) => void)(
        { nativeEvent: { visible: true, x: 0, y: 600, width: 466, height: 78 } }
      )
    );
    expect(kinds.mock.lastCall![0]).toHaveLength(1);
    act(() => tree.update(app(false)));
    expect(kinds).toHaveBeenLastCalledWith([]);
  });
});

describe('the insets a view hands its content on iOS and Android', () => {
  it('leaves nothing for the content to apply when the view applied its insets itself', () => {
    const seen = jest.fn();
    function Content({ name }: { name: string }) {
      seen(name, useParentSafeArea({ paddingHorizontal: 16 }));
      return null;
    }
    render(
      <>
        <SafeAreaView edges={['right']}>
          <Content name="padding" />
        </SafeAreaView>
        <SafeAreaView edges={['right']} mode="margin">
          {({ style }) => {
            seen('margin child', style());
            return <Content name="margin" />;
          }}
        </SafeAreaView>
        <SafeAreaView edges={['right']} mode="none">
          <Content name="none" />
        </SafeAreaView>
      </>
    );
    const last = (name: string) =>
      seen.mock.calls.filter((call) => call[0] === name).at(-1)![1];
    const insets = { top: 0, right: 84, bottom: 0, left: 0 };
    expect(last('padding')).toEqual({ insets, style: null });
    expect(last('margin')).toEqual({ insets, style: null });
    expect(last('margin child')).toBeNull();
    expect(last('none')).toEqual({ insets, style: { paddingRight: 100 } });
  });
});

describe('the first frame on iOS and Android', () => {
  const right84 = { top: 0, right: 84, bottom: 0, left: 0 };

  it('measures a view inside a SafeAreaScope that mounts with it', () => {
    const onInsetsChange = jest.fn();
    const tree = render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView
          testID="view"
          tracking="regions"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        />
      </SafeAreaScope>
    );
    expect(nativeView(tree, 'view').props.initialInsets).toEqual(right84);
    expect(applied(tree, 'view')).toEqual({ paddingRight: 84 });
    expect(onInsetsChange).toHaveBeenCalledWith(right84);
  });

  it('measures a view again once the view around it applied its padding, until the native side reports', () => {
    // The inner view fills the outer one's content box.
    const outerPadding = () => {
      const style = mockRendered.outer?.style;
      const last = Array.isArray(style) ? style[style.length - 1] : undefined;
      return (last as { paddingRight?: number } | undefined)?.paddingRight ?? 0;
    };
    rects = {
      inner: () => ({
        x: 0,
        y: 0,
        width: duo.width - outerPadding(),
        height: duo.height,
      }),
    };
    const onInsetsChange = jest.fn();
    const tree = render(
      <SafeAreaView testID="outer" edges={['right']}>
        <SafeAreaView
          testID="inner"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        />
      </SafeAreaView>
    );
    expect(applied(tree, 'outer')).toEqual({ paddingRight: 84 });
    expect(nativeView(tree, 'inner').props.initialInsets).toEqual(ZERO);
    expect(applied(tree, 'inner')).toBeUndefined();
    expect(onInsetsChange).toHaveBeenLastCalledWith(ZERO);

    // Once the native side has reported, it's the one that measures: the outer view changing doesn't make JS
    // measure the inner one again.
    reportFromNative(tree, 'inner', ZERO);
    reportFromNative(tree, 'outer', { top: 0, right: 40, bottom: 0, left: 0 });
    expect(applied(tree, 'outer')).toEqual({ paddingRight: 40 });
    expect(nativeView(tree, 'inner').props.initialInsets).toEqual(ZERO);
  });

  it('leaves measuring to the native side once the turn it mounted in is over', async () => {
    const store = new GranularSafeAreaStore(
      () => SCREEN,
      () => {}
    );
    const onInsetsChange = jest.fn();
    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <SafeAreaView
          testID="view"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        />
      </GranularSafeAreaContext.Provider>
    );
    expect(onInsetsChange).not.toHaveBeenCalled();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => store.publish(buildRegions(duo), duo));
    expect(onInsetsChange).not.toHaveBeenCalled();
    expect(nativeView(tree, 'view').props.initialInsets).toEqual(ZERO);
  });
});

describe('onInsetsChange and re-renders on iOS and Android', () => {
  const right84 = { top: 0, right: 84, bottom: 0, left: 0 };

  it('calls onInsetsChange only when the insets change, though the native side repeats what JS measured', () => {
    const onInsetsChange = jest.fn();
    const styleChange = jest.fn();
    function Styled() {
      return useSafeAreaStyle({
        edges: ['right'],
        onInsetsChange: styleChange,
      }).probe;
    }
    const tree = render(
      <>
        <SafeAreaView
          testID="view"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        />
        <Styled />
      </>
    );
    expect(onInsetsChange).toHaveBeenCalledTimes(1);
    expect(styleChange).toHaveBeenCalledTimes(1);
    reportFromNative(tree, 'view', right84);
    const probe = tree.root.find(
      (node) =>
        isHost(node, 'NativeSafeArea') && node.props.testID === undefined
    );
    act(() =>
      (probe.props.onInsetsChange as (event: unknown) => void)({
        nativeEvent: right84,
      })
    );
    expect(onInsetsChange).toHaveBeenCalledTimes(1);
    expect(styleChange).toHaveBeenCalledTimes(1);
    reportFromNative(tree, 'view', ZERO);
    expect(onInsetsChange).toHaveBeenCalledTimes(2);
    expect(onInsetsChange).toHaveBeenLastCalledWith(ZERO);
  });

  it('renders once on mount where there is nothing to avoid', () => {
    rects = { view: { x: 0, y: 300, width: 300, height: 44 } };
    const renders = jest.fn();
    const tree = render(
      <SafeAreaView testID="view" edges={['left']}>
        {({ insets }) => {
          renders(insets);
          return null;
        }}
      </SafeAreaView>
    );
    expect(renders).toHaveBeenCalledTimes(1);
    expect(nativeView(tree, 'view').props.initialInsets).toEqual(ZERO);
  });

  it("doesn't re-render a view the native side translates, but still calls its onInsetsChange", () => {
    const onInsetsChange = jest.fn();
    const renders = jest.fn();
    const tree = render(
      <SafeAreaView
        testID="view"
        edges={['right']}
        mode="offset"
        onInsetsChange={onInsetsChange}
      >
        {({ insets }) => {
          renders(insets);
          return null;
        }}
      </SafeAreaView>
    );
    const count = renders.mock.calls.length;
    reportFromNative(tree, 'view', { top: 0, right: 30, bottom: 0, left: 0 });
    reportFromNative(tree, 'view', { top: 0, right: 60, bottom: 0, left: 0 });
    expect(renders).toHaveBeenCalledTimes(count);
    expect(onInsetsChange.mock.calls).toEqual([
      [right84],
      [{ top: 0, right: 30, bottom: 0, left: 0 }],
      [{ top: 0, right: 60, bottom: 0, left: 0 }],
    ]);
    // Out of offset mode, it applies the latest.
    act(() =>
      tree.update(
        <SafeAreaView
          testID="view"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        />
      )
    );
    expect(applied(tree, 'view')).toEqual({ paddingRight: 60 });
  });

  it("doesn't re-render the views inside a padded view when its insets change", async () => {
    const renders = jest.fn();
    const Row = memo(function ListRow() {
      return (
        <Profiler id="row" onRender={renders}>
          <SafeAreaView edges={['right']}>
            <SafeAreaView edges={['left']} />
          </SafeAreaView>
        </Profiler>
      );
    });
    const tree = render(
      <SafeAreaView testID="list" edges={['bottom']}>
        <Row />
        <Row />
        <Row />
      </SafeAreaView>
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    renders.mockClear();
    for (const bottom of [10, 20, 30]) {
      reportFromNative(tree, 'list', { top: 0, right: 0, bottom, left: 0 });
    }
    expect(applied(tree, 'list')).toEqual({ paddingBottom: 30 });
    expect(renders).not.toHaveBeenCalled();
  });
});

describe('content-sized views on iOS and Android', () => {
  /** The right padding JS applied to the view with `testID`, as it was last rendered. */
  const paddingRightOf = (testID: string) => {
    const style = mockRendered[testID]?.style;
    const last = Array.isArray(style) ? style[style.length - 1] : undefined;
    return (last as { paddingRight?: number } | undefined)?.paddingRight ?? 0;
  };

  it('keeps the padding of a view sized by its content instead of chasing it, and warns', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    // A pill as wide as its content plus its padding, starting left of the status cluster (x 382).
    rects = {
      pill: () => ({
        x: 330,
        y: 40,
        width: 60 + paddingRightOf('pill'),
        height: 30,
      }),
      fixed: { x: 330, y: 100, width: 60, height: 30 },
    };
    const tree = render(
      <>
        <SafeAreaView testID="pill" tracking="regions" edges={['right']} />
        <SafeAreaView testID="fixed" tracking="regions" edges={['right']} />
      </>
    );
    expect(applied(tree, 'pill')).toEqual({ paddingRight: 8 });
    // Grown by its padding, it overlaps the cluster by 16 now, and the native side says so.
    reportFromNative(tree, 'pill', { top: 0, right: 16, bottom: 0, left: 0 });
    expect(applied(tree, 'pill')).toEqual({ paddingRight: 8 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('sized by its content');
    // A view that doesn't grow with its padding takes what the native side reports.
    reportFromNative(tree, 'fixed', { top: 0, right: 16, bottom: 0, left: 0 });
    expect(applied(tree, 'fixed')).toEqual({ paddingRight: 16 });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('keeps the padding of a useSafeAreaStyle root sized by its content the same way', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let padding = 0;
    // The probe fills a pill as wide as its content plus the padding the hook gives it.
    rects = {
      probe: () => ({ x: 330, y: 40, width: 60 + padding, height: 30 }),
    };
    function Pill() {
      const safeArea = useSafeAreaStyle({
        tracking: 'regions',
        edges: ['right'],
      });
      padding =
        (safeArea.style as { paddingRight?: number } | null)?.paddingRight ?? 0;
      return safeArea.probe;
    }
    const tree = render(<Pill />);
    expect(padding).toBe(8);
    const probe = tree.root.find(
      (node) =>
        isHost(node, 'NativeSafeArea') && node.props.testID === undefined
    );
    act(() =>
      (probe.props.onInsetsChange as (event: unknown) => void)({
        nativeEvent: { top: 0, right: 16, bottom: 0, left: 0 },
      })
    );
    expect(padding).toBe(8);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('takes every report from a view moving as fast as its padding changes, which keeps its size', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    // A badge sliding 4 pt into the status cluster (x 382) between reports.
    let x = 324;
    rects = { badge: () => ({ x, y: 40, width: 60, height: 30 }) };
    const tree = render(
      <SafeAreaView testID="badge" tracking="dynamic" edges={['right']} />
    );
    expect(applied(tree, 'badge')).toEqual({ paddingRight: 2 });
    for (const right of [6, 10, 14]) {
      x += 4;
      reportFromNative(tree, 'badge', { top: 0, right, bottom: 0, left: 0 });
      expect(applied(tree, 'badge')).toEqual({ paddingRight: right });
    }
    // And back out again.
    for (const right of [10, 6, 2]) {
      x -= 4;
      reportFromNative(tree, 'badge', { top: 0, right, bottom: 0, left: 0 });
      expect(applied(tree, 'badge')).toEqual({ paddingRight: right });
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

const ScrollViewContext = (
  ScrollView as unknown as {
    Context: Context<{ horizontal: boolean } | null>;
  }
).Context;

describe('tracking and scroll edge policy', () => {
  it('uses the same defaults in JS and native for unrecognized JavaScript options', () => {
    const tree = render(
      <ScrollViewContext.Provider value={{ horizontal: true }}>
        <SafeAreaScope mock={duo} defaults={{ edges: ['right'] }}>
          {/* @ts-expect-error A JavaScript caller supplied unknown options. */}
          <SafeAreaView testID="static" tracking="typo" scrollEdges="typo" />
          {/* @ts-expect-error Unknown scroll policies must preserve the dynamic exception. */}
          <SafeAreaView testID="badge" tracking="dynamic" scrollEdges="typo" />
        </SafeAreaScope>
      </ScrollViewContext.Provider>
    );
    expect(nativeView(tree, 'static').props).toMatchObject({
      dynamic: false,
      granular: false,
      edges: 2,
      initialInsets: ZERO,
    });
    expect(nativeView(tree, 'badge').props).toMatchObject({
      dynamic: true,
      granular: true,
      edges: 2,
      initialInsets: { right: 84 },
    });
  });

  it('passes inherited choices and explicit overrides to the initial and native measurements', () => {
    function Probe() {
      return useSafeAreaStyle({ scrollEdges: 'avoid' }).probe;
    }
    const tree = render(
      <ScrollViewContext.Provider value={{ horizontal: true }}>
        <SafeAreaScope
          mock={duo}
          defaults={{
            tracking: 'dynamic',
            edges: ['right'],
            scrollEdges: 'ignore',
          }}
        >
          <SafeAreaView testID="ignored" />
          <SafeAreaView testID="auto" scrollEdges="auto" />
          <SafeAreaView
            testID="static"
            tracking="regions"
            scrollEdges="avoid"
          />
          <Probe />
        </SafeAreaScope>
      </ScrollViewContext.Provider>
    );
    const ignored = nativeView(tree, 'ignored').props;
    expect(ignored).toMatchObject({
      dynamic: true,
      granular: true,
      edges: 34,
      initialInsets: ZERO,
    });
    expect(ignored).not.toHaveProperty('tracking');
    expect(ignored).not.toHaveProperty('scrollEdges');
    expect(nativeView(tree, 'auto').props).toMatchObject({
      dynamic: true,
      edges: 2,
      initialInsets: { right: 84 },
    });
    expect(nativeView(tree, 'static').props).toMatchObject({
      dynamic: false,
      granular: true,
      edges: 18,
      initialInsets: { right: 84 },
    });
    const probe = tree.root.find(
      (node) =>
        isHost(node, 'NativeSafeArea') && node.props.testID === undefined
    );
    expect(probe.props).toMatchObject({
      dynamic: true,
      edges: 18,
      initialInsets: { right: 84 },
    });
  });
  it('uses the supplied placement for dynamic scrolling, without subscribing to host motion', () => {
    const store = storeWith(duo);
    const seen = jest.fn();
    function Row({ top }: { top: number }) {
      const rect = { top, height: 40 };
      const options = {
        edges: ['right'],
        scrollable: 'horizontal',
        tracking: 'dynamic',
      } as const;
      seen({
        auto: useSafeAreaInsetsFor(rect, options).right,
        ignore: useSafeAreaInsetsFor(rect, {
          ...options,
          scrollEdges: 'ignore',
        }).right,
        avoid: useSafeAreaInsetsFor(rect, {
          ...options,
          scrollEdges: 'avoid',
          tracking: 'regions',
        }).right,
      });
      return null;
    }
    const row = (top: number) => (
      <GranularSafeAreaContext.Provider value={store}>
        <Row top={top} />
      </GranularSafeAreaContext.Provider>
    );
    const tree = render(row(10));
    expect(seen).toHaveBeenLastCalledWith({ auto: 84, ignore: 0, avoid: 84 });
    act(() => tree.update(row(300)));
    expect(seen).toHaveBeenLastCalledWith({ auto: 0, ignore: 0, avoid: 84 });
  });
});

describe('refreshing on iOS and Android', () => {
  it('asks the native side to re-read the system UI when views mount, except for rows of a scroll view', () => {
    jest.useFakeTimers();
    try {
      const refresh = jest.fn();
      const store = new GranularSafeAreaStore(() => SCREEN, refresh);
      store.publish(buildRegions(duo), duo);
      const rows = (count: number) => (
        <GranularSafeAreaContext.Provider value={store}>
          <ScrollViewContext.Provider value={{ horizontal: false }}>
            {Array.from({ length: count }, (_, i) => (
              <SafeAreaView key={i} edges={['right']} />
            ))}
          </ScrollViewContext.Provider>
        </GranularSafeAreaContext.Provider>
      );
      const tree = render(rows(10));
      act(() => jest.advanceTimersByTime(1000));
      act(() => tree.update(rows(20)));
      act(() => jest.advanceTimersByTime(1000));
      expect(refresh).not.toHaveBeenCalled();

      // A screen: one refresh for all its views, right away.
      render(
        <GranularSafeAreaContext.Provider value={store}>
          <SafeAreaView edges={['top']} />
          <SafeAreaView edges={['bottom']} />
        </GranularSafeAreaContext.Provider>
      );
      act(() => jest.advanceTimersByTime(0));
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('regions on iOS and Android', () => {
  it('re-renders a view only when the regions it avoids change', () => {
    const plain = jest.fn();
    const avoiding = jest.fn();
    const tree = render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView testID="plain" avoid={['inset', 'status']}>
          {() => {
            plain();
            return null;
          }}
        </SafeAreaView>
        <SafeAreaView testID="avoiding">
          {() => {
            avoiding();
            return null;
          }}
        </SafeAreaView>
        <SafeAreaView testID="bar" accessory mode="none" edges={[]} />
      </SafeAreaScope>
    );
    // Finish the initial JS measurements. A native report may change insets, a new payload alone must not.
    reportFromNative(tree, 'plain', ZERO);
    reportFromNative(tree, 'avoiding', ZERO);
    const originalHost = mockRendered.plain;
    const regions = nativeView(tree, 'plain').props.regions;
    const counts = {
      plain: plain.mock.calls.length,
      avoiding: avoiding.mock.calls.length,
    };
    for (let y = 500; y < 510; y++) {
      act(() =>
        (
          nativeView(tree, 'bar').props.onAccessoryChange as (
            event: unknown
          ) => void
        )({ nativeEvent: { visible: true, x: 0, y, width: 466, height: 78 } })
      );
    }
    expect(plain).toHaveBeenCalledTimes(counts.plain);
    expect(mockRendered.plain).toBe(originalHost);
    expect(nativeView(tree, 'plain').props.regions).toBe(regions);
    // The native host gets every frame, while the child sees unchanged insets.
    expect(avoiding).toHaveBeenCalledTimes(counts.avoiding);
    expect(nativeView(tree, 'avoiding').props.regions).toContainEqual(
      expect.objectContaining({ y: 509, owner: expect.any(Number) })
    );
  });
});

describe('useSafeAreaInsetsFor', () => {
  it('gives the insets at a placement, and updates only when they change', () => {
    const store = storeWith(duo);
    const seen = jest.fn();
    let setTop!: (top: number) => void;
    function Header() {
      const [top, set] = useState(0);
      setTop = set;
      seen(useSafeAreaInsetsFor({ top, height: 56 }, { tracking: 'regions' }));
      return null;
    }
    render(
      <GranularSafeAreaContext.Provider value={store}>
        <Header />
      </GranularSafeAreaContext.Provider>
    );
    // A header across the top overlaps the status cluster in the column.
    expect(seen).toHaveBeenLastCalledWith({
      top: 0,
      right: 84,
      bottom: 0,
      left: 0,
    });
    const first = seen.mock.lastCall![0];
    // Below the cluster, in the free stretch of the column: nothing to avoid.
    act(() => setTop(300));
    expect(seen).toHaveBeenLastCalledWith(ZERO);
    const clear = seen.mock.lastCall![0];
    act(() => setTop(310));
    // The same insets keep the same object.
    expect(seen.mock.lastCall![0]).toBe(clear);
    act(() => setTop(0));
    expect(seen.mock.lastCall![0]).toEqual(first);
    // New metrics are picked up.
    const calls = seen.mock.calls.length;
    act(() =>
      store.publish(
        buildRegions(fixtures.iPhone18ProPortrait),
        fixtures.iPhone18ProPortrait
      )
    );
    expect(seen.mock.calls.length).toBeGreaterThan(calls);
    expect(seen.mock.lastCall![0]).toEqual(
      expect.objectContaining({ right: 0, left: 0 })
    );
  });

  it('avoids whole bands by default, leaves scrolling edges to the scroll view, and gives zeros without metrics', () => {
    const store = storeWith(duo);
    const seen = jest.fn();
    function Probe() {
      seen({
        bands: useSafeAreaInsetsFor({ top: 300, height: 56 }),
        scrolling: useSafeAreaInsetsFor(
          { top: 0, height: 56 },
          { tracking: 'regions', scrollable: 'horizontal', edges: ['right'] }
        ),
      });
      return null;
    }
    render(
      <GranularSafeAreaContext.Provider value={store}>
        <Probe />
      </GranularSafeAreaContext.Provider>
    );
    expect(seen).toHaveBeenLastCalledWith({
      bands: { top: 0, right: 84, bottom: 0, left: 0 },
      scrolling: ZERO,
    });

    const empty = new GranularSafeAreaStore(
      () => null,
      () => {}
    );
    const none = jest.fn();
    function Empty() {
      none(useSafeAreaInsetsFor());
      return null;
    }
    render(
      <GranularSafeAreaContext.Provider value={empty}>
        <Empty />
      </GranularSafeAreaContext.Provider>
    );
    expect(none).toHaveBeenLastCalledWith(ZERO);
  });
});

describe('SafeAreaScope on iOS and Android', () => {
  /** Sends `metrics` from the native provider of the scope with `testID`. */
  function reportMetrics(
    tree: ReactTestRenderer,
    testID: string,
    metrics: GranularSafeAreaMetrics
  ) {
    const provider = tree.root.find(
      (node) => isHost(node, 'NativeProvider') && node.props.testID === testID
    );
    act(() =>
      (provider.props.onMetricsChange as (event: unknown) => void)({
        nativeEvent: { payload: JSON.stringify(metrics) },
      })
    );
  }

  function Regions({ seen }: { seen: jest.Mock }) {
    seen(useSafeAreaRegions());
    return null;
  }

  it('starts from the window and follows what its native view reports', () => {
    const seen = jest.fn();
    const tree = render(
      <SafeAreaScope testID="scope">
        <Regions seen={seen} />
      </SafeAreaScope>
    );
    // Before its own view reports: the window's.
    expect(seen).toHaveBeenLastCalledWith(buildRegions(duo));
    const pro = fixtures.iPhone18ProPortrait;
    reportMetrics(tree, 'scope', pro);
    expect(seen).toHaveBeenLastCalledWith(buildRegions(pro));
  });

  it('starts from the window as it is now, after a rotation', () => {
    const landscape = fixtures.iPhoneDuoOuterLandscape;
    const stop = followWindow();
    act(() => native.windowListener!(landscape));
    try {
      rects = {
        scope: { x: 0, y: 0, width: landscape.width, height: landscape.height },
      };
      const seen = jest.fn();
      render(
        <SafeAreaScope testID="scope">
          <Regions seen={seen} />
        </SafeAreaScope>
      );
      expect(seen).toHaveBeenLastCalledWith(buildRegions(landscape));
    } finally {
      act(() => native.windowListener!(duo));
      stop();
    }
  });

  it('pauses while inactive, and refreshes when active again', () => {
    const seen = jest.fn();
    const scope = (active: boolean) => (
      <SafeAreaScope testID="scope" active={active}>
        <Regions seen={seen} />
      </SafeAreaScope>
    );
    const tree = render(scope(true));
    const pro = fixtures.iPhone18ProPortrait;
    reportMetrics(tree, 'scope', pro);
    act(() => tree.update(scope(false)));
    expect(mockRendered.scope?.paused).toBe(true);
    const refreshes = native.providerRefreshes;
    reportMetrics(tree, 'scope', duo);
    expect(seen).toHaveBeenLastCalledWith(buildRegions(pro));
    act(() => tree.update(scope(true)));
    expect(native.providerRefreshes).toBe(refreshes + 1);
    expect(mockRendered.scope?.paused).toBe(false);
    // The native view only reports changes: what it reported while paused is where it is.
    expect(seen).toHaveBeenLastCalledWith(buildRegions(duo));
  });

  it("doesn't re-render for the native view's reports while mocked, and follows them once it isn't", () => {
    const seen = jest.fn();
    const commits = jest.fn();
    const scope = (mock: GranularSafeAreaMetrics | null) => (
      <Profiler id="scope" onRender={commits}>
        <SafeAreaScope testID="scope" mock={mock}>
          <Regions seen={seen} />
        </SafeAreaScope>
      </Profiler>
    );
    const tree = render(scope(duo));
    expect(seen).toHaveBeenLastCalledWith(buildRegions(duo));
    const count = commits.mock.calls.length;
    const pro = fixtures.iPhone18ProPortrait;
    reportMetrics(tree, 'scope', pro);
    reportMetrics(tree, 'scope', fixtures.iPhoneDuoOuterLandscape);
    reportMetrics(tree, 'scope', pro);
    expect(commits).toHaveBeenCalledTimes(count);
    act(() => tree.update(scope(null)));
    expect(seen).toHaveBeenLastCalledWith(buildRegions(pro));
  });
});

test('inset-only view sends enough data for native band coverage', () => {
  const store = storeWith(duo);
  const tree = render(
    <GranularSafeAreaContext.Provider value={store}>
      <SafeAreaView testID="subject" avoid={['inset']} />
    </GranularSafeAreaContext.Provider>
  );
  const p = nativeView(tree, 'subject').props;
  const b = p.bands.find(
    (r: import('../geometry').TrackedRegion) => r.edge === 2
  );
  expect(p.initialInsets.right).toBe(84);

  expect(
    p.coverage.some(
      (r: Rect) =>
        r.x >= b.x - 0.5 &&
        r.x + r.width <= b.x + b.width + 0.5 &&
        r.y >= b.y - 0.5 &&
        r.y + r.height <= b.y + b.height + 0.5
    )
  ).toBe(true);
});
test('auto accessory reselects new closest edge when window resizes', () => {
  const store = storeWith(duo);
  const tree = render(
    <GranularSafeAreaContext.Provider value={store}>
      <SafeAreaView testID="fab" accessory mode="none" edges={[]} />
    </GranularSafeAreaContext.Provider>
  );
  act(() =>
    nativeView(tree, 'fab').props.onAccessoryChange({
      nativeEvent: { visible: true, x: 380, y: 240, width: 44, height: 44 },
    })
  );
  const edge = () =>
    store.getSnapshot().regions.find((r) => r.kind === 'accessory')?.edge;
  expect(edge()).toBe('right');
  act(() => store.publish([], { ...duo, width: 1000 }));
  expect(edge()).toBe('top');
});
test('one moving accessory leaves 100 unchanged function children alone', () => {
  const store = storeWith(duo);
  for (let i = 0; i < 100; i++) {
    rects['r' + i] = { x: 120, y: 200, width: 60, height: 48 };
  }
  const renders = jest.fn(() => null);
  render(
    <GranularSafeAreaContext.Provider value={store}>
      {Array.from({ length: 100 }, (_, i) => (
        <SafeAreaView key={i} testID={'r' + i} mode="none">
          {renders}
        </SafeAreaView>
      ))}
    </GranularSafeAreaContext.Provider>
  );
  const move = (y: number) =>
    act(() =>
      store.setAccessory(-9999, {
        owner: -9999,
        kind: 'accessory',
        frame: { x: 10, y, width: 60, height: 50 },
        edge: 'bottom',
      })
    );
  move(550);
  renders.mockClear();
  move(551);

  expect(renders).not.toHaveBeenCalled();
});
test('placement reads the new value on the first render after changing', () => {
  const store = storeWith(duo);
  const reads: number[] = [];
  function Header({ top }: { top: number }) {
    reads.push(
      useSafeAreaInsetsFor({ top, height: 44 }, { tracking: 'regions' }).right
    );
    return null;
  }
  const el = (top: number) => (
    <GranularSafeAreaContext.Provider value={store}>
      <Header top={top} />
    </GranularSafeAreaContext.Provider>
  );
  const tree = render(el(0));
  reads.length = 0;
  act(() => tree.update(el(250)));
  expect(reads[0]).toBe(0);
});

test.each(['additive', 'maximum'] as const)(
  'margin %s corrects for the appropriate base on the first frame and on native updates',
  (mode) => {
    rects.box = { x: 0, y: 0, width: duo.width - 16, height: duo.height };
    const tree = render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView
          testID="box"
          mode="margin"
          edges={{ right: mode }}
          style={{ marginRight: 16 }}
        />
      </SafeAreaScope>
    );
    const props = nativeView(tree, 'box').props;
    const expected = mode === 'additive' ? 100 : 84;
    expect(props.initialInsets.right).toBe(expected - 16);
    expect(props.style[1].marginRight).toBe(expected);
    expect(props.margins.right).toBe(mode === 'additive' ? 100 : 68);
  }
);

test('the Android mock back button is a visible overlay without a native owner', () => {
  const original = Platform.OS;
  try {
    Object.assign(Platform, { OS: 'android' });
    const store = storeWith(duo);
    const button = {
      kind: 'controls' as const,
      edge: 'right' as const,
      frame: { x: 390, y: 200, width: 40, height: 40 },
      owner: store.backButtonOwnerId,
    };
    store.publish([button], duo, [button]);
    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <SafeAreaView testID="subject" tracking="regions" />
      </GranularSafeAreaContext.Provider>
    );
    const props = nativeView(tree, 'subject').props;
    expect(props.regions[0].owner).toBe(0);
    expect(props.bands[0].owner).toBe(0);
    expect(store.getSnapshot().regions[0]?.owner).toBeLessThan(0);
  } finally {
    Object.assign(Platform, { OS: original });
  }
});

test('native siblings share serialized lists, including unexpanded coverage', () => {
  const tree = render(
    <SafeAreaScope mock={duo}>
      <SafeAreaView testID="a" spacing={10} />
      <SafeAreaView testID="b" spacing={10} />
    </SafeAreaScope>
  );
  const a = nativeView(tree, 'a').props;
  const b = nativeView(tree, 'b').props;
  expect(a.regions).toBe(b.regions);
  expect(a.bands).toBe(b.bands);
  expect(a.coverage).toBe(b.coverage);
  expect(a.coverage[0].width).toBe(a.regions[0].width - 20);
});
