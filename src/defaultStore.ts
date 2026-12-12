import { Platform } from 'react-native';
import { detectMetricsFallback, warnGranularUnavailable } from './fallback';
import { buildRegions } from './geometry';
import { parseMetrics } from './metrics';
import {
  getInitialWindowMetricsJSON,
  isNativeModuleAvailable,
  observeWindowMetrics,
  refreshWindowMetrics,
} from './nativeBridge';
import { registerStore } from './refresh';
import { GranularSafeAreaStore } from './store';
import type { GranularSafeAreaMetrics, Rect } from './types';

/** Where the store this module made is stopped, kept across evaluations of the module. */
const DISPOSE_KEY = '__granularSafeAreasDisposeDefaultStore';
const globals = globalThis as { [DISPOSE_KEY]?: () => void };

// Fast Refresh evaluates this module again, which starts over with a new store. Stop the one the previous evaluation
// made, which would otherwise keep following the window and being refreshed for nothing.
globals[DISPOSE_KEY]?.();
globals[DISPOSE_KEY] = undefined;

let defaultStore: GranularSafeAreaStore | null = null;

/**
 * The store for views outside any `SafeAreaScope`: the app's window, as a provider covering the whole
 * window would see it. It starts with the window's metrics as they are when it's created, so the first frame is
 * already right, and follows them from then on.
 */
export function getDefaultStore(): GranularSafeAreaStore {
  if (defaultStore) return defaultStore;
  let window: Rect | null = null;
  const store = new GranularSafeAreaStore(() => window, refreshWindowMetrics);
  const nativeMissing =
    !isNativeModuleAvailable &&
    (Platform.OS === 'ios' || Platform.OS === 'android');
  if (nativeMissing) {
    warnGranularUnavailable(
      'native-unavailable',
      `Native GranularSafeAreas module is unavailable on ${Platform.OS} (not linked or unsupported runtime).`
    );
  }
  const publish = (metrics: GranularSafeAreaMetrics) => {
    window = { x: 0, y: 0, width: metrics.width, height: metrics.height };
    // Only for the warning, which only development builds show: the store works out the same for the device info.
    if (typeof __DEV__ !== 'undefined' && __DEV__ && !nativeMissing) {
      const fallback = detectMetricsFallback(metrics);
      if (fallback) warnGranularUnavailable(fallback.reason, fallback.message);
    }
    store.publish(
      buildRegions(metrics),
      metrics,
      buildRegions(metrics, { granular: false })
    );
  };
  const initial = parseMetrics(getInitialWindowMetricsJSON());
  if (initial) publish(initial);
  const stopObserving = observeWindowMetrics(publish);
  const unregister = registerStore(store);
  defaultStore = store;
  globals[DISPOSE_KEY] = () => {
    stopObserving();
    unregister();
    if (defaultStore === store) defaultStore = null;
  };
  return store;
}

/**
 * The window's metrics as they are now, without following the window for them: the default store's while something
 * uses it (it follows them), otherwise read from the native side. For a `SafeAreaScope`'s first frame, which follows
 * its own native view afterwards, so an app that only uses scopes never has the window followed.
 */
export function getWindowMetrics(): GranularSafeAreaMetrics | null {
  return (
    defaultStore?.getSnapshot().metrics ??
    parseMetrics(getInitialWindowMetricsJSON())
  );
}
