import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState, Platform } from 'react-native';
import { getDeviceInfo } from './device';
import {
  checkStoreDiagnostics,
  platformName,
  type DiagnosticCheck,
  type SafeAreaDiagnosticReport,
} from './diagnosticsCheck';
import { detectMetricsFallback, warnGranularUnavailable } from './fallback';
import { useGranularSafeAreaStore } from './hooks';
import { getDiagnosticsJSON, isNativeModuleAvailable } from './nativeBridge';
import { metricsWindowId } from './metrics';
import { observeStores } from './refresh';
import type { GranularSafeAreaStore } from './store';
import type { GranularSafeAreaMetrics } from './types';

export type UseSafeAreaDiagnosticsOptions = {
  /**
   * Called when granular safe areas fail to register or pass diagnostics (for example, to report to Datadog, Sentry,
   * or customer support logs). Only invoked on failures (`report.ok === false`).
   */
  onIssue?: (report: SafeAreaDiagnosticReport) => void;
  /**
   * Called after every diagnostic check (both passing and failing), e.g. to record health telemetry or observe
   * recovery after a transient failure.
   */
  onCheck?: (report: SafeAreaDiagnosticReport) => void;
  /** Enable or disable automatic diagnostic checks. Defaults to `true`. */
  enabled?: boolean;
  /**
   * Automatically fall back to whole-band safe-area avoidance while a check is failing, and restore granular regions
   * if a later check passes. The check is of the window, so this applies to every view in it: outside any
   * `SafeAreaScope` and in each scope (not a mocked one), including scopes that mount while it fails. While falling
   * back, checks run again whenever the metrics change, and a few more times at growing intervals. Defaults to `true`.
   */
  fallbackToBands?: boolean;
  /**
   * Milliseconds to wait after mount, structural metrics changes, or returning to the foreground before inspecting
   * the native hierarchy, so initial layout and transitions can settle. Defaults to `1500`.
   */
  delayMs?: number;
  /** Re-run diagnostics when the app returns to the foreground (`AppState` -> `'active'`). Defaults to `true`. */
  checkOnForeground?: boolean;
  /**
   * Only invoke `onIssue` once per distinct failure signature (`reason` + failed check IDs) until a check passes,
   * avoiding duplicate log entries on repeated foregrounds while still reporting a failure that comes back. Defaults
   * to `true`.
   */
  deduplicate?: boolean;
  /**
   * Include the raw `getDiagnostics()` payload on `report.diagnostics`. Defaults to `false` so telemetry payloads
   * stay compact for services like Datadog.
   */
  includeDiagnostics?: boolean;
};

export type UseSafeAreaDiagnosticsResult = {
  /** Most recent diagnostic report, or `null` before the first check finishes. */
  report: SafeAreaDiagnosticReport | null;
  /**
   * `true` while views avoid whole bands: band-avoidance fallback is forced on the hook's store (the nearest
   * `SafeAreaScope`'s, or else the window's), by this hook after a failed check or otherwise, or the platform only has
   * bands (the web, iOS before 27.1), as `report.fallbackToBands` says.
   */
  fallbackActive: boolean;
  /** Run a diagnostic check immediately and return its report. */
  checkNow: () => Promise<SafeAreaDiagnosticReport>;
};

function metricsSignature(metrics: GranularSafeAreaMetrics | null): string {
  if (!metrics) return 'null';
  return [
    metricsWindowId(metrics),
    metrics.platform,
    Math.round(metrics.width),
    Math.round(metrics.height),
    metrics.verticalBarEdge ?? 'none',
    metrics.tabBarEdge ?? 'none',
    metrics.barContainersVisible ? '1' : '0',
    metrics.barItemsKnown ? '1' : '0',
    metrics.reservedRegionsSupported ? '1' : '0',
    metrics.divisions.length,
  ].join(':');
}

/**
 * How many times a check that fails only on `metrics-sync` is repeated before falling back: the store follows the
 * native window a moment late after a change, while the native side reads the system UI again.
 */
const SYNC_RETRIES = 2;
const SYNC_RETRY_MS = 1000;
/** While falling back, how many more times a check runs on its own, each twice as long after the last. */
const FAILURE_RETRIES = 5;
const MAX_RETRY_DELAY_MS = 30000;

type FallbackClaims = {
  /** The hooks whose last check failed. */
  holders: Set<object>;
  /** Whether the first of them turned fallback on, rather than finding it already on. */
  turnedOn: boolean;
};

const fallbackClaims = new WeakMap<GranularSafeAreaStore, FallbackClaims>();

/**
 * Falls back to bands on `store` for `holder`. Counted, so two hooks don't undo each other: the store falls back while
 * any of them asks it to. A fallback something else turned on is left alone, and so is turning it off.
 */
function claimFallback(store: GranularSafeAreaStore, holder: object) {
  let claims = fallbackClaims.get(store);
  if (!claims) {
    claims = { holders: new Set(), turnedOn: false };
    fallbackClaims.set(store, claims);
  }
  if (claims.holders.has(holder)) return;
  if (claims.holders.size === 0) {
    claims.turnedOn = !store.getSnapshot().fallbackToBands;
  }
  claims.holders.add(holder);
  if (claims.turnedOn) store.setFallbackToBands(true);
}

/** Withdraws `holder`'s claim. The last one out turns fallback off again, if the claims turned it on. */
function releaseFallback(store: GranularSafeAreaStore, holder: object) {
  const claims = fallbackClaims.get(store);
  if (!claims?.holders.delete(holder) || claims.holders.size > 0) return;
  if (claims.turnedOn) {
    claims.turnedOn = false;
    store.setFallbackToBands(false);
  }
}

const bandsOnlyCache = new WeakMap<GranularSafeAreaMetrics, boolean>();

/** Whether the platform only has whole bands here (the web, iOS before 27.1): an expected limit, not a failure. */
function platformBandsOnly(metrics: GranularSafeAreaMetrics | null): boolean {
  if (!metrics) return Platform.OS === 'web';
  let bandsOnly = bandsOnlyCache.get(metrics);
  if (bandsOnly === undefined) {
    bandsOnly = detectMetricsFallback(metrics)?.isIssue === false;
    bandsOnlyCache.set(metrics, bandsOnly);
  }
  return bandsOnly;
}

/** Runs a callback the app passed in, so one that throws can't stop the check, or the other callback. */
function callSafely(
  name: 'onIssue' | 'onCheck',
  callback: ((report: SafeAreaDiagnosticReport) => void) | undefined,
  report: SafeAreaDiagnosticReport
) {
  if (!callback) return;
  try {
    callback(report);
  } catch (error) {
    console.error(
      `react-native-granular-safe-areas: useSafeAreaDiagnostics' ${name} threw.`,
      error
    );
  }
}

type Trigger = 'auto' | 'manual';

/**
 * Opt-in runtime diagnostics and external logging hook.
 *
 * Verifies that the native safe-area bridge and system bar controls registered properly after mount, structural layout
 * changes, and app foregrounding. When a check fails:
 *
 * - Automatically switches the active store to whole-band avoidance (unless `fallbackToBands: false`) so content
 *   doesn't collide with unrecognized system bars, and restores granular regions if a later check passes. While it
 *   falls back, it checks again whenever the metrics change, and a few more times at growing intervals.
 * - Logs a clear warning in `__DEV__`.
 * - Calls `onIssue(report)` with a structured, Datadog/Sentry-friendly payload for customer support debugging.
 *
 * ```tsx
 * useSafeAreaDiagnostics({
 *   onIssue: (report) => {
 *     DdLogs.warn('Granular safe areas unavailable', {
 *       reason: report.reason,
 *       summary: report.summary,
 *       device: report.device,
 *       failedChecks: report.failedChecks,
 *     });
 *   },
 * });
 * ```
 */
export function useSafeAreaDiagnostics(
  options: UseSafeAreaDiagnosticsOptions = {}
): UseSafeAreaDiagnosticsResult {
  const {
    onIssue,
    onCheck,
    enabled = true,
    fallbackToBands: autoFallback = true,
    delayMs = 1500,
    checkOnForeground = true,
    deduplicate = true,
    includeDiagnostics = false,
  } = options;

  const store = useGranularSafeAreaStore();
  const [report, setReport] = useState<SafeAreaDiagnosticReport | null>(null);
  // Each getter is the server snapshot too: without one, React throws while rendering on the server or for a static
  // export.
  const getFallbackActive = () => {
    const snapshot = store.getSnapshot();
    return snapshot.fallbackToBands || platformBandsOnly(snapshot.metrics);
  };
  const fallbackActive = useSyncExternalStore(
    store.subscribe,
    getFallbackActive,
    getFallbackActive
  );
  const getSignature = () => metricsSignature(store.getSnapshot().metrics);
  const signature = useSyncExternalStore(
    store.subscribe,
    getSignature,
    getSignature
  );

  const getWindow = () => metricsWindowId(store.getSnapshot().metrics);
  const observedId = useSyncExternalStore(
    store.subscribe,
    getWindow,
    getWindow
  );
  const getMocked = () => store.isMocked;
  const mocked = useSyncExternalStore(store.subscribe, getMocked, getMocked);
  const onIssueRef = useRef(onIssue);
  const onCheckRef = useRef(onCheck);
  useLayoutEffect(() => {
    onIssueRef.current = onIssue;
    onCheckRef.current = onCheck;
  });

  // This hook in the stores' fallback claims.
  const [holder] = useState(() => ({}));
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const heldRef = useRef<{
    windowId: string | undefined;
    stop: () => void;
  } | null>(null);
  const syncRetriesRef = useRef(0);
  const failureRetriesRef = useRef(0);
  const reportedIssuesRef = useRef(new Set<string>());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runCheckRef = useRef<
    ((trigger: Trigger) => Promise<SafeAreaDiagnosticReport>) | null
  >(null);

  const release = useCallback(() => {
    const held = heldRef.current;
    heldRef.current = null;
    held?.stop();
  }, []);

  const setFallback = useCallback(
    (failing: boolean) => {
      if (!failing || !autoFallback || store.isMocked) {
        release();
        return;
      }
      const windowId = metricsWindowId(store.getSnapshot().metrics);
      if (heldRef.current && heldRef.current.windowId === windowId) return;
      release();
      // The hook can also run against a store provided directly by the host.
      claimFallback(store, holder);
      const stop = observeStores((other, registered) => {
        if (other === store) return;
        const id = metricsWindowId(other.getSnapshot().metrics);
        if (
          registered &&
          !other.isMocked &&
          (!windowId || !id || id === windowId)
        ) {
          claimFallback(other, holder);
        } else {
          releaseFallback(other, holder);
        }
      });
      heldRef.current = {
        windowId,
        stop: () => {
          stop();
          releaseFallback(store, holder);
        },
      };
    },
    [store, holder, autoFallback, release]
  );

  const schedule = useCallback((delay: number) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      runCheckRef.current?.('auto').catch((error: unknown) => {
        console.error(
          'react-native-granular-safe-areas: a safe-area diagnostic check failed to run.',
          error
        );
      });
    }, delay);
  }, []);

  const cancelScheduled = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const emitIssue = useCallback(
    (next: SafeAreaDiagnosticReport) => {
      if (next.ok || !next.reason) return;
      // The default store and `SafeAreaScope` warn about a missing native module in these words, so it's said once.
      const warning =
        next.reason === 'native-unavailable'
          ? `Native GranularSafeAreas module is unavailable on ${Platform.OS} (not linked or unsupported runtime).`
          : next.summary;
      warnGranularUnavailable(next.reason, warning, {
        device: next.device,
        failedChecks: next.failedChecks.map((c) => c.id),
      });
      const key = `${next.reason}:${next.failedChecks.map((c) => c.id).join(',')}`;
      if (!deduplicate || !reportedIssuesRef.current.has(key)) {
        reportedIssuesRef.current.add(key);
        callSafely('onIssue', onIssueRef.current, next);
      }
    },
    [deduplicate]
  );

  const runCheck = useCallback(
    async (trigger: Trigger): Promise<SafeAreaDiagnosticReport> => {
      const runId = ++runIdRef.current;
      const wasMocked = store.isMocked;
      const initialSnapshot = store.getSnapshot();
      const isCurrent = () =>
        mountedRef.current &&
        runId === runIdRef.current &&
        store.isMocked === wasMocked &&
        metricsWindowId(store.getSnapshot().metrics) ===
          metricsWindowId(initialSnapshot.metrics);

      /** Hands a conclusive report on: to the state, to the callbacks, and to the checks that follow. */
      const finish = (next: SafeAreaDiagnosticReport) => {
        if (!isCurrent()) return next;
        syncRetriesRef.current = 0;
        setReport(next);
        if (next.ok) {
          // A failure that comes back after a pass is reported again.
          reportedIssuesRef.current.clear();
          failureRetriesRef.current = 0;
        } else {
          emitIssue(next);
          if (
            isCurrent() &&
            trigger === 'auto' &&
            heldRef.current &&
            failureRetriesRef.current < FAILURE_RETRIES
          ) {
            failureRetriesRef.current += 1;
            schedule(
              Math.min(
                delayMs * 2 ** failureRetriesRef.current,
                MAX_RETRY_DELAY_MS
              )
            );
          }
        }
        if (isCurrent()) callSafely('onCheck', onCheckRef.current, next);
        return next;
      };

      if (store.isMocked || Platform.OS === 'web') {
        if (isCurrent()) setFallback(false);
        return finish({
          ok: true,
          reason: null,
          summary: store.isMocked
            ? 'Mock safe-area metrics active; native diagnostics skipped.'
            : 'Web uses CSS safe-area bands; native granular diagnostics do not apply.',
          platform: store.isMocked ? initialSnapshot.device.platform : 'web',
          device: initialSnapshot.device,
          regions: [...initialSnapshot.regions],
          fallbackToBands:
            initialSnapshot.fallbackToBands ||
            platformBandsOnly(initialSnapshot.metrics),
          checks: [],
          failedChecks: [],
          timestamp: new Date().toISOString(),
          ...(includeDiagnostics ? { diagnostics: null } : {}),
        });
      }

      const runtimePlatform: 'ios' | 'android' | 'unknown' =
        Platform.OS === 'ios' || Platform.OS === 'android'
          ? Platform.OS
          : 'unknown';

      /** The report of a check that couldn't look at the native side at all. */
      const failure = (
        reason: 'native-unavailable' | 'check-failed',
        check: DiagnosticCheck
      ) => {
        if (isCurrent()) setFallback(true);
        const latest = store.getSnapshot();
        const fallbackToBands =
          reason === 'native-unavailable' || latest.fallbackToBands;
        return finish({
          ok: false,
          reason,
          summary: check.message,
          platform: runtimePlatform,
          device: getDeviceInfo(latest.metrics, {
            platform: runtimePlatform,
            fallbackToBands,
          }),
          regions: [],
          fallbackToBands,
          checks: [check],
          failedChecks: [check],
          timestamp: new Date().toISOString(),
          ...(includeDiagnostics ? { diagnostics: null } : {}),
        });
      };

      if (!isNativeModuleAvailable) {
        return failure('native-unavailable', {
          id: 'native-module',
          status: 'fail',
          message: `Native GranularSafeAreas module is unavailable on ${platformName(runtimePlatform)} (not linked or unsupported runtime).`,
        });
      }

      let raw: Record<string, unknown> | null = null;
      try {
        const json = await getDiagnosticsJSON();
        raw = json ? (JSON.parse(json) as Record<string, unknown>) : null;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return failure('check-failed', {
          id: 'diagnostics',
          status: 'fail',
          message: `Failed to collect native safe-area diagnostics: ${detail}`,
        });
      }

      const latest = store.getSnapshot();
      const result = checkStoreDiagnostics(raw, store.scopeId, {
        metrics: latest.metrics,
        regions: latest.regions,
      });

      // The store can trail the native window for a moment after a change: before falling back because it doesn't
      // match, look again a little later.
      if (
        trigger === 'auto' &&
        !result.ok &&
        !heldRef.current &&
        result.failedChecks.every((check) => check.id === 'metrics-sync') &&
        syncRetriesRef.current < SYNC_RETRIES
      ) {
        if (isCurrent()) {
          syncRetriesRef.current += 1;
          schedule(Math.min(delayMs, SYNC_RETRY_MS));
        }
        return result;
      }

      if (isCurrent()) setFallback(!result.ok);
      return finish({
        ...result,
        // Whether views avoid whole bands after this check: forced on the store, or all the platform has.
        fallbackToBands:
          store.getSnapshot().fallbackToBands ||
          (result.ok && result.fallbackToBands),
        timestamp: new Date().toISOString(),
        ...(includeDiagnostics ? { diagnostics: raw } : {}),
      });
    },
    [store, includeDiagnostics, emitIssue, setFallback, schedule, delayMs]
  );
  useLayoutEffect(() => {
    runCheckRef.current = runCheck;
  }, [runCheck]);

  const checkNow = useCallback(
    () => (runCheckRef.current ?? runCheck)('manual'),
    [runCheck]
  );

  const scheduleCheck = useCallback(
    () => schedule(delayMs),
    [schedule, delayMs]
  );

  // Invalidate pending promises synchronously at commit, even if a replacement
  // check will not start (disabled) or is delayed by the settling timer.
  useLayoutEffect(() => {
    const generation = runIdRef;
    mountedRef.current = true;
    syncRetriesRef.current = 0;
    failureRetriesRef.current = 0;
    return () => {
      mountedRef.current = false;
      generation.current++;
      cancelScheduled();
      release();
    };
  }, [
    store,
    enabled,
    autoFallback,
    mocked,
    observedId,
    cancelScheduled,
    release,
  ]);

  useEffect(() => {
    if (!enabled) {
      cancelScheduled();
      setFallback(false);
      return;
    }
    if (!autoFallback) setFallback(false);
    scheduleCheck();
    return cancelScheduled;
  }, [
    enabled,
    autoFallback,
    signature,
    mocked,
    scheduleCheck,
    cancelScheduled,
    setFallback,
  ]);

  // The signature only follows structural changes. While falling back, any change of the metrics (system bars,
  // occlusions, insets) may be the one that fixes it, so it's checked again.
  useEffect(() => {
    if (!enabled) return;
    let metrics = store.getSnapshot().metrics;
    return store.subscribe(() => {
      const next = store.getSnapshot().metrics;
      if (next === metrics) return;
      metrics = next;
      if (heldRef.current) scheduleCheck();
    });
  }, [enabled, store, scheduleCheck]);

  useEffect(() => {
    if (!enabled || !checkOnForeground || Platform.OS === 'web') return;
    if (typeof AppState?.addEventListener !== 'function') return;
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (previous !== 'active' && nextState === 'active') {
        failureRetriesRef.current = 0;
        scheduleCheck();
      }
      previous = nextState;
    });
    return () => subscription.remove();
  }, [enabled, checkOnForeground, scheduleCheck]);

  return { report, fallbackActive, checkNow };
}
