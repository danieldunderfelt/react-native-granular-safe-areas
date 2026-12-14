import { fixtures } from '../fixtures';
import {
  buildRegions,
  metricsFromInsets,
  ZERO_INSETS,
  type SafeAreaViewInsetsOptions,
} from '../geometry';
import type {
  Edge,
  EdgeInsets,
  GranularSafeAreaMetrics,
  Rect,
  SafeAreaRegion,
  SafeAreaRegionKind,
} from '../types';

// Feed the exact same inputs to Jest and the host-compiled solvers in .github/scripts/check-solvers.mjs.
export type SolverVector = {
  name: string;
  element: Rect;
  options: SafeAreaViewInsetsOptions;
  offset: boolean;
  expected?: EdgeInsets;
};

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});
const zero = ZERO_INSETS;
const duo = fixtures.iPhoneDuoOuterPortrait;
const windowRect = ({ width, height }: GranularSafeAreaMetrics) =>
  rect(0, 0, width, height);
const fromMetrics = (metrics: GranularSafeAreaMetrics) => ({
  bounds: metrics,
  regions: buildRegions(metrics),
  bands: buildRegions(metrics, { granular: false }),
});
const kinds: SafeAreaRegionKind[] = [
  'controls',
  'accessory',
  'inset',
  'cutout',
  'fold',
  'status',
];

export function solverVectors(): SolverVector[] {
  const cases: SolverVector[] = [];
  for (const [name, metrics] of Object.entries(fixtures)) {
    const base = fromMetrics(metrics);
    for (const kind of kinds) {
      for (const spacing of [0, 8]) {
        cases.push({
          name: `${name} / ${kind} / ${spacing}`,
          element: windowRect(metrics),
          offset: false,
          options: { ...base, avoid: [kind], spacing },
        });
      }
    }
  }

  const owned = fixtures.iPhoneDuoOuterPortraitWithTabBar;
  const tabs = fromMetrics({
    ...owned,
    systemBars: owned.systemBars.map((bar) => ({ ...bar, owner: 7 })),
  });
  for (const shown of [false, true]) {
    const visible = rect(0, 177, 466, 501);
    cases.push({
      name: `owner ${shown ? 'above' : 'below'} sheet just beyond status cluster`,
      element: visible,
      offset: false,
      options: {
        ...tabs,
        visible,
        covers: (owner) => shown && owner === 7,
        avoid: ['inset'],
        spacing: 8,
      },
      expected: { ...zero, right: shown ? 92 : 0, bottom: 42 },
    });
  }

  for (const layoutDirection of ['ltr', 'rtl'] as const) {
    for (const [x, width] of [
      [395, 10],
      [400, 0],
      [395.003, 10],
      [395.02, 10],
    ] as const) {
      const metrics = {
        ...metricsFromInsets(800, 600, zero, 'android'),
        layoutDirection,
        divisions: [{ ...rect(x, 0, width, 600), active: true }],
      };
      cases.push({
        name: `hinge ${layoutDirection} x=${x} width=${width}`,
        element: windowRect(metrics),
        offset: false,
        options: {
          ...fromMetrics(metrics),
          tracking: 'regions',
          avoid: ['fold'],
        },
        expected:
          x === 395.02
            ? { ...zero, right: 800 - x }
            : { ...zero, left: x + width },
      });
    }
  }

  const addOffset = (
    name: string,
    element: Rect,
    regions: SafeAreaRegion[],
    expected: EdgeInsets,
    options: Partial<SafeAreaViewInsetsOptions> = {}
  ) =>
    cases.push({
      name,
      element,
      offset: true,
      options: {
        bounds: duo,
        regions,
        bands: regions,
        tracking: 'regions',
        ...options,
      },
      expected,
    });
  addOffset('offscreen Duo badge', rect(430, 30, 60, 44), buildRegions(duo), {
    ...zero,
    right: 108,
  });
  const visible = rect(100, 100, 200, 200);
  const clipped: [Edge, Rect, Rect][] = [
    ['left', rect(80, 150, 60, 40), rect(70, 100, 40, 200)],
    ['right', rect(260, 150, 60, 40), rect(290, 100, 40, 200)],
    ['top', rect(150, 80, 40, 60), rect(100, 70, 200, 40)],
    ['bottom', rect(150, 260, 40, 60), rect(100, 290, 200, 40)],
  ];
  for (const [edge, element, frame] of clipped) {
    addOffset(
      `clipping ancestor on ${edge}`,
      element,
      [{ kind: 'accessory', edge, frame }],
      { ...zero, [edge]: 35 },
      { visible, spacing: 5 }
    );
  }
  const chain: SafeAreaRegion[] = [
    { edge: 'bottom', kind: 'inset', frame: rect(0, 644, 466, 34) },
    {
      edge: 'bottom',
      kind: 'accessory',
      frame: rect(100, 562, 44, 44),
      owner: -7,
    },
  ];
  addOffset('bottom band then accessory', rect(100, 610, 44, 44), chain, {
    ...zero,
    bottom: 92,
  });
  addOffset(
    'same chain reversed',
    rect(100, 610, 44, 44),
    chain.slice().reverse(),
    { ...zero, bottom: 92 }
  );
  addOffset(
    'hidden secondary obstacle',
    rect(100, 610, 44, 44),
    chain,
    { ...zero, bottom: 10 },
    { covers: () => false }
  );
  addOffset(
    'opposing, equal distance',
    rect(100, 100, 44, 44),
    [
      { edge: 'top', kind: 'accessory', frame: rect(100, 90, 44, 20) },
      { edge: 'bottom', kind: 'accessory', frame: rect(100, 134, 44, 20) },
    ],
    { ...zero, top: 54 }
  );
  const floating: SafeAreaRegion[] = [
    { edge: null, kind: 'cutout', frame: rect(90, 100, 25, 20) },
    { edge: null, kind: 'cutout', frame: rect(100, 90, 20, 25) },
  ];
  addOffset('two floating obstacles', rect(100, 100, 44, 44), floating, {
    ...zero,
    top: 20,
  });
  addOffset(
    'two floating obstacles reversed',
    rect(100, 100, 44, 44),
    floating.slice().reverse(),
    { ...zero, top: 20 }
  );
  addOffset(
    'impossible opposing bands',
    rect(0, 0, 466, 678),
    [
      { edge: 'top', kind: 'inset', frame: rect(0, 0, 466, 40) },
      { edge: 'bottom', kind: 'inset', frame: rect(0, 644, 466, 34) },
    ],
    { ...zero, top: 40, bottom: 34 }
  );
  addOffset(
    'outside clipping ancestor',
    rect(0, 0, 60, 60),
    [{ edge: 'left', kind: 'controls', frame: rect(0, 0, 60, 60) }],
    zero,
    { visible }
  );
  addOffset(
    'fully hidden clip with expanded band',
    rect(-20, -20, 44, 44),
    [{ edge: 'top', kind: 'inset', frame: rect(0, 0, 466, 40) }],
    zero,
    { visible: rect(0, 0, 0, 0), tracking: 'dynamic', spacing: 8 }
  );

  for (const tracking of ['bands', 'regions', 'dynamic'] as const) {
    for (const scrollEdges of ['auto', 'avoid', 'ignore'] as const) {
      for (const vertical of [false, true]) {
        const axis = vertical ? 'vertical' : 'horizontal';
        const scroll = { vertical, horizontal: !vertical };
        const edge = vertical ? 'bottom' : 'right';
        const options = { ...fromMetrics(duo), tracking, scrollEdges, scroll };
        const name = `scroll ${axis} tracking=${tracking} scrollEdges=${scrollEdges}`;
        // For a view requesting only its scroll axis, auto keeps that axis only for dynamic tracking.
        const keepAxis =
          scrollEdges === 'avoid' ||
          (scrollEdges === 'auto' && tracking === 'dynamic');
        const extent =
          tracking === 'dynamic' ? (vertical ? 20 : 58) : vertical ? 34 : 84;
        const element = vertical
          ? rect(110, 620, 44, 44)
          : rect(396, 40, 44, 44);
        cases.push({
          name,
          element,
          options: { ...options, edges: [edge] },
          offset: false,
          expected: { ...zero, [edge]: keepAxis ? extent : 0 },
        });
        for (const offset of [false, true]) {
          cases.push({
            name: name + ' single axis offset=' + offset,
            element,
            offset,
            options: {
              ...options,
              edges: [edge],
              scroll: { vertical: true, horizontal: true },
            },
          });
          cases.push({
            name: name + ' mixed edges offset=' + offset,
            element,
            offset,
            options,
          });
          cases.push({
            name: name + ' offscreen offset=' + offset,
            element: vertical
              ? rect(410, 1200, 44, 44)
              : rect(1200, 620, 44, 44),
            offset,
            options,
          });
        }
      }
    }
  }

  // Reproducible, mixed obstacles exercise clipping, ownership, spacing, folds, and both axes.
  let seed = 7391;
  function random(n: number) {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  }
  for (let i = 0; i < 256; i++) {
    const regions: SafeAreaRegion[] = [];
    for (const edge of [null, 'top', 'left', 'bottom', 'right'] as const) {
      const frame = rect(
        80 + random(130),
        80 + random(130),
        10 + random(60),
        10 + random(60)
      );
      regions.push({
        edge,
        kind: edge ? 'accessory' : 'fold',
        frame,
        owner: 1 + random(5),
      });
    }
    cases.push({
      name: `mixed obstacles ${i}`,
      element: rect(110 + random(50), 110 + random(50), 44, 44),
      offset: i % 4 !== 0,
      options: {
        bounds: duo,
        regions,
        bands: regions,
        tracking: 'regions',
        visible: rect(90, 90, 160, 160),
        spacing: random(8),
        covers: (owner) => owner !== 4,
        avoid: ['fold', 'accessory'],
      },
    });
  }
  return cases;
}
