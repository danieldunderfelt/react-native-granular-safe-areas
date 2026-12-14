import { resolveVerticalBarEdge, verticalBarColumn } from './iosBars';
import { intersection, maxX, maxY, translate } from './rect';
import type { EdgeInsets, GranularSafeAreaMetrics, Rect } from './types';

// Native window identity is private to diagnostics. Keep it off user-visible snapshots and carry it into scopes.
const windowIds = new WeakMap<GranularSafeAreaMetrics, string>();

export function metricsWindowId(
  metrics: GranularSafeAreaMetrics | null
): string | undefined {
  return metrics ? windowIds.get(metrics) : undefined;
}

export function withWindowId(
  metrics: GranularSafeAreaMetrics,
  windowId: unknown
): GranularSafeAreaMetrics {
  if (typeof windowId === 'string' && windowId.length > 0)
    windowIds.set(metrics, windowId);
  return metrics;
}

/**
 * Re-expresses metrics measured for a larger view (usually the window) for a sub-rectangle of it, such as a provider
 * that doesn't start at the window's origin. `rect` is in the larger view's coordinates.
 */
export function metricsForSubrect(
  metrics: GranularSafeAreaMetrics,
  rect: Rect
): GranularSafeAreaMetrics {
  const dx = -rect.x;
  const dy = -rect.y;
  const move = <T extends Rect>(r: T) => translate(r, dx, dy);
  // Insets are measured from the larger view's edges: what's left of each inside the sub-rectangle.
  const shift = (i: EdgeInsets): EdgeInsets => ({
    top: Math.max(0, i.top - rect.y),
    left: Math.max(0, i.left - rect.x),
    bottom: Math.max(0, maxY(rect) - (metrics.height - i.bottom)),
    right: Math.max(0, maxX(rect) - (metrics.width - i.right)),
  });
  const clampInsets = (i: EdgeInsets): EdgeInsets => ({
    top: Math.min(i.top, rect.height),
    bottom: Math.min(i.bottom, rect.height),
    left: Math.min(i.left, rect.width),
    right: Math.min(i.right, rect.width),
  });
  const parentBarEdge = resolveVerticalBarEdge(metrics);
  const keepsVerticalBar =
    parentBarEdge !== null &&
    intersection(verticalBarColumn(parentBarEdge, metrics), rect) !== null;
  const { android } = metrics;
  return withWindowId(
    {
      ...metrics,
      width: rect.width,
      height: rect.height,
      insets: clampInsets(shift(metrics.insets)),
      verticalBarEdge: keepsVerticalBar ? metrics.verticalBarEdge : null,
      statusBar: metrics.statusBar ? move(metrics.statusBar) : null,
      barRegionInsets:
        keepsVerticalBar && metrics.barRegionInsets
          ? shift(metrics.barRegionInsets)
          : null,
      occlusions: metrics.occlusions.map(move),
      divisions: metrics.divisions.map(move),
      systemBars: metrics.systemBars.map(move),
      windowControls: metrics.windowControls
        ? move(metrics.windowControls)
        : null,
      ...(metrics.tabBarFrame !== undefined && {
        tabBarFrame: metrics.tabBarFrame ? move(metrics.tabBarFrame) : null,
      }),
      ...(metrics.bottomBarInset !== undefined && {
        bottomBarInset: Math.max(
          0,
          Math.min(
            rect.height,
            maxY(rect) - (metrics.height - metrics.bottomBarInset)
          )
        ),
      }),
      ...(metrics.topBarRegionInsets !== undefined && {
        topBarRegionInsets: metrics.topBarRegionInsets
          ? shift(metrics.topBarRegionInsets)
          : null,
      }),
      ...(android && {
        android: {
          ...android,
          bars: clampInsets(shift(android.bars)),
          caption: clampInsets(shift(android.caption)),
          cutout: clampInsets(shift(android.cutout)),
          corners: android.corners.map(move),
          ...(android.waterfall && {
            waterfall: clampInsets(shift(android.waterfall)),
          }),
        },
      }),
    },
    metricsWindowId(metrics)
  );
}

/** Metrics with only regular insets, for platforms that report nothing else, such as the web. */
export function metricsFromInsets(
  width: number,
  height: number,
  insets: EdgeInsets,
  platform: GranularSafeAreaMetrics['platform'] = 'web'
): GranularSafeAreaMetrics {
  return {
    platform,
    width,
    height,
    insets,
    verticalBarEdge: null,
    layoutDirection: 'ltr',
    statusBar: null,
    barRegionInsets: null,
    occlusions: [],
    divisions: [],
    systemBars: [],
    barContainersVisible: false,
    barItemsKnown: false,
    reservedRegionsSupported: false,
  };
}
