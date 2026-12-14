// An app whose granular views are all inside a SafeAreaScope, on the path iOS and Android take: the scope follows its
// own native view, so nothing follows the window. In a file of its own, so no view outside a scope has made the store
// that follows it.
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
  const { createContext } = jest.requireActual('react');
  return {
    initialWindowMetrics: null,
    SafeAreaInsetsContext: createContext(null),
    SafeAreaFrameContext: createContext(null),
  };
});

/** The window's metrics as the native side has them now, and whether anything follows them. */
const mockWindow = {
  metrics: null as string | null,
  followed: false,
};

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
    getInitialWindowMetricsJSON: () => mockWindow.metrics,
    observeWindowMetrics: () => {
      mockWindow.followed = true;
      return () => {
        mockWindow.followed = false;
      };
    },
    refreshWindowMetrics: () => {},
    getDiagnosticsJSON: () => Promise.resolve(null),
  };
});

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { fixtures } from '../fixtures';
import { SafeAreaScope } from '../SafeAreaScope';
import { SafeAreaView } from '../SafeAreaView';
import type { Rect } from '../types';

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

/** Renders a scope filling a window laid out as `metrics` says, with a view along its right edge. */
function renderScope(metrics: typeof fixtures.iPhoneDuoOuterPortrait) {
  const screen: Rect = {
    x: 0,
    y: 0,
    width: metrics.width,
    height: metrics.height,
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <SafeAreaScope>
        <SafeAreaView testID="view" edges={['right']} />
      </SafeAreaScope>,
      { createNodeMock: () => ({ getBoundingClientRect: () => screen }) }
    );
  });
  const view = renderer.root.find(
    (node) =>
      (node.type as unknown) === 'NativeSafeArea' &&
      node.props.testID === 'view'
  );
  const insets = view.props.initialInsets;
  act(() => renderer.unmount());
  return insets;
}

describe('an app with only SafeAreaScopes on iOS and Android', () => {
  it("starts each scope from the window's metrics as they are now, without following the window", () => {
    const portrait = fixtures.iPhoneDuoOuterPortrait;
    mockWindow.metrics = JSON.stringify(portrait);
    expect(renderScope(portrait)).toEqual({
      top: 0,
      right: 84,
      bottom: 0,
      left: 0,
    });
    // A scope mounted after a rotation starts from the new metrics.
    const landscape = fixtures.iPhoneDuoOuterLandscape;
    mockWindow.metrics = JSON.stringify(landscape);
    expect(renderScope(landscape).right).toBe(0);
    expect(mockWindow.followed).toBe(false);
  });
});
