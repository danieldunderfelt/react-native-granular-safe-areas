import { solverVectors } from '../__fixtures__/solverVectors';
import { fixtures } from '../fixtures';
import {
  buildRegions,
  getSystemBars,
  getVerticalBar,
  metricsForSubrect,
  safeAreaViewInsets,
  safeAreaViewOffset,
  ZERO_INSETS,
} from '../geometry';
import {
  EDGES,
  contains,
  expand,
  intersection,
  maxX,
  maxY,
  overlaps,
  translate,
} from '../rect';
import type { SafeAreaRegion } from '../types';

describe('shared native solver vectors', () => {
  for (const { name, element, options, offset, expected } of solverVectors()) {
    if (!expected) continue;
    it(name, () => {
      const result = (offset ? safeAreaViewOffset : safeAreaViewInsets)(
        element,
        options
      );
      expect(result).toEqual(expected);
      if (!offset || name.startsWith('impossible')) return;
      const moved = translate(
        element,
        result.left - result.right,
        result.top - result.bottom
      );
      const screen = {
        x: 0,
        y: 0,
        width: options.bounds.width,
        height: options.bounds.height,
      };
      const final = intersection(moved, options.visible ?? screen);
      if (!intersection(element, options.visible ?? screen)) {
        expect(final).toBeNull();
        return;
      }
      expect(final).not.toBeNull();
      for (const region of options.regions) {
        if (region.owner && options.covers?.(region.owner) === false) continue;
        expect(
          final && overlaps(final, expand(region.frame, options.spacing ?? 0))
        ).toBe(false);
      }
      expect(safeAreaViewOffset(moved, options)).toEqual(ZERO_INSETS);
    });
  }
});

describe('offset clearance', () => {
  it('clears arbitrary mixed obstacles when a fully visible integer placement exists', () => {
    let checked = 0;
    for (const { element, options, offset, name } of solverVectors()) {
      const { visible } = options;
      if (!offset || !visible || !name.startsWith('mixed obstacles')) continue;
      const active = options.regions.filter(
        (region) => !region.owner || options.covers?.(region.owner) !== false
      );
      if (!EDGES.every((edge) => active.some((region) => region.edge === edge)))
        continue;
      const frames = active.map((region) =>
        expand(region.frame, options.spacing ?? 0)
      );
      const clear = (box: typeof element) =>
        !frames.some((frame) => overlaps(box, frame));
      // The generated dimensions are integral. Brute force gives an independent existence check.
      function feasible() {
        if (!visible) return false;
        for (let x = visible.x; x <= maxX(visible) - element.width; x++) {
          for (let y = visible.y; y <= maxY(visible) - element.height; y++) {
            if (clear({ ...element, x, y })) return true;
          }
        }
        return false;
      }
      if (!feasible()) continue;
      const result = safeAreaViewOffset(element, options);
      const moved = translate(
        element,
        result.left - result.right,
        result.top - result.bottom
      );
      expect({
        name,
        clear: clear(moved),
        visible: contains(visible, moved),
      }).toEqual({ name, clear: true, visible: true });
      expect(
        safeAreaViewOffset(element, {
          ...options,
          regions: options.regions.slice().reverse(),
        })
      ).toEqual(result);
      expect(safeAreaViewOffset(moved, options)).toEqual(ZERO_INSETS);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('finds space between or beyond active obstacles whenever a visible gap exists', () => {
    for (let first = 0; first <= 110; first += 10) {
      for (let second = 0; second <= 110; second += 10) {
        const regions: SafeAreaRegion[] = [
          {
            kind: 'accessory',
            edge: 'top',
            frame: { x: 0, y: first, width: 120, height: 10 },
          },
          {
            kind: 'accessory',
            edge: 'bottom',
            frame: { x: 0, y: second, width: 120, height: 10 },
          },
        ];
        const element = { x: 30, y: 45, width: 30, height: 30 };
        const options = {
          regions,
          bands: regions,
          bounds: { width: 120, height: 120 },
          tracking: 'regions' as const,
        };
        const result = safeAreaViewOffset(element, options);
        const moved = translate(element, 0, result.top - result.bottom);
        expect(moved.y).toBeGreaterThanOrEqual(0);
        expect(moved.y + moved.height).toBeLessThanOrEqual(120);
        expect(regions.some((region) => overlaps(region.frame, moved))).toBe(
          false
        );
        expect(
          safeAreaViewOffset(element, {
            ...options,
            regions: regions.slice().reverse(),
          })
        ).toEqual(result);
        expect(safeAreaViewOffset(moved, options)).toEqual(ZERO_INSETS);
      }
    }
  });
});

describe('owner identity and occupancy', () => {
  it('keeps coincident and nested owners through projection, independent of presentation order', () => {
    const phone = fixtures.iPhone18ProPortrait;
    const frame = { x: 0, y: 62, width: 402, height: 56 };
    const screen = { x: 0, y: 0, width: 402, height: 874 };
    for (const height of [56, 70]) {
      const bars = [
        { ...frame, owner: 1, height },
        { ...frame, owner: 2 },
      ];
      for (const systemBars of [bars, bars.slice().reverse()]) {
        const metrics = { ...phone, systemBars };
        expect(metricsForSubrect(metrics, screen).systemBars).toEqual(
          systemBars
        );
        const sub = metricsForSubrect(metrics, {
          ...screen,
          y: 42,
          height: 832,
        });
        expect(sub.systemBars).toEqual(
          systemBars.map((bar) => ({ ...bar, y: 20 }))
        );
        for (const tracking of ['bands', 'regions', 'dynamic'] as const) {
          const options = {
            regions: buildRegions(metrics),
            bands: buildRegions(metrics, { granular: false }),
            bounds: metrics,
            tracking,
          };
          expect(
            safeAreaViewInsets(frame, { ...options, covers: (id) => id === 2 })
          ).toEqual({ ...ZERO_INSETS, top: 56 });
          expect(
            safeAreaViewInsets(frame, { ...options, covers: () => false })
          ).toEqual(ZERO_INSETS);
        }
      }
    }
  });

  it('withholds free slots when bar occupancy is unknown while preserving unrelated geometry', () => {
    const metrics = {
      ...fixtures.iPhoneDuoOuterPortrait,
      barContainersVisible: true,
      barItemsKnown: false,
      systemBars: [],
    };
    expect(getVerticalBar(metrics)).toBeNull();
    expect(getSystemBars(metrics).controls).toBeNull();
    const mixed = {
      ...metrics,
      systemBars: fixtures.iPhoneDuoOuterPortraitWithTabBar.systemBars,
    };
    expect(getVerticalBar(mixed)).toBeNull();
    expect(getSystemBars(mixed).controls).toBeNull();
    expect(buildRegions(metrics)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'inset',
          edge: 'right',
          kinds: expect.arrayContaining(['controls']),
        }),
        expect.objectContaining({ kind: 'inset', edge: 'bottom' }),
      ])
    );
    expect(getVerticalBar({ ...metrics, barItemsKnown: true })).not.toBeNull();
  });
});
