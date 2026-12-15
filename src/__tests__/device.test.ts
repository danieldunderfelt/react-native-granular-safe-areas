import { deviceInfoEqual, getDeviceInfo, UNKNOWN_DEVICE } from '../device';
import { fixtures } from '../fixtures';
import {
  getSafeAreaFold,
  metricsForSubrect,
  metricsFromInsets,
} from '../geometry';
import { parseMetrics } from '../metrics';
import type { GranularSafeAreaMetrics } from '../types';

describe('getDeviceInfo', () => {
  it('returns UNKNOWN_DEVICE when metrics are null', () => {
    expect(getDeviceInfo(null)).toBe(UNKNOWN_DEVICE);
    expect(UNKNOWN_DEVICE).toEqual({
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
    expect(
      getDeviceInfo(null, { platform: 'ios', model: 'iPhone19,4' })
    ).toEqual({
      ...UNKNOWN_DEVICE,
      platform: 'ios',
      model: 'iPhone19,4',
    });
  });

  it('has exactly the 9 orthogonal fields', () => {
    expect(Object.keys(getDeviceInfo(fixtures.iPhoneDuoInnerPortrait)).sort())
      .toMatchInlineSnapshot(`
      [
        "fold",
        "granularSupported",
        "isSplitView",
        "model",
        "platform",
        "posture",
        "systemVersion",
        "type",
        "verticalBarEdge",
      ]
    `);
  });

  it('classifies iPhone Duo outer (closed) fixtures as foldable / folded', () => {
    for (const fixture of [
      fixtures.iPhoneDuoOuterPortrait,
      fixtures.iPhoneDuoOuterPortraitWithTabBar,
      fixtures.iPhoneDuoOuterPortraitWithNativeHeader,
      fixtures.iPhoneDuoOuterLandscape,
      fixtures.iPhoneDuoOuterLandscapeCameraAtBottom,
    ]) {
      expect(getDeviceInfo(fixture)).toEqual({
        type: 'foldable',
        posture: 'folded',
        platform: 'ios',
        granularSupported: true,
        verticalBarEdge:
          fixture === fixtures.iPhoneDuoOuterLandscape ? 'left' : 'right',
        fold: null,
        isSplitView: false,
        model: null,
        systemVersion: null,
      });
    }
  });

  it('classifies iPhone Duo inner fixtures as foldable with unfolded / half-opened postures', () => {
    expect(getDeviceInfo(fixtures.iPhoneDuoInnerLandscape)).toMatchObject({
      type: 'foldable',
      posture: 'unfolded',
      verticalBarEdge: 'right',
      fold: { active: false },
      granularSupported: true,
    });

    expect(
      getDeviceInfo({
        ...fixtures.iPhoneDuoInnerLandscape,
        tabBarEdge: 'bottom',
      })
    ).toMatchObject({
      type: 'foldable',
      posture: 'unfolded',
      verticalBarEdge: null,
    });

    expect(getDeviceInfo(fixtures.iPhoneDuoInnerBookFold)).toMatchObject({
      type: 'foldable',
      posture: 'half-opened',
      verticalBarEdge: 'right',
      fold: { active: true },
      granularSupported: true,
    });

    expect(getDeviceInfo(fixtures.iPhoneDuoInnerPortrait)).toMatchObject({
      type: 'foldable',
      posture: 'unfolded',
      verticalBarEdge: null,
      fold: { active: false, placement: 'interior' },
      granularSupported: true,
    });

    for (const leftSplit of [
      fixtures.iPhoneDuoInnerSplitLeft,
      fixtures.iPhoneDuoInnerSplitLeftWithTabBar,
      { ...fixtures.iPhoneDuoInnerSplitLeftWithTabBar, barRegionInsets: null },
    ]) {
      expect(getDeviceInfo(leftSplit)).toMatchObject({
        type: 'foldable',
        posture: 'unfolded',
        verticalBarEdge: 'left',
        fold: { active: false, placement: 'right' },
        granularSupported: true,
      });
    }

    expect(getDeviceInfo(fixtures.iPhoneDuoInnerSplitRight)).toMatchObject({
      type: 'foldable',
      posture: 'unfolded',
      verticalBarEdge: 'right',
      fold: { active: false, placement: 'left' },
      granularSupported: true,
    });
  });

  it('carries the same fold as getSafeAreaFold', () => {
    for (const fixture of Object.values(fixtures)) {
      expect(getDeviceInfo(fixture).fold).toEqual(getSafeAreaFold(fixture));
    }
  });

  it('classifies a regular iPhone and iPads accurately', () => {
    expect(
      getDeviceInfo({
        ...fixtures.iPhone18ProPortrait,
        idiom: 'phone',
        deviceModel: 'iPhone19,2',
        systemVersion: '27.2',
      })
    ).toEqual({
      type: 'phone',
      posture: 'standard',
      platform: 'ios',
      granularSupported: true,
      verticalBarEdge: null,
      fold: null,
      isSplitView: false,
      model: 'iPhone19,2',
      systemVersion: '27.2',
    });

    expect(
      getDeviceInfo({
        ...fixtures.iPadProFullScreen,
        systemVersion: '27.0',
      })
    ).toMatchObject({
      type: 'tablet',
      posture: 'standard',
      granularSupported: true,
    });

    expect(getDeviceInfo(fixtures.iPadProWindow)).toMatchObject({
      type: 'tablet',
      posture: 'windowed',
      granularSupported: true,
    });
  });

  it('classifies Android phones, tablets, desktop windows, and foldables', () => {
    expect(getDeviceInfo(fixtures.pixel10Portrait)).toMatchObject({
      type: 'phone',
      posture: 'standard',
      platform: 'android',
      granularSupported: true,
      verticalBarEdge: null,
    });
    expect(getDeviceInfo(fixtures.pixel10Landscape)).toMatchObject({
      type: 'phone',
      posture: 'standard',
      platform: 'android',
      granularSupported: true,
    });

    const androidTablet: GranularSafeAreaMetrics = {
      ...fixtures.pixel10Portrait,
      width: 800,
      height: 1280,
      idiom: 'pad',
    };
    expect(getDeviceInfo(androidTablet)).toMatchObject({
      type: 'tablet',
      posture: 'standard',
      granularSupported: true,
    });

    const androidWindowedTablet: GranularSafeAreaMetrics = {
      ...androidTablet,
      insets: { top: 42, right: 0, bottom: 0, left: 0 },
      systemBars: [{ x: 680, y: 0, width: 120, height: 42 }],
      android: {
        bars: { top: 0, right: 0, bottom: 0, left: 0 },
        caption: { top: 42, right: 0, bottom: 0, left: 0 },
        cutout: { top: 0, right: 0, bottom: 0, left: 0 },
        captionTransparent: true,
        corners: [],
      },
    };
    expect(getDeviceInfo(androidWindowedTablet)).toMatchObject({
      type: 'tablet',
      posture: 'windowed',
      granularSupported: true,
    });

    const androidDesktop: GranularSafeAreaMetrics = {
      ...androidWindowedTablet,
      idiom: undefined,
    };
    expect(getDeviceInfo(androidDesktop)).toMatchObject({
      type: 'desktop',
      posture: 'windowed',
      granularSupported: true,
    });

    const androidFoldable: GranularSafeAreaMetrics = {
      ...fixtures.pixel10Portrait,
      width: 840,
      height: 840,
      divisions: [{ x: 410, y: 0, width: 20, height: 840, active: true }],
    };
    expect(getDeviceInfo(androidFoldable)).toMatchObject({
      type: 'foldable',
      posture: 'half-opened',
      fold: { active: true, orientation: 'vertical' },
    });
  });

  it('classifies web and respects fallbackToBands', () => {
    const web = metricsFromInsets(
      1024,
      768,
      { top: 0, right: 0, bottom: 0, left: 0 },
      'web'
    );
    expect(getDeviceInfo(web)).toMatchObject({
      type: 'web',
      posture: 'standard',
      platform: 'web',
      granularSupported: false,
      fold: null,
    });

    expect(
      getDeviceInfo(fixtures.iPhoneDuoOuterPortrait, { fallbackToBands: true })
    ).toMatchObject({
      type: 'foldable',
      posture: 'folded',
      granularSupported: false,
    });
  });

  it('parses optional deviceModel and systemVersion in parseMetrics without altering fixtures', () => {
    const parsed = parseMetrics(
      JSON.stringify({
        ...fixtures.iPhoneDuoOuterPortrait,
        deviceModel: 'iPhone19,4',
        systemVersion: '27.2',
      })
    );
    expect(parsed?.deviceModel).toBe('iPhone19,4');
    expect(parsed?.systemVersion).toBe('27.2');

    const a = getDeviceInfo(parsed);
    const b = getDeviceInfo(parsed);
    expect(deviceInfoEqual(a, b)).toBe(true);
    expect(
      deviceInfoEqual(a, getDeviceInfo(parsed, { fallbackToBands: true }))
    ).toBe(false);
  });

  it('compares folds by value in deviceInfoEqual', () => {
    const flat = getDeviceInfo(fixtures.iPhoneDuoInnerPortrait);
    const again = getDeviceInfo(fixtures.iPhoneDuoInnerPortrait);
    expect(flat.fold).not.toBe(again.fold);
    expect(deviceInfoEqual(flat, again)).toBe(true);
    expect(
      deviceInfoEqual(flat, {
        ...flat,
        fold: { ...flat.fold!, active: true },
      })
    ).toBe(false);
    expect(deviceInfoEqual(flat, { ...flat, fold: null })).toBe(false);
  });

  it('classifies hinge-reported foldables, Split View panes, and the fold of a half-open hinge', () => {
    // Closed Duo in horizontal-bar mode (no verticalBarEdge and no divisions, only UIHingeInteraction).
    expect(
      getDeviceInfo({
        ...fixtures.iPhoneDuoOuterPortrait,
        verticalBarEdge: null,
        insets: { top: 82, right: 0, bottom: 34, left: 0 },
        hasHinge: true,
        hingeStatus: 'closed',
        horizontalSizeClass: 'compact',
      })
    ).toMatchObject({
      type: 'foldable',
      posture: 'folded',
      fold: null,
      isSplitView: false,
      verticalBarEdge: null,
    });

    // A partially-open hinge sets half-opened, and marks the fold active, even before divisions update.
    const halfOpen = getDeviceInfo({
      ...fixtures.iPhoneDuoInnerLandscape,
      hasHinge: true,
      hingeStatus: 'partially-open',
    });
    expect(halfOpen).toMatchObject({
      type: 'foldable',
      posture: 'half-opened',
      verticalBarEdge: 'right',
      fold: { active: true },
    });

    // Every fixture agrees: an active fold exactly when the posture is half-opened, across every hinge status.
    for (const fixture of Object.values(fixtures)) {
      for (const hingeStatus of [
        undefined,
        'closed',
        'partially-open',
        'fully-open',
      ] as const) {
        const device = getDeviceInfo({ ...fixture, hingeStatus });
        if (device.fold) {
          expect(device.fold.active).toBe(device.posture === 'half-opened');
        }
      }
    }

    // Split View panes report isSplitView: true while full-screen inner modes report false.
    expect(getDeviceInfo(fixtures.iPhoneDuoInnerSplitLeft)).toMatchObject({
      isSplitView: true,
      verticalBarEdge: 'left',
    });
    expect(getDeviceInfo(fixtures.iPhoneDuoInnerSplitRight)).toMatchObject({
      isSplitView: true,
      verticalBarEdge: 'right',
    });
    expect(getDeviceInfo(fixtures.iPhoneDuoInnerLandscape)).toMatchObject({
      isSplitView: false,
      verticalBarEdge: 'right',
    });
    expect(getDeviceInfo(fixtures.iPhoneDuoInnerPortrait)).toMatchObject({
      isSplitView: false,
      verticalBarEdge: null,
    });
  });

  it('only takes a pane whose window ends at the hinge for Split View, not a scope that touches it', () => {
    const full = fixtures.iPhoneDuoInnerLandscape;
    // Scopes over the left half of the full-screen inner display, up to the hinge, into it, and as wide as a Split
    // View half: the hinge carries on past each of them.
    for (const width of [455.5, 469, 475.5]) {
      expect(
        getDeviceInfo(
          metricsForSubrect(full, { x: 0, y: 0, width, height: 669 })
        ).isSplitView
      ).toBe(false);
    }
    expect(
      getDeviceInfo(
        metricsForSubrect(full, { x: 475.5, y: 0, width: 475.5, height: 669 })
      ).isSplitView
    ).toBe(false);
    // A scope inside a Split View half that reaches the hinge still is in one.
    expect(
      getDeviceInfo(
        metricsForSubrect(fixtures.iPhoneDuoInnerSplitLeft, {
          x: 0,
          y: 100,
          width: 469,
          height: 569,
        })
      ).isSplitView
    ).toBe(true);
  });
});
