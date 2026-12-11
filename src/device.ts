import { detectMetricsFallback } from './fallback';
import {
  getSafeAreaFold,
  hasEdgeDivision,
  hasVerticalInteriorDivision,
  resolveVerticalBarEdge,
  safeAreaFoldEqual,
  usesVerticalBarForControls,
  type SafeAreaFold,
} from './geometry';
import type { GranularSafeAreaMetrics } from './types';

/** Broad device form factor derived from the platform's safe-area metrics. */
export type SafeAreaDeviceType =
  'phone' | 'tablet' | 'foldable' | 'desktop' | 'web' | 'unknown';

/** Current physical or windowing posture of the device. */
export type SafeAreaDevicePosture =
  'standard' | 'folded' | 'unfolded' | 'half-opened' | 'windowed';

/** Device classification and granular safe-area capability reported by `useSafeAreaDevice()`. */
export type SafeAreaDeviceInfo = {
  /** Form factor: `'phone'`, `'tablet'`, `'foldable'`, `'desktop'`, `'web'`, or `'unknown'` before metrics arrive. */
  type: SafeAreaDeviceType;
  /** Current posture: `'folded'`, `'unfolded'`, `'half-opened'`, `'windowed'`, or `'standard'`. */
  posture: SafeAreaDevicePosture;
  /** Platform the metrics came from, or `'unknown'` before metrics arrive. */
  platform: 'ios' | 'android' | 'web' | 'unknown';
  /**
   * `true` when granular safe-area refinement is available and active. `false` on web, when the native module is
   * unavailable, on unsupported OS/SDK combinations, or while fallen back to band avoidance.
   */
  granularSupported: boolean;
  /**
   * The physical side edge where the system puts its navigation and tab bar controls in a vertical bar (the iPhone Duo
   * closed, where sheets float clear of the bottom), or `null` where it doesn't (including the Duo open in landscape,
   * where the side column only holds the status cluster).
   */
  verticalBarEdge: 'left' | 'right' | null;
  /**
   * The primary fold or hinge dividing or bordering the provider (`frame`, `orientation`, `active`, `placement`), or
   * `null` on non-foldable or un-split displays. `fold.active` agrees with `posture === 'half-opened'`.
   */
  fold: SafeAreaFold | null;
  /**
   * `true` when running in a compact Split View pane bordering a fold division (e.g. iPhone Duo inner display Split
   * View left or right half).
   */
  isSplitView: boolean;
  /** Hardware model identifier reported by the native side (e.g. `'iPhone19,4'`, `'Google Pixel 10'`), or `null`. */
  model: string | null;
  /** OS version reported by the native side (e.g. `'27.2'` on iOS, `'37'` on Android), or `null`. */
  systemVersion: string | null;
};

export type GetDeviceInfoOptions = {
  /** Whether runtime band-avoidance fallback is currently forced on the store. */
  fallbackToBands?: boolean;
  /** Optional platform override when `metrics` is `null`. */
  platform?: 'ios' | 'android' | 'web' | 'unknown';
  /** Optional hardware model fallback (e.g. from native diagnostics when metrics didn't include it). */
  model?: string | null;
  /** Optional OS version fallback (e.g. from native diagnostics when metrics didn't include it). */
  systemVersion?: string | null;
};

export const UNKNOWN_DEVICE: SafeAreaDeviceInfo = Object.freeze({
  type: 'unknown',
  posture: 'standard',
  platform: 'unknown',
  granularSupported: false,
  verticalBarEdge: null,
  fold: null,
  isSplitView: false,
  model: null,
  systemVersion: null,
});

/**
 * Classifies the device form factor, posture, and granular safe-area capability from platform metrics.
 */
export function getDeviceInfo(
  metrics: GranularSafeAreaMetrics | null,
  options: GetDeviceInfoOptions = {}
): SafeAreaDeviceInfo {
  const model = metrics?.deviceModel ?? options.model ?? null;
  const systemVersion = metrics?.systemVersion ?? options.systemVersion ?? null;

  if (!metrics) {
    const platform = options.platform ?? 'unknown';
    if (platform === 'unknown' && model === null && systemVersion === null) {
      return UNKNOWN_DEVICE;
    }
    return {
      ...UNKNOWN_DEVICE,
      type: platform === 'web' ? 'web' : 'unknown',
      platform,
      model,
      systemVersion,
    };
  }

  if (metrics.platform === 'web') {
    return {
      ...UNKNOWN_DEVICE,
      type: 'web',
      platform: 'web',
      model,
      systemVersion,
    };
  }

  const hasFold = metrics.divisions.length > 0;
  const isFoldActive =
    metrics.divisions.some((d) => d.active) ||
    metrics.hingeStatus === 'partially-open';
  const verticalBarEdge =
    metrics.platform === 'ios' && usesVerticalBarForControls(metrics)
      ? resolveVerticalBarEdge(metrics)
      : null;
  const fold = getSafeAreaFold(metrics);
  const isSplitView =
    metrics.platform === 'ios' &&
    hasFold &&
    !hasVerticalInteriorDivision(metrics) &&
    (hasEdgeDivision(metrics, 'left') || hasEdgeDivision(metrics, 'right')) &&
    metrics.horizontalSizeClass !== 'regular';
  const idiom = metrics.idiom ?? null;
  const horizontalSizeClass = metrics.horizontalSizeClass ?? null;

  const fallback =
    options.fallbackToBands === true
      ? true
      : detectMetricsFallback(metrics) !== null;
  const granularSupported = !fallback;

  let type: SafeAreaDeviceType;
  let posture: SafeAreaDevicePosture;

  if (metrics.hingeStatus === 'closed') {
    type = 'foldable';
    posture = 'folded';
  } else if (metrics.hingeStatus === 'partially-open' || isFoldActive) {
    type = 'foldable';
    posture = 'half-opened';
  } else if (metrics.hingeStatus === 'fully-open' || hasFold) {
    type = 'foldable';
    posture = 'unfolded';
  } else if (metrics.platform === 'ios' && metrics.verticalBarEdge !== null) {
    type = 'foldable';
    posture = 'folded';
  } else if (metrics.hasHinge === true) {
    type = 'foldable';
    posture = horizontalSizeClass === 'regular' ? 'unfolded' : 'folded';
  } else if (metrics.platform === 'ios') {
    if (idiom === 'pad') {
      type = 'tablet';
      posture = metrics.windowControls ? 'windowed' : 'standard';
    } else {
      type = 'phone';
      posture = 'standard';
    }
  } else {
    const isWindowed = (metrics.android?.caption.top ?? 0) > 0;
    const isLarge =
      idiom === 'pad' || Math.min(metrics.width, metrics.height) >= 600;
    if (isWindowed) {
      posture = 'windowed';
      type =
        idiom === 'pad' ? 'tablet' : idiom === 'phone' ? 'phone' : 'desktop';
    } else {
      posture = 'standard';
      type = isLarge ? 'tablet' : 'phone';
    }
  }

  return {
    type,
    posture,
    platform: metrics.platform,
    granularSupported,
    verticalBarEdge,
    fold,
    isSplitView,
    model,
    systemVersion,
  };
}

export function deviceInfoEqual(
  a: SafeAreaDeviceInfo,
  b: SafeAreaDeviceInfo
): boolean {
  return (
    a.type === b.type &&
    a.posture === b.posture &&
    a.platform === b.platform &&
    a.granularSupported === b.granularSupported &&
    a.verticalBarEdge === b.verticalBarEdge &&
    safeAreaFoldEqual(a.fold, b.fold) &&
    a.isSplitView === b.isSplitView &&
    a.model === b.model &&
    a.systemVersion === b.systemVersion
  );
}
