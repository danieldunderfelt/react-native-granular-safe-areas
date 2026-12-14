import { androidBandIssue } from './android';
import { verticalBarBandIssue } from './geometry';
import type { GranularSafeAreaMetrics } from './types';

/** Why granular safe areas are unavailable or fell back to whole-band avoidance. */
export type SafeAreaUnavailableReason =
  | 'native-unavailable'
  | 'no-metrics'
  | 'platform-unsupported'
  | 'os-unsupported'
  | 'ios-sdk-too-old'
  | 'status-cluster-unknown'
  | 'floating-bar-unrecognized'
  | 'vertical-bar-controls-missing'
  | 'metrics-out-of-sync'
  | 'android-sources-missing'
  | 'android-cutout-unrefined'
  | 'android-caption-unrefined'
  | 'check-failed';

export type SafeAreaFallbackInfo = {
  reason: SafeAreaUnavailableReason;
  message: string;
  /**
   * `true` when granular safe areas failed to register or refine on a supported platform/OS (worth reporting to
   * external logging like Datadog); `false` for expected platform/OS limits such as web or older iOS versions.
   */
  isIssue: boolean;
};

export function parseOSVersion(version: unknown): [number, number] | null {
  if (typeof version !== 'string') return null;
  const parts = version.split('.');
  const major = Number(parts[0]);
  const minor = Number(parts[1] ?? 0);
  return Number.isFinite(major) && Number.isFinite(minor)
    ? [major, minor]
    : null;
}

export function isVersionAtLeast(
  version: [number, number],
  major: number,
  minor: number
): boolean {
  return version[0] > major || (version[0] === major && version[1] >= minor);
}

/**
 * Inspects a metrics snapshot for synchronous fallback conditions where granular safe areas are unavailable and the
 * library falls back to whole safe-area bands. Returns `null` when granular safe areas are available.
 */
export function detectMetricsFallback(
  metrics: GranularSafeAreaMetrics
): SafeAreaFallbackInfo | null {
  if (metrics.platform === 'web') {
    return {
      reason: 'platform-unsupported',
      message: 'Granular safe areas are not available on web.',
      isIssue: false,
    };
  }

  if (metrics.platform === 'android') {
    // The same check `buildRegions` keeps a band whole on.
    const issue = androidBandIssue(metrics);
    switch (issue?.reason) {
      case undefined:
        return null;
      case 'android-sources-missing':
        return {
          reason: issue.reason,
          message:
            'Android inset source breakdown (bars, caption, cutout) is unavailable.',
          isIssue: true,
        };
      case 'android-cutout-unrefined':
        return {
          reason: issue.reason,
          message: `Display cutout on the ${issue.edge} edge reported no camera bounds.`,
          isIssue: true,
        };
      case 'android-caption-unrefined':
        return {
          reason: issue.reason,
          message: 'Transparent caption bar reported no window button bounds.',
          isIssue: true,
        };
    }
  }

  // iOS
  const version = parseOSVersion(metrics.systemVersion);
  if (!metrics.reservedRegionsSupported) {
    if (version && isVersionAtLeast(version, 27, 1)) {
      return {
        reason: 'ios-sdk-too-old',
        message: `Running on iOS ${metrics.systemVersion}, but built without the iOS 27.1+ SDK; reserved regions and vertical-bar refinement are disabled.`,
        isIssue: true,
      };
    }
    // iPadOS 26+ supports corner-adapted window controls even before iOS 27.1.
    const hasIPadGranular =
      Boolean(metrics.windowControls) ||
      (metrics.idiom === 'pad' &&
        version !== null &&
        isVersionAtLeast(version, 26, 0));
    if (!hasIPadGranular) {
      return {
        reason: 'os-unsupported',
        message: metrics.systemVersion
          ? `Granular safe areas require iOS 27.1+ (running iOS ${metrics.systemVersion}).`
          : 'Granular safe areas are not supported by this OS or build.',
        isIssue: false,
      };
    }
    return null;
  }

  // The same check `buildRegions` keeps the vertical bar's band whole on.
  const issue = verticalBarBandIssue(metrics);
  switch (issue?.reason) {
    case undefined:
      return null;
    case 'status-cluster-unknown':
      return {
        reason: issue.reason,
        message: `Nothing reported where the status cluster ends on the ${issue.edge} vertical bar.`,
        isIssue: true,
      };
    case 'floating-bar-unrecognized':
      return {
        reason: issue.reason,
        message: metrics.systemBars.length
          ? `UIKit did not identify all floating bar items on the ${issue.edge} edge.`
          : `UIKit bar containers are visible on the ${issue.edge} edge, but no floating bar items were recognized.`,
        isIssue: true,
      };
  }
}

const warnedKeys = new Set<string>();

/** Logs a deduplicated dev-mode warning when granular safe areas are unavailable and band avoidance is active. */
export function warnGranularUnavailable(
  reason: SafeAreaUnavailableReason,
  message: string,
  details?: Record<string, unknown>
) {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  const key = `${reason}:${message}`;
  if (warnedKeys.has(key)) return;
  warnedKeys.add(key);
  const text = `react-native-granular-safe-areas: ${message} Falling back to band avoidance.`;
  if (details) {
    console.warn(text, details);
  } else {
    console.warn(text);
  }
}

/** @internal Clears dev-warning deduplication state between unit tests. */
export function resetDevWarnings() {
  warnedKeys.clear();
}
