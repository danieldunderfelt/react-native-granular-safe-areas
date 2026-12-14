import { getDeviceInfo } from '../device';
import { fixtures } from '../fixtures';
import {
  buildRegions,
  metricsForSubrect,
  metricsFromInsets,
} from '../geometry';
import { metricsWindowId, parseMetrics, parseMetricsObject } from '../metrics';

const parse = (json: object) => parseMetrics(JSON.stringify(json))!;

describe('parseMetrics', () => {
  it('rejects unusable sizes and negative safe-area insets', () => {
    const metrics = fixtures.iPhoneDuoOuterPortrait;
    for (const n of [0, -20, Infinity, NaN]) {
      expect(parseMetricsObject({ ...metrics, width: n })).toBeNull();
      expect(parseMetricsObject({ ...metrics, height: n })).toBeNull();
    }
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      expect(
        parseMetricsObject({
          ...metrics,
          insets: { ...metrics.insets, [edge]: -1 },
        })
      ).toBeNull();
    }
  });

  it('keeps valid fields when optional measurements and ownership are invalid', () => {
    const metrics = fixtures.iPhoneDuoOuterPortrait;
    const frame = { x: 0, y: 24, width: 466, height: 58 };
    const owners = [-1, 0, 1.5, 2147483648, 1, 2147483647];
    const result = parse({
      ...metrics,
      barRegionInsets: { ...metrics.insets, top: -1 },
      systemBars: owners.map((owner) => ({ ...frame, owner })),
    });
    expect(result.barRegionInsets).toBeNull();
    expect(result.insets).toEqual(metrics.insets);
    expect(result.systemBars).toEqual([
      frame,
      frame,
      frame,
      frame,
      { ...frame, owner: 1 },
      { ...frame, owner: 2147483647 },
    ]);
  });

  it('retains the native window identity privately when projecting a scope', () => {
    const metrics = parse({
      ...fixtures.iPhone18ProPortrait,
      windowId: 'scene-A',
    });
    expect(metrics).not.toHaveProperty('windowId');
    expect(metricsWindowId(metrics)).toBe('scene-A');
    expect(
      metricsWindowId(
        metricsForSubrect(metrics, { x: 10, y: 20, width: 200, height: 300 })
      )
    ).toBe('scene-A');
    expect(metricsWindowId(parse({ ...metrics, windowId: 3 }))).toBeUndefined();
  });
  it('drops rectangles without an area, which would otherwise be avoided', () => {
    const metrics = parse({
      ...fixtures.iPhone18ProPortrait,
      occlusions: [
        { x: 10, y: 600, width: -20, height: 40, active: true },
        { x: 10, y: 600, width: 20, height: 0, active: true },
        { x: 10, y: 600, width: 20, height: 40, active: true },
      ],
      systemBars: [
        { x: 0, y: 700, width: 402, height: -50 },
        { x: 0, y: 791, width: 402, height: 49 },
      ],
      statusBar: { x: 0, y: 0, width: 0, height: 62 },
      windowControls: { x: 0, y: 0, width: -66, height: 53 },
      tabBarFrame: { x: 0, y: 791, width: 402, height: 0 },
    });
    expect(metrics.occlusions).toEqual([
      { x: 10, y: 600, width: 20, height: 40, active: true },
    ]);
    expect(metrics.systemBars).toEqual([
      { x: 0, y: 791, width: 402, height: 49 },
    ]);
    expect(metrics.statusBar).toBeNull();
    expect(metrics).not.toHaveProperty('windowControls');
    expect(metrics).not.toHaveProperty('tabBarFrame');
    expect(buildRegions(metrics).map((r) => r.kind)).toEqual([
      'inset',
      'inset',
      'cutout',
      'controls',
    ]);
  });

  it('keeps a fold without thickness, as Android reports a fold without a hinge', () => {
    const metrics = parse({
      ...fixtures.pixel10Portrait,
      divisions: [
        { x: 0, y: 440, width: 411.429, height: 0, active: true },
        { x: 0, y: 440, width: 0, height: 0, active: true },
        { x: 0, y: 440, width: -1, height: 20, active: true },
      ],
    });
    expect(metrics.divisions).toEqual([
      { x: 0, y: 440, width: 411.429, height: 0, active: true },
    ]);
  });

  it("takes a fold the platform doesn't say is active as inactive, and a camera as there", () => {
    const metrics = parse({
      ...fixtures.pixel10Portrait,
      occlusions: [{ x: 184.762, y: 0, width: 41.905, height: 54.095 }],
      divisions: [{ x: 0, y: 440, width: 411.429, height: 20 }],
    });
    expect(metrics.occlusions[0]?.active).toBe(true);
    expect(metrics.divisions[0]?.active).toBe(false);
    expect(buildRegions(metrics).some((r) => r.kind === 'fold')).toBe(false);
    // A foldable lying flat, not one halfway open.
    expect(getDeviceInfo(metrics).posture).toBe('unfolded');
  });

  it('keeps only the regular insets of a platform it does not know', () => {
    const metrics = parse({
      ...fixtures.iPhoneDuoOuterPortraitWithTabBar,
      platform: 'visionos',
      deviceModel: 'RealityDevice14,1',
      systemVersion: '27.0',
    });
    expect(metrics).toEqual({
      ...metricsFromInsets(
        466,
        678,
        { top: 0, right: 84, bottom: 34, left: 0 },
        'web'
      ),
      deviceModel: 'RealityDevice14,1',
      systemVersion: '27.0',
    });
    expect(buildRegions(metrics)).toEqual([
      {
        kind: 'inset',
        edge: 'right',
        frame: { x: 382, y: 0, width: 84, height: 678 },
      },
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 644, width: 466, height: 34 },
      },
    ]);
    expect(getDeviceInfo(metrics)).toMatchObject({
      platform: 'web',
      granularSupported: false,
    });
  });

  it('still reads metrics that do not name their platform as iOS, as the first native side reported them', () => {
    const { platform: _platform, ...unnamed } = fixtures.iPhoneDuoOuterPortrait;
    expect(parse(unnamed)).toEqual(fixtures.iPhoneDuoOuterPortrait);
  });
});
