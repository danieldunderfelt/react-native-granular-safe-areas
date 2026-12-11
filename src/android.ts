import type { BuildRegionsOptions, SystemControls } from './geometry';
import {
  acrossBand,
  bandRect,
  EDGES,
  maxX,
  mergeAlong,
  ROUNDING_TOLERANCE,
} from './rect';
import type {
  AndroidInsetSources,
  Edge,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
} from './types';

// Android's breakdown of the bands. The rule is the same as everywhere: never worse than a regular safe area. A band
// is only broken down where the system says exactly what's in it, and everything else in it is the app's to draw on:
//
// - A band made only of the display cutout (a punch-hole camera on the side, in landscape) becomes the camera housings
//   in it, plus the display's rounded corners at its ends, which the whole band kept clear of too.
// - A top band made only of a caption bar whose background the app draws (desktop windowing, with
//   `APPEARANCE_TRANSPARENT_CAPTION_BAR_BACKGROUND`) becomes the window buttons in it.
//
// Bands with the status bar or the navigation bar in them stay whole: those bars span the edge.

/**
 * What a band on `edge` is made of, when it's made of only one thing the system breaks down: the display cutout, or
 * (at the top) a caption bar the app draws the background of. `null` for anything else, such as a band with the status
 * or navigation bar in it, which stays whole.
 */
function bandSource(
  edge: Edge,
  metrics: GranularSafeAreaMetrics,
  android: AndroidInsetSources
): 'cutout' | 'caption' | null {
  const size = metrics.insets[edge];
  if (android.bars[edge] > 0) return null;
  if (
    android.caption[edge] <= 0 &&
    android.cutout[edge] + ROUNDING_TOLERANCE >= size
  ) {
    return 'cutout';
  }
  if (
    edge === 'top' &&
    android.captionTransparent &&
    android.cutout[edge] <= 0 &&
    android.caption[edge] + ROUNDING_TOLERANCE >= size
  ) {
    return 'caption';
  }
  return null;
}

/** The parts of `band` level with each frame, across its depth. */
function framesAcross(edge: Edge, band: Rect, frames: readonly Rect[]): Rect[] {
  return frames.flatMap((frame) => {
    const across = acrossBand(edge, band, frame);
    return across ? [across] : [];
  });
}

/** The active camera housings in a band, across its depth. */
function camerasIn(edge: Edge, band: Rect, metrics: GranularSafeAreaMetrics) {
  return framesAcross(
    edge,
    band,
    metrics.occlusions.filter((occlusion) => occlusion.active)
  );
}

/** The window buttons in a caption bar band, across its depth. */
function buttonsIn(edge: Edge, band: Rect, metrics: GranularSafeAreaMetrics) {
  return framesAcross(edge, band, metrics.systemBars);
}

/**
 * The regions inside a band, or `null` to keep it whole: the camera housings in a band made only of the display cutout
 * and the rounded corners at its ends, which the whole band kept clear of too, or the window buttons in a top band made
 * only of a caption bar the app draws the background of.
 */
function refineBand(
  edge: Edge,
  band: Rect,
  metrics: GranularSafeAreaMetrics
): SafeAreaRegion[] | null {
  const { android } = metrics;
  if (!android) return null;
  switch (bandSource(edge, metrics, android)) {
    case 'cutout': {
      const cameras = camerasIn(edge, band, metrics);
      // A cutout inset without a camera in it is something the native side didn't find.
      if (cameras.length === 0) return null;
      const corners = framesAcross(edge, band, android.corners);
      return mergeAlong(edge, [...cameras, ...corners]).map((frame) => ({
        kind: 'cutout',
        edge,
        frame,
      }));
    }
    case 'caption': {
      const buttons = buttonsIn(edge, band, metrics);
      // A caption bar without buttons reported: the platform is too old to say where they are.
      if (buttons.length === 0) return null;
      return mergeAlong(edge, buttons).map((frame) => ({
        kind: 'controls',
        edge,
        frame,
      }));
    }
    case null:
      return null;
  }
}

/** Why a band on Android stays whole although the system says what it's made of. */
export type AndroidBandIssue = {
  /** The band's edge, or `null` when the whole breakdown is missing. */
  edge: Edge | null;
  /**
   * - `android-sources-missing`: the native side didn't say what the insets are made of.
   * - `android-cutout-unrefined`: a band made only of the display cutout has no camera housing in it.
   * - `android-caption-unrefined`: a caption bar the app draws the background of has no window buttons reported.
   */
  reason:
    | 'android-sources-missing'
    | 'android-cutout-unrefined'
    | 'android-caption-unrefined';
};

/**
 * Why a band that Android could break down stays whole, or `null` when nothing does. `buildAndroidRegions` keeps such
 * a band whole, and `detectMetricsFallback` reports the reason, so the two can't disagree. Bands made of anything
 * else, such as the status or navigation bar, stay whole by design and aren't an issue.
 */
export function androidBandIssue(
  metrics: GranularSafeAreaMetrics
): AndroidBandIssue | null {
  const { android } = metrics;
  if (!android) return { edge: null, reason: 'android-sources-missing' };
  const bands = EDGES.flatMap((edge) => {
    const size = metrics.insets[edge];
    if (size <= 0) return [];
    const band = bandRect(edge, size, metrics.width, metrics.height);
    return [{ edge, band, source: bandSource(edge, metrics, android) }];
  });
  for (const { edge, band, source } of bands) {
    if (source === 'cutout' && camerasIn(edge, band, metrics).length === 0) {
      return { edge, reason: 'android-cutout-unrefined' };
    }
  }
  for (const { edge, band, source } of bands) {
    if (source === 'caption' && buttonsIn(edge, band, metrics).length === 0) {
      return { edge, reason: 'android-caption-unrefined' };
    }
  }
  return null;
}

/**
 * `buildRegions` for Android. Each non-zero inset is a whole band, unless the system says exactly what's in it: a
 * band made only of the display cutout becomes its camera housings, and a top band made only of a caption bar the app
 * draws the background of becomes its window buttons. Active folds are regions of their own.
 */
export function buildAndroidRegions(
  metrics: GranularSafeAreaMetrics,
  { granular = true }: BuildRegionsOptions = {}
): SafeAreaRegion[] {
  const { width, height, insets } = metrics;
  const regions: SafeAreaRegion[] = [];
  for (const edge of EDGES) {
    const size = insets[edge];
    if (size <= 0) continue;
    const band = bandRect(edge, size, width, height);
    regions.push(
      ...((granular ? refineBand(edge, band, metrics) : null) ?? [
        { kind: 'inset', edge, frame: band },
      ])
    );
  }
  for (const division of metrics.divisions) {
    if (!division.active) continue;
    const { x, y, width: w, height: h } = division;
    regions.push({
      kind: 'fold',
      edge: null,
      frame: { x, y, width: w, height: h },
    });
  }
  return regions;
}

/**
 * `getSystemControls` for Android: the caption bar of a window in desktop windowing whose background the app draws,
 * with the window buttons in it. `null` everywhere else.
 */
export function getAndroidSystemControls(
  metrics: GranularSafeAreaMetrics,
  extra: readonly Rect[] = []
): SystemControls | null {
  const { width, height, insets } = metrics;
  const edge: Edge = 'top';
  if (insets.top <= 0) return null;
  const strip = bandRect(edge, insets.top, width, height);
  const buttons = refineBand(edge, strip, metrics);
  if (!buttons || buttons.some((region) => region.kind !== 'controls')) {
    return null;
  }
  const occupied = mergeAlong(edge, [
    ...buttons.map((region) => region.frame),
    ...extra.flatMap((rect) => {
      const frame = acrossBand(edge, strip, rect);
      return frame ? [frame] : [];
    }),
  ]);
  const free: Rect[] = [];
  let start = strip.x;
  for (const taken of occupied) {
    if (taken.x > start) {
      free.push({
        x: start,
        y: strip.y,
        width: taken.x - start,
        height: strip.height,
      });
    }
    start = Math.max(start, maxX(taken));
  }
  if (start < maxX(strip)) {
    free.push({
      x: start,
      y: strip.y,
      width: maxX(strip) - start,
      height: strip.height,
    });
  }
  const itemSize = strip.height;
  const availableSlots =
    itemSize > 0
      ? free.reduce(
          (sum, stretch) =>
            stretch.width >= itemSize
              ? sum + Math.floor((stretch.width + 8) / (itemSize + 8))
              : sum,
          0
        )
      : 0;
  return {
    edge,
    strip,
    occupied,
    free,
    itemSize,
    availableSlots,
    center: strip.y + strip.height / 2,
    status: null,
    statusEdge: null,
    start: strip.x,
    cameras: [],
    hasBars: true,
  };
}
