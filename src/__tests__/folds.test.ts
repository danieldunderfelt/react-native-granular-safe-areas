import { getDeviceInfo } from '../device';
import { fixtures } from '../fixtures';
import { buildRegions, getSafeAreaFold } from '../geometry';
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
