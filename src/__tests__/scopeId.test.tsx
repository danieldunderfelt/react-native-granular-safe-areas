// Which space the native views measure in: each SafeAreaScope gives its native provider view an id, and every native
// view inside it gets the same id with the regions, 0 outside any scope (the window's regions). The native views are
// host components here, so their props can be read.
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
    useEvent: (fn: unknown) => fn,
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
    fn(...args),
}));

import type { ReactElement } from 'react';
import { View } from 'react-native';
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';
import { fixtures } from '../fixtures';
import { AnimatedSafeAreaView } from '../reanimated';
import { SafeAreaScope } from '../SafeAreaScope';
import { SafeAreaView, useSafeAreaStyle } from '../SafeAreaView';
import { SystemBackButton } from '../SystemBackButton';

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

const mounted: ReactTestRenderer[] = [];

function render(element: ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  mounted.push(renderer);
  return renderer;
}

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
});

/** Whether `node` is a host view named `name`. */
const isHost = (node: ReactTestInstance, name: string) =>
  (node.type as unknown) === name;

/** The `scopeId` of the host view named `name` with `testID`. */
function scopeIdOf(tree: ReactTestRenderer, name: string, testID: string) {
  return tree.root.find(
    (node) => isHost(node, name) && node.props.testID === testID
  ).props.scopeId as unknown;
}

/** The `scopeId` of the native provider of the scope with `testID`. */
const providerScopeId = (tree: ReactTestRenderer, testID: string) =>
  scopeIdOf(tree, 'NativeProvider', testID);

/** The `scopeId` of the native view of the `SafeAreaView` with `testID`. */
const viewScopeId = (tree: ReactTestRenderer, testID: string) =>
  scopeIdOf(tree, 'NativeSafeArea', testID);

/** The `scopeId` of every native anchor, in order. */
const anchorScopeIds = (tree: ReactTestRenderer) =>
  tree.root
    .findAll((node) => isHost(node, 'NativeAnchor'))
    .map((node) => node.props.scopeId as unknown);

function StyledProbe({ testID }: { testID: string }) {
  const safeArea = useSafeAreaStyle({ tracking: 'regions' });
  return <View testID={testID}>{safeArea.probe}</View>;
}

/** The `scopeId` of `useSafeAreaStyle`'s probe inside the view with `testID`. */
function probeScopeId(tree: ReactTestRenderer, testID: string) {
  const root = tree.root.find(
    (node) => isHost(node, 'View') && node.props.testID === testID
  );
  return root.find((node) => isHost(node, 'NativeSafeArea')).props
    .scopeId as unknown;
}

describe('scopeId', () => {
  it('is 0 outside any scope: the window, where the default regions are', () => {
    const tree = render(
      <>
        <SafeAreaView testID="view" />
        <SafeAreaView testID="dynamic" tracking="dynamic" />
        <AnimatedSafeAreaView testID="animated" />
        <StyledProbe testID="styled" />
        <SystemBackButton onPress={() => {}} />
      </>
    );
    expect(viewScopeId(tree, 'view')).toBe(0);
    expect(viewScopeId(tree, 'dynamic')).toBe(0);
    expect(viewScopeId(tree, 'animated')).toBe(0);
    expect(probeScopeId(tree, 'styled')).toBe(0);
    expect(anchorScopeIds(tree)).toEqual([0]);
  });

  it("gives every native view in a scope the id its provider registers under, wherever it's rendered", () => {
    const tree = render(
      <SafeAreaScope testID="scope">
        <SafeAreaView testID="view" />
        <SafeAreaView testID="accessory" accessory />
        <AnimatedSafeAreaView testID="animated" tracking="dynamic" />
        <StyledProbe testID="styled" />
        <SystemBackButton onPress={() => {}} />
      </SafeAreaScope>
    );
    const scopeId = providerScopeId(tree, 'scope');
    expect(scopeId).toEqual(expect.any(Number));
    expect(scopeId).toBeGreaterThan(0);
    expect(viewScopeId(tree, 'view')).toBe(scopeId);
    expect(viewScopeId(tree, 'accessory')).toBe(scopeId);
    expect(viewScopeId(tree, 'animated')).toBe(scopeId);
    expect(probeScopeId(tree, 'styled')).toBe(scopeId);
    expect(anchorScopeIds(tree)).toEqual([scopeId]);
  });

  it('names the nearest scope when scopes are nested, and a different one for every scope', () => {
    const tree = render(
      <>
        <SafeAreaView testID="outside" />
        <SafeAreaScope testID="outer">
          <SafeAreaView testID="in-outer" />
          <SafeAreaScope testID="inner">
            <SafeAreaView testID="in-inner" />
            <SystemBackButton onPress={() => {}} />
          </SafeAreaScope>
        </SafeAreaScope>
        <SafeAreaScope testID="sibling">
          <SafeAreaView testID="in-sibling" />
        </SafeAreaScope>
      </>
    );
    const outer = providerScopeId(tree, 'outer');
    const inner = providerScopeId(tree, 'inner');
    const sibling = providerScopeId(tree, 'sibling');
    expect(new Set([0, outer, inner, sibling]).size).toBe(4);
    expect(viewScopeId(tree, 'outside')).toBe(0);
    expect(viewScopeId(tree, 'in-outer')).toBe(outer);
    expect(viewScopeId(tree, 'in-inner')).toBe(inner);
    expect(viewScopeId(tree, 'in-sibling')).toBe(sibling);
    expect(anchorScopeIds(tree)).toEqual([inner]);
  });

  it('passes the same way through a mocked scope, and keeps its id across renders', () => {
    const scoped = (mock: typeof fixtures.iPhoneDuoOuterPortrait | null) => (
      <SafeAreaScope testID="scope" mock={mock}>
        <SafeAreaView testID="view" />
      </SafeAreaScope>
    );
    const tree = render(scoped(fixtures.iPhoneDuoOuterPortrait));
    const scopeId = providerScopeId(tree, 'scope');
    expect(scopeId).toBeGreaterThan(0);
    expect(viewScopeId(tree, 'view')).toBe(scopeId);

    act(() => tree.update(scoped(null)));
    expect(providerScopeId(tree, 'scope')).toBe(scopeId);
    expect(viewScopeId(tree, 'view')).toBe(scopeId);
  });
});

test('independent package copies in one runtime cannot reuse live native owner or scope IDs', () => {
  function allocate() {
    let owner!: number;
    let scope!: number;
    jest.isolateModules(() => {
      owner = require('../owners').createOwnerId();
      scope = require('../scopeId').createScopeId();
    });
    return { owner, scope };
  }
  const a = allocate();
  const b = allocate();
  expect(a.owner).toBeLessThan(0);
  expect(a.scope).toBeGreaterThan(0);
  expect(a.scope).not.toBe(b.scope);
  expect(a.owner).not.toBe(b.owner);
});
