import { fixtures } from '../fixtures';
import {
  buildRegions,
  computeElementInsets,
  DEFAULT_AVOID,
  isAvoided,
  metricsForSubrect,
  metricsFromInsets,
  safeAreaViewInsets,
} from '../geometry';
import { expand, intersection, overlaps } from '../rect';
import type {
  Edge,
  EdgeInsets,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegionKind,
  ScrollAxes,
} from '../types';

// Properties that hold for every recorded device, a grid of elements over it, and the options a view can have. The
// loops are deterministic, and each test lists every case that breaks its property, so a failure names them.

const EDGES: readonly Edge[] = ['top', 'right', 'bottom', 'left'];
const ZERO: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

const cases = (
  Object.entries(fixtures) as [string, GranularSafeAreaMetrics][]
).map(([name, metrics]) => ({
  name,
  metrics,
  regions: buildRegions(metrics),
  bands: buildRegions(metrics, { granular: false }),
}));

/** Elements over a provider: small buttons, rows, columns and the whole of it, some reaching past its edges. */
function elementsOver({ width, height }: { width: number; height: number }) {
  const sizes = [
    { width: 44, height: 44 },
    { width, height: 60 },
    { width: width / 3, height },
    { width, height },
  ];
  const elements: Rect[] = [];
  for (const size of sizes) {
    for (const fx of [-0.1, 0, 0.45, 0.95]) {
      for (const fy of [-0.05, 0, 0.5, 0.9]) {
        elements.push({ x: fx * width, y: fy * height, ...size });
      }
    }
  }
  return elements;
}

const AVOID_LISTS: readonly (readonly SafeAreaRegionKind[])[] = [
  DEFAULT_AVOID,
  [...DEFAULT_AVOID, 'fold'],
  ['status', 'cutout'],
  ['controls'],
];
const EDGE_LISTS: readonly (readonly Edge[])[] = [
  EDGES,
  ['top', 'bottom'],
  ['left', 'right'],
];
const SCROLLS: readonly ScrollAxes[] = [
  { vertical: false, horizontal: false },
  { vertical: true, horizontal: false },
  { vertical: false, horizontal: true },
  { vertical: true, horizontal: true },
];
const TRACKING = ['bands', 'regions', 'dynamic'] as const;
const POLICIES = ['auto', 'avoid', 'ignore'] as const;
const combinations = TRACKING.flatMap((tracking) =>
  POLICIES.map((scrollEdges) => ({ tracking, scrollEdges }))
);

const sizeAlong = (edge: Edge, bounds: { width: number; height: number }) =>
  edge === 'top' || edge === 'bottom' ? bounds.height : bounds.width;

describe('for every fixture, element and option', () => {
  it('bounds every inset and leaves ignored scrolling edges clear', () => {
    const failures: unknown[] = [];
    for (const { name, metrics, regions, bands } of cases) {
      for (const element of elementsOver(metrics)) {
        for (const avoid of AVOID_LISTS) {
          for (const edges of EDGE_LISTS) {
            for (const scroll of SCROLLS) {
              for (const { tracking, scrollEdges } of combinations) {
                for (const spacing of [0, 12]) {
                  const insets = safeAreaViewInsets(element, {
                    regions,
                    bands,
                    bounds: metrics,
                    avoid,
                    edges,
                    scroll,
                    spacing,
                    tracking,
                    scrollEdges,
                  });
                  const wrong = EDGES.filter((edge) => {
                    const axis =
                      edge === 'top' || edge === 'bottom'
                        ? 'vertical'
                        : 'horizontal';
                    if (scrollEdges === 'ignore' && scroll[axis])
                      return insets[edge] !== 0;
                    return !(
                      insets[edge] >= 0 &&
                      insets[edge] <= sizeAlong(edge, metrics) + spacing
                    );
                  });
                  if (wrong.length > 0) {
                    failures.push({
                      name,
                      element,
                      avoid,
                      edges,
                      tracking,
                      scroll,
                      scrollEdges,
                      insets,
                    });
                  }
                }
              }
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('gives nothing to an element that overlaps none of the regions it avoids', () => {
    const failures: unknown[] = [];
    let clear = 0;
    for (const { name, metrics, regions } of cases) {
      const provider = {
        x: 0,
        y: 0,
        width: metrics.width,
        height: metrics.height,
      };
      for (const element of elementsOver(metrics)) {
        const seen = intersection(element, provider);
        for (const avoid of AVOID_LISTS) {
          for (const spacing of [0, 12]) {
            const touched =
              seen !== null &&
              regions.some(
                (region) =>
                  isAvoided(region, avoid) &&
                  overlaps(seen, expand(region.frame, spacing))
              );
            if (touched) continue;
            clear++;
            const insets = computeElementInsets(element, regions, {
              bounds: metrics,
              avoid,
              spacing,
            });
            if (EDGES.some((edge) => insets[edge] !== 0)) {
              failures.push({ name, element, avoid, spacing, insets });
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(clear).toBeGreaterThan(0);
  });

  it('only grows an edge inset as the spacing grows, for regions along an edge', () => {
    const failures: unknown[] = [];
    for (const { name, metrics, regions } of cases) {
      // Floating regions and corner regions choose their way out by size, which spacing can change.
      const alongAnEdge = regions.filter((r) => r.edge !== null && !r.side);
      for (const element of elementsOver(metrics)) {
        for (const avoid of AVOID_LISTS) {
          let previous = ZERO;
          for (const spacing of [0, 4, 8, 16, 32]) {
            const insets = computeElementInsets(element, alongAnEdge, {
              bounds: metrics,
              avoid,
              spacing,
            });
            if (EDGES.some((edge) => insets[edge] < previous[edge])) {
              failures.push({
                name,
                element,
                avoid,
                spacing,
                insets,
                previous,
              });
            }
            previous = insets;
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('gives the same regions in a provider that is the whole window, through metricsForSubrect', () => {
    for (const { name, metrics, regions, bands } of cases) {
      const whole = metricsForSubrect(metrics, {
        x: 0,
        y: 0,
        width: metrics.width,
        height: metrics.height,
      });
      expect({ name, regions: buildRegions(whole) }).toEqual({ name, regions });
      expect({ name, bands: buildRegions(whole, { granular: false }) }).toEqual(
        { name, bands }
      );
    }
  });

  it('gives the same insets for whole bands in a provider inside the window, through metricsForSubrect', () => {
    const failures: unknown[] = [];
    for (const { name, metrics: fixture } of cases) {
      const window = metricsFromInsets(
        fixture.width,
        fixture.height,
        fixture.insets,
        fixture.platform
      );
      const { width, height } = window;
      const providers: Rect[] = [
        { x: 0, y: 0, width, height },
        { x: 0, y: height / 2, width, height: height / 2 },
        { x: width / 3, y: 0, width: (width * 2) / 3, height },
        { x: 20, y: 30, width: width - 40, height: height - 60 },
      ];
      for (const provider of providers) {
        const sub = metricsForSubrect(window, provider);
        const subRegions = buildRegions(sub);
        const windowRegions = buildRegions(window);
        for (const element of elementsOver(provider)) {
          // In the window, only the part of the element inside the provider counts, as in the provider.
          const visible = intersection(
            {
              ...element,
              x: element.x + provider.x,
              y: element.y + provider.y,
            },
            provider
          );
          if (!visible) continue;
          const expected = computeElementInsets(visible, windowRegions, {
            bounds: window,
          });
          const actual = computeElementInsets(element, subRegions, {
            bounds: sub,
          });
          if (
            EDGES.some((edge) => Math.abs(actual[edge] - expected[edge]) > 1e-6)
          ) {
            failures.push({ name, provider, element, expected, actual });
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
