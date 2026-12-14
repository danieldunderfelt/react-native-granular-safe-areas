let mockPlatformOS: 'ios' | 'android' | 'web' = 'ios';
let mockAppState: 'active' | 'background' | 'inactive' = 'active';
const mockAppStateListeners = new Set<(state: string) => void>();

let mockNativeAvailable = true;
let mockGetDiagnosticsJSON: () => Promise<string | null> = () =>
  Promise.resolve(null);

jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
  AppState: {
    get currentState() {
      return mockAppState;
    },
    addEventListener: (_type: string, listener: (state: string) => void) => {
      mockAppStateListeners.add(listener);
      return {
        remove: () => {
          mockAppStateListeners.delete(listener);
        },
      };
    },
  },
}));

jest.mock('../nativeBridge', () => ({
  get isNativeModuleAvailable() {
    return mockNativeAvailable;
  },
  getDiagnosticsJSON: () => mockGetDiagnosticsJSON(),
  // What the default store needs, for a hook outside any scope.
  getInitialWindowMetricsJSON: () => null,
  observeWindowMetrics: () => () => {},
  refreshWindowMetrics: () => {},
}));

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GranularSafeAreaContext } from '../context';
import {
  useSafeAreaDiagnostics,
  type UseSafeAreaDiagnosticsOptions,
  type UseSafeAreaDiagnosticsResult,
} from '../diagnosticsHook';
import { checkDiagnostics } from '../diagnosticsCheck';
import { resetDevWarnings } from '../fallback';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import { parseMetrics } from '../metrics';
import { registerStore } from '../refresh';
import { GranularSafeAreaStore } from '../store';
import type { GranularSafeAreaMetrics } from '../types';

const consoleError = console.error;

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const globalDev = globalThis as { __DEV__?: boolean };
const originalDev = globalDev.__DEV__;
const mounted: ReactTestRenderer[] = [];

function healthyDuoDiagnostics() {
  const metrics = {
    ...fixtures.iPhoneDuoOuterPortraitWithTabBar,
    deviceModel: 'iPhone19,4',
    systemVersion: '27.2',
  };
  return {
    library: 'react-native-granular-safe-areas',
    device: { machine: 'iPhone19,4', model: 'iPhone', systemVersion: '27.2' },
    sdk: { iphoneOSVersionMaxAllowed: 270200, hasIOS27_1SDK: 1 },
    windows: [
      {
        class: 'UIWindow',
        isKey: true,
        hidden: false,
        frame: { x: 0, y: 0, width: 466, height: 678 },
        safeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
        metrics,
        bars: {
          barItemsKnown: true,
          containersVisible: true,
          views: [
            {
              classes: ['UIPlatformGlassInteractionView'],
              frame: { x: 394, y: 492, width: 48, height: 162 },
              visible: true,
            },
          ],
        },
        viewControllers: {
          class: 'RNSTabBarController',
          children: [],
        },
        viewsNearEdges: [
          {
            alpha: 1,
            classes: ['UIPlatformGlassInteractionView'],
            depth: 12,
            frame: { x: 394, y: 492, width: 48, height: 162 },
            isBar: false,
          },
        ],
      },
    ],
  };
}

function brokenDuoDiagnostics() {
  const diag = healthyDuoDiagnostics();
  // Simulate the physical Duo failure: visible glass tab bar in UIKit, but systemBars empty.
  diag.windows[0]!.metrics.systemBars = [];
  diag.windows[0]!.bars.views = [];
  return diag;
}

function publish(
  store: GranularSafeAreaStore,
  metrics: GranularSafeAreaMetrics
) {
  store.publish(
    buildRegions(metrics),
    metrics,
    buildRegions(metrics, { granular: false })
  );
}

function makeStore(
  metrics: GranularSafeAreaMetrics = healthyDuoDiagnostics().windows[0]!.metrics
) {
  const store = new GranularSafeAreaStore(
    () => ({ x: 0, y: 0, width: 466, height: 678 }),
    () => {}
  );
  publish(store, metrics);
  return store;
}

function renderHook(
  store: GranularSafeAreaStore | null,
  options?: UseSafeAreaDiagnosticsOptions
) {
  let latest!: UseSafeAreaDiagnosticsResult;
  function Harness({ opts }: { opts?: UseSafeAreaDiagnosticsOptions }) {
    latest = useSafeAreaDiagnostics(opts);
    return null;
  }
  const element = (opts?: UseSafeAreaDiagnosticsOptions) =>
    store ? (
      <GranularSafeAreaContext.Provider value={store}>
        <Harness opts={opts} />
      </GranularSafeAreaContext.Provider>
    ) : (
      <Harness opts={opts} />
    );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element(options));
  });
  mounted.push(renderer);
  return {
    get current() {
      return latest;
    },
    update(nextOptions?: UseSafeAreaDiagnosticsOptions) {
      act(() => {
        renderer.update(element(nextOptions));
      });
    },
    unmount() {
      act(() => {
        renderer.unmount();
      });
    },
  };
}

/** Runs the timers due in the next `ms`, and lets every promise they start settle, all in `act`. */
async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

/** The app goes to the background and comes back, and the check it schedules runs after `ms`. */
async function foreground(ms: number) {
  await act(async () => {
    mockAppState = 'background';
    mockAppStateListeners.forEach((l) => l('background'));
    mockAppState = 'active';
    mockAppStateListeners.forEach((l) => l('active'));
    await jest.advanceTimersByTimeAsync(ms);
  });
}

/** Serves `diagnostics()` from the native side, counting the calls. */
function serve(diagnostics: () => unknown) {
  const calls = jest.fn();
  mockGetDiagnosticsJSON = () => {
    calls();
    return Promise.resolve(JSON.stringify(diagnostics()));
  };
  return calls;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
  mockPlatformOS = 'ios';
  mockAppState = 'active';
  mockNativeAvailable = true;
  mockGetDiagnosticsJSON = () => Promise.resolve(null);
  mockAppStateListeners.clear();
  resetDevWarnings();
  globalDev.__DEV__ = true;
});

afterEach(() => {
  act(() => mounted.splice(0).forEach((r) => r.unmount()));
  jest.useRealTimers();
  jest.restoreAllMocks();
  globalDev.__DEV__ = originalDev;
});

describe('useSafeAreaDiagnostics', () => {
  it('passes silently when native diagnostics are healthy', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const diag = healthyDuoDiagnostics();
    mockGetDiagnosticsJSON = () => Promise.resolve(JSON.stringify(diag));
    const store = makeStore(diag.windows[0]!.metrics);
    const onIssue = jest.fn();
    const onCheck = jest.fn();

    const hook = renderHook(store, { onIssue, onCheck, delayMs: 200 });
    await advance(200);

    expect(hook.current.report?.ok).toBe(true);
    expect(hook.current.report?.reason).toBeNull();
    expect(hook.current.fallbackActive).toBe(false);
    expect(onIssue).not.toHaveBeenCalled();
    expect(onCheck).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();

    // The same SafeAreaDiagnosticReport as checkDiagnostics, with the regions it built.
    const report = hook.current.report!;
    const checked = checkDiagnostics(diag, {
      metrics: store.getSnapshot().metrics,
      regions: store.getSnapshot().regions,
    });
    expect(Object.keys(report).sort()).toEqual(Object.keys(checked).sort());
    expect(report.regions).toEqual(checked.regions);
    expect(report.regions.length).toBeGreaterThan(0);
    expect(report.summary).toBe(checked.summary);
    expect(report.failedChecks).toEqual([]);
    expect(report.fallbackToBands).toBe(false);
    expect(report.device).toHaveProperty('fold');
  });

  it('falls back to whole bands, warns in __DEV__, and reports to onIssue when bar controls are missing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const diag = brokenDuoDiagnostics();
    mockGetDiagnosticsJSON = () => Promise.resolve(JSON.stringify(diag));
    const store = makeStore(diag.windows[0]!.metrics);
    const onIssue = jest.fn();

    // Initially the store has refined granular status (right edge) + bottom inset.
    expect(store.getSnapshot().regions.map((r) => r.kind)).toEqual([
      'status',
      'inset',
    ]);

    const hook = renderHook(store, { onIssue, delayMs: 100 });
    await advance(100);

    // Store switched to whole-band avoidance so content clears the entire right column.
    expect(hook.current.fallbackActive).toBe(true);
    expect(store.getSnapshot().fallbackToBands).toBe(true);
    expect(store.getSnapshot().regions.map((r) => r.kind)).toEqual([
      'inset',
      'inset',
    ]);
    expect(store.getSnapshot().device.granularSupported).toBe(false);

    // Structured Datadog-friendly report sent once without heavy raw diagnostics by default.
    expect(onIssue).toHaveBeenCalledTimes(1);
    const report = onIssue.mock.calls[0]![0];
    expect(report).toMatchObject({
      ok: false,
      reason: 'vertical-bar-controls-missing',
      platform: 'ios',
      fallbackToBands: true,
      device: {
        type: 'foldable',
        posture: 'folded',
        model: 'iPhone19,4',
        systemVersion: '27.2',
        granularSupported: false,
      },
    });
    expect(report.failedChecks).toHaveLength(1);
    expect(report.failedChecks[0]!.id).toBe('vertical-bar-controls');
    expect(Array.isArray(report.regions)).toBe(true);
    expect(report.fallbackToBands).toBe(true);
    expect('diagnostics' in report).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('Falling back to band avoidance.');
  });

  it('deduplicates repeated onIssue reports on foregrounding, and recovers when a later check passes', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const healthy = healthyDuoDiagnostics();
    let current = broken;
    mockGetDiagnosticsJSON = () => Promise.resolve(JSON.stringify(current));
    const store = makeStore(broken.windows[0]!.metrics);
    const onIssue = jest.fn();

    const hook = renderHook(store, { onIssue, delayMs: 50 });
    await advance(50);
    expect(onIssue).toHaveBeenCalledTimes(1);
    expect(hook.current.fallbackActive).toBe(true);

    // Foreground again with the same failure -> deduplicated.
    await foreground(50);
    expect(onIssue).toHaveBeenCalledTimes(1);

    // Device recovers -> store publishes updated metrics and diagnostics pass -> granular restored.
    current = healthy;
    act(() => publish(store, healthy.windows[0]!.metrics));
    await act(async () => {
      await hook.current.checkNow();
    });
    expect(hook.current.report?.ok).toBe(true);
    expect(hook.current.fallbackActive).toBe(false);
    expect(store.getSnapshot().regions.map((r) => r.kind)).toEqual([
      'status',
      'controls',
      'inset',
    ]);
  });

  it('respects fallbackToBands: false, deduplicate: false, and includeDiagnostics: true', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    mockGetDiagnosticsJSON = () => Promise.resolve(JSON.stringify(broken));
    const store = makeStore(broken.windows[0]!.metrics);
    const onIssue = jest.fn();

    const hook = renderHook(store, {
      onIssue,
      fallbackToBands: false,
      deduplicate: false,
      includeDiagnostics: true,
      delayMs: 50,
    });
    await advance(50);
    await act(async () => {
      await hook.current.checkNow();
    });

    expect(store.getSnapshot().fallbackToBands).toBe(false);
    expect(onIssue).toHaveBeenCalledTimes(2);
    expect(onIssue.mock.calls[0]![0].diagnostics).toEqual(broken);
  });

  it('reports native-unavailable when the native module is not linked on iOS/Android', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockNativeAvailable = false;
    const store = makeStore();
    const onIssue = jest.fn();

    const hook = renderHook(store, { onIssue, delayMs: 50 });
    await advance(50);

    expect(hook.current.report?.ok).toBe(false);
    expect(hook.current.report?.reason).toBe('native-unavailable');
    expect(hook.current.report?.regions).toEqual([]);
    expect(hook.current.report?.failedChecks).toHaveLength(1);
    expect(hook.current.fallbackActive).toBe(true);
    expect(onIssue).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('warns about a missing native module once, in the default store’s words', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockNativeAvailable = false;

    // No scope: the hook reads the default store, created here, which warns as it's created.
    const hook = renderHook(null, { delayMs: 50 });
    expect(warn).toHaveBeenCalledTimes(1);
    await advance(50);

    expect(hook.current.report?.reason).toBe('native-unavailable');
    expect(hook.current.report?.summary).toContain('on iOS');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('does not fire onIssue on web or for mocked providers', async () => {
    const onIssue = jest.fn();
    mockPlatformOS = 'web';
    mockNativeAvailable = false;
    const store = makeStore();

    const webHook = renderHook(store, { onIssue, delayMs: 50 });
    await advance(50);
    expect(webHook.current.report?.ok).toBe(true);
    expect(webHook.current.report?.regions).toEqual([
      ...store.getSnapshot().regions,
    ]);
    expect(onIssue).not.toHaveBeenCalled();

    // Mocked provider on iOS
    mockPlatformOS = 'ios';
    mockNativeAvailable = true;
    const mockedStore = makeStore();
    mockedStore.setMocked(true);
    const mockedHook = renderHook(mockedStore, { onIssue, delayMs: 50 });
    await advance(50);
    expect(mockedHook.current.report?.ok).toBe(true);
    expect(onIssue).not.toHaveBeenCalled();
  });

  it('agrees with its report about bands on the web and before iOS 27.1', async () => {
    mockPlatformOS = 'web';
    mockNativeAvailable = false;
    const webMetrics = {
      ...fixtures.iPhone18ProPortrait,
      platform: 'web' as const,
    };
    const web = renderHook(makeStore(webMetrics), { delayMs: 50 });
    await advance(50);
    expect(web.current.report?.fallbackToBands).toBe(true);
    expect(web.current.fallbackActive).toBe(true);

    mockPlatformOS = 'ios';
    mockNativeAvailable = true;
    const ios18 = {
      ...fixtures.iPhone18ProPortrait,
      systemVersion: '18.5',
      reservedRegionsSupported: false,
    };
    serve(() => ({
      device: { machine: 'iPhone17,1', systemVersion: '18.5' },
      sdk: { hasIOS27_1SDK: 0 },
      windows: [{ class: 'UIWindow', isKey: true, metrics: ios18 }],
    }));
    const onIssue = jest.fn();
    const old = renderHook(makeStore(ios18), { onIssue, delayMs: 50 });
    await advance(50);
    expect(old.current.report).toMatchObject({
      ok: true,
      fallbackToBands: true,
    });
    expect(old.current.fallbackActive).toBe(true);
    // An expected limit: nothing forced on the store, and nothing to report.
    expect(onIssue).not.toHaveBeenCalled();
  });

  it('clears forced band fallback on unmount', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    mockGetDiagnosticsJSON = () => Promise.resolve(JSON.stringify(broken));
    const store = makeStore(broken.windows[0]!.metrics);

    const hook = renderHook(store, { delayMs: 50 });
    await advance(50);
    expect(store.getSnapshot().fallbackToBands).toBe(true);

    hook.unmount();
    expect(store.getSnapshot().fallbackToBands).toBe(false);
  });
});

describe('useSafeAreaDiagnostics while falling back', () => {
  it('checks again on its own when the metrics change, though not structurally', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const healthy = healthyDuoDiagnostics();
    let current = broken;
    serve(() => current);
    const store = makeStore(broken.windows[0]!.metrics);

    const hook = renderHook(store, { delayMs: 50 });
    await advance(50);
    expect(hook.current.fallbackActive).toBe(true);

    // The tab bar shows up: only `systemBars` changes, which the structural signature ignores.
    current = healthy;
    act(() => publish(store, healthy.windows[0]!.metrics));
    await advance(50);

    expect(hook.current.report?.ok).toBe(true);
    expect(hook.current.fallbackActive).toBe(false);
    expect(store.getSnapshot().fallbackToBands).toBe(false);
  });

  it('checks again a few times at growing intervals, then stops', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const calls = serve(() => broken);
    renderHook(makeStore(broken.windows[0]!.metrics), { delayMs: 50 });

    await advance(50);
    expect(calls).toHaveBeenCalledTimes(1);
    // 100, 200, 400, 800 and 1600 ms after each failed check.
    for (const [delay, total] of [
      [99, 1],
      [1, 2],
      [200, 3],
      [400, 4],
      [800, 5],
      [1600, 6],
    ] as const) {
      await advance(delay);
      expect(calls).toHaveBeenCalledTimes(total);
    }
    await advance(60000);
    expect(calls).toHaveBeenCalledTimes(6);
  });

  it('recovers through a later check when the native side heals without a metrics change', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const healthy = healthyDuoDiagnostics();
    let failing = true;
    mockGetDiagnosticsJSON = () =>
      failing
        ? Promise.reject(new Error('No key window yet'))
        : Promise.resolve(JSON.stringify(healthy));
    const store = makeStore(healthy.windows[0]!.metrics);
    const onIssue = jest.fn();
    const hook = renderHook(store, { onIssue, delayMs: 50 });

    await advance(50);
    expect(hook.current.report).toMatchObject({
      ok: false,
      reason: 'check-failed',
      fallbackToBands: true,
      failedChecks: [
        {
          id: 'diagnostics',
          message:
            'Failed to collect native safe-area diagnostics: No key window yet',
        },
      ],
    });
    expect(store.getSnapshot().fallbackToBands).toBe(true);
    expect(onIssue).toHaveBeenCalledTimes(1);

    failing = false;
    await advance(100);
    expect(hook.current.report?.ok).toBe(true);
    expect(store.getSnapshot().fallbackToBands).toBe(false);
  });
});

describe('useSafeAreaDiagnostics and metrics-sync', () => {
  it('looks again before falling back when the store trails the window', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const healthy = healthyDuoDiagnostics();
    const calls = serve(() => healthy);
    // The store still has the metrics from before the tab bar showed up.
    const store = makeStore(fixtures.iPhoneDuoOuterPortrait);
    const onIssue = jest.fn();
    const onCheck = jest.fn();
    const hook = renderHook(store, { onIssue, onCheck, delayMs: 50 });

    await advance(50);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().fallbackToBands).toBe(false);
    expect(onIssue).not.toHaveBeenCalled();
    expect(onCheck).not.toHaveBeenCalled();

    // The store catches up before the next look.
    act(() => publish(store, healthy.windows[0]!.metrics));
    await advance(50);
    expect(hook.current.report?.ok).toBe(true);
    expect(store.getSnapshot().fallbackToBands).toBe(false);
    expect(onIssue).not.toHaveBeenCalled();
  });

  it('falls back when the store still trails after a few looks', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const calls = serve(() => healthyDuoDiagnostics());
    const store = makeStore(fixtures.iPhoneDuoOuterPortrait);
    const onIssue = jest.fn();
    const hook = renderHook(store, { onIssue, delayMs: 50 });

    await advance(50);
    await advance(50);
    expect(store.getSnapshot().fallbackToBands).toBe(false);
    await advance(50);
    expect(calls).toHaveBeenCalledTimes(3);
    expect(hook.current.report?.reason).toBe('metrics-out-of-sync');
    expect(store.getSnapshot().fallbackToBands).toBe(true);
    expect(onIssue).toHaveBeenCalledTimes(1);
  });
});

describe('useSafeAreaDiagnostics with other fallbacks around', () => {
  it('keeps the store falling back while any hook still fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    serve(() => broken);
    const store = makeStore(broken.windows[0]!.metrics);

    const first = renderHook(store, { delayMs: 50 });
    const second = renderHook(store, { delayMs: 50 });
    await advance(50);
    expect(first.current.fallbackActive).toBe(true);
    expect(second.current.fallbackActive).toBe(true);

    first.unmount();
    expect(store.getSnapshot().fallbackToBands).toBe(true);
    second.unmount();
    expect(store.getSnapshot().fallbackToBands).toBe(false);
  });

  it('falls back in every SafeAreaScope of the window, also ones that mount while it fails, but not in mocked ones', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const healthy = healthyDuoDiagnostics();
    let current = broken;
    serve(() => current);
    const metrics = broken.windows[0]!.metrics;
    const store = makeStore(metrics);
    const scope = makeStore(metrics);
    const mocked = makeStore(metrics);
    mocked.setMocked(true);
    const stops = [registerStore(scope), registerStore(mocked)];

    const hook = renderHook(store, { delayMs: 50 });
    await advance(50);
    expect(store.getSnapshot().fallbackToBands).toBe(true);
    expect(scope.getSnapshot().fallbackToBands).toBe(true);
    expect(mocked.getSnapshot().fallbackToBands).toBe(false);

    const sheet = makeStore(metrics);
    stops.push(registerStore(sheet));
    expect(sheet.getSnapshot().fallbackToBands).toBe(true);

    // A later check passes: every store it turned fallback on in goes back to granular regions.
    current = healthy;
    act(() => publish(store, healthy.windows[0]!.metrics));
    await act(async () => {
      await hook.current.checkNow();
    });
    for (const each of [store, scope, sheet]) {
      expect(each.getSnapshot().fallbackToBands).toBe(false);
    }
    stops.forEach((stop) => stop());
  });

  it('leaves a fallback it did not turn on alone', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const healthy = healthyDuoDiagnostics();
    let current = broken;
    serve(() => current);
    const store = makeStore(broken.windows[0]!.metrics);
    store.setFallbackToBands(true);

    const hook = renderHook(store, { delayMs: 50 });
    await advance(50);
    expect(hook.current.report?.ok).toBe(false);

    current = healthy;
    act(() => publish(store, healthy.windows[0]!.metrics));
    await act(async () => {
      await hook.current.checkNow();
    });
    expect(hook.current.report?.ok).toBe(true);
    expect(store.getSnapshot().fallbackToBands).toBe(true);
    hook.unmount();
    expect(store.getSnapshot().fallbackToBands).toBe(true);
  });
});

describe('useSafeAreaDiagnostics callbacks', () => {
  it('keeps going when onIssue throws during a timed check', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    serve(() => broken);
    const onIssue = jest.fn(() => {
      throw new Error('Telemetry is down');
    });
    const onCheck = jest.fn();
    const error = console.error as jest.Mock;
    error.mockImplementation(() => {});
    const hook = renderHook(makeStore(broken.windows[0]!.metrics), {
      onIssue,
      onCheck,
      delayMs: 50,
    });

    await advance(50);
    expect(onIssue).toHaveBeenCalledTimes(1);
    expect(onCheck).toHaveBeenCalledTimes(1);
    expect(hook.current.report?.ok).toBe(false);
    expect(hook.current.fallbackActive).toBe(true);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('onIssue threw'),
      expect.objectContaining({ message: 'Telemetry is down' })
    );
  });

  it('reports a failure again after a check passed in between', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const healthy = healthyDuoDiagnostics();
    let current = broken;
    serve(() => current);
    const store = makeStore(broken.windows[0]!.metrics);
    const onIssue = jest.fn();
    const hook = renderHook(store, { onIssue, delayMs: 50 });

    await advance(50);
    expect(onIssue).toHaveBeenCalledTimes(1);

    current = healthy;
    act(() => publish(store, healthy.windows[0]!.metrics));
    await advance(50);
    expect(hook.current.report?.ok).toBe(true);

    current = broken;
    act(() => publish(store, broken.windows[0]!.metrics));
    await foreground(50);
    expect(hook.current.report?.ok).toBe(false);
    expect(onIssue).toHaveBeenCalledTimes(2);
  });
});

describe('useSafeAreaDiagnostics options', () => {
  it('checks nothing while disabled, and lets go of its fallback when disabled', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = brokenDuoDiagnostics();
    const calls = serve(() => broken);
    const store = makeStore(broken.windows[0]!.metrics);

    const hook = renderHook(store, { enabled: false, delayMs: 50 });
    await advance(5000);
    expect(calls).not.toHaveBeenCalled();
    expect(hook.current.report).toBeNull();
    expect(mockAppStateListeners.size).toBe(0);

    hook.update({ enabled: true, delayMs: 50 });
    await advance(50);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().fallbackToBands).toBe(true);

    hook.update({ enabled: false, delayMs: 50 });
    expect(store.getSnapshot().fallbackToBands).toBe(false);
    await advance(60000);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('ignores foregrounding with checkOnForeground: false', async () => {
    const healthy = healthyDuoDiagnostics();
    const calls = serve(() => healthy);
    renderHook(makeStore(healthy.windows[0]!.metrics), {
      checkOnForeground: false,
      delayMs: 50,
    });
    await advance(50);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(mockAppStateListeners.size).toBe(0);

    await foreground(50);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('checks on foregrounding, and stops listening once unmounted', async () => {
    const healthy = healthyDuoDiagnostics();
    const calls = serve(() => healthy);
    const hook = renderHook(makeStore(healthy.windows[0]!.metrics), {
      delayMs: 50,
    });
    await advance(50);
    expect(mockAppStateListeners.size).toBe(1);

    await foreground(50);
    expect(calls).toHaveBeenCalledTimes(2);

    hook.unmount();
    expect(mockAppStateListeners.size).toBe(0);
  });
});

test('disabled while pending should not reactivate fallback', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  let finish!: (value: string) => void;
  mockGetDiagnosticsJSON = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const store = makeStore();
  const hook = renderHook(store, { delayMs: 5 });
  await advance(5);
  hook.update({ enabled: false });
  await act(async () => {
    finish('{}');
  });
  expect(store.getSnapshot().fallbackToBands).toBe(false);
});
test('unregistered targets are released promptly', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockNativeAvailable = false;
  const store = makeStore();
  renderHook(store, { delayMs: 1 });
  await advance(1);
  const other = makeStore();
  const remove = registerStore(other);
  expect(other.getSnapshot().fallbackToBands).toBe(true);
  remove();
  expect(other.getSnapshot().fallbackToBands).toBe(false);
});
test('default store stuck in another orientation should fail sync', async () => {
  const diag = healthyDuoDiagnostics();
  const store = makeStore(fixtures.iPhoneDuoOuterLandscape);
  serve(() => diag);
  const hook = renderHook(store, { delayMs: 1 });
  await advance(300);
  expect(hook.current.report?.reason).toBe('metrics-out-of-sync');
});
test('live scope leaving mock while failure is active acquires fallback', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const store = makeStore();
  mockNativeAvailable = false;
  const other = makeStore();
  other.setMocked(true);
  const remove = registerStore(other);
  renderHook(store, { delayMs: 1 });
  await advance(1);
  other.setMocked(false);
  publish(other, fixtures.iPhoneDuoOuterPortrait);
  const fallback = other.getSnapshot().fallbackToBands;
  remove();
  expect(fallback).toBe(true);
});

test('uses the observed window even when a different window is key', () => {
  const diag = healthyDuoDiagnostics();
  const observed = { ...diag.windows[0], windowId: 'app', isKey: false };
  const key = { ...brokenDuoDiagnostics().windows[0], windowId: 'other' };
  const windows = [key, observed];
  expect(
    checkDiagnostics({ ...diag, windows, observedWindowId: 'app' }).ok
  ).toBe(true);
  expect(
    checkDiagnostics({ ...diag, windows, observedWindowId: 'other' }).ok
  ).toBe(false);
  expect(
    checkDiagnostics({ ...diag, windows, observedWindowId: 'missing' }).ok
  ).toBe(false);
});

test('scopes acquire and release fallback as their window changes, even with identical metrics', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const metrics = (windowId: string) =>
    parseMetrics(
      JSON.stringify({ ...fixtures.iPhoneDuoOuterPortrait, windowId })
    )!;
  const store = makeStore(metrics('one'));
  const other = makeStore(metrics('two'));
  const remove = registerStore(other);
  try {
    mockNativeAvailable = false;
    renderHook(store, { delayMs: 1 });
    await advance(1);
    expect(other.getSnapshot().fallbackToBands).toBe(false);
    publish(other, metrics('one'));
    expect(other.getSnapshot().fallbackToBands).toBe(true);
    publish(other, metrics('two'));
    expect(other.getSnapshot().fallbackToBands).toBe(false);
  } finally {
    remove();
  }
});

test('an unidentified failing store cannot claim a different, identified window', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const metrics = parseMetrics(
    JSON.stringify({
      ...fixtures.iPhoneDuoOuterPortrait,
      windowId: 'elsewhere',
    })
  )!;
  const other = makeStore(metrics);
  const remove = registerStore(other);
  try {
    mockNativeAvailable = false;
    renderHook(makeStore(), { delayMs: 1 });
    await advance(1);
    expect(other.getSnapshot().fallbackToBands).toBe(false);
  } finally {
    remove();
  }
});
