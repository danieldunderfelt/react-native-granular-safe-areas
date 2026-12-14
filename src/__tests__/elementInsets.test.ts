import { fixtures } from '../fixtures';
import {
  buildRegions,
  computeElementInsets,
  getSafeAreaFold,
  getVerticalBar,
  safeAreaViewInsets,
} from '../geometry';
import type {
  EdgeInsets,
  GranularSafeAreaMetrics,
  SafeAreaRegion,
} from '../types';

const ZERO: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const bounds = { width: 400, height: 600 };

describe('corner regions on every edge', () => {
  it('skips the way out along the side when the padding already clears the region along its edge', () => {
    const cases: {
      region: SafeAreaRegion;
      element: { x: number; y: number; width: number; height: number };
      edges: ('top' | 'right' | 'bottom' | 'left')[];
      padding: EdgeInsets;
      sideways: EdgeInsets;
    }[] = [
      {
        // Bottom-right, moving away from the right edge or up from the bottom.
        region: {
          kind: 'controls',
          edge: 'right',
          side: 'bottom',
          frame: { x: 300, y: 540, width: 100, height: 60 },
        },
        element: { x: 0, y: 500, width: 400, height: 100 },
        edges: ['bottom'],
        padding: { ...ZERO, right: 100 },
        sideways: { ...ZERO, bottom: 60 },
      },
      {
        region: {
          kind: 'controls',
          edge: 'bottom',
          side: 'left',
          frame: { x: 0, y: 540, width: 80, height: 60 },
        },
        element: { x: 0, y: 300, width: 400, height: 300 },
        edges: ['left'],
        padding: { ...ZERO, bottom: 60 },
        sideways: { ...ZERO, left: 80 },
      },
      {
        region: {
          kind: 'controls',
          edge: 'left',
          side: 'top',
          frame: { x: 0, y: 0, width: 60, height: 80 },
        },
        element: { x: 0, y: 0, width: 200, height: 400 },
        edges: ['top'],
        padding: { ...ZERO, left: 60 },
        sideways: { ...ZERO, top: 80 },
      },
    ];
    for (const { region, element, edges, padding, sideways } of cases) {
      const options = { bounds, edges };
      expect(computeElementInsets(element, [region], options)).toEqual(
        sideways
      );
      expect(
        computeElementInsets(element, [region], { ...options, padding })
      ).toEqual(ZERO);
    }
  });

  it('moves away from a side edge unless that takes more than half of the width there', () => {
    const region: SafeAreaRegion = {
      kind: 'controls',
      edge: 'right',
      side: 'top',
      frame: { x: 340, y: 0, width: 60, height: 50 },
    };
    // A wide header moves away from the right edge, by less than half its width.
    expect(
      computeElementInsets({ x: 0, y: 0, width: 400, height: 60 }, [region], {
        bounds,
      })
    ).toEqual({ ...ZERO, right: 60 });
    // A narrow button would lose more than half its width, so it moves down instead.
    expect(
      computeElementInsets({ x: 300, y: 0, width: 100, height: 60 }, [region], {
        bounds,
      })
    ).toEqual({ ...ZERO, top: 50 });
  });
});

describe('floating regions', () => {
  const bookFold = buildRegions(fixtures.iPhoneDuoInnerBookFold);
  const foldBounds = { width: 951, height: 669 };
  const button = { x: 440, y: 300, width: 44, height: 44 };

  it('only moves an element to the edges it may use', () => {
    expect(
      computeElementInsets(button, bookFold, {
        bounds: foldBounds,
        avoid: ['fold'],
        edges: ['left'],
      })
    ).toEqual({ ...ZERO, left: 495.5 - 440 });
    // None of the ways across a vertical fold: it stays.
    expect(
      computeElementInsets(button, bookFold, {
        bounds: foldBounds,
        avoid: ['fold'],
        edges: ['top', 'bottom'],
      })
    ).toEqual(ZERO);
  });

  it('adds nothing once the edge regions took the whole element', () => {
    const regions: SafeAreaRegion[] = [
      {
        kind: 'inset',
        edge: 'left',
        frame: { x: 0, y: 0, width: 200, height: 600 },
      },
      {
        kind: 'inset',
        edge: 'right',
        frame: { x: 200, y: 0, width: 200, height: 600 },
      },
      {
        kind: 'fold',
        edge: null,
        frame: { x: 190, y: 0, width: 20, height: 600 },
        orientation: 'vertical',
      },
    ];
    expect(
      computeElementInsets({ x: 0, y: 0, width: 400, height: 600 }, regions, {
        bounds,
        avoid: ['inset', 'fold'],
      })
    ).toEqual({ ...ZERO, left: 200, right: 200 });
  });

  it('moves up or down off a horizontal fold, and any way off a square one', () => {
    const horizontal: SafeAreaRegion = {
      kind: 'fold',
      edge: null,
      frame: { x: 0, y: 300, width: 400, height: 20 },
    };
    const element = { x: 0, y: 290, width: 400, height: 60 };
    expect(
      computeElementInsets(element, [horizontal], { bounds, avoid: ['fold'] })
    ).toEqual({ ...ZERO, top: 320 - 290 });

    const square: SafeAreaRegion = {
      kind: 'fold',
      edge: null,
      frame: { x: 200, y: 300, width: 40, height: 40 },
    };
    const beside = { x: 225, y: 280, width: 100, height: 40 };
    // Sideways is the cheapest way off it: 15 pt, against 20 pt down.
    expect(
      computeElementInsets(beside, [square], { bounds, avoid: ['fold'] })
    ).toEqual({ ...ZERO, left: 15 });
    // Unless the fold says it runs across, from the whole fold it's a piece of.
    expect(
      computeElementInsets(beside, [{ ...square, orientation: 'horizontal' }], {
        bounds,
        avoid: ['fold'],
      })
    ).toEqual({ ...ZERO, bottom: 20 });
  });
});

describe('the status cluster at the bottom of the column', () => {
  it('is found from the bar layout region alone, without the camera', () => {
    const metrics: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoOuterLandscapeCameraAtBottom,
      occlusions: [],
    };
    expect(buildRegions(metrics)).toContainEqual({
      kind: 'status',
      edge: 'right',
      frame: { x: 594, y: 384, width: 84, height: 82 },
    });
    expect(getVerticalBar(metrics)).toMatchObject({
      top: 24,
      bottom: 384,
      statusEdge: 'end',
      cameras: [],
    });
  });
});

describe('getSafeAreaFold', () => {
  it('places a fold along the top or the bottom edge', () => {
    const portrait = fixtures.iPhoneDuoInnerPortrait;
    const at = (y: number) =>
      getSafeAreaFold({
        ...portrait,
        divisions: [{ x: 0, y, width: 669, height: 20, active: true }],
      });
    expect(at(0)).toMatchObject({
      orientation: 'horizontal',
      placement: 'top',
    });
    expect(at(931)).toMatchObject({
      orientation: 'horizontal',
      placement: 'bottom',
    });
    expect(at(400)).toMatchObject({ placement: 'interior' });
  });
});

describe('where an element can be seen', () => {
  it('gives an element whose clipping ancestors are all outside the provider nothing', () => {
    const regions = buildRegions(fixtures.iPhoneDuoOuterPortraitWithTabBar);
    const element = { x: 0, y: 0, width: 466, height: 678 };
    const visible = { x: 1000, y: 1000, width: 100, height: 100 };
    const duoBounds = { width: 466, height: 678 };
    expect(
      computeElementInsets(element, regions, { bounds: duoBounds, visible })
    ).toEqual(ZERO);
    for (const tracking of ['bands', 'regions', 'dynamic'] as const) {
      expect(
        safeAreaViewInsets(element, {
          regions,
          bands: buildRegions(fixtures.iPhoneDuoOuterPortraitWithTabBar, {
            granular: false,
          }),
          bounds: duoBounds,
          visible,
          tracking,
        })
      ).toEqual(ZERO);
    }
  });
});
