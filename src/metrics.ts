import { metricsFromInsets, withWindowId } from './windowMetrics';
import type {
  AndroidInsetSources,
  EdgeInsets,
  GranularSafeAreaMetrics,
  Rect,
  ReservedRegionFrame,
} from './types';
export { metricsWindowId } from './windowMetrics';

type Json = Record<string, unknown>;

/** Only this decoder fills in optional fields before publishing the completed snapshot. */
type MetricsDraft = {
  -readonly [K in keyof GranularSafeAreaMetrics]: GranularSafeAreaMetrics[K];
};

const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/** Any rectangle with finite values, including an empty or inverted one. */
function parseAnyRect(v: unknown): Rect | null {
  if (!isObject(v)) return null;
  const x = num(v.x);
  const y = num(v.y);
  const width = num(v.width);
  const height = num(v.height);
  if (x === null || y === null || width === null || height === null)
    return null;
  return { x, y, width, height };
}

/**
 * A rectangle with an area. An empty or inverted one covers nothing, and as a region it would still be avoided by
 * whatever its edges are next to.
 */
function parseRect(v: unknown): Rect | null {
  const rect = parseAnyRect(v);
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

/** A fold: a rectangle, or a line (Android reports a fold without a hinge as having no width or no height). */
function parseFold(v: unknown): Rect | null {
  const rect = parseAnyRect(v);
  return rect &&
    rect.width >= 0 &&
    rect.height >= 0 &&
    (rect.width > 0 || rect.height > 0)
    ? rect
    : null;
}

function parseInsets(v: unknown): EdgeInsets | null {
  if (!isObject(v)) return null;
  const top = num(v.top);
  const right = num(v.right);
  const bottom = num(v.bottom);
  const left = num(v.left);
  if (top === null || right === null || bottom === null || left === null)
    return null;
  if (top < 0 || right < 0 || bottom < 0 || left < 0) return null;
  return { top, right, bottom, left };
}

/**
 * Reserved regions. Without `active`, a region is taken as `defaultActive`: a camera is there unless the platform says
 * it's off, while a fold only divides the app when the platform says so.
 */
function parseRegions(
  v: unknown,
  parse: (item: unknown) => Rect | null,
  defaultActive: boolean
): ReservedRegionFrame[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((item) => {
    const rect = parse(item);
    if (!rect || !isObject(item)) return [];
    const active =
      typeof item.active === 'boolean' ? item.active : defaultActive;
    return [{ ...rect, active }];
  });
}

/** Android's breakdown of the insets. `null` unless every part of it is there: without it, the bands stay whole. */
function parseAndroid(v: unknown): AndroidInsetSources | null {
  if (!isObject(v)) return null;
  const bars = parseInsets(v.bars);
  const caption = parseInsets(v.caption);
  const cutout = parseInsets(v.cutout);
  if (!bars || !caption || !cutout) return null;
  return {
    bars,
    caption,
    cutout,
    captionTransparent: v.captionTransparent === true,
    corners: Array.isArray(v.corners)
      ? v.corners.flatMap((r) => {
          const rect = parseRect(r);
          return rect ? [rect] : [];
        })
      : [],
    // A native side older than the field reports none, which is what a display without curved edges has.
    waterfall: parseInsets(v.waterfall) ?? {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
  };
}

/**
 * Parses the JSON the native side reports. Returns `null` for anything without a size and insets. Missing optional
 * facts degrade to "unknown", which makes the regions fall back to whole inset bands.
 */
export function parseMetrics(json: string | null | undefined) {
  if (!json) return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  return parseMetricsObject(data);
}

/** Parses an already-decoded metrics object, such as the one inside {@link getDiagnostics}. */
export function parseMetricsObject(
  data: unknown
): GranularSafeAreaMetrics | null {
  if (!isObject(data)) return null;
  const width = num(data.width);
  const height = num(data.height);
  const insets = parseInsets(data.insets);
  if (width === null || height === null || width <= 0 || height <= 0 || !insets)
    return null;

  // Each platform breaks the bands down its own way, so metrics from one the library doesn't know (a newer native side
  // on another OS) can't be read as another's: they're its regular insets and nothing else, as on the web. Metrics that
  // don't say come from a native side older than the field, which only ran on iOS.
  if (
    data.platform !== undefined &&
    data.platform !== 'ios' &&
    data.platform !== 'android' &&
    data.platform !== 'web'
  ) {
    const plain: MetricsDraft = metricsFromInsets(width, height, insets, 'web');
    if (typeof data.deviceModel === 'string' && data.deviceModel.length > 0) {
      plain.deviceModel = data.deviceModel;
    }
    if (
      typeof data.systemVersion === 'string' &&
      data.systemVersion.length > 0
    ) {
      plain.systemVersion = data.systemVersion;
    }
    return withWindowId(plain, data.windowId);
  }

  const metrics: MetricsDraft = {
    platform:
      data.platform === 'android' || data.platform === 'web'
        ? data.platform
        : 'ios',
    width,
    height,
    insets,
    verticalBarEdge:
      data.verticalBarEdge === 'leading' || data.verticalBarEdge === 'trailing'
        ? data.verticalBarEdge
        : null,
    layoutDirection: data.layoutDirection === 'rtl' ? 'rtl' : 'ltr',
    statusBar: parseRect(data.statusBar),
    barRegionInsets: parseInsets(data.barRegionInsets),
    occlusions: parseRegions(data.occlusions, parseRect, true),
    divisions: parseRegions(data.divisions, parseFold, false),
    systemBars: Array.isArray(data.systemBars)
      ? data.systemBars.flatMap((r) => {
          const rect = parseRect(r);
          if (!rect) return [];
          const owner = isObject(r) ? num(r.owner) : null;
          // UIKit bar owners are positive Int32s. Zero means system UI and negatives are reserved for JS.
          return [
            owner !== null &&
            Number.isInteger(owner) &&
            owner > 0 &&
            owner <= 0x7fffffff
              ? { ...rect, owner }
              : rect,
          ];
        })
      : [],
    // Unknown counts as visible: it keeps the band whole unless a vertical bar was found.
    barContainersVisible: data.barContainersVisible !== false,
    barItemsKnown: data.barItemsKnown === true,
    reservedRegionsSupported: data.reservedRegionsSupported === true,
  };
  if (
    data.tabBarEdge === 'top' ||
    data.tabBarEdge === 'right' ||
    data.tabBarEdge === 'bottom' ||
    data.tabBarEdge === 'left'
  ) {
    metrics.tabBarEdge = data.tabBarEdge;
  }
  // `null` says there's no tab bar, which isn't the same as not saying.
  const tabBarFrame = parseRect(data.tabBarFrame);
  if (tabBarFrame) metrics.tabBarFrame = tabBarFrame;
  else if (data.tabBarFrame === null) metrics.tabBarFrame = null;
  if (
    metrics.platform === 'ios' &&
    tabBarFrame &&
    metrics.tabBarEdge === 'bottom' &&
    data.tabBarInTransition === true
  ) {
    metrics.tabBarInTransition = true;
  }
  if (data.idiom === 'phone' || data.idiom === 'pad')
    metrics.idiom = data.idiom;
  if (
    data.horizontalSizeClass === 'compact' ||
    data.horizontalSizeClass === 'regular'
  ) {
    metrics.horizontalSizeClass = data.horizontalSizeClass;
  }
  if (data.hasHinge === true) {
    metrics.hasHinge = true;
  }
  if (
    data.hingeStatus === 'closed' ||
    data.hingeStatus === 'partially-open' ||
    data.hingeStatus === 'fully-open'
  ) {
    metrics.hingeStatus = data.hingeStatus;
  }
  const bottomBarInset = num(data.bottomBarInset);
  if (bottomBarInset !== null && bottomBarInset > 0) {
    metrics.bottomBarInset = bottomBarInset;
  }
  const topBarRegionInsets = parseInsets(data.topBarRegionInsets);
  if (topBarRegionInsets) {
    metrics.topBarRegionInsets = topBarRegionInsets;
  }
  if (typeof data.deviceModel === 'string' && data.deviceModel.length > 0) {
    metrics.deviceModel = data.deviceModel;
  }
  if (typeof data.systemVersion === 'string' && data.systemVersion.length > 0) {
    metrics.systemVersion = data.systemVersion;
  }
  const windowControls = parseRect(data.windowControls);
  if (windowControls) metrics.windowControls = windowControls;
  const android = parseAndroid(data.android);
  if (android) metrics.android = android;
  return withWindowId(metrics, data.windowId);
}
