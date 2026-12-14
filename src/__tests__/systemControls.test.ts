import { fixtures } from '../fixtures';
import { getSystemControls } from '../geometry';
import type { GranularSafeAreaMetrics, Rect } from '../types';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

/** A window in desktop windowing under a transparent caption bar, with its window buttons on the right. */
const desktop: GranularSafeAreaMetrics = {
  ...fixtures.pixel10Portrait,
  width: 800,
  height: 600,
  insets: { top: 40, right: 0, bottom: 0, left: 0 },
  statusBar: null,
  occlusions: [],
  systemBars: [{ x: 680, y: 0, width: 120, height: 40 }],
  android: {
    bars: ZERO,
    caption: { top: 40, right: 0, bottom: 0, left: 0 },
    cutout: ZERO,
    captionTransparent: true,
    corners: [],
  },
};

const length = (edge: string, rects: readonly Rect[]) =>
  rects.reduce(
    (sum, r) =>
      sum + (edge === 'top' || edge === 'bottom' ? r.width : r.height),
    0
  );

describe('SystemControls on every platform', () => {
  it('lists a control of your own on top of the system one once', () => {
    const header = fixtures.iPhoneDuoOuterPortraitWithNativeHeader;
    // A JS back button where UIKit already shows its own.
    const controls = getSystemControls(header, [
      { x: 394, y: 174, width: 48, height: 48 },
    ])!;
    expect(controls.occupied).toEqual([
      { x: 382, y: 0, width: 84, height: 174 },
      { x: 382, y: 174, width: 84, height: 48 },
      { x: 382, y: 644, width: 84, height: 34 },
    ]);
    expect(controls).toEqual(getSystemControls(header));
  });

  it('merges what overlaps, and keeps apart what only touches', () => {
    // The tab platter reaches into the bottom end, where controls may not go.
    expect(
      getSystemControls(fixtures.iPhoneDuoOuterPortraitWithTabBar)!.occupied
    ).toEqual([
      { x: 382, y: 0, width: 84, height: 174 },
      { x: 382, y: 492, width: 84, height: 186 },
    ]);
    const android = getSystemControls(desktop, [
      { x: 632, y: 4, width: 48, height: 32 },
      { x: 700, y: 4, width: 32, height: 32 },
    ])!;
    expect(android.occupied).toEqual([
      { x: 632, y: 0, width: 48, height: 40 },
      { x: 680, y: 0, width: 120, height: 40 },
    ]);
    expect(android.free).toEqual([{ x: 0, y: 0, width: 632, height: 40 }]);
  });

  it('starts where the system controls start', () => {
    const controls = getSystemControls(desktop)!;
    expect(controls.start).toBe(680);
    // Not where your own do.
    expect(
      getSystemControls(desktop, [{ x: 8, y: 4, width: 32, height: 32 }])!.start
    ).toBe(680);
    expect(getSystemControls(fixtures.iPhoneDuoOuterPortrait)!.start).toBe(174);
  });

  it('splits the strip into what is occupied and what is free, without overlaps', () => {
    const extras: Rect[][] = [
      [],
      [{ x: 394, y: 174, width: 48, height: 48 }],
      [{ x: 24, y: 82, width: 48, height: 48 }],
      [{ x: 0, y: 300, width: 800, height: 40 }],
    ];
    for (const metrics of [...Object.values(fixtures), desktop]) {
      for (const extra of extras) {
        const controls = getSystemControls(metrics, extra);
        if (!controls) continue;
        const { edge, strip, occupied, free } = controls;
        const along = edge === 'top' || edge === 'bottom' ? 'x' : 'y';
        const parts = [...occupied, ...free].sort(
          (a, b) => a[along] - b[along]
        );
        for (let i = 1; i < parts.length; i++) {
          const previous = parts[i - 1]!;
          const end =
            along === 'x'
              ? previous.x + previous.width
              : previous.y + previous.height;
          expect(parts[i]![along]).toBeGreaterThanOrEqual(end - 1e-9);
        }
        expect(length(edge, occupied) + length(edge, free)).toBeCloseTo(
          length(edge, [strip]),
          6
        );
      }
    }
  });
});
