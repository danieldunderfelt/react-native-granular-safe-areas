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
import type { EdgeInsets, GranularSafeAreaMetrics, Rect } from './types';

let shared: ReturnType<typeof createWindowStore> | undefined;
function windowStore() {
  return (shared ??= createWindowStore());
}

/** Observation is owned by committed consumers. Suspended renders and SSR subscribe to nothing. */
export function followWindow(): () => void {
  return windowStore().follow();
}

export function updateFallbackInsets(insets: EdgeInsets) {
  windowStore().updateFallback(insets);
}

/**
 * The store for views outside any `SafeAreaScope`: the app's window, as a provider covering the whole
 * window would see it. It starts with the window's metrics as they are when it's created, so the first frame is
 * already right, and follows them from then on.
 */
export function getDefaultStore(): GranularSafeAreaStore {
  return windowStore().store;
}

function createWindowStore() {
  let stop: (() => void) | undefined;
  let following = 0;
  let liveInsets: EdgeInsets | null = null;
  let lastWindow: GranularSafeAreaMetrics | undefined;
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
  const publishWindow = (reported: GranularSafeAreaMetrics) => {
    if (!(reported.width > 0 && reported.height > 0)) return;
    lastWindow = reported;
    const metrics =
      nativeMissing && liveInsets
        ? { ...reported, insets: liveInsets }
        : reported;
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
  if (initial) publishWindow(initial);
  return {
    store,
    current: () => (following ? store.getSnapshot().metrics : null),
    updateFallback(insets: EdgeInsets) {
      if (!nativeMissing || liveInsets === insets) return;
      liveInsets = insets;
      if (lastWindow) publishWindow(lastWindow);
    },
    follow() {
      if (!following) {
        const unsubscribe = observeWindowMetrics(publishWindow);
        const unregister = registerStore(store);
        stop = () => {
          unregister();
          liveInsets = null;
          lastWindow = undefined;
          unsubscribe();
        };
      }
      following++;
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        if (--following === 0) {
          const dispose = stop;
          stop = undefined;
          dispose?.();
        }
      };
    },
  };
}

/**
 * The window's metrics as they are now, without following the window for them: the default store's while something
 * uses it (it follows them), otherwise read from the native side. For a `SafeAreaScope`'s first frame, which follows
 * its own native view afterwards, so an app that only uses scopes never has the window followed.
 */
export function getWindowMetrics(): GranularSafeAreaMetrics | null {
  return shared?.current() ?? parseMetrics(getInitialWindowMetricsJSON());
}
