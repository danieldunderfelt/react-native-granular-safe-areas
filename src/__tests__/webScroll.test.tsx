// The web: a dynamic SafeAreaView measures itself again on every frame something scrolls, reading which way the
// elements around it scroll from the DOM, which is mocked here.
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
    StyleSheet: { create: <T,>(styles: T) => styles, flatten },
    Platform: { OS: 'web' },
    Dimensions: {
      get: () => ({ width: 0, height: 0 }),
      addEventListener: () => ({ remove() {} }),
    },
    I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true },
    ScrollView: {},
  };
});
jest.mock('react-native-safe-area-context', () => ({
  initialWindowMetrics: null,
}));

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GranularSafeAreaContext } from '../context';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import { SafeAreaView } from '../SafeAreaView';
import { GranularSafeAreaStore } from '../store';
import type { Rect } from '../types';

const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

const duo = fixtures.iPhoneDuoOuterPortrait;
const SCREEN: Rect = { x: 0, y: 0, width: duo.width, height: duo.height };

type Globals = {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
  window?: unknown;
  document?: unknown;
  requestAnimationFrame?: (callback: () => void) => number;
};
const globals = globalThis as Globals;
globals.IS_REACT_ACT_ENVIRONMENT = true;

/** The document's scroll listener, the next animation frame, and every computed style read. */
let scrolled: (() => void) | null = null;
let frames: (() => void)[] = [];
const getComputedStyle = jest.fn(() => ({
  overflowX: 'visible',
  overflowY: 'auto',
}));

beforeEach(() => {
  globals.window = { getComputedStyle };
  globals.document = {
    addEventListener: (_type: string, listener: () => void) => {
      scrolled = listener;
    },
    removeEventListener: () => {
      scrolled = null;
    },
  };
  globals.requestAnimationFrame = (callback) => frames.push(callback);
});

/** Something scrolled, and the next frame came. */
function scroll() {
  act(() => {
    scrolled!();
    const frame = frames;
    frames = [];
    frame.forEach((callback) => callback());
  });
}

afterEach(() => {
  frames = [];
  delete globals.window;
  delete globals.document;
  delete globals.requestAnimationFrame;
});

describe('dynamic SafeAreaView on the web', () => {
  it('reads which way its ancestors scroll when laid out, not on every scroll frame', () => {
    const store = new GranularSafeAreaStore(
      () => SCREEN,
      () => {}
    );
    store.publish(buildRegions(duo), duo);
    // A badge scrolling past the status cluster, in a list that scrolls vertically.
    let y = 300;
    const list = {
      parentElement: null,
      scrollHeight: 2000,
      clientHeight: 678,
      scrollWidth: 466,
      clientWidth: 466,
    };
    const onInsetsChange = jest.fn();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <GranularSafeAreaContext.Provider value={store}>
          <SafeAreaView
            testID="badge"
            granular="dynamic"
            mode="offset"
            edges={['right']}
            onInsetsChange={onInsetsChange}
          />
        </GranularSafeAreaContext.Provider>,
        {
          createNodeMock: () => ({
            parentElement: list,
            getBoundingClientRect: () => ({ x: 400, y, width: 40, height: 20 }),
          }),
        }
      );
    });
    const reads = getComputedStyle.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    expect(onInsetsChange).toHaveBeenLastCalledWith({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });

    for (y = 290; y > 40; y -= 25) scroll();
    // It followed the scrolling: in the status cluster now, it moves out of it.
    expect(onInsetsChange.mock.calls.length).toBeGreaterThan(1);
    expect(onInsetsChange.mock.lastCall![0].right).toBeGreaterThan(0);
    expect(getComputedStyle).toHaveBeenCalledTimes(reads);

    // A layout reads it again.
    const badge = renderer.root.find(
      (node) => node.props.testID === 'badge' && typeof node.type === 'string'
    );
    act(() => badge.props.onLayout({ nativeEvent: { layout: {} } }));
    expect(getComputedStyle.mock.calls.length).toBeGreaterThan(reads);
    act(() => renderer.unmount());
  });
});
