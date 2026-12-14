import { detectMetricsFallback } from '../fallback';
import { fixtures } from '../fixtures';
import { buildRegions, resolveVerticalBarEdge } from '../geometry';
import type { GranularSafeAreaMetrics } from '../types';

// `detectMetricsFallback` reports why `buildRegions` keeps a band whole. Both go by the same checks, so they agree
// whatever the metrics.

const iosFixtures = Object.values(fixtures).filter(
  (metrics) => metrics.platform === 'ios'
);

/** Each fixture, and each with one of the facts the breakdown depends on missing. */
const iosVariants: GranularSafeAreaMetrics[] = iosFixtures.flatMap(
  (metrics) => [
    metrics,
    { ...metrics, barRegionInsets: null },
    { ...metrics, statusBar: null, barRegionInsets: null },
    { ...metrics, occlusions: [] },
    {
      ...metrics,
      systemBars: [],
      barContainersVisible: true,
      barItemsKnown: false,
    },
    {
      ...metrics,
      systemBars: [{ x: 0, y: 24, width: metrics.width, height: 58 }],
      barContainersVisible: true,
      barItemsKnown: false,
    },
  ]
);

describe('detectMetricsFallback and buildRegions', () => {
  it('agree on whether the vertical bar keeps its whole band on iOS', () => {
    let wholeBands = 0;
    for (const metrics of iosVariants) {
      const edge = metrics.reservedRegionsSupported
        ? resolveVerticalBarEdge(metrics)
        : null;
      const whole =
        edge !== null &&
        buildRegions(metrics).some(
          (region) => region.kind === 'inset' && region.edge === edge
        );
      const reason = detectMetricsFallback(metrics)?.reason;
      expect({ edge, whole }).toEqual({
        edge,
        whole:
          reason === 'status-cluster-unknown' ||
          reason === 'floating-bar-unrecognized',
      });
      if (whole) wholeBands++;
    }
    // Both kinds of answer are covered.
    expect(wholeBands).toBeGreaterThan(0);
    expect(wholeBands).toBeLessThan(iosVariants.length);
  });

  it('names the reason and the edge', () => {
    expect(
      detectMetricsFallback({
        ...fixtures.iPhoneDuoOuterPortrait,
        statusBar: null,
        barRegionInsets: null,
      })
    ).toEqual({
      reason: 'status-cluster-unknown',
      message:
        'Nothing reported where the status cluster ends on the right vertical bar.',
      isIssue: true,
    });
    expect(
      detectMetricsFallback({
        ...fixtures.iPhoneDuoInnerSplitLeft,
        barContainersVisible: true,
        barItemsKnown: false,
      })
    ).toEqual({
      reason: 'floating-bar-unrecognized',
      message:
        'UIKit bar containers are visible on the left edge, but no floating bar items were recognized.',
      isIssue: true,
    });
  });

  it('agree on Android bands that stay whole', () => {
    const landscape = fixtures.pixel10Landscape;
    const noCamera = { ...landscape, occlusions: [] };
    expect(detectMetricsFallback(landscape)).toBeNull();
    expect(buildRegions(landscape).some((r) => r.kind === 'cutout')).toBe(true);
    expect(detectMetricsFallback(noCamera)).toEqual({
      reason: 'android-cutout-unrefined',
      message: 'Display cutout on the left edge reported no camera bounds.',
      isIssue: true,
    });
    expect(buildRegions(noCamera)).toEqual(
      buildRegions(landscape, { granular: false })
    );

    const desktop: GranularSafeAreaMetrics = {
      ...landscape,
      width: 800,
      height: 600,
      insets: { top: 40, right: 0, bottom: 0, left: 0 },
      occlusions: [],
      systemBars: [{ x: 680, y: 0, width: 120, height: 40 }],
      android: {
        bars: { top: 0, right: 0, bottom: 0, left: 0 },
        caption: { top: 40, right: 0, bottom: 0, left: 0 },
        cutout: { top: 0, right: 0, bottom: 0, left: 0 },
        captionTransparent: true,
        corners: [],
      },
    };
    expect(detectMetricsFallback(desktop)).toBeNull();
    expect(buildRegions(desktop).map((r) => r.kind)).toEqual(['controls']);
    const noButtons = { ...desktop, systemBars: [] };
    expect(detectMetricsFallback(noButtons)?.reason).toBe(
      'android-caption-unrefined'
    );
    expect(buildRegions(noButtons).map((r) => r.kind)).toEqual(['inset']);

    // Bands with the status or navigation bar in them stay whole by design, which isn't a fallback.
    expect(detectMetricsFallback(fixtures.pixel10Portrait)).toBeNull();
    const { android: _android, ...withoutSources } = landscape;
    expect(detectMetricsFallback(withoutSources)?.reason).toBe(
      'android-sources-missing'
    );
  });
});
