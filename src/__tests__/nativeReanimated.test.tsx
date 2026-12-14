// AnimatedSafeAreaView on the path iOS and Android take: the native view's reports go to a Reanimated worklet. Reanimated
// is mocked the way it behaves: `useEvent` keeps the first handler unless told to rebuild it, and an animated style is
// what its worklet returns.
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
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
    ScrollView: {},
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

jest.mock('../nativeBridge', () => {
  const { createElement } = jest.requireActual('react');
  const host = (name: string) => (props: Record<string, unknown>) =>
    createElement(name, props);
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
    refreshNativeProvider: () => {},
    getInitialWindowMetricsJSON: () => null,
    observeWindowMetrics: () => () => {},
    refreshWindowMetrics: () => {},
    getDiagnosticsJSON: () => Promise.resolve(null),
  };
});

jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  return {
    __esModule: true,
    default: {
      createAnimatedComponent: <T,>(Component: T) => Component,
    },
    useSharedValue: <T,>(initial: T) => {
      const ref = useRef({ value: initial });
      return ref.current;
    },
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    // Like Reanimated's: the handler it was first given, until `rebuild`.
    useEvent: (
      handler: (event: unknown) => void,
      _events: readonly string[],
      rebuild = false
    ) => {
      const ref = useRef(null as { handler: (event: unknown) => void } | null);
      if (ref.current === null) {
        const current = { handler };
        ref.current = current;
      } else if (rebuild) {
        ref.current.handler = handler;
      }
      const state = ref.current;
      const call = useRef((event: unknown) => state.handler(event));
      return call.current;
    },
  };
});

const mockToJS = jest.fn();
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    mockToJS();
    fn(...args);
  },
}));

import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GranularSafeAreaContext } from '../context';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import {
  AnimatedSafeAreaView,
  type AnimatedSafeAreaViewProps,
} from '../reanimated';
import { GranularSafeAreaStore } from '../store';
import type { EdgeInsets, Rect } from '../types';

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

const store = new GranularSafeAreaStore(
  () => SCREEN,
  () => {}
);
store.publish(buildRegions(duo), duo);

/** Where each host view is on screen, by test ID. Anything else fills the screen. */
let rects: Record<string, Rect> = {};
const mounted: ReactTestRenderer[] = [];

function render(element: ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <GranularSafeAreaContext.Provider value={store}>
        {element}
      </GranularSafeAreaContext.Provider>,
      {
        createNodeMock: (node) => {
          const testID = (node.props as { testID?: string }).testID;
          const rect = (testID && rects[testID]) || SCREEN;
          return { getBoundingClientRect: () => rect };
        },
      }
    );
  });
  mounted.push(renderer);
  return {
    tree: renderer,
    update: (next: ReactElement) =>
      act(() =>
        renderer.update(
          <GranularSafeAreaContext.Provider value={store}>
            {next}
          </GranularSafeAreaContext.Provider>
        )
      ),
  };
}

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
  rects = {};
  mockToJS.mockClear();
});

function nativeView(tree: ReactTestRenderer, testID: string) {
  return tree.root.find(
    (node) =>
      (node.type as unknown) === 'NativeSafeArea' &&
      node.props.testID === testID
  );
}

/** Sends `insets` from the native side to the view's worklet, as Reanimated does on the UI thread. */
function reportFromNative(
  tree: ReactTestRenderer,
  testID: string,
  insets: EdgeInsets
) {
  act(() =>
    (nativeView(tree, testID).props.onInsetsChange as (e: EdgeInsets) => void)(
      insets
    )
  );
}

describe('AnimatedSafeAreaView on iOS and Android', () => {
  it('writes to the insets shared value it has now, after it was swapped', () => {
    const first = { value: ZERO };
    const second = { value: ZERO };
    const view = (insets: typeof first) => (
      <AnimatedSafeAreaView
        testID="badge"
        tracking="dynamic"
        mode="none"
        edges={['right']}
        insets={insets as never}
      />
    );
    const { tree, update } = render(view(first));
    update(view(second));
    const right = { top: 0, right: 40, bottom: 0, left: 0 };
    reportFromNative(tree, 'badge', right);
    expect(second.value).toEqual(right);
    expect(first.value).not.toEqual(right);
  });

  it('only calls into JS for an offset when something there wants the insets', () => {
    const shared = { value: ZERO };
    const view = (onInsetsChange?: (insets: EdgeInsets) => void) => (
      <AnimatedSafeAreaView
        testID="badge"
        tracking="dynamic"
        mode="offset"
        edges={['right']}
        insets={shared as never}
        onInsetsChange={onInsetsChange}
      />
    );
    const { tree, update } = render(view());
    const right40 = { top: 0, right: 40, bottom: 0, left: 0 };
    reportFromNative(tree, 'badge', right40);
    expect(mockToJS).not.toHaveBeenCalled();
    // The offset itself is applied on the UI thread, from the shared value.
    expect(shared.value).toEqual(right40);

    const onInsetsChange = jest.fn();
    update(view(onInsetsChange));
    const right = { top: 0, right: 60, bottom: 0, left: 0 };
    reportFromNative(tree, 'badge', right);
    expect(onInsetsChange).toHaveBeenLastCalledWith(right);
  });

  describe('an offset JS has not heard about', () => {
    const right10 = { top: 0, right: 10, bottom: 0, left: 0 };
    /** A badge clear of everything when JS measures it, which the native side then reports 10 pt into the column. */
    const offsetBadge = (props: AnimatedSafeAreaViewProps) => (
      <AnimatedSafeAreaView
        testID="badge"
        tracking="dynamic"
        mode="offset"
        edges={['right']}
        {...props}
      />
    );
    beforeEach(() => {
      rects = { badge: { x: 0, y: 300, width: 100, height: 40 } };
    });

    it('carries over to an insets shared value swapped in', () => {
      const first = { value: ZERO };
      const second = { value: ZERO };
      const { tree, update } = render(offsetBadge({ insets: first as never }));
      reportFromNative(tree, 'badge', right10);
      expect(mockToJS).not.toHaveBeenCalled();
      update(offsetBadge({ insets: second as never }));
      expect(second.value).toEqual(right10);
    });

    it('is applied when the view leaves offset mode', () => {
      const { tree, update } = render(offsetBadge({}));
      reportFromNative(tree, 'badge', right10);
      update(offsetBadge({ mode: 'margin' }));
      expect(nativeView(tree, 'badge').props.margins).toEqual(right10);
    });

    it('goes to an onInsetsChange given later', () => {
      const { tree, update } = render(offsetBadge({}));
      reportFromNative(tree, 'badge', right10);
      const onInsetsChange = jest.fn();
      update(offsetBadge({ onInsetsChange }));
      expect(onInsetsChange).toHaveBeenLastCalledWith(right10);
    });
  });

  it("keeps a percentage padding while there's nothing to add, and replaces it with a warning when there is", () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    rects = { row: { x: 0, y: 300, width: 300, height: 44 } };
    const { tree } = render(
      <AnimatedSafeAreaView
        testID="row"
        edges={['left', 'right']}
        style={{ paddingHorizontal: '10%' }}
      />
    );
    const animated = () =>
      (nativeView(tree, 'row').props.style as unknown[])[2] as Record<
        string,
        unknown
      >;
    // Clear of the column: the view's own 10% stays on both sides.
    expect(animated()).toEqual({ paddingLeft: '10%', paddingRight: '10%' });
    expect(warn).not.toHaveBeenCalled();

    reportFromNative(tree, 'row', { top: 0, right: 84, bottom: 0, left: 0 });
    expect(animated()).toEqual({ paddingLeft: '10%', paddingRight: 84 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("can't add an inset to 10%");
    warn.mockRestore();
  });
});

test('padding is guarded before the worklet and no animated override survives a mode or edge change', () => {
  const { tree, update } = render(
    <AnimatedSafeAreaView
      testID="subject"
      edges={['right']}
      style={{ paddingEnd: 12 }}
    />
  );
  const props = () => nativeView(tree, 'subject').props;
  expect(props().guardPadding).toBe(true);
  update(
    <AnimatedSafeAreaView testID="subject" mode="offset" edges={['right']} />
  );
  expect(props().guardPadding).toBe(false);
  expect(props().offsetMode).toBe(true);
  expect(props().style[2]).toHaveProperty('paddingEnd', undefined);
  update(<AnimatedSafeAreaView testID="subject" mode="none" />);
  expect(props().style[2]).toHaveProperty('transform', undefined);
});

test('passes explicit scroll edge policy through the animated native host on updates', () => {
  const { tree, update } = render(
    <AnimatedSafeAreaView
      testID="view"
      tracking="dynamic"
      edges={['top']}
      scrollEdges="ignore"
    />
  );
  expect(nativeView(tree, 'view').props).toMatchObject({
    edges: 33,
    dynamic: true,
    granular: true,
  });
  update(
    <AnimatedSafeAreaView
      testID="view"
      tracking="bands"
      edges={['top']}
      scrollEdges="avoid"
    />
  );
  expect(nativeView(tree, 'view').props).toMatchObject({
    edges: 17,
    dynamic: false,
    granular: false,
  });
});
