import { cutoutOnlyEdges } from './android';
import {
  getDeviceInfo,
  UNKNOWN_DEVICE,
  type SafeAreaDeviceInfo,
} from './device';
import {
  detectMetricsFallback,
  isVersionAtLeast,
  parseOSVersion,
  type SafeAreaUnavailableReason,
} from './fallback';
import {
  buildRegions,
  getTabBarBottom,
  getTabBarEdge,
  getTabBarFrame,
  overlaps,
  resolveVerticalBarEdge,
  usesVerticalBarForControls,
  verticalBarColumn,
} from './geometry';
import { parseMetricsObject, metricsWindowId } from './metrics';
import type {
  Edge,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
} from './types';

type Json = Record<string, unknown>;

export type DiagnosticCheckStatus = 'pass' | 'warn' | 'fail';

export type DiagnosticCheck = {
  /** Stable identifier for the check, e.g. `'ios-sdk'`, `'vertical-bar-controls'`, `'metrics-sync'`. */
  id: string;
  status: DiagnosticCheckStatus;
  /** Human-readable explanation of what was checked or what went wrong. */
  message: string;
};

/**
 * The outcome of a diagnostic check, from `checkDiagnostics()` and `useSafeAreaDiagnostics()`. Structured and
 * JSON-serializable, for logging or telemetry (e.g. Datadog, Sentry).
 */
export type SafeAreaDiagnosticReport = {
  /** `true` when no check failed (or on platforms without a native bridge, such as web). Warnings do not fail it. */
  ok: boolean;
  /** Primary machine-readable failure code when `ok` is `false`, or `null` when passing. */
  reason: SafeAreaUnavailableReason | null;
  /** Short human-readable summary of the check outcome. */
  summary: string;
  /** Platform the diagnostics came from, or `'unknown'` when missing or unrecognized. */
  platform: 'ios' | 'android' | 'web' | 'unknown';
  /** Classified device type, posture, fold, hardware/OS metadata, and granular support. */
  device: SafeAreaDeviceInfo;
  /** The regions built from the primary window's metrics in the diagnostics payload. Empty when there are none. */
  regions: SafeAreaRegion[];
  /** `true` when band-avoidance fallback is (or should be) active: whenever a check fails, or the platform only uses bands. */
  fallbackToBands: boolean;
  /** Individual checks run against the diagnostics, in order. */
  checks: DiagnosticCheck[];
  /** Subset of `checks` with `status === 'fail'`, ready to attach to external logging attributes. */
  failedChecks: DiagnosticCheck[];
  /** ISO-8601 timestamp when the check completed. */
  timestamp: string;
  /** Raw payload from `getDiagnostics()`, only populated by `useSafeAreaDiagnostics({ includeDiagnostics: true })`. */
  diagnostics?: Record<string, unknown> | null;
};

/** What each platform's checks find, before it's summarized into a report. */
type CheckOutcome = {
  ok: boolean;
  reason: SafeAreaUnavailableReason | null;
  platform: 'ios' | 'android' | 'unknown';
  device: SafeAreaDeviceInfo;
  regions: SafeAreaRegion[];
  checks: DiagnosticCheck[];
  /**
   * Why this platform or OS only has whole bands (web, iOS before 27.1), when it does. Not a failure: the check
   * passes, but nothing was verified to be granular, and views avoid whole bands.
   */
  bandsOnly?: string;
};

export type CheckDiagnosticsOptions = {
  /**
   * The live metrics currently held by the store (for example from `useGranularSafeAreaMetrics()`), compared against
   * the native window's metrics to catch a stale observer or mismatched window.
   */
  metrics?: GranularSafeAreaMetrics | null;
  /**
   * The live regions currently held by the store (for example from `useSafeAreaRegions()`). Without `metrics`, they're
   * checked against the native window's regions. With `metrics`, they're checked against the regions those metrics
   * give (granular, or whole bands while falling back), so the store's regions are known to follow its metrics.
   */
  regions?: readonly SafeAreaRegion[];
};

/**
 * Checks a diagnostics payload from `getDiagnostics()` (or a Probe dump `{ providerMetrics, regions, native }`)
 * to verify that granular safe areas and system bar controls are being detected and refined as expected.
 */
export function checkDiagnostics(
  diagnostics: Record<string, unknown> | null | undefined,
  options: CheckDiagnosticsOptions = {}
): SafeAreaDiagnosticReport {
  return toReport(checkOutcome(diagnostics, options));
}

/** Unlike a standalone dump, the live hook knows if it measures the window. */
export function checkStoreDiagnostics(
  diagnostics: Json | null,
  scopeId: number,
  options: CheckDiagnosticsOptions
): SafeAreaDiagnosticReport {
  return toReport(checkOutcome(diagnostics, options, scopeId));
}

/** A report of `outcome`: its summary, its failed checks, and a timestamp. */
function toReport(outcome: CheckOutcome): SafeAreaDiagnosticReport {
  const failedChecks = outcome.checks.filter(
    (check) => check.status === 'fail'
  );
  const { bandsOnly, ...rest } = outcome;
  const summary = !outcome.ok
    ? failedChecks.map((check) => check.message).join(' ') ||
      'Granular safe-area diagnostics failed.'
    : bandsOnly
      ? `${bandsOnly} Views avoid whole safe-area bands on ${platformName(outcome.platform)}.`
      : `Granular safe areas verified on ${platformName(outcome.platform)}.`;
  return {
    ...rest,
    summary,
    fallbackToBands: !outcome.ok || bandsOnly !== undefined,
    failedChecks,
    timestamp: new Date().toISOString(),
  };
}

/** A platform's name for people. */
export function platformName(
  platform: 'ios' | 'android' | 'web' | 'unknown'
): string {
  if (platform === 'ios') return 'iOS';
  if (platform === 'android') return 'Android';
  return platform;
}

function checkOutcome(
  diagnostics: Record<string, unknown> | null | undefined,
  options: CheckDiagnosticsOptions,
  scopeId?: number
): CheckOutcome {
  if (!isObject(diagnostics)) {
    return {
      ok: false,
      reason: 'no-metrics',
      platform: 'unknown',
      device: UNKNOWN_DEVICE,
      regions: [],
      checks: [
        {
          id: 'diagnostics',
          status: 'fail',
          message: 'No native diagnostics available.',
        },
      ],
    };
  }

  // Accept either raw `getDiagnostics()` output or a ProbeScreen wrapper `{ providerMetrics, regions, native }`.
  let raw: Json = diagnostics;
  let liveMetrics = options.metrics;
  let liveRegions = options.regions;
  if (
    isObject(diagnostics.native) &&
    !Array.isArray(diagnostics.windows) &&
    diagnostics.platform !== 'android'
  ) {
    if (liveMetrics === undefined && 'providerMetrics' in diagnostics) {
      liveMetrics =
        diagnostics.providerMetrics === null
          ? null
          : parseMetricsObject(diagnostics.providerMetrics);
    }
    if (liveRegions === undefined && Array.isArray(diagnostics.regions)) {
      liveRegions = parseRegionList(diagnostics.regions);
    }
    raw = diagnostics.native;
  }

  if (raw.platform === 'android') {
    return checkAndroidDiagnostics(raw, liveMetrics, liveRegions, scopeId);
  }
  if (Array.isArray(raw.windows)) {
    return checkIOSDiagnostics(raw, liveMetrics, liveRegions, scopeId);
  }
  return {
    ok: false,
    reason: 'check-failed',
    platform: 'unknown',
    device: UNKNOWN_DEVICE,
    regions: [],
    checks: [
      {
        id: 'diagnostics',
        status: 'fail',
        message: 'Unrecognized diagnostics format.',
      },
    ],
  };
}

const IOS_BAR_CONTROL_CLASSES = [
  'UIPlatformGlassInteractionView',
  '_UIButtonBarButton',
  '_UIModernBarButton',
  '_UITabBarItemPlatterView',
  '_UITabBarPlatterView',
  '_UITabButton',
] as const;

function checkIOSDiagnostics(
  raw: Json,
  liveMetrics: GranularSafeAreaMetrics | null | undefined,
  liveRegions: readonly SafeAreaRegion[] | undefined,
  scopeId?: number
): CheckOutcome {
  const checks: DiagnosticCheck[] = [];
  const device = isObject(raw.device) ? raw.device : null;
  const sdk = isObject(raw.sdk) ? raw.sdk : null;
  const windows = Array.isArray(raw.windows) ? raw.windows : [];
  const scopedId = scopeId ? metricsWindowId(liveMetrics ?? null) : undefined;
  const primary = pickPrimaryIOSWindow(
    windows,
    scopedId ?? raw.observedWindowId
  );
  const metrics = primary ? parseMetricsObject(primary.metrics) : null;

  const rawMachine =
    typeof device?.machine === 'string' ? device.machine : null;
  const rawSystemVersion =
    typeof device?.systemVersion === 'string' ? device.systemVersion : null;

  if (!primary || !metrics) {
    checks.push({
      id: 'window',
      status: 'fail',
      message: 'No observed window with valid safe-area metrics.',
    });
    return {
      ok: false,
      reason: 'no-metrics',
      platform: 'ios',
      device: getDeviceInfo(null, {
        platform: 'ios',
        model: rawMachine,
        systemVersion: rawSystemVersion,
      }),
      regions: [],
      checks,
    };
  }

  const machine = metrics.deviceModel ?? rawMachine ?? 'unknown device';
  const systemVersion = metrics.systemVersion ?? rawSystemVersion ?? 'unknown';
  checks.push({
    id: 'window',
    status: 'pass',
    message: `Key window ${fmt(metrics.width)}×${fmt(metrics.height)} (${machine}, iOS ${systemVersion}).`,
  });

  const version = parseOSVersion(systemVersion);
  if (version && isVersionAtLeast(version, 27, 1)) {
    const hasSDK = sdk?.hasIOS27_1SDK === 1 || sdk?.hasIOS27_1SDK === true;
    if (!hasSDK || !metrics.reservedRegionsSupported) {
      checks.push({
        id: 'ios-sdk',
        status: 'fail',
        message: `Running on iOS ${systemVersion}, but built without the iOS 27.1+ SDK; reserved regions and vertical-bar refinement are disabled.`,
      });
    } else {
      checks.push({
        id: 'ios-sdk',
        status: 'pass',
        message: 'Built with iOS 27.1+ SDK; reserved regions are active.',
      });
    }
  }

  const regions = buildRegions(metrics);
  const barEdge = resolveVerticalBarEdge(metrics);
  if (barEdge) {
    checkIOSVerticalBar(primary, metrics, barEdge, regions, checks);
    checkIOSTabBarBottom(metrics, checks);
  }

  const bandsOnly = checkMetricsFallback(metrics, checks);
  checkMetricsSync(metrics, regions, liveMetrics, liveRegions, checks, scopeId);

  const ok = checks.every((c) => c.status !== 'fail');
  return {
    ok,
    reason: ok ? null : unavailableReasonFromChecks(checks, liveMetrics),
    platform: 'ios',
    device: getDeviceInfo(metrics, {
      platform: 'ios',
      model: rawMachine,
      systemVersion: rawSystemVersion,
      fallbackToBands: !ok,
    }),
    regions,
    checks,
    ...(bandsOnly !== undefined && { bandsOnly }),
  };
}

function checkIOSVerticalBar(
  window: Json,
  metrics: GranularSafeAreaMetrics,
  barEdge: 'left' | 'right',
  regions: SafeAreaRegion[],
  checks: DiagnosticCheck[]
) {
  const hasSideInset = metrics.insets[barEdge] > 0;
  const band = verticalBarColumn(barEdge, metrics);

  const hasBarRegionTop =
    metrics.barRegionInsets !== null && metrics.barRegionInsets.top >= 0;
  const hasRealStatusBar =
    metrics.statusBar !== null &&
    metrics.statusBar.width >= 10 &&
    metrics.statusBar.height >= 10 &&
    overlaps(metrics.statusBar, band);
  const statusRegion = regions.find(
    (r) => r.kind === 'status' && r.edge === barEdge
  );

  if (!hasSideInset) {
    checks.push({
      id: 'vertical-bar-status',
      status: 'pass',
      message: `No status cluster on the ${barEdge} vertical bar.`,
    });
  } else if (!hasBarRegionTop && !hasRealStatusBar) {
    checks.push({
      id: 'vertical-bar-status',
      status: 'fail',
      message: `Nothing reports where the status cluster ends on the ${barEdge} edge; the band stays whole.`,
    });
  } else {
    const end = statusRegion
      ? statusRegion.frame.y + statusRegion.frame.height
      : (metrics.barRegionInsets?.top ?? 0);
    const description =
      statusRegion && statusRegion.frame.y > 0
        ? `spans ${fmt(statusRegion.frame.y)}–${fmt(end)} pt`
        : `ends at ${fmt(end)} pt`;
    checks.push({
      id: 'vertical-bar-status',
      status: 'pass',
      message: `Status cluster on the ${barEdge} edge ${description}.`,
    });
  }

  const columnControls = regions.filter(
    (r) => r.kind === 'controls' && r.edge === barEdge
  );
  if (metrics.barContainersVisible && usesVerticalBarForControls(metrics)) {
    if (!metrics.barItemsKnown && columnControls.length === 0) {
      checks.push({
        id: 'floating-bar-container',
        status: 'fail',
        message: `UIKit bar containers are visible, but no floating bar container was recognized; the ${barEdge} column fell back to a whole inset.`,
      });
    } else {
      checks.push({
        id: 'floating-bar-container',
        status: 'pass',
        message: `Floating bar containers recognized (${columnControls.length} control region${plural(columnControls.length)} in the ${barEdge} column).`,
      });
    }
  }

  const unrefinedBand = regions.find(
    (r) => r.kind === 'inset' && r.edge === barEdge
  );
  if (unrefinedBand) {
    checks.push({
      id: 'vertical-bar-refinement',
      status: 'fail',
      message: `The ${barEdge} vertical bar band (${fmt(band.width)} pt) was not refined into granular regions.`,
    });
  } else {
    const parts: string[] = [];
    if (statusRegion) parts.push('status');
    if (columnControls.length > 0) {
      parts.push(
        `${columnControls.length} controls region${plural(columnControls.length)}`
      );
    }
    checks.push({
      id: 'vertical-bar-refinement',
      status: 'pass',
      message: `The ${barEdge} vertical bar band refined${parts.length > 0 ? ` into ${parts.join(' and ')}` : ' (column free)'}.`,
    });
  }

  // Cross-check the UIKit view hierarchy near the column against reported controls regions.
  const edgeViews = Array.isArray(window.viewsNearEdges)
    ? window.viewsNearEdges.filter(isObject)
    : [];
  const uncovered: { name: string; frame: Rect }[] = [];
  let visibleVerticalTabBar = false;

  for (const view of edgeViews) {
    const alpha = typeof view.alpha === 'number' ? view.alpha : 1;
    if (alpha < 0.01) continue;
    const frame = parseRect(view.frame);
    if (!frame || frame.width <= 0 || frame.height <= 0) continue;
    const centerX = frame.x + frame.width / 2;
    const centerY = frame.y + frame.height / 2;
    const inBandX =
      frame.width <= band.width + 1 &&
      centerX >= band.x &&
      centerX <= band.x + band.width;
    if (!inBandX || centerY < 0 || centerY > metrics.height) continue;

    const classes = stringArray(view.classes);
    if (
      view.isBar === true &&
      classes.some((c) => c.includes('TabBar')) &&
      frame.height > frame.width
    ) {
      visibleVerticalTabBar = true;
    }

    const matchedClass = classes.find((c) =>
      IOS_BAR_CONTROL_CLASSES.some((pattern) => c.includes(pattern))
    );
    if (!matchedClass) continue;
    if (
      statusRegion &&
      centerY >= statusRegion.frame.y &&
      centerY <= statusRegion.frame.y + statusRegion.frame.height
    ) {
      continue;
    }
    const covered = columnControls.some(
      (r) =>
        centerY >= r.frame.y - 1 && centerY <= r.frame.y + r.frame.height + 1
    );
    if (!covered) {
      uncovered.push({ name: shortClassName(matchedClass), frame });
    }
  }

  const hasTabBarController = hasViewControllerMatching(
    window.viewControllers,
    (name) => name.includes('TabBarController')
  );
  const bars = isObject(window.bars) ? window.bars : null;
  const barViews = Array.isArray(bars?.views)
    ? bars.views.filter(isObject)
    : [];
  const leakedPlaceholder =
    metrics.barItemsKnown &&
    barViews.some((bar) => {
      if (bar.visible !== true) return false;
      const frame = parseRect(bar.frame);
      if (!frame) return false;
      const classes = stringArray(bar.classes);
      return (
        classes.some((c) => c === 'UITabBar' || c === 'UIToolbar') &&
        frame.height > frame.width &&
        frame.height >= metrics.height * 0.9
      );
    });

  if (uncovered.length > 0) {
    // Group nested subviews of the same capsule so the message lists distinct regions.
    const groups = deduplicateRects(uncovered);
    const summary = groups
      .map(
        (g) =>
          `${g.name} at y=${fmt(g.frame.y)}..${fmt(g.frame.y + g.frame.height)}`
      )
      .join(', ');
    checks.push({
      id: 'vertical-bar-controls',
      status: 'fail',
      message: `Visible UIKit bar controls in the ${barEdge} column are missing from controls regions: ${summary}.`,
    });
  } else if (
    hasTabBarController &&
    visibleVerticalTabBar &&
    columnControls.length === 0
  ) {
    checks.push({
      id: 'vertical-bar-controls',
      status: 'fail',
      message: `A UITabBarController is visible on the ${barEdge} edge, but no controls region was reported in the column.`,
    });
  } else if (leakedPlaceholder) {
    checks.push({
      id: 'vertical-bar-controls',
      status: 'warn',
      message:
        'A full-height vertical UITabBar placeholder was reported as a controls region.',
    });
  } else {
    checks.push({
      id: 'vertical-bar-controls',
      status: 'pass',
      message:
        columnControls.length > 0
          ? `${columnControls.length} vertical bar control region${plural(columnControls.length)} ${columnControls.length === 1 ? 'matches' : 'match'} the UIKit hierarchy.`
          : 'No vertical bar controls present in the UIKit hierarchy.',
    });
  }
}

/** How far the visible tab bar may end from `tabBar.bottom`, in points: less than a pixel at 2x. */
const TAB_BAR_BOTTOM_TOLERANCE = 0.5;

/**
 * UIKit doesn't say where it puts the tab bar in the side column, so `tabBar.bottom` is worked out from where it
 * floats bars. While a tab bar shows in the column, check that it ends there: a warning, as no region depends on it.
 */
function checkIOSTabBarBottom(
  metrics: GranularSafeAreaMetrics,
  checks: DiagnosticCheck[]
) {
  const frame = getTabBarFrame(metrics);
  const edge = getTabBarEdge(metrics);
  if (!frame || (edge !== 'left' && edge !== 'right')) return;
  const end = frame.y + frame.height;
  const line = getTabBarBottom(metrics);
  if (line === null) {
    checks.push({
      id: 'tab-bar-bottom',
      status: 'warn',
      message: `The ${edge} tab bar ends at y=${fmt(end)}, but nothing reports the line it sits on (no bottom bar inset); tabBar.bottom is null.`,
    });
  } else if (Math.abs(line - end) > TAB_BAR_BOTTOM_TOLERANCE) {
    checks.push({
      id: 'tab-bar-bottom',
      status: 'warn',
      message: `The ${edge} tab bar ends at y=${fmt(end)}, but tabBar.bottom is y=${fmt(line)}; it will be off on screens without the tabs too.`,
    });
  } else {
    checks.push({
      id: 'tab-bar-bottom',
      status: 'pass',
      message: `The ${edge} tab bar ends on tabBar.bottom (y=${fmt(line)}).`,
    });
  }
}

function checkAndroidDiagnostics(
  raw: Json,
  liveMetrics: GranularSafeAreaMetrics | null | undefined,
  liveRegions: readonly SafeAreaRegion[] | undefined,
  scopeId?: number
): CheckOutcome {
  const checks: DiagnosticCheck[] = [];
  const rawDevice = typeof raw.device === 'string' ? raw.device : null;
  const rawSdk = typeof raw.sdk === 'number' ? String(raw.sdk) : null;
  const window = isObject(raw.window) ? raw.window : null;
  const metrics = window ? parseMetricsObject(window.metrics) : null;
  if (!window || !metrics) {
    checks.push({
      id: 'window',
      status: 'fail',
      message: 'No Android window with valid safe-area metrics.',
    });
    return {
      ok: false,
      reason: 'no-metrics',
      platform: 'android',
      device: getDeviceInfo(null, {
        platform: 'android',
        model: rawDevice,
        systemVersion: rawSdk,
      }),
      regions: [],
      checks,
    };
  }

  const device = metrics.deviceModel ?? rawDevice ?? 'unknown device';
  const sdk = metrics.systemVersion ?? rawSdk ?? 'unknown';
  checks.push({
    id: 'window',
    status: 'pass',
    message: `Android window ${fmt(metrics.width)}×${fmt(metrics.height)} (${device}, API ${sdk}).`,
  });

  const regions = buildRegions(metrics);
  const sources = metrics.android;
  if (!sources) {
    checks.push({
      id: 'android-sources',
      status: 'fail',
      message:
        'Missing Android inset source breakdown (bars, caption, cutout); bands stay whole.',
    });
  } else {
    checks.push({
      id: 'android-sources',
      status: 'pass',
      message: 'Android inset sources reported.',
    });

    // The bands buildRegions breaks down, by the same rule, so a band it keeps whole by design (on a curved edge, or
    // with more than the cutout in it) isn't reported as unrefined. Checked with or without camera rects: a cutout
    // band that reported none can't be refined, which `detectMetricsFallback` (run below) flags too.
    const cutoutEdges = cutoutOnlyEdges(metrics);
    if (cutoutEdges.length > 0) {
      const unrefined = cutoutEdges.filter((edge) =>
        regions.some((r) => r.kind === 'inset' && r.edge === edge)
      );
      if (unrefined.length > 0) {
        checks.push({
          id: 'cutout-refinement',
          status: 'fail',
          message: `Cutout-only band on ${unrefined.join(', ')} edge was not refined into cutout regions.`,
        });
      } else {
        checks.push({
          id: 'cutout-refinement',
          status: 'pass',
          message: `Cutout-only band on ${cutoutEdges.join(', ')} edge refined.`,
        });
      }
    }

    if (sources.captionTransparent && metrics.systemBars.length > 0) {
      const hasControls = regions.some((r) => r.kind === 'controls');
      checks.push(
        hasControls
          ? {
              id: 'caption-controls',
              status: 'pass',
              message: 'Transparent caption bar buttons reported as controls.',
            }
          : {
              id: 'caption-controls',
              status: 'fail',
              message:
                'Transparent caption bar has window buttons, but no controls region was produced.',
            }
      );
    }
  }

  const bandsOnly = checkMetricsFallback(metrics, checks);
  checkMetricsSync(metrics, regions, liveMetrics, liveRegions, checks, scopeId);

  const ok = checks.every((c) => c.status !== 'fail');
  return {
    ok,
    reason: ok ? null : unavailableReasonFromChecks(checks, liveMetrics),
    platform: 'android',
    device: getDeviceInfo(metrics, {
      platform: 'android',
      model: rawDevice,
      systemVersion: rawSdk,
      fallbackToBands: !ok,
    }),
    regions,
    checks,
    ...(bandsOnly !== undefined && { bandsOnly }),
  };
}

/** The check each issue `detectMetricsFallback` finds belongs to. */
const FALLBACK_CHECK_IDS: Partial<Record<SafeAreaUnavailableReason, string>> = {
  'ios-sdk-too-old': 'ios-sdk',
  'status-cluster-unknown': 'vertical-bar-status',
  'floating-bar-unrecognized': 'floating-bar-container',
  'android-sources-missing': 'android-sources',
  'android-cutout-unrefined': 'cutout-refinement',
  'android-caption-unrefined': 'caption-controls',
};

/**
 * Runs `detectMetricsFallback`, which decides whether the stores fall back to bands (and warns when they do), on the
 * window's metrics, so the report never verifies what the stores give up on. An issue it finds fails its check, even
 * one that passed above with looser thresholds. An expected platform limit (iOS before 27.1) is a warning: returns why
 * there are only bands.
 */
function checkMetricsFallback(
  metrics: GranularSafeAreaMetrics,
  checks: DiagnosticCheck[]
): string | undefined {
  const fallback = detectMetricsFallback(metrics);
  if (!fallback) return undefined;
  if (!fallback.isIssue) {
    checks.push({
      id: 'granular-support',
      status: 'warn',
      message: fallback.message,
    });
    return fallback.message;
  }
  const id = FALLBACK_CHECK_IDS[fallback.reason] ?? 'metrics-fallback';
  const failed: DiagnosticCheck = {
    id,
    status: 'fail',
    message: fallback.message,
  };
  const index = checks.findIndex((check) => check.id === id);
  if (index === -1) {
    checks.push(failed);
  } else if (checks[index]!.status !== 'fail') {
    checks[index] = failed;
  }
  return undefined;
}

function checkMetricsSync(
  windowMetrics: GranularSafeAreaMetrics,
  windowRegions: readonly SafeAreaRegion[],
  liveMetrics: GranularSafeAreaMetrics | null | undefined,
  liveRegions: readonly SafeAreaRegion[] | undefined,
  checks: DiagnosticCheck[],
  scopeId?: number
) {
  if (liveMetrics === undefined && liveRegions === undefined) return;

  if (liveMetrics === null) {
    checks.push({
      id: 'metrics-sync',
      status: 'fail',
      message: 'Active store has not received metrics yet.',
    });
    return;
  }

  if (liveMetrics) {
    const sameSize =
      Math.abs(liveMetrics.width - windowMetrics.width) <= 1 &&
      Math.abs(liveMetrics.height - windowMetrics.height) <= 1;
    const scoped = scopeId === undefined ? !sameSize : scopeId !== 0;
    const windowId = metricsWindowId(windowMetrics);
    const liveId = metricsWindowId(liveMetrics);
    if ((!sameSize && !scoped) || (windowId && liveId && windowId !== liveId)) {
      checks.push({
        id: 'metrics-sync',
        status: 'fail',
        message: `Store (${fmt(liveMetrics.width)}×${fmt(liveMetrics.height)}) is out of sync with the observed window (${fmt(windowMetrics.width)}×${fmt(windowMetrics.height)}).`,
      });
      return;
    }
    const built = buildRegions(liveMetrics);
    if (!scoped && !sameStructuralRegions(built, windowRegions)) {
      checks.push({
        id: 'metrics-sync',
        status: 'fail',
        message: `Store reports ${built.length} region${plural(built.length)}, while the observed window has ${windowRegions.length}; the observer may be stale or attached to another window.`,
      });
      return;
    }
    // The regions views avoid must follow the metrics: refined, or whole bands (`refine={false}`, or falling back).
    if (liveRegions) {
      const systemOnly = systemRegions(liveRegions);
      if (
        !sameStructuralRegions(systemOnly, built) &&
        !sameStructuralRegions(
          systemOnly,
          buildRegions(liveMetrics, { granular: false })
        )
      ) {
        checks.push({
          id: 'metrics-sync',
          status: 'fail',
          message: `Store reports ${systemOnly.length} system region${plural(systemOnly.length)}, which its own metrics don't give.`,
        });
        return;
      }
    }
    checks.push({
      id: 'metrics-sync',
      status: 'pass',
      message: scoped
        ? `Store regions agree with the scoped metrics (${fmt(liveMetrics.width)}×${fmt(liveMetrics.height)}).`
        : `Store metrics match the observed window (${windowRegions.length} region${plural(windowRegions.length)}).`,
    });
    return;
  }

  if (liveRegions) {
    const systemOnly = systemRegions(liveRegions);
    if (!sameStructuralRegions(systemOnly, windowRegions)) {
      checks.push({
        id: 'metrics-sync',
        status: 'fail',
        message: `Store reports ${systemOnly.length} system region${plural(systemOnly.length)}, while the observed window has ${windowRegions.length}.`,
      });
    } else {
      checks.push({
        id: 'metrics-sync',
        status: 'pass',
        message: `Store regions match the observed window (${windowRegions.length} region${plural(windowRegions.length)}).`,
      });
    }
  }
}

/** `regions` without JS-owned ones (accessories, `SystemBackButton`), which aren't in the raw window metrics. */
function systemRegions(regions: readonly SafeAreaRegion[]): SafeAreaRegion[] {
  return regions.filter(
    (r) => r.kind !== 'accessory' && (r.owner === undefined || r.owner >= 0)
  );
}

function pickPrimaryIOSWindow(
  windows: unknown[],
  target: unknown
): Json | null {
  const candidates = windows.filter(isObject);
  const hasMetrics = (w: Json) => parseMetricsObject(w.metrics) !== null;
  if (typeof target === 'string') {
    return (
      candidates.find((w) => w.windowId === target && hasMetrics(w)) ?? null
    );
  }
  const observed = candidates.find(
    (w) => w.isObserved === true && hasMetrics(w)
  );
  if (observed) return observed;
  return (
    candidates.find(
      (w) => w.isKey === true && w.hidden !== true && hasMetrics(w)
    ) ??
    candidates.find(
      (w) => w.hidden !== true && w.class === 'UIWindow' && hasMetrics(w)
    ) ??
    candidates.find((w) => w.hidden !== true && hasMetrics(w)) ??
    candidates.find(hasMetrics) ??
    null
  );
}

function hasViewControllerMatching(
  node: unknown,
  predicate: (className: string) => boolean
): boolean {
  if (!isObject(node)) return false;
  if (typeof node.class === 'string' && predicate(node.class)) return true;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      if (hasViewControllerMatching(child, predicate)) return true;
    }
  }
  if (node.presented && hasViewControllerMatching(node.presented, predicate)) {
    return true;
  }
  return false;
}

function deduplicateRects(
  items: readonly { name: string; frame: Rect }[]
): { name: string; frame: Rect }[] {
  const groups: { name: string; frame: Rect }[] = [];
  for (const item of items) {
    const existing = groups.find((g) => overlaps(g.frame, item.frame));
    if (!existing) {
      groups.push(item);
    } else if (
      item.frame.width * item.frame.height >
      existing.frame.width * existing.frame.height
    ) {
      existing.name = item.name;
      existing.frame = item.frame;
    }
  }
  return groups;
}

function sameStructuralRegions(
  a: readonly SafeAreaRegion[],
  b: readonly SafeAreaRegion[]
): boolean {
  if (a.length !== b.length) return false;
  const close = (x: number, y: number) => Math.abs(x - y) <= 0.5;
  return a.every((ra, i) => {
    const rb = b[i]!;
    return (
      ra.kind === rb.kind &&
      ra.edge === rb.edge &&
      ra.side === rb.side &&
      ra.orientation === rb.orientation &&
      (ra.kinds ?? [ra.kind]).length === (rb.kinds ?? [rb.kind]).length &&
      (ra.kinds ?? [ra.kind]).every((kind) =>
        (rb.kinds ?? [rb.kind]).includes(kind)
      ) &&
      close(ra.frame.x, rb.frame.x) &&
      close(ra.frame.y, rb.frame.y) &&
      close(ra.frame.width, rb.frame.width) &&
      close(ra.frame.height, rb.frame.height)
    );
  });
}

const CHECK_REASON_PRIORITY: readonly [string, SafeAreaUnavailableReason][] = [
  ['ios-sdk', 'ios-sdk-too-old'],
  ['vertical-bar-controls', 'vertical-bar-controls-missing'],
  ['floating-bar-container', 'floating-bar-unrecognized'],
  ['vertical-bar-status', 'status-cluster-unknown'],
  ['android-sources', 'android-sources-missing'],
  ['cutout-refinement', 'android-cutout-unrefined'],
  ['caption-controls', 'android-caption-unrefined'],
  ['window', 'no-metrics'],
];

/** Maps the failing checks of a diagnostic run to a single primary machine-readable reason code. */
export function unavailableReasonFromChecks(
  checks: readonly DiagnosticCheck[],
  liveMetrics?: GranularSafeAreaMetrics | null
): SafeAreaUnavailableReason | null {
  const failed = checks.filter((c) => c.status === 'fail');
  if (failed.length === 0) return null;
  const failedIds = new Set(failed.map((c) => c.id));
  for (const [id, reason] of CHECK_REASON_PRIORITY) {
    if (failedIds.has(id)) return reason;
  }
  if (failedIds.has('metrics-sync')) {
    return liveMetrics === null ? 'no-metrics' : 'metrics-out-of-sync';
  }
  if (failedIds.has('diagnostics')) return 'no-metrics';
  return 'check-failed';
}

function shortClassName(name: string): string {
  for (const pattern of IOS_BAR_CONTROL_CLASSES) {
    if (name.includes(pattern)) return pattern;
  }
  return name;
}

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseRect(v: unknown): Rect | null {
  if (!isObject(v)) return null;
  const { x, y, width, height } = v;
  if (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height)
  ) {
    return { x, y, width, height };
  }
  return null;
}

const REGION_KINDS = new Set<string>([
  'inset',
  'status',
  'cutout',
  'controls',
  'accessory',
  'fold',
]);
const REGION_EDGES = new Set<string>(['top', 'right', 'bottom', 'left']);

function parseRegionList(items: unknown[]): SafeAreaRegion[] {
  const out: SafeAreaRegion[] = [];
  for (const item of items) {
    if (!isObject(item)) continue;
    if (typeof item.kind !== 'string' || !REGION_KINDS.has(item.kind)) continue;
    const frame = parseRect(item.frame);
    if (!frame) continue;
    const edge =
      typeof item.edge === 'string' && REGION_EDGES.has(item.edge)
        ? (item.edge as Edge)
        : null;
    const side =
      typeof item.side === 'string' && REGION_EDGES.has(item.side)
        ? (item.side as Edge)
        : undefined;
    const owner = typeof item.owner === 'number' ? item.owner : undefined;
    out.push({
      kind: item.kind as SafeAreaRegionKind,
      edge,
      ...(side && { side }),
      ...((item.orientation === 'vertical' ||
        item.orientation === 'horizontal') && {
        orientation: item.orientation,
      }),
      ...(Array.isArray(item.kinds) && {
        kinds: item.kinds.filter(
          (kind): kind is SafeAreaRegionKind =>
            typeof kind === 'string' && REGION_KINDS.has(kind)
        ),
      }),
      frame,
      ...(owner !== undefined && { owner }),
    });
  }
  return out;
}

function stringArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((item): item is string => typeof item === 'string')
    : [];
}

function fmt(n: number): string {
  return String(Math.round(n * 10) / 10);
}

function plural(n: number): string {
  return n === 1 ? '' : 's';
}
