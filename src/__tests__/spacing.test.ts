import { fixtures } from '../fixtures';
import {
  buildRegions,
  computeElementInsets,
  normalizeSpacing,
  safeAreaViewInsets,
  trackedRegions,
} from '../geometry';

const window = fixtures.iPadProWindow;
const regions = buildRegions(window);
const bands = buildRegions(window, { granular: false });
const bounds = { width: window.width, height: window.height };
// A header padded down to the window controls, level with them otherwise.
const header = { x: 0, y: 0, width: 375, height: 103 };
const padding = { top: 53, right: 0, bottom: 0, left: 0 };

describe('spacing', () => {
  it('counts negative, NaN and infinite spacing as none', () => {
    const none = computeElementInsets(header, regions, {
      bounds,
      padding,
      spacing: 0,
    });
    expect(none).toEqual({ top: 53, right: 0, bottom: 0, left: 0 });
    for (const spacing of [-10, -0.5, NaN, Infinity, -Infinity]) {
      expect(
        computeElementInsets(header, regions, { bounds, padding, spacing })
      ).toEqual(none);
      expect(
        safeAreaViewInsets(header, {
          regions,
          bands,
          bounds,
          padding,
          tracking: 'regions',
          spacing,
        })
      ).toEqual(none);
      expect(trackedRegions(regions, { spacing })).toEqual(
        trackedRegions(regions, { spacing: 0 })
      );
    }
  });

  it('grows the regions by a positive spacing', () => {
    expect(normalizeSpacing(8)).toBe(8);
    expect(normalizeSpacing(undefined)).toBe(0);
    expect(trackedRegions(regions, { spacing: 8 })).toContainEqual({
      x: -8,
      y: -8,
      width: 82,
      height: 69,
      edge: 1,
      side: 4,
      owner: 0,
      band: false,
    });
  });
});
