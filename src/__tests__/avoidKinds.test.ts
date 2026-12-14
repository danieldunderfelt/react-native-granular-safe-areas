import { fixtures } from '../fixtures';
import {
  buildRegions,
  DEFAULT_AVOID,
  safeAreaViewInsets,
  trackedRegions,
} from '../geometry';
import type {
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
} from '../types';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

const insetsOn = (
  metrics: GranularSafeAreaMetrics,
  element: Rect,
  options: Partial<Parameters<typeof safeAreaViewInsets>[1]> = {}
) =>
  safeAreaViewInsets(element, {
    regions: buildRegions(metrics),
    bands: buildRegions(metrics, { granular: false }),
    bounds: metrics,
    ...options,
  });

describe('avoiding kinds inside a band that stays whole', () => {
  it('avoids the top band of an iPhone for the status bar and the camera in it', () => {
    const iPhone = fixtures.iPhone18ProPortrait;
    const screen = { x: 0, y: 0, width: 402, height: 874 };
    expect(
      insetsOn(iPhone, screen, {
        tracking: 'regions',
        avoid: ['status', 'cutout'],
      })
    ).toEqual({ ...ZERO, top: 62 });
    expect(insetsOn(iPhone, screen, { avoid: ['status'] })).toEqual({
      ...ZERO,
      top: 62,
    });
    // The bottom band only holds the home indicator.
    expect(insetsOn(iPhone, screen, { avoid: ['controls'] })).toEqual(ZERO);
    // The native side gets the same.
    expect(trackedRegions(buildRegions(iPhone), { avoid: ['cutout'] })).toEqual(
      [
        expect.objectContaining({
          x: 0,
          y: 0,
          width: 402,
          height: 62,
          band: true,
        }),
      ]
    );
  });

  it('avoids the iPhone Duo column as a whole for its status cluster', () => {
    const card = { x: 16, y: 230, width: 434, height: 180 };
    expect(
      insetsOn(fixtures.iPhoneDuoOuterPortrait, card, { avoid: ['status'] })
        .right
    ).toBe(450 - 382);
  });

  it('leaves a column that only holds the tab bar alone when controls are not avoided', () => {
    const split = fixtures.iPhoneDuoInnerSplitLeftWithTabBar;
    const header = { x: 0, y: 0, width: 469, height: 60 };
    const withoutControls = DEFAULT_AVOID.filter((kind) => kind !== 'controls');
    expect(insetsOn(split, header, { avoid: withoutControls }).left).toBe(0);
    expect(insetsOn(split, header).left).toBe(84);
  });

  it('still avoids every safe-area inset band for inset', () => {
    for (const metrics of Object.values(fixtures)) {
      for (const band of buildRegions(metrics, { granular: false })) {
        if (band.kind !== 'inset') continue;
        if (band.kinds && !band.kinds.includes('inset')) continue;
        expect(trackedRegions([band], { avoid: ['inset'] })).toHaveLength(1);
      }
    }
  });

  it("doesn't change what the default avoids", () => {
    const withoutKinds = (regions: readonly SafeAreaRegion[]) =>
      regions.map(({ kinds: _kinds, ...region }) => region);
    const avoidLists: readonly (readonly SafeAreaRegionKind[])[] = [
      DEFAULT_AVOID,
      [...DEFAULT_AVOID, 'fold'],
    ];
    for (const metrics of Object.values(fixtures)) {
      const regions = buildRegions(metrics);
      const bands = buildRegions(metrics, { granular: false });
      for (let x = 0; x < metrics.width; x += metrics.width / 4) {
        for (let y = 0; y < metrics.height; y += metrics.height / 6) {
          const element = {
            x,
            y,
            width: metrics.width / 2,
            height: metrics.height / 4,
          };
          for (const avoid of avoidLists) {
            for (const tracking of ['bands', 'regions', 'dynamic'] as const) {
              const options = { bounds: metrics, avoid, tracking };
              expect(
                safeAreaViewInsets(element, { regions, bands, ...options })
              ).toEqual(
                safeAreaViewInsets(element, {
                  regions: withoutKinds(regions),
                  bands: withoutKinds(bands),
                  ...options,
                })
              );
            }
          }
        }
      }
    }
  });
});
