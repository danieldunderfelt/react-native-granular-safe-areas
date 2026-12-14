// The store for views outside any SafeAreaScope: the app's window, with the native bridge mocked. Each test loads the
// module afresh, as the app does on start (and Fast Refresh does again).
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

/** What the mocked native side reports, and what it was asked to do. */
const mockNative = {
  available: true,
  initial: null as string | null,
  listener: null as ((metrics: GranularSafeAreaMetrics) => void) | null,
  stopped: 0,
  refreshes: 0,
};

jest.mock('../nativeBridge', () => ({
  get isNativeModuleAvailable() {
    return mockNative.available;
  },
  getInitialWindowMetricsJSON: () => mockNative.initial,
  observeWindowMetrics: (
    listener: (metrics: GranularSafeAreaMetrics) => void
  ) => {
    mockNative.listener = listener;
    return () => {
      mockNative.stopped++;
      mockNative.listener = null;
    };
  },
  refreshWindowMetrics: () => {
    mockNative.refreshes++;
  },
}));

import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import type { GranularSafeAreaMetrics } from '../types';

type Loaded = typeof import('../defaultStore') & {
  refreshSafeAreas: typeof import('../refresh').refreshSafeAreas;
  resetDevWarnings: typeof import('../fallback').resetDevWarnings;
};

/** The module as a fresh evaluation has it, with the refresh registry it registers in. */
function load(): Loaded {
  let loaded!: Loaded;
  jest.isolateModules(() => {
    loaded = {
      ...require('../defaultStore'),
      refreshSafeAreas: require('../refresh').refreshSafeAreas,
      resetDevWarnings: require('../fallback').resetDevWarnings,
    };
  });
  return loaded;
}

const globals = globalThis as { __DEV__?: boolean };
const duo = fixtures.iPhoneDuoOuterPortrait;
let warn: jest.SpyInstance;

beforeEach(() => {
  globals.__DEV__ = true;
  Object.assign(mockNative, {
    available: true,
    initial: null,
    listener: null,
    stopped: 0,
    refreshes: 0,
  });
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  jest.useRealTimers();
});

describe('the default store', () => {
  it('starts from the window as it is, and follows it', () => {
    mockNative.initial = JSON.stringify(duo);
    const { getDefaultStore, followWindow } = load();
    const store = getDefaultStore();
    expect(mockNative.listener).toBeNull();
    followWindow();
    expect(getDefaultStore()).toBe(store);
    expect(store.scopeId).toBe(0);
    expect(store.getSnapshot().regions).toEqual(buildRegions(duo));
    expect(store.getSnapshot().bands).toEqual(
      buildRegions(duo, { granular: false })
    );
    expect(store.getProviderRect()).toEqual({
      x: 0,
      y: 0,
      width: duo.width,
      height: duo.height,
    });

    const landscape = fixtures.iPhoneDuoOuterLandscape;
    mockNative.listener!(landscape);
    expect(store.getSnapshot().metrics).toBe(landscape);
    expect(store.getSnapshot().regions).toEqual(buildRegions(landscape));
    // The window is the provider, at its new size.
    expect(store.getProviderRect()).toEqual({
      x: 0,
      y: 0,
      width: landscape.width,
      height: landscape.height,
    });
  });

  it('starts empty without initial metrics, until the window reports', () => {
    const module = load();
    const store = module.getDefaultStore();
    module.followWindow();
    expect(store.getSnapshot().metrics).toBeNull();
    expect(store.getProviderRect()).toBeNull();
    mockNative.listener!(duo);
    expect(store.getSnapshot().regions).toEqual(buildRegions(duo));
  });

  it('is refreshed by refreshSafeAreas', () => {
    jest.useFakeTimers();
    const { followWindow, refreshSafeAreas } = load();
    followWindow();
    refreshSafeAreas();
    jest.advanceTimersByTime(0);
    expect(mockNative.refreshes).toBe(1);
  });

  it('warns in development when the native module is missing, or the window can only be avoided in bands', () => {
    mockNative.available = false;
    const first = load();
    first.resetDevWarnings();
    first.getDefaultStore();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Native GranularSafeAreas module is unavailable')
    );

    warn.mockClear();
    mockNative.available = true;
    const second = load();
    second.resetDevWarnings();
    second.followWindow();
    // An older iOS: whole bands only.
    mockNative.listener!({ ...duo, reservedRegionsSupported: false });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Falling back to band avoidance')
    );

    // Not in production builds, where the check isn't worth running.
    warn.mockClear();
    globals.__DEV__ = false;
    const third = load();
    third.resetDevWarnings();
    third.followWindow();
    mockNative.listener!({ ...duo, reservedRegionsSupported: false });
    expect(warn).not.toHaveBeenCalled();
  });

  it('only stops a shared observer after the last consumer leaves, independent of other module instances', () => {
    jest.useFakeTimers();
    const first = load();
    const stopOne = first.followWindow();
    const listener = mockNative.listener;
    const stopTwo = first.followWindow();
    expect(load().getDefaultStore()).not.toBe(first.getDefaultStore());
    stopOne();
    expect(mockNative.listener).toBe(listener);
    expect(mockNative.stopped).toBe(0);
    stopTwo();
    expect(mockNative.stopped).toBe(1);
    first.refreshSafeAreas();
    jest.advanceTimersByTime(0);
    expect(mockNative.refreshes).toBe(0);
  });

  it('combines live context insets with subsequent dimension updates on unlinked native runtimes', () => {
    mockNative.available = false;
    const app = load();
    const stop = app.followWindow();
    mockNative.listener!(duo);
    const insets = { top: 10, left: 20, right: 0, bottom: 3 };
    app.updateFallbackInsets(insets);
    mockNative.listener!(fixtures.iPhoneDuoOuterLandscape);
    expect(app.getWindowMetrics()).toMatchObject({
      width: fixtures.iPhoneDuoOuterLandscape.width,
      insets,
    });
    stop();
  });

  it("gives the window's metrics as they are now without following the window, unless something already does", () => {
    const landscape = fixtures.iPhoneDuoOuterLandscape;
    mockNative.initial = JSON.stringify(duo);
    const { followWindow, getWindowMetrics } = load();
    expect(getWindowMetrics()).toEqual(duo);
    // Read again each time, so after a rotation it's the new ones.
    mockNative.initial = JSON.stringify(landscape);
    expect(getWindowMetrics()).toEqual(landscape);
    expect(mockNative.listener).toBeNull();

    // Once views outside any scope follow the window, it's what they follow.
    followWindow();
    mockNative.listener!(duo);
    expect(getWindowMetrics()).toBe(duo);
  });
});
