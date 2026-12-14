import { getDeviceInfo } from '../device';
import { fixtures } from '../fixtures';
import {
  buildRegions,
  getSafeAreaFold,
  metricsForSubrect,
  safeAreaViewInsets,
  trackedRegions,
} from '../geometry';
import type { GranularSafeAreaMetrics } from '../types';

const HINGE_STATUSES = [
  undefined,
  'closed',
  'partially-open',
  'fully-open',
] as const;

const hasFoldRegion = (metrics: GranularSafeAreaMetrics) =>
  buildRegions(metrics).some((region) => region.kind === 'fold');

describe('whether a fold is active', () => {
  it('gives a half-open hinge a fold region, even before its division says so', () => {
    const halfOpen: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoInnerLandscape,
      hingeStatus: 'partially-open',
    };
    expect(halfOpen.divisions[0]?.active).toBe(false);
    expect(buildRegions(halfOpen)).toContainEqual({
      kind: 'fold',
      edge: null,
      frame: { x: 455.5, y: 0, width: 40, height: 669 },
      orientation: 'vertical',
    });
    expect(getSafeAreaFold(halfOpen)?.active).toBe(true);
    expect(getDeviceInfo(halfOpen).posture).toBe('half-opened');
  });

  it('gives a closed hinge no fold region, whatever its division says', () => {
    const closed: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoInnerBookFold,
      hingeStatus: 'closed',
    };
    expect(closed.divisions[0]?.active).toBe(true);
    expect(hasFoldRegion(closed)).toBe(false);
    expect(getSafeAreaFold(closed)?.active).toBe(false);
    expect(getDeviceInfo(closed).posture).toBe('folded');
  });

  it('is the same for the regions, the fold and the posture, on every fixture and hinge status', () => {
    const android: GranularSafeAreaMetrics = {
      ...fixtures.pixel10Portrait,
      divisions: [{ x: 0, y: 440, width: 411.429, height: 0, active: true }],
    };
    for (const fixture of [...Object.values(fixtures), android]) {
      if (fixture.divisions.length === 0) continue;
      for (const hingeStatus of HINGE_STATUSES) {
        for (const active of [true, false]) {
          const metrics: GranularSafeAreaMetrics = {
            ...fixture,
            hingeStatus,
            divisions: fixture.divisions.map((d) => ({ ...d, active })),
          };
          const region = hasFoldRegion(metrics);
          expect({ hingeStatus, active, region }).toEqual({
            hingeStatus,
            active,
            region: getDeviceInfo(metrics).posture === 'half-opened',
          });
          const fold = getSafeAreaFold(metrics);
          if (fold) expect(fold.active).toBe(region);
        }
      }
    }
  });
});

describe('cameras and folds in a provider smaller than the window', () => {
  const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

  it('only keeps the part of a camera inside the provider', () => {
    // A 30 pt strip at the top of an iPhone: the Dynamic Island reaches below it.
    const strip = metricsForSubrect(fixtures.iPhone18ProPortrait, {
      x: 0,
      y: 0,
      width: 402,
      height: 30,
    });
    const regions = buildRegions(strip);
    expect(regions).toEqual([
      {
        kind: 'inset',
        edge: 'top',
        frame: { x: 0, y: 0, width: 402, height: 30 },
        kinds: ['inset', 'status', 'cutout'],
      },
    ]);
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 402, height: 30 },
        {
          regions,
          bands: buildRegions(strip, { granular: false }),
          bounds: strip,
          tracking: 'regions',
        }
      )
    ).toEqual({ ...ZERO, top: 30 });

    // Below the top band, the island pokes in from the provider's top edge, and an element moves down past it.
    const below = metricsForSubrect(
      { ...fixtures.iPhone18ProPortrait, insets: ZERO },
      { x: 0, y: 20, width: 402, height: 854 }
    );
    expect(buildRegions(below)).toEqual([
      {
        kind: 'cutout',
        edge: 'top',
        frame: { x: 138, y: 0, width: 126, height: 28 },
      },
    ]);
  });

  it('keeps the orientation of the whole fold for a piece of it wider than tall', () => {
    // A 30 pt strip across the hinge of the Duo's inner display, folded like a book.
    const strip = metricsForSubrect(fixtures.iPhoneDuoInnerBookFold, {
      x: 0,
      y: 0,
      width: 951,
      height: 30,
    });
    const fold = buildRegions(strip).find((r) => r.kind === 'fold');
    expect(fold).toEqual({
      kind: 'fold',
      edge: null,
      frame: { x: 455.5, y: 0, width: 40, height: 30 },
      orientation: 'vertical',
    });
    expect(getSafeAreaFold(strip)).toMatchObject({
      frame: { x: 455.5, y: 0, width: 40, height: 30 },
      orientation: 'vertical',
      placement: 'interior',
    });
    // The native side and the JS side both move an element sideways off it.
    expect(trackedRegions([fold!], { avoid: ['fold'] })).toEqual([
      expect.objectContaining({ edge: 0, side: 2 }),
    ]);
    expect(
      safeAreaViewInsets(
        { x: 440, y: 0, width: 44, height: 30 },
        {
          regions: [fold!],
          bands: [],
          bounds: strip,
          tracking: 'regions',
          avoid: ['fold'],
        }
      )
    ).toEqual({ ...ZERO, right: 28.5 });
  });

  it('reports a fold without thickness, as Android has', () => {
    const flat: GranularSafeAreaMetrics = {
      ...fixtures.pixel10Portrait,
      divisions: [{ x: 0, y: 440, width: 411.429, height: 0, active: true }],
    };
    expect(getSafeAreaFold(flat)).toEqual({
      frame: { x: 0, y: 440, width: 411.429, height: 0 },
      orientation: 'horizontal',
      active: true,
      placement: 'interior',
    });
    // A fold along the provider's edge doesn't cross it.
    const above = metricsForSubrect(flat, {
      x: 0,
      y: 0,
      width: 411.429,
      height: 440,
    });
    expect(getSafeAreaFold(above)).toBeNull();
    expect(buildRegions(above).some((r) => r.kind === 'fold')).toBe(false);
  });
});
