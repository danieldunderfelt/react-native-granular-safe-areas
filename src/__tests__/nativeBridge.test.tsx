// The bridge iOS and Android load (`nativeBridge.native.tsx`; Jest itself resolves the web one), with the native
// components and the module mocked, on each platform, with and without the native module linked.
import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { fixtures } from '../fixtures';
import type { GranularSafeAreaMetrics } from '../types';

type Bridge = typeof import('../nativeBridge.native');

type NativeModuleMock = {
  getConstants: jest.Mock;
  getDiagnostics: jest.Mock;
  observeWindow: jest.Mock;
  stopObservingWindow: jest.Mock;
  refreshWindow: jest.Mock;
  onWindowMetricsChange: jest.Mock;
};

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

const duo = fixtures.iPhoneDuoOuterPortrait;

let dimensionsListener: (() => void) | null = null;
const refreshCommand = jest.fn();

/**
 * The native bridge as `os` loads it, with the native module linked (`linked`) or not (`null`). Metro also resolves it
 * for out-of-tree platforms such as `macos` and `windows`, which have no native side of their own.
 */
function loadBridge(
  os: 'ios' | 'android' | 'macos' | 'windows',
  linked: NativeModuleMock | null
): Bridge {
  let bridge!: Bridge;
  jest.isolateModules(() => {
    const { createElement } = jest.requireActual('react');
    const host = (name: string) => (props: Record<string, unknown>) =>
      createElement(name, props);
    jest.doMock('react-native', () => ({
      View: host('View'),
      Platform: { OS: os },
      Dimensions: {
        get: () => ({ width: 390, height: 844 }),
        addEventListener: (_type: string, listener: () => void) => {
          dimensionsListener = listener;
          return {
            remove() {
              dimensionsListener = null;
            },
          };
        },
      },
    }));
    jest.doMock('react-native-safe-area-context', () => ({
      initialWindowMetrics: {
        insets: { top: 47, right: 0, bottom: 34, left: 0 },
        frame: { x: 0, y: 0, width: 390, height: 844 },
      },
    }));
    jest.doMock('../specs/GranularSafeAreaAnchorNativeComponent', () => ({
      __esModule: true,
      default: 'NativeAnchor',
    }));
    jest.doMock('../specs/GranularSafeAreaProviderViewNativeComponent', () => ({
      __esModule: true,
      default: 'NativeProvider',
      Commands: { refresh: refreshCommand },
    }));
    jest.doMock('../specs/GranularSafeAreaViewNativeComponent', () => ({
      __esModule: true,
      default: 'NativeSafeArea',
    }));
    jest.doMock('../specs/GranularScrollEdgeBleedNativeComponent', () => ({
      __esModule: true,
      default: 'NativeScrollEdgeBleed',
    }));
    jest.doMock('../specs/NativeGranularSafeAreas', () => ({
      __esModule: true,
      default: linked,
    }));
    jest.doMock('../BackButtonStandIn', () => ({
      BackButtonStandIn: () => null,
    }));
    bridge = require('../nativeBridge.native');
  });
  return bridge;
}

function nativeModule(): NativeModuleMock {
  return {
    getConstants: jest.fn(() => ({
      initialWindowMetrics: JSON.stringify(duo),
    })),
    getDiagnostics: jest.fn(() => Promise.resolve('{"diagnostics":true}')),
    observeWindow: jest.fn(),
    stopObservingWindow: jest.fn(),
    refreshWindow: jest.fn(),
    onWindowMetricsChange: jest.fn(),
  };
}

const mounted: ReactTestRenderer[] = [];

function render(element: ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  mounted.push(renderer);
  return renderer.toJSON() as { type: string; props: Record<string, unknown> };
}

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
  refreshCommand.mockClear();
  dimensionsListener = null;
});

describe('native bridge', () => {
  it('uses every native component on iOS, and draws the system back button there', () => {
    const bridge = loadBridge('ios', nativeModule());
    expect(bridge.isNativeModuleAvailable).toBe(true);
    expect(bridge.NativeProviderView).toBe('NativeProvider');
    expect(bridge.AnchorView).toBe('NativeAnchor');
    expect(bridge.NativeSafeAreaView).toBe('NativeSafeArea');
    expect(bridge.NativeScrollEdgeBleedView).toBe('NativeScrollEdgeBleed');
    expect(bridge.nativeHostsBackButton).toBe(true);
    expect(bridge.canTrackScrollFromJS).toBe(false);
    expect(bridge.scrollAxesOf(null, null)).toBeNull();
  });

  it('uses a plain view for the scroll-edge bleed on Android, which has no system back button', () => {
    const bridge = loadBridge('android', nativeModule());
    expect(bridge.NativeProviderView).toBe('NativeProvider');
    expect(bridge.AnchorView).toBe('NativeAnchor');
    expect(bridge.NativeSafeAreaView).toBe('NativeSafeArea');
    expect(bridge.nativeHostsBackButton).toBe(false);
    const { NativeScrollEdgeBleedView } = bridge;
    expect(
      render(<NativeScrollEdgeBleedView enabled testID="bleed" />)
    ).toEqual({
      type: 'View',
      props: { testID: 'bleed' },
      children: null,
    });
  });

  it('falls back to plain views without the native module, and leaves the native-only props out', () => {
    for (const os of ['ios', 'android'] as const) {
      const bridge = loadBridge(os, null);
      expect(bridge.isNativeModuleAvailable).toBe(false);
      expect(bridge.NativeSafeAreaView).toBeNull();
      expect(bridge.nativeHostsBackButton).toBe(false);
      const { NativeProviderView, AnchorView, NativeScrollEdgeBleedView } =
        bridge;
      expect(
        render(
          <NativeProviderView
            testID="provider"
            scopeId={3}
            onMetricsChange={() => {}}
          />
        ).props
      ).toEqual({ testID: 'provider' });
      expect(
        render(
          <AnchorView
            testID="anchor"
            scopeId={3}
            button={{ shown: true }}
            onWindowChange={() => {}}
            onButtonPress={() => {}}
          />
        ).props
      ).toEqual({ testID: 'anchor' });
      expect(
        render(<NativeScrollEdgeBleedView testID="bleed" enabled={false} />)
          .props
      ).toEqual({ testID: 'bleed' });
      expect(bridge.getInitialWindowMetricsJSON()).toBeNull();
    }
  });

  it("follows the window through the native module's events, parsing what it sends", () => {
    const module = nativeModule();
    const remove = jest.fn();
    let send!: (json: string) => void;
    module.onWindowMetricsChange.mockImplementation(
      (listener: (json: string) => void) => {
        send = listener;
        return { remove };
      }
    );
    const bridge = loadBridge('ios', module);
    const listener = jest.fn();
    const stop = bridge.observeWindowMetrics(listener);
    expect(module.observeWindow).toHaveBeenCalledTimes(1);
    send(JSON.stringify(duo));
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ width: duo.width, insets: duo.insets })
    );
    // Anything that doesn't parse is dropped.
    send('not json');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(module.stopObservingWindow).toHaveBeenCalledTimes(1);

    expect(bridge.getInitialWindowMetricsJSON()).toBe(JSON.stringify(duo));
    bridge.refreshWindowMetrics();
    expect(module.refreshWindow).toHaveBeenCalledTimes(1);
    return expect(bridge.getDiagnosticsJSON()).resolves.toBe(
      '{"diagnostics":true}'
    );
  });

  it('follows the window dimensions without the native module, with the platform it runs on', () => {
    for (const os of ['ios', 'android'] as const) {
      const bridge = loadBridge(os, null);
      const listener = jest.fn<void, [GranularSafeAreaMetrics]>();
      const stop = bridge.observeWindowMetrics(listener);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.lastCall![0]).toEqual(
        expect.objectContaining({
          platform: os,
          width: 390,
          height: 844,
          insets: { top: 47, right: 0, bottom: 34, left: 0 },
        })
      );
      dimensionsListener!();
      expect(listener).toHaveBeenCalledTimes(2);
      stop();
      expect(dimensionsListener).toBeNull();
    }
  });

  it("labels the window's metrics as the web's on out-of-tree platforms, as without a native side", () => {
    for (const os of ['macos', 'windows'] as const) {
      const bridge = loadBridge(os, null);
      const listener = jest.fn<void, [GranularSafeAreaMetrics]>();
      const stop = bridge.observeWindowMetrics(listener);
      expect(listener.mock.lastCall![0].platform).toBe('web');
      stop();
    }
  });

  it('refreshes a provider through its command, only when there is one to refresh', () => {
    const linked = loadBridge('android', nativeModule());
    const view = {} as Parameters<Bridge['refreshNativeProvider']>[0];
    linked.refreshNativeProvider(null);
    expect(refreshCommand).not.toHaveBeenCalled();
    linked.refreshNativeProvider(view);
    expect(refreshCommand).toHaveBeenCalledWith(view);

    refreshCommand.mockClear();
    loadBridge('ios', null).refreshNativeProvider(view);
    expect(refreshCommand).not.toHaveBeenCalled();
    return expect(
      loadBridge('ios', null).getDiagnosticsJSON()
    ).resolves.toBeNull();
  });
});

test('failed native observation does not leak an event subscription', () => {
  const module = nativeModule();
  const remove = jest.fn();
  module.onWindowMetricsChange.mockReturnValue({ remove });
  module.observeWindow.mockImplementation(() => {
    throw new Error('observe failed');
  });
  expect(() =>
    loadBridge('ios', module).observeWindowMetrics(jest.fn())
  ).toThrow('observe failed');
  expect(remove).toHaveBeenCalledTimes(1);
});
