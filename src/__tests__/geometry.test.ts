import { fixtures, type FixtureName } from '../fixtures';
import {
  activeEdges,
  buildRegions,
  computeElementInsets,
  DEFAULT_AVOID,
  edgeMask,
  edgeModes,
  getBottomBarInset,
  getSafeAreaFold,
  getSharedTopBand,
  getSystemBars,
  getSystemControls,
  getTabBarBottom,
  getTabBarEdge,
  getTabBarFrame,
  getVerticalBar,
  followsOwnPadding,
  metricsForSubrect,
  placementToRect,
  regionsEqual,
  metricsFromInsets,
  removeOffset,
  resolveVerticalBarEdge,
  safeAreaViewInsets,
  trackedRegions,
  verticalBarBackButtonFrame,
  verticalBarBackButtonSlot,
  withoutMargins,
  bottomBarInsetEqual,
  systemControlsEqual,
  systemTabBarEqual,
} from '../geometry';
import { verticalHeaderSlotBudget } from '../headerOverflow';
import { parseMetrics } from '../metrics';
import type { GranularSafeAreaMetrics, Rect, SafeAreaRegion } from '../types';

const duo = fixtures.iPhoneDuoOuterPortrait;
const duoTabs = fixtures.iPhoneDuoOuterPortraitWithTabBar;
const bounds = { width: duo.width, height: duo.height };

const insetsFor = (
  element: Rect,
  regions: SafeAreaRegion[],
  options: Partial<Parameters<typeof computeElementInsets>[2]> = {}
) => computeElementInsets(element, regions, { bounds, ...options });

describe('buildRegions', () => {
  it('splits the Duo status column into the cluster and the system tab bar', () => {
    expect(buildRegions(duoTabs)).toEqual([
      {
        kind: 'status',
        edge: 'right',
        frame: { x: 382, y: 0, width: 84, height: 174 },
      },
      {
        kind: 'controls',
        edge: 'right',
        frame: { x: 382, y: 492, width: 84, height: 162 },
      },
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 644, width: 466, height: 34 },
      },
    ]);
  });

  it('does not repeat the camera that sits inside the cluster', () => {
    expect(buildRegions(duo).map((r) => r.kind)).toEqual(['status', 'inset']);
  });

  it('keeps whole bands when refinement is off', () => {
    expect(buildRegions(duoTabs, { granular: false })).toEqual([
      {
        kind: 'inset',
        edge: 'right',
        frame: { x: 382, y: 0, width: 84, height: 678 },
        // The status cluster, the camera, and the tab bar.
        kinds: ['inset', 'status', 'cutout', 'controls'],
      },
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 644, width: 466, height: 34 },
      },
    ]);
  });

  it('keeps the band whole without reserved-region support', () => {
    const regions = buildRegions({
      ...duoTabs,
      reservedRegionsSupported: false,
    });
    expect(regions[0]).toMatchObject({ kind: 'inset', edge: 'right' });
  });

  it('keeps the band whole when nothing reports where the cluster ends', () => {
    const regions = buildRegions({
      ...duoTabs,
      occlusions: [],
      statusBar: null,
      barRegionInsets: null,
    });
    expect(regions[0]).toMatchObject({
      kind: 'inset',
      frame: { x: 382, y: 0, width: 84, height: 678 },
    });
  });

  it('does not refine on a camera region alone, which may stop above the status icons', () => {
    const regions = buildRegions({
      ...duo,
      statusBar: null,
      barRegionInsets: null,
    });
    expect(regions[0]).toMatchObject({ kind: 'inset', edge: 'right' });
  });

  it('keeps the band whole when bar containers are visible but no vertical bar was recognized', () => {
    const regions = buildRegions({
      ...duoTabs,
      systemBars: [],
      barItemsKnown: false,
    });
    expect(regions[0]).toMatchObject({ kind: 'inset', edge: 'right' });
  });

  it('trusts an empty vertical bar when the floating bar containers were found', () => {
    // A native stack's root screen: the navigation bar is visible, but nothing is in the vertical bar.
    const regions = buildRegions({
      ...duoTabs,
      systemBars: [{ x: 0, y: 24, width: 466, height: 58 }],
    });
    expect(regions.map((r) => r.kind)).toEqual(['status', 'inset', 'controls']);
  });

  it('splits the column around the back button UIKit puts below the status cluster', () => {
    const regions = buildRegions(
      fixtures.iPhoneDuoOuterPortraitWithNativeHeader
    );
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'right',
      frame: { x: 382, y: 174, width: 84, height: 48 },
    });
  });

  it('keeps horizontal bars that cross the column out of the column, as regions of their own', () => {
    const toolbar = { x: 0, y: 594, width: 466, height: 50 };
    const regions = buildRegions({
      ...duoTabs,
      systemBars: [...duoTabs.systemBars, toolbar],
    });
    expect(
      regions.filter((r) => r.kind === 'controls' && r.frame.x === 382)
    ).toHaveLength(1);
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'bottom',
      frame: toolbar,
    });
  });

  it('attaches a full-width bar to the nearer edge even when it does not touch it', () => {
    // The Duo's navigation bar starts 24 pt down, with a top inset of 0.
    const regions = buildRegions(
      fixtures.iPhoneDuoOuterPortraitWithNativeHeader
    );
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'top',
      frame: { x: 0, y: 24, width: 466, height: 58 },
    });
  });

  it('keeps the band whole when the only bars found are horizontal and the bar items are unknown', () => {
    const regions = buildRegions({
      ...duoTabs,
      systemBars: [{ x: 0, y: 0, width: 466, height: 50 }],
      barItemsKnown: false,
    });
    expect(regions[0]).toMatchObject({ kind: 'inset', edge: 'right' });
  });

  it('frees the column in a sheet that starts below the status cluster', () => {
    // Recorded: a form sheet on the outer display. UIKit's bar region starts at the top of the sheet.
    const sheet: GranularSafeAreaMetrics = {
      platform: 'ios',
      width: 450,
      height: 341.6666564941406,
      insets: { top: 0, right: 76, bottom: 33.999989827473996, left: 0 },
      verticalBarEdge: 'trailing',
      layoutDirection: 'ltr',
      statusBar: { x: -8, y: -328.33333333333326, width: 466, height: 2 },
      barRegionInsets: {
        top: 0,
        right: 10,
        bottom: 33.999989827473996,
        left: 364,
      },
      occlusions: [],
      divisions: [],
      systemBars: [{ x: 0, y: -58, width: 450, height: 58 }],
      barContainersVisible: true,
      barItemsKnown: true,
      reservedRegionsSupported: true,
    };
    expect(buildRegions(sheet).map((r) => r.kind)).toEqual(['inset']);
    expect(getVerticalBar(sheet)?.top).toBe(0);
  });

  it('ignores the placeholder frame UIKit reports for a vertical status bar', () => {
    const regions = buildRegions({
      ...duo,
      barRegionInsets: null,
    });
    expect(regions[0]).toMatchObject({ kind: 'inset', edge: 'right' });
  });

  it('extends the cluster down to a camera that reaches below the status bar', () => {
    const regions = buildRegions({
      ...duo,
      occlusions: [{ x: 396, y: 20, width: 46, height: 260, active: true }],
    });
    expect(regions[0]?.frame.height).toBe(280);
  });

  it('takes the lowest of the cluster sources', () => {
    const regions = buildRegions({
      ...duo,
      barRegionInsets: { top: 250, right: 0, bottom: 34, left: 382 },
    });
    expect(regions[0]?.frame.height).toBe(250);
  });

  it('leaves a regular iPhone as plain bands, with the Dynamic Island inside the top band', () => {
    expect(buildRegions(fixtures.iPhone18ProPortrait)).toEqual([
      {
        kind: 'inset',
        edge: 'top',
        frame: { x: 0, y: 0, width: 402, height: 62 },
        kinds: ['inset', 'status', 'cutout'],
      },
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 840, width: 402, height: 34 },
      },
    ]);
  });

  it('treats a camera that reaches a fraction of a point past a band as inside it', () => {
    // A frame a rounding error past the band's edge, as after metricsForSubrect with a sub-point offset.
    const regions = buildRegions({
      ...fixtures.iPhone18ProPortrait,
      occlusions: [{ x: 138, y: 11, width: 126, height: 51.2, active: true }],
    });
    expect(regions.map((r) => r.kind)).toEqual(['inset', 'inset']);
  });

  it('adds an active fold, and ignores an inactive one', () => {
    expect(
      buildRegions(fixtures.iPhoneDuoInnerLandscape).some(
        (r) => r.kind === 'fold'
      )
    ).toBe(false);
    expect(buildRegions(fixtures.iPhoneDuoInnerBookFold)).toContainEqual({
      kind: 'fold',
      edge: null,
      frame: { x: 455.5, y: 0, width: 40, height: 669 },
      orientation: 'vertical',
    });
  });

  it('attaches a free camera to the nearest edge it hugs', () => {
    const regions = buildRegions({
      ...metricsFromInsets(400, 800, { top: 0, right: 0, bottom: 0, left: 0 }),
      occlusions: [{ x: 300, y: 0, width: 100, height: 30, active: true }],
    });
    expect(regions).toEqual([
      {
        kind: 'cutout',
        edge: 'top',
        frame: { x: 300, y: 0, width: 100, height: 30 },
      },
    ]);
  });
});

describe('the rounded corners at the ends of a broken-down column', () => {
  const zero = { top: 0, right: 0, bottom: 0, left: 0 };

  it('keeps clear of the top corner when the cluster is at the bottom, by as much as UIKit says', () => {
    // Without the native header, whose back button sits at the top of the column.
    const metrics: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoOuterLandscapeCameraAtBottom,
      systemBars: [],
      barContainersVisible: false,
    };
    const corner = metrics.barRegionInsets!.top;
    expect(corner).toBeCloseTo(2.33, 2);
    const regions = buildRegions(metrics);
    expect(regions).toContainEqual({
      kind: 'cutout',
      edge: 'top',
      frame: { x: 594, y: 0, width: 84, height: corner },
    });
    const options = {
      regions,
      bands: buildRegions(metrics, { granular: false }),
      bounds: { width: 678, height: 466 },
      tracking: 'regions' as const,
    };
    // An element in the top-right corner moves down past it, as UIKit's bar items do, not out of the column.
    expect(
      safeAreaViewInsets({ x: 600, y: 0, width: 78, height: 20 }, options)
    ).toEqual({ ...zero, top: corner });
    // One that may only move sideways isn't pushed out of the whole column for it.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 678, height: 60 },
        { ...options, edges: ['right'] }
      )
    ).toEqual(zero);
  });

  it('keeps clear of the bottom corner when UIKit keeps its bars further up than the bottom inset', () => {
    const regions = buildRegions({
      ...duo,
      barRegionInsets: { top: 174, right: 6, bottom: 50, left: 376 },
    });
    expect(regions).toContainEqual({
      kind: 'cutout',
      edge: 'bottom',
      frame: { x: 382, y: 628, width: 84, height: 16 },
    });
  });

  it('adds nothing where the cluster or an inset band already covers the corner', () => {
    // Portrait on the closed Duo: the cluster is at the top, and the bar layout region stops at the bottom inset.
    for (const metrics of [
      duo,
      duoTabs,
      fixtures.iPhoneDuoOuterLandscape,
      fixtures.iPhoneDuoInnerLandscape,
      fixtures.iPhoneDuoInnerSplitRight,
    ]) {
      expect(buildRegions(metrics).some((r) => r.kind === 'cutout')).toBe(
        false
      );
    }
  });
});

describe('resolveVerticalBarEdge', () => {
  it('maps trailing to the right in left-to-right layouts', () => {
    expect(resolveVerticalBarEdge(duo)).toBe('right');
  });

  it('follows the inset when the trait disagrees with the physical side (right-to-left)', () => {
    expect(resolveVerticalBarEdge({ ...duo, layoutDirection: 'rtl' })).toBe(
      'right'
    );
  });

  it('maps to the left on Split View left half even when the window side inset is 0', () => {
    expect(resolveVerticalBarEdge(fixtures.iPhoneDuoInnerSplitLeft)).toBe(
      'left'
    );
    expect(
      resolveVerticalBarEdge({
        ...fixtures.iPhoneDuoInnerSplitLeft,
        barRegionInsets: null,
      })
    ).toBe('left');
    expect(
      resolveVerticalBarEdge({
        ...duo,
        verticalBarEdge: 'leading',
        insets: { top: 0, right: 0, bottom: 34, left: 84 },
      })
    ).toBe('left');
  });

  it('keeps an inset-less column on its physical side in right-to-left layouts', () => {
    const rtl = (
      metrics: GranularSafeAreaMetrics
    ): GranularSafeAreaMetrics => ({
      ...metrics,
      layoutDirection: 'rtl',
    });
    const left = fixtures.iPhoneDuoInnerSplitLeft;
    const leftWithTabs = fixtures.iPhoneDuoInnerSplitLeftWithTabBar;
    // The trait says leading, which is the right in a right-to-left layout, but every piece of evidence is on the left:
    // the tab bar, the bar layout region, and the hinge on the right.
    for (const metrics of [
      leftWithTabs,
      left,
      { ...left, barRegionInsets: null },
      { ...leftWithTabs, tabBarEdge: undefined, barRegionInsets: null },
    ]) {
      expect(resolveVerticalBarEdge(rtl(metrics))).toBe('left');
    }
    // So the tab platter is a control in the left column, not one on the bottom edge.
    expect(buildRegions(rtl(leftWithTabs))).toContainEqual({
      kind: 'controls',
      edge: 'left',
      frame: { x: 0, y: 483, width: 84, height: 162 },
    });
  });

  it("doesn't take a bar layout region that spans the window for a column on either side", () => {
    const spanning: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoInnerSplitLeft,
      divisions: [],
      barRegionInsets: { top: 16, right: 0, bottom: 34, left: 0 },
    };
    expect(resolveVerticalBarEdge(spanning)).toBeNull();
    expect(
      resolveVerticalBarEdge({ ...spanning, layoutDirection: 'rtl' })
    ).toBeNull();
  });

  it('returns null without a vertical bar or any side column', () => {
    expect(resolveVerticalBarEdge(fixtures.iPhone18ProPortrait)).toBeNull();
    expect(
      resolveVerticalBarEdge({
        ...duo,
        insets: { top: 0, right: 0, bottom: 34, left: 0 },
        barRegionInsets: null,
      })
    ).toBeNull();
  });
});

describe('computeElementInsets on the Duo outer display (screenshot cases)', () => {
  const regions = buildRegions(duoTabs);

  it('pushes the header content in next to the status cluster', () => {
    const header = { x: 0, y: 0, width: 466, height: 60 };
    expect(insetsFor(header, regions)).toEqual({
      top: 0,
      right: 84,
      bottom: 0,
      left: 0,
    });
  });

  it('pushes the "Check-in" badge in by exactly its overlap', () => {
    const badge = { x: 316, y: 150, width: 122, height: 24 };
    expect(insetsFor(badge, regions).right).toBe(438 - 382);
  });

  it('leaves content in the free stretch of the column alone', () => {
    const card = { x: 16, y: 230, width: 434, height: 180 };
    expect(insetsFor(card, regions).right).toBe(0);
  });

  it('pushes the QR button clear of the system tab bar', () => {
    const qr = { x: 404, y: 540, width: 44, height: 44 };
    expect(insetsFor(qr, regions).right).toBe(448 - 382);
  });

  it('combines the tab bar and the home indicator for a bottom bar', () => {
    const bottomBar = { x: 0, y: 600, width: 466, height: 78 };
    expect(insetsFor(bottomBar, regions)).toEqual({
      top: 0,
      right: 84,
      bottom: 34,
      left: 0,
    });
  });

  it('only uses the edges it is allowed to', () => {
    const header = { x: 0, y: 0, width: 466, height: 60 };
    expect(insetsFor(header, regions, { edges: ['top'] }).right).toBe(0);
  });

  it('adds spacing around regions', () => {
    const card = { x: 16, y: 178, width: 400, height: 50 };
    expect(insetsFor(card, regions).right).toBe(0);
    expect(insetsFor(card, regions, { spacing: 8 }).right).toBe(416 - 374);
  });

  it('skips region kinds it is not asked to avoid', () => {
    const qr = { x: 404, y: 540, width: 44, height: 44 };
    expect(insetsFor(qr, regions, { avoid: ['status'] }).right).toBe(0);
  });

  it('ignores the part of an element that is off-screen', () => {
    const wide = { x: 0, y: 0, width: 600, height: 60 };
    expect(insetsFor(wide, regions).right).toBe(84);
  });
});

describe('computeElementInsets with floating regions', () => {
  const regions = buildRegions(fixtures.iPhoneDuoInnerBookFold);
  const foldBounds = { width: 951, height: 669 };

  it('ignores the fold unless asked', () => {
    const button = { x: 440, y: 300, width: 44, height: 44 };
    expect(
      computeElementInsets(button, regions, { bounds: foldBounds })
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it('moves a button off the fold the cheapest way', () => {
    const button = { x: 440, y: 300, width: 44, height: 44 };
    const insets = computeElementInsets(button, regions, {
      bounds: foldBounds,
      avoid: ['fold'],
    });
    // Leaving to the left needs 484 - 455.5 = 28.5; to the right 495.5 - 440 = 55.5.
    expect(insets).toEqual({ top: 0, right: 28.5, bottom: 0, left: 0 });
  });
});

describe('safeAreaViewInsets', () => {
  const regions = buildRegions(duoTabs);
  const bands = buildRegions(duoTabs, { granular: false });
  const view = (
    element: Rect,
    options: Partial<Parameters<typeof safeAreaViewInsets>[1]> = {}
  ) => safeAreaViewInsets(element, { regions, bands, bounds, ...options });
  const vertical = { vertical: true, horizontal: false };
  const badgeAt = (y: number) => ({ x: 316, y, width: 122, height: 24 });

  describe('by default', () => {
    it('avoids the whole band, even in the free stretch of the column', () => {
      const card = { x: 16, y: 230, width: 434, height: 180 };
      expect(view(card).right).toBe(450 - 382);
    });

    it('gives the same result as region tracking next to the status cluster', () => {
      expect(view(badgeAt(150))).toEqual(
        view(badgeAt(150), { tracking: 'regions' })
      );
    });

    it('still avoids UIKit bars outside the column, which no band covers', () => {
      const navigationBar = { x: 0, y: 62, width: 402, height: 54 };
      const metrics = {
        ...fixtures.iPhone18ProPortrait,
        systemBars: [navigationBar],
        barContainersVisible: true,
      };
      const button = { x: 300, y: 70, width: 90, height: 36 };
      const insets = safeAreaViewInsets(button, {
        regions: buildRegions(metrics),
        bands: buildRegions(metrics, { granular: false }),
        bounds: { width: 402, height: 874 },
      });
      expect(insets.top).toBe(116 - 70);
    });
  });

  describe('regions', () => {
    it('leaves the free stretch of the column alone', () => {
      const card = { x: 16, y: 230, width: 434, height: 180 };
      expect(view(card, { tracking: 'regions' }).right).toBe(0);
    });

    it('pushes in only what is beside a region', () => {
      expect(view(badgeAt(150), { tracking: 'regions' }).right).toBe(438 - 382);
      expect(view(badgeAt(500), { tracking: 'regions' }).right).toBe(438 - 382);
    });
  });

  describe('in a scroll view', () => {
    it('keeps content clear of the whole column, wherever it is', () => {
      for (const y of [150, 300, 500]) {
        expect(view(badgeAt(y), { scroll: vertical }).right).toBe(438 - 382);
      }
    });

    it('pushes in content measured while it was scrolled out of view', () => {
      expect(view(badgeAt(900)).right).toBe(0);
      expect(view(badgeAt(900), { scroll: vertical })).toEqual({
        top: 0,
        right: 438 - 382,
        bottom: 0,
        left: 0,
      });
    });

    it('leaves the edges it scrolls towards to the content inset', () => {
      const row = { x: 0, y: 640, width: 466, height: 30 };
      expect(view(row).bottom).toBe(670 - 644);
      expect(view(row, { scroll: vertical }).bottom).toBe(0);
    });

    it('avoids whole bands with region tracking, since its position along the axis is not fixed', () => {
      const card = { x: 16, y: 230, width: 434, height: 180 };
      expect(view(card, { tracking: 'regions', scroll: vertical }).right).toBe(
        450 - 382
      );
    });
  });

  describe('dynamic', () => {
    it('pushes a scrolling badge in only while it passes a region', () => {
      const dynamic = { tracking: 'dynamic', scroll: vertical } as const;
      expect(view(badgeAt(150), dynamic).right).toBe(438 - 382);
      expect(view(badgeAt(300), dynamic).right).toBe(0);
      expect(view(badgeAt(500), dynamic).right).toBe(438 - 382);
      // Below the screen: nothing until it scrolls in.
      expect(view(badgeAt(900), dynamic).right).toBe(0);
    });

    it('does not stick to the bottom inset as it scrolls past it', () => {
      expect(
        view(badgeAt(650), { tracking: 'dynamic', scroll: vertical }).bottom
      ).toBe(0);
    });

    it('avoids what it overlaps right now outside scroll views too', () => {
      expect(view(badgeAt(300), { tracking: 'dynamic' }).right).toBe(0);
    });

    it('lets dynamic cards in a horizontal carousel avoid the side column when requesting horizontal edges', () => {
      const horizontal = { vertical: false, horizontal: true };
      const cardAt = (x: number, y = 40) => ({ x, y, width: 280, height: 120 });
      // Overlapping the Duo right status cluster (x=382..466, y=0..174) -> pushes in by overlap.
      expect(
        view(cardAt(160), {
          tracking: 'dynamic',
          scroll: horizontal,
          edges: ['left', 'right'],
        }).right
      ).toBe(440 - 382);
      // Scrolled clear of the right column -> zero.
      expect(
        view(cardAt(80), {
          tracking: 'dynamic',
          scroll: horizontal,
          edges: ['right'],
        }).right
      ).toBe(0);
      // Horizontal carousel nested inside a vertical scroll view still avoids the side column while leaving top/bottom
      // to the vertical scroll view.
      expect(
        view(cardAt(160), {
          tracking: 'dynamic',
          scroll: { vertical: true, horizontal: true },
          edges: ['left', 'right'],
        })
      ).toEqual({ top: 0, right: 440 - 382, bottom: 0, left: 0 });
    });

    it('keeps scrolling edges with explicit avoid for dynamic and static tracking', () => {
      const horizontal = { vertical: false, horizontal: true };
      const card = { x: 160, y: 40, width: 280, height: 120 };
      // Dynamic with default all-four edges.
      expect(
        view(card, {
          tracking: 'dynamic',
          scroll: horizontal,
          scrollEdges: 'avoid',
        }).right
      ).toBe(440 - 382);
      // Static view in a horizontal scroll view avoids the full side band when opted in.
      expect(
        view(card, {
          scroll: horizontal,
          scrollEdges: 'avoid',
        }).right
      ).toBe(84);
    });

    it('lets ignore override automatic single-axis avoidance only on a scrolling axis', () => {
      const badge = badgeAt(150);
      const options = {
        tracking: 'dynamic',
        edges: ['right'],
        scrollEdges: 'ignore',
      } as const;
      const nested = { vertical: true, horizontal: true };
      expect(view(badge, options).right).toBe(56);
      expect(view(badge, { ...options, scroll: vertical }).right).toBe(56);
      expect(view(badge, { ...options, scroll: nested }).right).toBe(0);
      expect(
        view(badge, { ...options, scroll: nested, scrollEdges: 'auto' }).right
      ).toBe(56);
      expect(
        view(badge, { ...options, scroll: nested, scrollEdges: 'avoid' }).right
      ).toBe(56);
    });

    it('clears both scrolling edges for a static view, which can scroll under either', () => {
      const iPhone = fixtures.iPhone18ProPortrait;
      const row = { x: 0, y: 300, width: 402, height: 60 };
      const options = {
        regions: buildRegions(iPhone),
        bands: buildRegions(iPhone, { granular: false }),
        bounds: iPhone,
        scroll: vertical,
        scrollEdges: 'avoid' as const,
      };
      expect(safeAreaViewInsets(row, options)).toEqual({
        top: 62,
        right: 0,
        bottom: 34,
        left: 0,
      });
      // Only the edges asked for.
      expect(
        safeAreaViewInsets(row, { ...options, edges: ['bottom'] })
      ).toEqual({ top: 0, right: 0, bottom: 34, left: 0 });
      // A dynamic row only clears what it passes.
      expect(
        safeAreaViewInsets(row, { ...options, tracking: 'dynamic' })
      ).toEqual({
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      });
    });
  });
});

describe('what covers a view', () => {
  // A regular iPhone with a native tab bar, and a boarding pass button floating above it.
  const iPhone = fixtures.iPhone18ProPortrait;
  const tabBar = { x: 0, y: 791, width: 402, height: 83, owner: 1 };
  const phone = {
    ...iPhone,
    systemBars: [tabBar],
    barContainersVisible: true,
  };
  const boardingPass: SafeAreaRegion = {
    kind: 'accessory',
    edge: 'bottom',
    frame: { x: 12, y: 720, width: 378, height: 56 },
    owner: -1,
  };
  const phoneRegions = [...buildRegions(phone), boardingPass];
  const phoneBands = [
    ...buildRegions(phone, { granular: false }),
    boardingPass,
  ];
  const phoneBounds = { width: 402, height: 874 };
  const onPhone = (
    element: Rect,
    options: Partial<Parameters<typeof safeAreaViewInsets>[1]> = {}
  ) =>
    safeAreaViewInsets(element, {
      regions: phoneRegions,
      bands: phoneBands,
      bounds: phoneBounds,
      edges: ['bottom'],
      ...options,
    });
  const nothingBelow = () => false;

  it('gives screen content the tab bar and the accessory above it', () => {
    const content = { x: 0, y: 0, width: 402, height: 874 };
    expect(onPhone(content).bottom).toBe(874 - 720);
  });

  it('gives a sheet only the home indicator: the tab bar and the accessory are beneath it', () => {
    const sheet = { x: 0, y: 400, width: 402, height: 474 };
    expect(
      onPhone(sheet, { covers: nothingBelow, visible: sheet }).bottom
    ).toBe(34);
  });

  it('gives a JS overlay at the root the same, and granular content too', () => {
    const button = { x: 16, y: 800, width: 370, height: 50 };
    expect(onPhone(button, { covers: nothingBelow }).bottom).toBe(850 - 840);
    expect(
      onPhone(button, { covers: nothingBelow, tracking: 'regions' }).bottom
    ).toBe(850 - 840);
  });

  it('still lets an accessory drawn on top of the overlay count', () => {
    const content = { x: 0, y: 0, width: 402, height: 874 };
    const onlyTheAccessory = (owner: number) => owner === -1;
    expect(onPhone(content, { covers: onlyTheAccessory }).bottom).toBe(
      874 - 720
    );
  });

  describe('on the iPhone Duo', () => {
    const duoWithTabs = {
      ...duoTabs,
      systemBars: duoTabs.systemBars.map((bar) => ({ ...bar, owner: 7 })),
    };
    const regions = buildRegions(duoWithTabs);
    const bands = buildRegions(duoWithTabs, { granular: false });
    const onDuo = (
      element: Rect,
      options: Partial<Parameters<typeof safeAreaViewInsets>[1]> = {}
    ) => safeAreaViewInsets(element, { regions, bands, bounds, ...options });

    it('gives a sheet below the status cluster nothing in the column, even avoiding whole bands', () => {
      const sheet = { x: 8, y: 255, width: 450, height: 423 };
      expect(onDuo(sheet, { covers: nothingBelow, visible: sheet })).toEqual({
        top: 0,
        right: 0,
        bottom: 678 - 644,
        left: 0,
      });
    });

    it('keeps the status cluster for a modal that reaches it', () => {
      const modal = { x: 0, y: 0, width: 466, height: 678 };
      expect(onDuo(modal, { covers: nothingBelow, visible: modal }).right).toBe(
        84
      );
      expect(
        onDuo(
          { x: 316, y: 500, width: 122, height: 24 },
          { covers: nothingBelow, visible: modal, tracking: 'regions' }
        ).right
      ).toBe(0);
    });

    it('keeps the column for the screen beneath, where the tab bar is on top', () => {
      const card = { x: 16, y: 230, width: 434, height: 180 };
      expect(onDuo(card).right).toBe(450 - 382);
      expect(
        onDuo(
          { x: 316, y: 500, width: 122, height: 24 },
          { tracking: 'regions' }
        ).right
      ).toBe(438 - 382);
    });
  });

  describe('where a view can be seen', () => {
    it('only counts the part inside its clipping ancestors', () => {
      // A row half scrolled out of a list that ends above the tab bar.
      const list = { x: 0, y: 100, width: 402, height: 600 };
      const row = { x: 0, y: 650, width: 402, height: 100 };
      expect(onPhone(row, { tracking: 'regions' }).bottom).toBe(750 - 720);
      expect(onPhone(row, { tracking: 'regions', visible: list }).bottom).toBe(
        0
      );
    });

    it('sweeps scrolling content over its scroll view, not the whole screen', () => {
      const regions = buildRegions(duo);
      const bands = buildRegions(duo, { granular: false });
      const item = { x: 16, y: 300, width: 434, height: 40 };
      const inside = (visible: Rect) =>
        safeAreaViewInsets(item, {
          regions,
          bands,
          bounds,
          scroll: { vertical: true, horizontal: false },
          visible,
        }).right;
      // A carousel in the free stretch of the column never scrolls its items under anything there.
      expect(inside({ x: 0, y: 260, width: 466, height: 120 })).toBe(0);
      // A list that reaches up to the status cluster does.
      expect(inside({ x: 0, y: 100, width: 466, height: 400 })).toBe(450 - 382);
    });
  });
});

describe('the native side', () => {
  const regions = buildRegions(duoTabs);

  it('gets the regions to avoid, already filtered and grown', () => {
    expect(
      trackedRegions(regions, { avoid: ['status', 'controls'], spacing: 4 })
    ).toEqual([
      {
        x: 378,
        y: -4,
        width: 92,
        height: 182,
        edge: 2,
        side: 0,
        owner: 0,
        band: false,
      },
      {
        x: 378,
        y: 488,
        width: 92,
        height: 170,
        edge: 2,
        side: 0,
        owner: 0,
        band: false,
      },
    ]);
  });

  it('gets every kind it avoids', () => {
    expect(trackedRegions(regions, {}).map((r) => r.edge)).toEqual([2, 2, 3]);
    expect(trackedRegions(regions, { avoid: [] })).toEqual([]);
  });

  it('marks floating regions with edge 0', () => {
    const fold = buildRegions(fixtures.iPhoneDuoInnerBookFold);
    expect(
      trackedRegions(fold, { avoid: ['fold'] }).map((r) => r.edge)
    ).toEqual([0]);
  });

  it('gets edges as bits', () => {
    expect(edgeMask(['top', 'right', 'bottom', 'left'])).toBe(15);
    expect(edgeMask(['left', 'right'])).toBe(10);
    expect(edgeMask(['right', 'right'])).toBe(2);
    expect(edgeMask([])).toBe(0);
    expect(edgeMask(['right'], 'auto')).toBe(2);
    expect(edgeMask(['right'], 'avoid')).toBe(18);
    expect(edgeMask(['right'], 'ignore')).toBe(34);
    expect(edgeMask(['left', 'top', 'left'], 'ignore')).toBe(41);
    expect(edgeMask([], 'ignore')).toBe(32);
  });
});

describe('edgeModes', () => {
  it('makes every edge additive by default, like react-native-safe-area-context', () => {
    expect(edgeModes(undefined)).toEqual({
      top: 'additive',
      right: 'additive',
      bottom: 'additive',
      left: 'additive',
    });
  });

  it('turns a list into additive edges, and the rest off', () => {
    expect(edgeModes(['left', 'right'])).toEqual({
      top: 'off',
      right: 'additive',
      bottom: 'off',
      left: 'additive',
    });
  });

  it('takes an object as is, with missing edges off', () => {
    const modes = edgeModes({ top: 'maximum', bottom: 'additive' });
    expect(modes).toEqual({
      top: 'maximum',
      right: 'off',
      bottom: 'additive',
      left: 'off',
    });
    expect(activeEdges(modes)).toEqual(['top', 'bottom']);
  });
});

describe('withoutMargins', () => {
  it('measures a view as it was before the margin it got moved it in', () => {
    expect(
      withoutMargins(
        { x: 0, y: 10, width: 382, height: 60 },
        { top: 0, right: 84, bottom: 0, left: 0 }
      )
    ).toEqual({ x: 0, y: 10, width: 466, height: 60 });
  });
});

describe('metricsForSubrect', () => {
  it('re-expresses window metrics for a provider below a 100 pt header', () => {
    const sub = metricsForSubrect(duoTabs, {
      x: 0,
      y: 100,
      width: 466,
      height: 578,
    });
    expect(sub.insets).toEqual({ top: 0, right: 84, bottom: 34, left: 0 });
    const regions = buildRegions(sub);
    expect(regions[0]).toEqual({
      kind: 'status',
      edge: 'right',
      frame: { x: 382, y: 0, width: 84, height: 74 },
    });
    expect(regions[1]?.frame).toEqual({
      x: 382,
      y: 392,
      width: 84,
      height: 162,
    });
  });

  it('drops insets for edges the subrect does not reach', () => {
    const sub = metricsForSubrect(duo, { x: 0, y: 0, width: 300, height: 300 });
    expect(sub.insets).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});

describe('removeOffset', () => {
  it('undoes an applied translation', () => {
    const measured = { x: 334, y: 185, width: 104, height: 24 };
    const applied = { top: 0, right: 56, bottom: 0, left: 0 };
    expect(removeOffset(measured, applied)).toEqual({
      x: 390,
      y: 185,
      width: 104,
      height: 24,
    });
  });
});

describe('parseMetrics', () => {
  it('round-trips a fixture', () => {
    expect(parseMetrics(JSON.stringify(duoTabs))).toEqual(duoTabs);
  });

  it('degrades missing facts to unknown', () => {
    const minimal = parseMetrics(
      JSON.stringify({
        width: 100,
        height: 200,
        insets: { top: 1, right: 2, bottom: 3, left: 4 },
        statusBar: { x: 'nope' },
        verticalBarEdge: 'sideways',
      })
    );
    expect(minimal).toEqual<GranularSafeAreaMetrics>({
      ...metricsFromInsets(
        100,
        200,
        { top: 1, right: 2, bottom: 3, left: 4 },
        'ios'
      ),
      // Unknown counts as visible, which keeps bands whole.
      barContainersVisible: true,
    });
  });

  it('rejects malformed input', () => {
    expect(parseMetrics('')).toBeNull();
    expect(parseMetrics('{')).toBeNull();
    expect(parseMetrics('{"width": 1}')).toBeNull();
  });
});

describe('followsOwnPadding', () => {
  const box = { x: 100, y: 0, width: 200, height: 40 };
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  const padded = { top: 0, right: 56, bottom: 0, left: 0 };

  it('spots a content-sized element growing into the region by the padding it was given', () => {
    const grown = { ...box, width: 256 };
    expect(
      followsOwnPadding({ rect: box, applied: none }, grown, padded, 'right')
    ).toBe(true);
  });

  it('ignores an element whose size comes from its parent', () => {
    expect(
      followsOwnPadding({ rect: box, applied: none }, box, padded, 'right')
    ).toBe(false);
  });

  it('ignores size changes when the padding did not change', () => {
    const grown = { ...box, width: 256 };
    expect(
      followsOwnPadding({ rect: box, applied: padded }, grown, padded, 'right')
    ).toBe(false);
  });

  it('ignores an element moving as fast as its padding changes, which keeps its size', () => {
    // A dynamic view sliding 4 pt into the region got 4 pt more padding: its right edge moved by the change too.
    const moved = { ...box, x: box.x + 4 };
    expect(
      followsOwnPadding(
        { rect: box, applied: { ...none, right: 2 } },
        moved,
        { ...none, right: 6 },
        'right'
      )
    ).toBe(false);
    // Sliding away, as a bar riding up out of the home indicator's band does.
    const dock = { x: 0, y: 600, width: 466, height: 68 };
    expect(
      followsOwnPadding(
        { rect: dock, applied: { ...none, bottom: 20 } },
        { ...dock, y: 596 },
        { ...none, bottom: 16 },
        'bottom'
      )
    ).toBe(false);
  });

  it('ignores a content-sized bar pinned to the bottom, which grows away from the region', () => {
    // A dock at the bottom of a 678 pt screen gets 34 pt of bottom padding: its top moves up, its bottom stays.
    const dock = { x: 0, y: 610, width: 466, height: 68 };
    const grown = { x: 0, y: 576, width: 466, height: 102 };
    expect(
      followsOwnPadding(
        { rect: dock, applied: none },
        grown,
        { ...none, bottom: 34 },
        'bottom'
      )
    ).toBe(false);
  });
});

describe('UIKit bars outside the column', () => {
  const iPhone = fixtures.iPhone18ProPortrait;
  const navigationBar = { x: 0, y: 62, width: 402, height: 54 };
  const tabBar = { x: 0, y: 791, width: 402, height: 49 };
  const metrics = {
    ...iPhone,
    systemBars: [navigationBar, tabBar],
    barContainersVisible: true,
  };
  const regions = buildRegions(metrics);
  const iPhoneBounds = { width: 402, height: 874 };

  it('turns a navigation bar under the status bar into a top region, and a tab bar into a bottom one', () => {
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'top',
      frame: navigationBar,
    });
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'bottom',
      frame: tabBar,
    });
  });

  it('pushes an element under a transparent header down below the bar', () => {
    const button = { x: 300, y: 70, width: 90, height: 36 };
    expect(
      computeElementInsets(button, regions, { bounds: iPhoneBounds }).top
    ).toBe(116 - 70);
  });

  it('follows a bar as it grows (large title expanding)', () => {
    const grown = buildRegions({
      ...metrics,
      systemBars: [{ ...navigationBar, height: 106 }, tabBar],
    });
    const button = { x: 300, y: 130, width: 90, height: 36 };
    expect(
      computeElementInsets(button, regions, { bounds: iPhoneBounds }).top
    ).toBe(0);
    expect(
      computeElementInsets(button, grown, { bounds: iPhoneBounds }).top
    ).toBe(168 - 130);
  });
});

describe('placementToRect', () => {
  const duoBounds = { width: 466, height: 678 };

  it('stretches missing sides to the provider, like absolute positioning', () => {
    expect(placementToRect({}, duoBounds)).toEqual({
      x: 0,
      y: 0,
      width: 466,
      height: 678,
    });
    expect(placementToRect({ top: 0, height: 56 }, duoBounds)).toEqual({
      x: 0,
      y: 0,
      width: 466,
      height: 56,
    });
  });

  it('anchors to the right and bottom', () => {
    expect(
      placementToRect(
        { right: 16, bottom: 120, width: 100, height: 40 },
        bounds
      )
    ).toEqual({ x: 350, y: 518, width: 100, height: 40 });
    expect(
      placementToRect({ left: 10, right: 20, bottom: 0, height: 80 }, duoBounds)
    ).toEqual({ x: 10, y: 598, width: 436, height: 80 });
  });
});

describe('regionsEqual', () => {
  it('compares by value, ignoring sub-pixel noise', () => {
    const a = buildRegions(duoTabs);
    const b = buildRegions(JSON.parse(JSON.stringify(duoTabs)));
    expect(regionsEqual(a, b)).toBe(true);
    expect(
      regionsEqual(
        a,
        buildRegions({
          ...duoTabs,
          barRegionInsets: { top: 260, right: 0, bottom: 34, left: 382 },
        })
      )
    ).toBe(false);
  });
});

describe('getVerticalBar', () => {
  it('describes the Duo column, with items centered on the camera', () => {
    expect(getVerticalBar(duoTabs)).toEqual({
      edge: 'right',
      column: { x: 382, y: 0, width: 84, height: 678 },
      top: 174,
      bottom: 644,
      status: { x: 382, y: 0, width: 84, height: 174 },
      statusEdge: 'start',
      centerX: 418,
      items: [{ x: 394, y: 492, width: 48, height: 162 }],
      cameras: [
        { x: 399.6666666666667, y: 29.333333333333332, width: 37, height: 37 },
      ],
      acceptsControls: true,
    });
  });

  it('starts below a Dynamic Island grown by a Live Activity', () => {
    const bar = getVerticalBar({
      ...duo,
      occlusions: [{ x: 382, y: 0, width: 84, height: 290, active: true }],
    });
    expect(bar?.top).toBe(290);
  });

  it('is null on a regular iPhone and without status information', () => {
    expect(getVerticalBar(fixtures.iPhone18ProPortrait)).toBeNull();
    expect(getVerticalBar({ ...duo, barRegionInsets: null })).toBeNull();
    expect(
      getVerticalBar({ ...duo, reservedRegionsSupported: false })
    ).toBeNull();
  });
});

describe('verticalBarBackButtonFrame', () => {
  it('puts the button where UIKit puts the back button: right below the status cluster', () => {
    const bar = getVerticalBar(duo);
    expect(bar && verticalBarBackButtonFrame(bar)).toEqual({
      x: 394,
      y: 174,
      width: 48,
      height: 48,
    });
  });

  it('reserves the slot below the status cluster on the full-screen inner display even without visible bars', () => {
    const bar = getVerticalBar(fixtures.iPhoneDuoInnerLandscape);
    const slot = { x: 879, y: 124, width: 48, height: 48 };
    expect(bar?.acceptsControls).toBe(true);
    expect(bar && verticalBarBackButtonSlot(bar)).toEqual(slot);
    expect(bar && verticalBarBackButtonFrame(bar)).toEqual(slot);
  });

  it('respects a horizontal bar on the full-screen inner display with or without a reported tab edge', () => {
    const inner = fixtures.iPhoneDuoInnerLandscape;
    for (const metrics of [
      { ...inner, tabBarEdge: 'bottom' },
      { ...inner, systemBars: [{ x: 250, y: 585, width: 451, height: 60 }] },
    ] satisfies GranularSafeAreaMetrics[]) {
      const bar = getVerticalBar(metrics);
      expect(bar?.acceptsControls).toBe(false);
      expect(bar && verticalBarBackButtonSlot(bar)).toBeNull();
      expect(getTabBarEdge(metrics)).toBe('bottom');
    }
  });

  it('does not claim a back button slot when UIKit placed the tab bar along the bottom', () => {
    const bar = getVerticalBar({
      ...duo,
      tabBarEdge: 'bottom',
      systemBars: [{ x: 80, y: 580, width: 300, height: 60 }],
    });
    expect(bar?.acceptsControls).toBe(false);
    expect(bar && verticalBarBackButtonFrame(bar)).toBeNull();
  });

  it('puts the bar on the left in landscape on the outer display, below the camera', () => {
    const metrics = fixtures.iPhoneDuoOuterLandscape;
    // Without the native header's own back button, which UIKit drew at { x: 24, y: 82, 48 x 48 }.
    const bar = getVerticalBar({ ...metrics, systemBars: [] });
    expect(bar?.edge).toBe('left');
    expect(bar && verticalBarBackButtonFrame(bar)).toEqual({
      x: 24,
      y: 82,
      width: 48,
      height: 48,
    });
    expect(buildRegions(metrics)).toContainEqual({
      kind: 'status',
      edge: 'left',
      frame: { x: 0, y: 0, width: 84, height: 82 },
    });
  });

  it('has no vertical bar on the inner display in portrait', () => {
    expect(getVerticalBar(fixtures.iPhoneDuoInnerPortrait)).toBeNull();
  });

  it('gives way to a back button UIKit already shows there, while verticalBarBackButtonSlot still reports the slot geometry', () => {
    const bar = getVerticalBar(fixtures.iPhoneDuoOuterPortraitWithNativeHeader);
    expect(bar && verticalBarBackButtonFrame(bar)).toBeNull();
    expect(bar && verticalBarBackButtonSlot(bar)).toEqual({
      x: 394,
      y: 174,
      width: 48,
      height: 48,
    });
  });

  it('shares the bar with a tab bar further down', () => {
    const bar = getVerticalBar(duoTabs);
    expect(bar && verticalBarBackButtonFrame(bar)).not.toBeNull();
  });
});

describe('iPad window controls', () => {
  const window = fixtures.iPadProWindow;
  const regions = buildRegions(window);
  const windowBounds = { width: window.width, height: window.height };
  const inWindow = (
    element: Rect,
    options: Partial<Parameters<typeof computeElementInsets>[2]> = {}
  ) =>
    computeElementInsets(element, regions, {
      bounds: windowBounds,
      ...options,
    });
  const zero = { top: 0, right: 0, bottom: 0, left: 0 };

  it('become a controls region in the top-left corner', () => {
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'top',
      side: 'left',
      frame: { x: 0, y: 0, width: 66, height: 53 },
    });
  });

  it("aren't over the app when the window fills the screen", () => {
    expect(buildRegions(fixtures.iPadProFullScreen).map((r) => r.kind)).toEqual(
      ['inset', 'inset']
    );
  });

  it('are on the right when the window reports them there', () => {
    const rtl = buildRegions({
      ...window,
      windowControls: { x: 309, y: 0, width: 66, height: 53 },
    });
    expect(rtl).toContainEqual(
      expect.objectContaining({ edge: 'top', side: 'right' })
    );
  });

  it('move a header level with them over, as a toolbar does', () => {
    expect(inWindow({ x: 0, y: 0, width: 375, height: 64 })).toEqual({
      ...zero,
      top: 10,
      left: 66,
    });
  });

  it('move a button level with them over, out of their way', () => {
    expect(inWindow({ x: 16, y: 16, width: 44, height: 44 })).toEqual({
      ...zero,
      left: 50,
    });
  });

  it('move a whole screen or a sidebar below them', () => {
    expect(inWindow({ x: 0, y: 0, width: 375, height: 617 })).toEqual({
      ...zero,
      top: 53,
      bottom: 10,
    });
    expect(inWindow({ x: 0, y: 0, width: 250, height: 617 })).toEqual({
      ...zero,
      top: 53,
      bottom: 10,
    });
  });

  it('move an element below them when it may not move sideways', () => {
    expect(
      inWindow(
        { x: 0, y: 0, width: 375, height: 64 },
        { edges: ['top', 'right', 'bottom'] }
      )
    ).toEqual({ ...zero, top: 53 });
  });

  it('move an element sideways when it may not move down', () => {
    expect(
      inWindow(
        { x: 0, y: 0, width: 375, height: 617 },
        { edges: ['left', 'right', 'bottom'] }
      )
    ).toEqual({ ...zero, left: 66, bottom: 10 });
  });

  it('are left to the content inset in a vertical scroll view', () => {
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 375, height: 64 },
        {
          regions,
          bands: buildRegions(window, { granular: false }),
          tracking: 'dynamic',
          scroll: { vertical: true, horizontal: false },
          bounds: windowBounds,
        }
      )
    ).toEqual(zero);
  });

  it('only move content down in a horizontal scroll view', () => {
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 200, height: 64 },
        {
          regions,
          bands: buildRegions(window, { granular: false }),
          tracking: 'dynamic',
          scroll: { vertical: false, horizontal: true },
          bounds: windowBounds,
        }
      )
    ).toEqual({ ...zero, top: 53 });
  });

  it('reach the native side with their side', () => {
    expect(trackedRegions(regions, {})).toContainEqual({
      x: 0,
      y: 0,
      width: 66,
      height: 53,
      edge: 1,
      side: 4,
      owner: 0,
      band: false,
    });
  });

  it('move with a provider that starts inside the window', () => {
    const sub = metricsForSubrect(window, {
      x: 20,
      y: 0,
      width: 355,
      height: 617,
    });
    expect(sub.windowControls).toEqual({ x: -20, y: 0, width: 66, height: 53 });
  });

  it('survive parsing', () => {
    expect(parseMetrics(JSON.stringify(window))?.windowControls).toEqual(
      window.windowControls
    );
    expect(
      parseMetrics(JSON.stringify(fixtures.iPadProFullScreen))?.windowControls
    ).toBeUndefined();
  });
});

describe('getSystemControls on the iPhone Duo', () => {
  it('has the status cluster, where controls start, and the camera', () => {
    const controls = getSystemControls(duo)!;
    expect(controls.hasBars).toBe(true);
    expect(controls.status).toEqual({ x: 382, y: 0, width: 84, height: 174 });
    expect(controls.statusEdge).toBe('start');
    expect(controls.start).toBe(174);
    // The camera, not the occlusion that covers the whole cluster.
    expect(controls.cameras).toEqual([
      {
        x: 399.6666666666667,
        y: 29.333333333333332,
        width: 37,
        height: 37,
      },
    ]);
    // The system centers its controls on the camera.
    const [camera] = controls.cameras;
    expect(camera!.x + camera!.width / 2).toBeCloseTo(controls.center, 0);
  });

  it('follows the bar to the left in landscape, below the camera', () => {
    const controls = getSystemControls(fixtures.iPhoneDuoOuterLandscape)!;
    expect(controls.edge).toBe('left');
    expect(controls.hasBars).toBe(true);
    expect(controls.status).toEqual({ x: 0, y: 0, width: 84, height: 82 });
    expect(controls.statusEdge).toBe('start');
    expect(controls.start).toBe(82);
    expect(controls.cameras).toHaveLength(1);
    expect(controls.cameras[0]!.x).toBeLessThan(84);
  });

  it('handles closed landscape with the camera at the bottom of the right column', () => {
    const bottomCam = fixtures.iPhoneDuoOuterLandscapeCameraAtBottom;
    const noBars = {
      ...bottomCam,
      systemBars: [],
      barContainersVisible: false,
    };
    const withTabs = {
      ...bottomCam,
      systemBars: [{ x: 606, y: 222, width: 48, height: 162 }],
      tabBarFrame: { x: 606, y: 222, width: 48, height: 162 },
    };

    // Vertical bar geometry: status cluster at the bottom (384..466), controls from y=24 down to y=384.
    const bar = getVerticalBar(bottomCam)!;
    expect(bar).toEqual({
      edge: 'right',
      column: { x: 594, y: 0, width: 84, height: 466 },
      top: 24,
      bottom: 384,
      status: { x: 594, y: 384, width: 84, height: 82 },
      statusEdge: 'end',
      centerX: 630,
      items: [{ x: 606, y: 24, width: 48, height: 48 }],
      cameras: [
        {
          x: 611.6666666666666,
          y: 399.6666666666667,
          width: 37,
          height: 37,
        },
      ],
      acceptsControls: true,
    });

    // Back button slot: gives way to UIKit's native back button at y=24; claims { x: 606, y: 24, 48x48 } without one.
    expect(verticalBarBackButtonFrame(bar)).toBeNull();
    expect(verticalBarBackButtonFrame(getVerticalBar(noBars)!)).toEqual({
      x: 606,
      y: 24,
      width: 48,
      height: 48,
    });
    expect(verticalBarBackButtonFrame(getVerticalBar(withTabs)!)).toEqual({
      x: 606,
      y: 24,
      width: 48,
      height: 48,
    });

    // System controls: status at the end, start at y=24, free space between controls and the bottom camera cluster.
    const controls = getSystemControls(bottomCam)!;
    expect(controls.edge).toBe('right');
    expect(controls.hasBars).toBe(true);
    expect(controls.status).toEqual({ x: 594, y: 384, width: 84, height: 82 });
    expect(controls.statusEdge).toBe('end');
    expect(controls.start).toBe(24);
    expect(controls.center).toBe(630);
    expect(controls.free).toEqual([{ x: 594, y: 72, width: 84, height: 312 }]);
    expect(controls.cameras).toEqual([
      { x: 611.6666666666666, y: 399.6666666666667, width: 37, height: 37 },
    ]);

    expect(getSystemControls(noBars)!.free).toEqual([
      { x: 594, y: 24, width: 84, height: 360 },
    ]);
    expect(getSystemControls(withTabs)!.free).toEqual([
      { x: 594, y: 24, width: 84, height: 198 },
    ]);

    // Also works when barRegionInsets doesn't include the bottom cluster (e.g. a mirrored fixture estimate).
    const mirroredEstimate = {
      ...noBars,
      barRegionInsets: { top: 0, right: 6, bottom: 34, left: 588 },
    };
    expect(getSystemControls(mirroredEstimate)).toMatchObject({
      edge: 'right',
      status: { x: 594, y: 384, width: 84, height: 82 },
      statusEdge: 'end',
      start: 24,
      free: [{ x: 594, y: 24, width: 84, height: 360 }],
      hasBars: true,
    });

    // Tab bar lives in the right column here, unless UIKit explicitly reports a horizontal bottom tab bar.
    expect(getTabBarEdge(bottomCam)).toBe('right');
    expect(getTabBarEdge(withTabs)).toBe('right');
    expect(getTabBarEdge({ ...bottomCam, tabBarEdge: 'bottom' })).toBe(
      'bottom'
    );
    expect(getTabBarFrame(bottomCam)).toBeNull();
    expect(getTabBarFrame(withTabs)).toEqual({
      x: 606,
      y: 222,
      width: 48,
      height: 162,
    });

    // Regions & granular avoidance: only the bottom camera cluster and any column bars are avoided.
    const regions = buildRegions(bottomCam);
    expect(regions).toContainEqual({
      kind: 'status',
      edge: 'right',
      frame: { x: 594, y: 384, width: 84, height: 82 },
    });
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'right',
      frame: { x: 594, y: 24, width: 84, height: 48 },
    });

    const opts = {
      regions: buildRegions(noBars),
      bands: buildRegions(noBars, { granular: false }),
      bounds: { width: noBars.width, height: noBars.height },
      tracking: 'regions' as const,
      edges: ['right'] as const,
    };
    // Top-right and middle stretches are clear without bars.
    expect(
      safeAreaViewInsets({ x: 0, y: 0, width: 678, height: 60 }, opts).right
    ).toBe(0);
    expect(
      safeAreaViewInsets({ x: 0, y: 150, width: 678, height: 100 }, opts).right
    ).toBe(0);
    // Bottom-right beside the camera cluster avoids the 84 pt column.
    expect(
      safeAreaViewInsets({ x: 0, y: 390, width: 678, height: 40 }, opts).right
    ).toBe(84);
  });

  it('has no camera where it is off, open in landscape, and refines the status strip alongside a bottom tab bar', () => {
    const controls = getSystemControls(fixtures.iPhoneDuoInnerLandscape)!;
    expect(controls.hasBars).toBe(true);
    expect(controls.statusEdge).toBe('start');
    expect(controls.cameras).toEqual([]);
    expect(controls.status).toEqual({ x: 867, y: 0, width: 84, height: 124 });
    expect(controls.start).toBe(124);

    // Floating bottom tab bar pill above the home indicator gets edge: 'bottom', and the right column still refines
    // into just the status cluster even when UIKit bar containers are visible without floating column items.
    const withBottomTabBar = {
      ...fixtures.iPhoneDuoInnerLandscape,
      tabBarEdge: 'bottom' as const,
      barContainersVisible: true,
      barItemsKnown: false,
      systemBars: [{ x: 275, y: 565, width: 400, height: 62, owner: 9 }],
    };
    const regions = buildRegions(withBottomTabBar);
    expect(regions).toContainEqual({
      kind: 'status',
      edge: 'right',
      frame: { x: 867, y: 0, width: 84, height: 124 },
    });
    expect(regions).toContainEqual({
      kind: 'controls',
      edge: 'bottom',
      frame: { x: 275, y: 565, width: 400, height: 62 },
      owner: 9,
    });
  });
});

describe('getTabBarFrame', () => {
  it('returns the explicit tabBarFrame reported by UIKit, clipped to provider bounds', () => {
    const withFrame = {
      ...fixtures.iPhoneDuoOuterLandscape,
      tabBarEdge: 'bottom' as const,
      tabBarFrame: { x: 190, y: 396, width: 380, height: 50 },
    };
    expect(getTabBarFrame(withFrame)).toEqual({
      x: 190,
      y: 396,
      width: 380,
      height: 50,
    });
    expect(parseMetrics(JSON.stringify(withFrame))?.tabBarFrame).toEqual({
      x: 190,
      y: 396,
      width: 380,
      height: 50,
    });
    // Shifts with metricsForSubrect and returns null when outside the subrect.
    const sub = metricsForSubrect(withFrame, {
      x: 84,
      y: 0,
      width: 594,
      height: 466,
    });
    expect(getTabBarFrame(sub)).toEqual({
      x: 106,
      y: 396,
      width: 380,
      height: 50,
    });
    const topHalf = metricsForSubrect(withFrame, {
      x: 0,
      y: 0,
      width: 678,
      height: 300,
    });
    expect(getTabBarFrame(topHalf)).toBeNull();
  });

  it('gives the recorded tab bars of the fixtures', () => {
    expect(getTabBarFrame(fixtures.iPhoneDuoOuterPortraitWithTabBar)).toEqual({
      x: 394,
      y: 492,
      width: 48,
      height: 162,
    });
    expect(getTabBarFrame(fixtures.iPhoneDuoInnerSplitLeftWithTabBar)).toEqual({
      x: 24,
      y: 483,
      width: 48,
      height: 162,
    });
    expect(getTabBarFrame(null)).toBeNull();
    expect(getTabBarFrame(fixtures.pixel10Portrait)).toBeNull();
    expect(getTabBarFrame(fixtures.iPhoneDuoOuterPortrait)).toBeNull();
    expect(
      getTabBarFrame(fixtures.iPhoneDuoOuterPortraitWithNativeHeader)
    ).toBeNull();
  });

  it('never takes another UIKit bar for the tab bar', () => {
    // A navigation bar and a bottom toolbar, no tab bar: UIKit reports `null`.
    const toolbar = {
      ...fixtures.iPhone18ProPortrait,
      systemBars: [
        { x: 0, y: 62, width: 402, height: 54 },
        { x: 0, y: 791, width: 402, height: 49 },
      ],
      barContainersVisible: true,
    };
    expect(getTabBarFrame({ ...toolbar, tabBarFrame: null })).toBeNull();
    // Metrics that don't say (written by hand) have no tab bar either.
    expect(getTabBarFrame(toolbar)).toBeNull();

    // The Duo closed in landscape: a back button and a tall capsule of header items in the column.
    const headerItems = {
      ...fixtures.iPhoneDuoOuterLandscape,
      systemBars: [
        ...fixtures.iPhoneDuoOuterLandscape.systemBars,
        { x: 24, y: 138, width: 48, height: 216 },
      ],
    };
    expect(getTabBarFrame({ ...headerItems, tabBarFrame: null })).toBeNull();
    expect(getTabBarFrame(headerItems)).toBeNull();
    // So the header items don't lose their own room to a tab bar that isn't there.
    expect(verticalHeaderSlotBudget(headerItems, true)).toBe(
      verticalHeaderSlotBudget(fixtures.iPhoneDuoOuterLandscape, true)
    );
    expect(verticalHeaderSlotBudget(headerItems, true)).toBe(5);
  });

  it('keeps "no tab bar" from the native side apart from not saying', () => {
    const json = (tabBarFrame: unknown) =>
      JSON.stringify({ ...fixtures.iPhone18ProPortrait, tabBarFrame });
    expect(parseMetrics(json(null))).toHaveProperty('tabBarFrame', null);
    expect(parseMetrics(json(undefined))).not.toHaveProperty('tabBarFrame');
    expect(parseMetrics(json({ x: 0 }))).not.toHaveProperty('tabBarFrame');
    expect(
      getTabBarFrame(
        metricsForSubrect(
          { ...fixtures.iPhone18ProPortrait, tabBarFrame: null },
          { x: 0, y: 400, width: 402, height: 474 }
        )
      )
    ).toBeNull();
  });
});

describe('getTabBarBottom', () => {
  // The tab bar platter UIKit drew in each iPhone Duo layout with a side column, recorded on the simulator (iOS 27.2)
  // with native tabs, next to the fixture recorded in that layout.
  const recordedPlatters: [FixtureName, 'left' | 'right', Rect][] = [
    [
      'iPhoneDuoOuterPortrait',
      'right',
      { x: 394, y: 492, width: 48, height: 162 },
    ],
    [
      'iPhoneDuoOuterLandscape',
      'left',
      { x: 24, y: 280, width: 48, height: 162 },
    ],
    [
      'iPhoneDuoOuterLandscapeCameraAtBottom',
      'right',
      { x: 606, y: 222, width: 48, height: 162 },
    ],
    [
      'iPhoneDuoInnerLandscape',
      'right',
      { x: 879, y: 483, width: 48, height: 162 },
    ],
    [
      'iPhoneDuoInnerBookFold',
      'right',
      { x: 879, y: 483, width: 48, height: 162 },
    ],
    [
      'iPhoneDuoInnerSplitLeft',
      'left',
      { x: 24, y: 483, width: 48, height: 162 },
    ],
    [
      'iPhoneDuoInnerSplitRight',
      'right',
      { x: 397, y: 483, width: 48, height: 162 },
    ],
  ];

  it.each(recordedPlatters)(
    '%s: sits where the tab bar ends, with the tabs and on a screen without them',
    (name, edge, platter) => {
      const layout = fixtures[name];
      const tabs: GranularSafeAreaMetrics = {
        ...layout,
        systemBars: [platter],
        barContainersVisible: true,
        barItemsKnown: true,
        tabBarEdge: edge,
        tabBarFrame: platter,
      };
      const pushed: GranularSafeAreaMetrics = { ...layout, tabBarFrame: null };
      const bottom = platter.y + platter.height;

      const shown = getSystemBars(tabs).tabBar;
      expect(shown.edge).toBe(edge);
      expect(shown.bottom).toBe(bottom);
      expect(shown.bottom).toBe(shown.frame!.y + shown.frame!.height);

      const hidden = getSystemBars(pushed).tabBar;
      expect(hidden).toEqual({ edge, frame: null, bottom });
      expect(getTabBarBottom(layout)).toBe(bottom);
    }
  );

  it('is where the tab bars of the recorded fixtures end', () => {
    for (const metrics of [
      fixtures.iPhoneDuoOuterPortraitWithTabBar,
      fixtures.iPhoneDuoInnerSplitLeftWithTabBar,
    ]) {
      const frame = getTabBarFrame(metrics)!;
      expect(getTabBarBottom(metrics)).toBe(frame.y + frame.height);
    }
    // Every recorded layout with a side column reports it, a native header or not.
    expect(
      getTabBarBottom(fixtures.iPhoneDuoOuterPortraitWithNativeHeader)
    ).toBe(654);
  });

  it('stays put while a push or pop moves, hides and shows the tab bar', () => {
    const layout = fixtures.iPhoneDuoInnerLandscape;
    const platter = { x: 879, y: 483, width: 48, height: 162 };
    const tabs: GranularSafeAreaMetrics = {
      ...layout,
      systemBars: [platter],
      barContainersVisible: true,
      barItemsKnown: true,
      tabBarEdge: 'right',
      tabBarFrame: platter,
    };
    // Recorded: the platter slides out with its screen, the pushed screen has no tab bar, and during a swipe back
    // the incoming tabs are laid out along the bottom until their screen reaches the column.
    const sliding = {
      ...tabs,
      systemBars: [{ ...platter, x: 594 }],
      tabBarFrame: { ...platter, x: 594 },
    };
    const pushed = { ...layout, tabBarFrame: null };
    const swipingBack: GranularSafeAreaMetrics = {
      ...layout,
      systemBars: [{ x: 0, y: 586, width: 666, height: 83 }],
      barContainersVisible: true,
      tabBarEdge: 'bottom',
      tabBarFrame: { x: -285, y: 586, width: 951, height: 83 },
      tabBarInTransition: true,
    };
    for (const metrics of [tabs, sliding, pushed, swipingBack, tabs]) {
      expect(getSystemBars(metrics).tabBar.bottom).toBe(645);
    }
    expect(getSystemBars(swipingBack).tabBar.edge).toBe('bottom');

    // Tabs that settle along the bottom aren't in the column, so there's no line in it.
    const { tabBarInTransition, ...settled } = swipingBack;
    expect(tabBarInTransition).toBe(true);
    expect(getTabBarBottom(settled)).toBeNull();
  });

  it('is null where the tab bar is on the top or bottom edge, and where the platform does not say', () => {
    const bottomTabBar = { x: 0, y: 791, width: 402, height: 83 };
    // A regular iPhone: the tab bar is along the bottom.
    expect(
      getTabBarBottom({
        ...fixtures.iPhone18ProPortrait,
        bottomBarInset: 26,
        systemBars: [bottomTabBar],
        tabBarEdge: 'bottom',
        tabBarFrame: bottomTabBar,
      })
    ).toBeNull();
    expect(
      getTabBarBottom({ ...fixtures.iPhone18ProPortrait, bottomBarInset: 26 })
    ).toBeNull();
    // The Duo open in portrait: no vertical bar, the tab bar is along the bottom.
    expect(
      getTabBarBottom({
        ...fixtures.iPhoneDuoInnerPortrait,
        bottomBarInset: 24,
      })
    ).toBeNull();
    // iPad and Android.
    expect(
      getTabBarBottom({ ...fixtures.iPadProFullScreen, bottomBarInset: 20 })
    ).toBeNull();
    expect(getTabBarBottom(fixtures.iPadProWindow)).toBeNull();
    expect(getTabBarBottom(fixtures.pixel10Portrait)).toBeNull();
    expect(getTabBarBottom(fixtures.pixel10Landscape)).toBeNull();
    expect(getTabBarBottom(null)).toBeNull();

    // A side column, but nothing says where UIKit floats its bars: an older native side, or before iOS 27.1.
    const { bottomBarInset, ...noInset } = fixtures.iPhoneDuoOuterPortrait;
    expect(bottomBarInset).toBe(24);
    expect(getTabBarBottom(noInset)).toBeNull();
    expect(
      getTabBarBottom({ ...fixtures.iPhoneDuoOuterPortrait, bottomBarInset: 0 })
    ).toBeNull();
    expect(
      getTabBarBottom({
        ...fixtures.iPhoneDuoOuterPortrait,
        reservedRegionsSupported: false,
      })
    ).toBeNull();
  });

  it('comes through the metrics the native side reports', () => {
    const json = JSON.stringify(fixtures.iPhoneDuoOuterLandscapeCameraAtBottom);
    expect(getTabBarBottom(parseMetrics(json))).toBe(384);
  });

  it('is in the coordinates of a scope, and unknown in one that ends above it', () => {
    const belowHeader = metricsForSubrect(duoTabs, {
      x: 0,
      y: 100,
      width: 466,
      height: 578,
    });
    const tabBar = getSystemBars(belowHeader).tabBar;
    expect(tabBar.bottom).toBe(554);
    expect(tabBar.bottom).toBe(tabBar.frame!.y + tabBar.frame!.height);

    const topHalf = metricsForSubrect(duoTabs, {
      x: 0,
      y: 0,
      width: 466,
      height: 339,
    });
    expect(getTabBarBottom(topHalf)).toBeNull();
  });
});

describe('iPhone Duo inner display Split View', () => {
  it('supports left Split View (leading vertical bar with zero window side inset)', () => {
    const left = fixtures.iPhoneDuoInnerSplitLeft;
    const leftWithTabs = fixtures.iPhoneDuoInnerSplitLeftWithTabBar;
    const leftWithoutBarRegion = { ...leftWithTabs, barRegionInsets: null };

    for (const sample of [left, leftWithTabs, leftWithoutBarRegion]) {
      expect(resolveVerticalBarEdge(sample)).toBe('left');
      expect(getTabBarEdge(sample)).toBe('left');
      const bar = getVerticalBar(sample)!;
      expect(bar).toMatchObject({
        edge: 'left',
        column: { x: 0, y: 0, width: 84, height: 669 },
        top: 24,
        bottom: 635,
        status: null,
        statusEdge: null,
        centerX: 48,
        cameras: [],
        acceptsControls: true,
      });
      // Back button sits in the top-left slot UIKit uses (24, 24, 48x48), not at the 16 pt corner inset.
      expect(verticalBarBackButtonFrame(bar)).toEqual({
        x: 24,
        y: 24,
        width: 48,
        height: 48,
      });
    }

    expect(getTabBarFrame(left)).toBeNull();
    expect(getTabBarFrame(leftWithTabs)).toEqual({
      x: 24,
      y: 483,
      width: 48,
      height: 162,
    });
    expect(getTabBarFrame(leftWithoutBarRegion)).toEqual({
      x: 24,
      y: 483,
      width: 48,
      height: 162,
    });

    // System controls strip reports the free stretch above the vertical tab bar.
    expect(getSystemControls(leftWithTabs)).toMatchObject({
      edge: 'left',
      strip: { x: 0, y: 0, width: 84, height: 669 },
      status: null,
      statusEdge: null,
      start: 24,
      center: 48,
      hasBars: true,
      free: [{ x: 0, y: 24, width: 84, height: 459 }],
    });

    // The left vertical tab bar is classified as `controls` on `left` (spanning the 84 pt column), never `bottom`.
    const tabRegions = buildRegions(leftWithTabs);
    expect(tabRegions).toEqual([
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 635, width: 469, height: 34 },
      },
      {
        kind: 'controls',
        edge: 'left',
        frame: { x: 0, y: 483, width: 84, height: 162 },
      },
    ]);
    // In band mode (`granular: false`), emit a full-height left column band so non-granular top/middle views align
    // with the column, while sheets over the tabs still ignore it via `covers`.
    const tabBands = buildRegions(leftWithTabs, { granular: false });
    expect(tabBands).toEqual([
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 635, width: 469, height: 34 },
      },
      {
        kind: 'inset',
        edge: 'left',
        frame: { x: 0, y: 0, width: 84, height: 669 },
        // Not a safe-area inset: only there for the tab bar.
        kinds: ['controls'],
      },
    ]);

    const splitBounds = {
      width: leftWithTabs.width,
      height: leftWithTabs.height,
    };
    // Non-granular top header aligns with the left vertical column (`left: 84`), matching system apps in Split View.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 469, height: 60 },
        {
          regions: tabRegions,
          bands: tabBands,
          bounds: splitBounds,
          tracking: 'bands',
          edges: ['top', 'left', 'right'],
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 84 });
    // Floating bottom bar clears the home indicator (bottom: 34) and moves right past the left tab bar (left: 84).
    expect(
      safeAreaViewInsets(
        { x: 0, y: 580, width: 469, height: 89 },
        {
          regions: tabRegions,
          bands: tabBands,
          bounds: splitBounds,
          tracking: 'regions',
          edges: ['left', 'right', 'bottom'],
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 34, left: 84 });

    // Top custom header stays flush left because there is no status cluster in the top-left corner.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 469, height: 60 },
        {
          regions: tabRegions,
          bands: tabBands,
          bounds: splitBounds,
          tracking: 'regions',
          edges: ['top', 'left', 'right'],
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    // Vertically scrolling cards clear the left tab bar across the scroll axis.
    expect(
      safeAreaViewInsets(
        { x: 16, y: 120, width: 437, height: 160 },
        {
          regions: tabRegions,
          bands: tabBands,
          bounds: splitBounds,
          scroll: { vertical: true, horizontal: false },
          edges: ['left', 'right'],
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 68 });

    // A form sheet presented over the tabs ignores the tab bar beneath it.
    const ownedTabs = {
      ...leftWithTabs,
      systemBars: [{ x: 24, y: 483, width: 48, height: 162, owner: 15 }],
    };
    expect(
      safeAreaViewInsets(
        { x: 0, y: 100, width: 469, height: 569 },
        {
          regions: buildRegions(ownedTabs),
          bands: buildRegions(ownedTabs, { granular: false }),
          bounds: splitBounds,
          edges: ['left', 'right'],
          covers: () => false,
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    // Native header + back button + stacked header items in the left column.
    const withNativeHeader = {
      ...left,
      systemBars: [
        { x: 0, y: 24, width: 469, height: 58, owner: 1 },
        { x: 24, y: 24, width: 48, height: 48, owner: 18 },
        { x: 24, y: 84, width: 48, height: 100, owner: 19 },
      ],
      barContainersVisible: true,
      barItemsKnown: true,
    };
    expect(buildRegions(withNativeHeader)).toEqual([
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 635, width: 469, height: 34 },
      },
      {
        kind: 'controls',
        edge: 'left',
        frame: { x: 0, y: 24, width: 84, height: 48 },
        owner: 18,
      },
      {
        kind: 'controls',
        edge: 'left',
        frame: { x: 0, y: 84, width: 84, height: 100 },
        owner: 19,
      },
      {
        kind: 'controls',
        edge: 'top',
        frame: { x: 0, y: 24, width: 469, height: 58 },
        owner: 1,
      },
    ]);
    // Native back button occupies the top slot, so SystemBackButton does not claim it, and header items are not mistaken
    // for a tab bar.
    expect(
      verticalBarBackButtonFrame(getVerticalBar(withNativeHeader)!)
    ).toBeNull();
    expect(getTabBarFrame(withNativeHeader)).toBeNull();

    // Unrecognized floating bar containers fall back to a whole left column inset.
    const unrecognized = {
      ...left,
      barContainersVisible: true,
      barItemsKnown: false,
      systemBars: [],
    };
    expect(buildRegions(unrecognized)).toContainEqual({
      kind: 'inset',
      edge: 'left',
      frame: { x: 0, y: 0, width: 84, height: 669 },
      // UIKit's bars, and whatever it put there that wasn't recognized.
      kinds: ['inset', 'controls'],
    });

    // Subrects away from the left column drop verticalBarEdge; subrects touching it keep it.
    const away = metricsForSubrect(left, {
      x: 100,
      y: 0,
      width: 369,
      height: 669,
    });
    expect(resolveVerticalBarEdge(away)).toBeNull();
    const touching = metricsForSubrect(left, {
      x: 0,
      y: 100,
      width: 469,
      height: 569,
    });
    expect(resolveVerticalBarEdge(touching)).toBe('left');
  });

  it('supports right Split View (trailing vertical bar alongside left-edge hinge division)', () => {
    const right = fixtures.iPhoneDuoInnerSplitRight;
    expect(resolveVerticalBarEdge(right)).toBe('right');
    expect(getTabBarEdge(right)).toBe('right');

    // The column stays on the right when the hinge moves to the left edge of the window.
    const bar = getVerticalBar(right)!;
    expect(bar).toEqual({
      edge: 'right',
      column: { x: 385, y: 0, width: 84, height: 669 },
      top: 124,
      bottom: 635,
      status: { x: 385, y: 0, width: 84, height: 124 },
      statusEdge: 'start',
      centerX: 421,
      items: [],
      cameras: [],
      acceptsControls: true,
    });
    expect(verticalBarBackButtonFrame(bar)).toEqual({
      x: 397,
      y: 124,
      width: 48,
      height: 48,
    });

    const withTabs = {
      ...right,
      systemBars: [{ x: 397, y: 483, width: 48, height: 162 }],
      barContainersVisible: true,
      barItemsKnown: true,
      tabBarFrame: { x: 397, y: 483, width: 48, height: 162 },
    };
    expect(getTabBarFrame(withTabs)).toEqual({
      x: 397,
      y: 483,
      width: 48,
      height: 162,
    });
    expect(getSystemControls(withTabs)).toMatchObject({
      edge: 'right',
      statusEdge: 'start',
      start: 124,
      center: 421,
      hasBars: true,
      free: [{ x: 385, y: 124, width: 84, height: 359 }],
    });
  });
});

describe('top-band corner status refinement and getSharedTopBand', () => {
  it('refines the iPhone Duo inner portrait top-right status cluster in granular mode', () => {
    const portrait = fixtures.iPhoneDuoInnerPortrait;
    const regions = buildRegions(portrait);
    const bands = buildRegions(portrait, { granular: false });

    expect(regions).toEqual([
      {
        kind: 'status',
        edge: 'top',
        side: 'right',
        frame: { x: 525, y: 0, width: 144, height: 82 },
      },
      // The rounded display corner at the other end, as far as UIKit's top bar region keeps from it.
      {
        kind: 'cutout',
        edge: 'top',
        side: 'left',
        frame: { x: 0, y: 0, width: 16, height: 82 },
      },
      {
        kind: 'inset',
        edge: 'bottom',
        frame: { x: 0, y: 917, width: 669, height: 34 },
      },
    ]);
    // Band mode keeps the whole top band.
    expect(bands[0]).toEqual({
      kind: 'inset',
      edge: 'top',
      frame: { x: 0, y: 0, width: 669, height: 82 },
      kinds: ['inset', 'status'],
    });
    expect(getSharedTopBand(portrait)).toEqual({
      height: 82,
      left: 0,
      right: 144,
      center: 48,
    });

    const pBounds = { width: portrait.width, height: portrait.height };
    // Short granular header level with the status cluster moves horizontally past it (top: 0, right: 144), and past
    // the rounded corner at the other end (left: 16).
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 56 },
        { regions, bands, bounds: pBounds, tracking: 'regions' }
      )
    ).toEqual({ top: 0, right: 144, bottom: 0, left: 16 });
    // 48 pt header row placed at `sharedTopBand.center - 48 / 2 = 24` moves horizontally past the cluster.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 24, width: 669, height: 48 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
        }
      )
    ).toEqual({ top: 0, right: 144, bottom: 0, left: 16 });
    expect(
      safeAreaViewInsets(
        { x: 0, y: 24, width: 669, height: 48 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          spacing: 16,
        }
      )
    ).toEqual({ top: 0, right: 160, bottom: 0, left: 32 });
    // Tall granular view (whole screen) still moves down below the 82 pt top cluster.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 951 },
        { regions, bands, bounds: pBounds, tracking: 'regions' }
      )
    ).toEqual({ top: 82, right: 0, bottom: 34, left: 0 });
    // Non-granular header keeps standard top: 82.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 56 },
        { regions, bands, bounds: pBounds, tracking: 'bands' }
      )
    ).toEqual({ top: 82, right: 0, bottom: 0, left: 0 });
  });

  it('keeps clear of the rounded corner at the far end of the band, as far as UIKit says, on either side', () => {
    const inner = fixtures.iPhoneDuoInnerPortrait;
    const topCorners = (metrics: GranularSafeAreaMetrics) =>
      buildRegions(metrics).filter(
        (region) => region.kind === 'cutout' && region.edge === 'top'
      );
    // The cluster in the top-left corner, and UIKit's top bar region with it.
    const mirrored: GranularSafeAreaMetrics = {
      ...inner,
      occlusions: [{ x: 0, y: 0, width: 144, height: 82, active: true }],
      topBarRegionInsets: { top: 24, right: 16, bottom: 879, left: 144 },
    };
    expect(topCorners(mirrored)).toEqual([
      {
        kind: 'cutout',
        edge: 'top',
        side: 'right',
        frame: { x: 653, y: 0, width: 16, height: 82 },
      },
    ]);
    // Without UIKit's top bar region, there's nothing to go by.
    expect(topCorners({ ...inner, topBarRegionInsets: null })).toEqual([]);
    // Band mode keeps the whole band, corner and all.
    expect(
      buildRegions(inner, { granular: false }).filter(
        (region) => region.kind === 'cutout'
      )
    ).toEqual([]);
  });

  it('skips the sideways cornerExit when own padding or position already clears the corner band', () => {
    const portrait = fixtures.iPhoneDuoInnerPortrait;
    const regions = buildRegions(portrait);
    const bands = buildRegions(portrait, { granular: false });
    const pBounds = { width: portrait.width, height: portrait.height };

    // Full-width absolute row at top: 0 padded down to y = 90 (below the 82 pt top band) keeps full width.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 138 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          padding: { top: 90, right: 16, bottom: 0, left: 16 },
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    // Same with spacing={16}: top padding (90) still clears the 82 pt band, so sideways exit is skipped.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 138 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          spacing: 16,
          padding: { top: 90, right: 16, bottom: 0, left: 16 },
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    // Exact band height (paddingTop === 82) also clears the band; anything less (e.g. 80 or 24) still exits sideways.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 130 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          padding: { top: 82, right: 16, bottom: 0, left: 16 },
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 128 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          padding: { top: 80, right: 16, bottom: 0, left: 16 },
        }
      )
    ).toEqual({ top: 0, right: 144, bottom: 0, left: 16 });
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 72 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          padding: { top: 24, right: 16, bottom: 0, left: 16 },
        }
      )
    ).toEqual({ top: 0, right: 144, bottom: 0, left: 16 });

    // A view positioned below the 82 pt band (top: 90) with spacing={16} and horizontal edges only keeps full width.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 90, width: 669, height: 48 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['left', 'right'],
          spacing: 16,
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    // When `top` IS requested alongside horizontal edges, clearing the band keeps `top` instead of pushing sideways.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 138 },
        {
          regions,
          bands,
          bounds: pBounds,
          tracking: 'regions',
          edges: ['top', 'left', 'right'],
          padding: { top: 90, right: 16, bottom: 0, left: 16 },
        }
      )
    ).toEqual({ top: 82, right: 0, bottom: 0, left: 0 });

    // Clipped ancestor at y = 30: paddingTop = 55 starts content at y = 55 (< 82) so it still exits sideways;
    // paddingTop = 90 starts content at y = 90 (>= 82) so it keeps full width.
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 150 },
        {
          regions,
          bands,
          bounds: pBounds,
          visible: { x: 0, y: 30, width: 669, height: 921 },
          tracking: 'regions',
          edges: ['left', 'right'],
          padding: { top: 55, right: 0, bottom: 0, left: 0 },
        }
      )
    ).toEqual({ top: 0, right: 144, bottom: 0, left: 16 });
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 150 },
        {
          regions,
          bands,
          bounds: pBounds,
          visible: { x: 0, y: 30, width: 669, height: 921 },
          tracking: 'regions',
          edges: ['left', 'right'],
          padding: { top: 90, right: 0, bottom: 0, left: 0 },
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    // iPad window controls (corner region 0..53 on top-left): top padding clearing 53 skips the left exit too.
    const ipad = fixtures.iPadProWindow;
    const ipadRegions = buildRegions(ipad);
    expect(
      computeElementInsets(
        { x: 0, y: 0, width: ipad.width, height: 100 },
        ipadRegions,
        {
          bounds: ipad,
          edges: ['left', 'right'],
          padding: { top: 60, right: 0, bottom: 0, left: 0 },
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(
      computeElementInsets(
        { x: 0, y: 0, width: ipad.width, height: 44 },
        ipadRegions,
        {
          bounds: ipad,
          edges: ['left', 'right'],
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        }
      )
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 66 });
  });

  it('refines folded Duo horizontal-bar mode (ignoring nested camera occlusion) and left-corner clusters', () => {
    const foldedHorizontalBars: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoOuterPortrait,
      insets: { top: 82, right: 0, bottom: 34, left: 0 },
      verticalBarEdge: null,
      barRegionInsets: null,
      occlusions: [
        { x: 400, y: 29, width: 37, height: 37, active: true },
        { x: 266, y: 0, width: 200, height: 82, active: true },
      ],
    };
    expect(getSharedTopBand(foldedHorizontalBars)).toEqual({
      height: 82,
      left: 0,
      right: 200,
      center: 47.5,
    });
    expect(buildRegions(foldedHorizontalBars)[0]).toEqual({
      kind: 'status',
      edge: 'top',
      side: 'right',
      frame: { x: 266, y: 0, width: 200, height: 82 },
    });

    const leftCluster: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoInnerPortrait,
      occlusions: [{ x: 0, y: 0, width: 144, height: 82, active: true }],
    };
    expect(getSharedTopBand(leftCluster)).toEqual({
      height: 82,
      left: 144,
      right: 0,
      center: 48,
    });
    // Without `topBarRegionInsets` or a nested camera, `center` falls back to half the top band height.
    expect(
      getSharedTopBand({ ...leftCluster, topBarRegionInsets: null })
    ).toEqual({
      height: 82,
      left: 144,
      right: 0,
      center: 41,
    });
    expect(buildRegions(leftCluster)[0]).toEqual({
      kind: 'status',
      edge: 'top',
      side: 'left',
      frame: { x: 0, y: 0, width: 144, height: 82 },
    });
  });

  it('parses topBarRegionInsets and shifts it cleanly in metricsForSubrect', () => {
    const parsed = parseMetrics(
      JSON.stringify(fixtures.iPhoneDuoInnerPortrait)
    )!;
    expect(parsed.topBarRegionInsets).toEqual({
      top: 24,
      right: 144,
      bottom: 879,
      left: 16,
    });
    expect(getSharedTopBand(parsed)).toEqual({
      height: 82,
      left: 0,
      right: 144,
      center: 48,
    });

    const shifted = metricsForSubrect(parsed, {
      x: 0,
      y: 10,
      width: 669,
      height: 500,
    });
    expect(getSharedTopBand(shifted)).toEqual({
      height: 72,
      left: 0,
      right: 144,
      center: 38,
    });
  });

  it('returns null on regular iPhones, iPads, vertical-bar Duo modes, and when another top occlusion sits outside the corner', () => {
    expect(getSharedTopBand(null)).toBeNull();
    expect(getSharedTopBand(fixtures.iPhone18ProPortrait)).toBeNull();
    expect(getSharedTopBand(fixtures.iPadProFullScreen)).toBeNull();
    expect(getSharedTopBand(fixtures.iPhoneDuoOuterPortrait)).toBeNull();
    expect(getSharedTopBand(fixtures.iPhoneDuoInnerLandscape)).toBeNull();
    expect(
      getSharedTopBand({
        ...fixtures.iPhoneDuoInnerPortrait,
        occlusions: [
          { x: 525, y: 0, width: 144, height: 82, active: true },
          { x: 20, y: 12, width: 37, height: 37, active: true },
        ],
      })
    ).toBeNull();
    // Stale vertical-bar occlusion (height 124 > 82 pt top band) seen for one frame mid-rotation is ignored.
    expect(
      getSharedTopBand({
        ...fixtures.iPhoneDuoInnerPortrait,
        occlusions: [{ x: 585, y: 0, width: 84, height: 124, active: true }],
      })
    ).toBeNull();
  });
});

describe('two-pass fold avoidance, getSafeAreaFold, getBottomBarInset, and availableSlots', () => {
  it('moves a wide bottom bar horizontally to the wider half on a vertical book fold (never top)', () => {
    const foldMetrics = fixtures.iPhoneDuoInnerBookFold;
    const regions = buildRegions(foldMetrics);
    const bands = buildRegions(foldMetrics, { granular: false });
    const foldBounds = { width: foldMetrics.width, height: foldMetrics.height };
    const avoidWithFold = [...DEFAULT_AVOID, 'fold'] as const;

    // Right vertical bar takes 84 pt, so left half (0..455.5 = 455.5 pt) is wider than right half (495.5..867 = 371.5 pt).
    const bottomBar = { x: 0, y: 580, width: 951, height: 89 };
    expect(
      safeAreaViewInsets(bottomBar, {
        regions,
        bands,
        bounds: foldBounds,
        avoid: avoidWithFold,
      })
    ).toEqual({ top: 0, right: 495.5, bottom: 34, left: 0 });

    // Mirror: with a left 84 pt band instead of right, the right half (495.5..951 = 455.5 pt) is wider.
    const leftBarFold: GranularSafeAreaMetrics = {
      ...foldMetrics,
      insets: { top: 0, right: 0, bottom: 34, left: 84 },
      verticalBarEdge: 'leading',
      occlusions: [{ x: 0, y: 0, width: 84, height: 124, active: true }],
      barRegionInsets: { top: 124, right: 861, bottom: 34, left: 6 },
    };
    expect(
      safeAreaViewInsets(bottomBar, {
        regions: buildRegions(leftBarFold),
        bands: buildRegions(leftBarFold, { granular: false }),
        bounds: foldBounds,
        avoid: avoidWithFold,
      })
    ).toEqual({ top: 0, right: 0, bottom: 34, left: 495.5 });
  });

  it('constrains horizontal folds to vertical edges and encodes fold axis in trackedRegions', () => {
    const tabletop: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoInnerPortrait,
      divisions: [{ x: 0, y: 455.5, width: 669, height: 40, active: true }],
    };
    const regions = buildRegions(tabletop);
    const bands = buildRegions(tabletop, { granular: false });
    // Top band is 82 pt, bottom band is 34 pt -> bottom half (495.5..917 = 421.5 pt) is taller than top half (82..455.5 = 373.5 pt).
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 669, height: 951 },
        {
          regions,
          bands,
          bounds: { width: tabletop.width, height: tabletop.height },
          avoid: [...DEFAULT_AVOID, 'fold'],
        }
      )
    ).toEqual({ top: 495.5, right: 0, bottom: 34, left: 0 });

    expect(
      trackedRegions(buildRegions(fixtures.iPhoneDuoInnerBookFold), {
        avoid: ['fold'],
      })
    ).toEqual([expect.objectContaining({ edge: 0, side: 2 })]);
    expect(trackedRegions(regions, { avoid: ['fold'] })).toEqual([
      expect.objectContaining({ edge: 0, side: 1 }),
    ]);
  });

  it('does not double-count an edge-hugging fold already covered by a side inset band', () => {
    const rightSplitActiveFold: GranularSafeAreaMetrics = {
      ...fixtures.iPhoneDuoInnerSplitRight,
      divisions: [{ x: 455.5, y: 0, width: 13.5, height: 669, active: true }],
    };
    expect(
      safeAreaViewInsets(
        { x: 0, y: 0, width: 469, height: 669 },
        {
          regions: buildRegions(rightSplitActiveFold),
          bands: buildRegions(rightSplitActiveFold, { granular: false }),
          bounds: { width: 469, height: 669 },
          avoid: [...DEFAULT_AVOID, 'fold'],
        }
      )
    ).toEqual({ top: 0, right: 84, bottom: 34, left: 0 });
  });

  it('reports fold geometry and placement through getSafeAreaFold', () => {
    expect(getSafeAreaFold(null)).toBeNull();
    expect(getSafeAreaFold(fixtures.iPhoneDuoOuterPortrait)).toBeNull();
    expect(getSafeAreaFold(fixtures.iPhoneDuoInnerLandscape)).toEqual({
      frame: { x: 455.5, y: 0, width: 40, height: 669 },
      orientation: 'vertical',
      active: false,
      placement: 'interior',
    });
    expect(getSafeAreaFold(fixtures.iPhoneDuoInnerBookFold)).toEqual({
      frame: { x: 455.5, y: 0, width: 40, height: 669 },
      orientation: 'vertical',
      active: true,
      placement: 'interior',
    });
    expect(getSafeAreaFold(fixtures.iPhoneDuoInnerPortrait)).toEqual({
      frame: { x: 0, y: 455.5, width: 669, height: 40 },
      orientation: 'horizontal',
      active: false,
      placement: 'interior',
    });
    expect(getSafeAreaFold(fixtures.iPhoneDuoInnerSplitLeft)).toEqual({
      frame: { x: 455.5, y: 0, width: 13.5, height: 669 },
      orientation: 'vertical',
      active: false,
      placement: 'right',
    });
    expect(getSafeAreaFold(fixtures.iPhoneDuoInnerSplitRight)).toEqual({
      frame: { x: 0, y: 0, width: 13.5, height: 669 },
      orientation: 'vertical',
      active: false,
      placement: 'left',
    });
  });

  it('parses and reports bottomBarInset, hasHinge, hingeStatus, and SystemControls.availableSlots', () => {
    const enriched = parseMetrics(
      JSON.stringify({
        ...fixtures.iPhoneDuoOuterPortraitWithTabBar,
        hasHinge: true,
        hingeStatus: 'closed',
        bottomBarInset: 21,
      })
    )!;
    expect(enriched.hasHinge).toBe(true);
    expect(enriched.hingeStatus).toBe('closed');
    expect(enriched.bottomBarInset).toBe(21);
    expect(getBottomBarInset(enriched)).toBe(21);
    expect(getBottomBarInset(fixtures.pixel10Portrait)).toBeNull();

    // Preserved and shifted in metricsForSubrect.
    const bottomAlignedSub = metricsForSubrect(enriched, {
      x: 0,
      y: 100,
      width: 466,
      height: 578,
    });
    expect(bottomAlignedSub.bottomBarInset).toBe(21);
    expect(bottomAlignedSub.hasHinge).toBe(true);
    expect(bottomAlignedSub.hingeStatus).toBe('closed');
    const topHalfSub = metricsForSubrect(enriched, {
      x: 0,
      y: 0,
      width: 466,
      height: 400,
    });
    expect(getBottomBarInset(topHalfSub)).toBeNull();

    // SystemControls reports availableSlots; bottomBarInset lives on SystemBars, not on the controls strip.
    const controls = getSystemControls(enriched)!;
    expect(controls.availableSlots).toBe(5);
    expect(controls).not.toHaveProperty('bottomBarInset');
    expect(getSystemBars(enriched).bottomBarInset).toBe(21);
  });

  it('marks the fold active while the hinge is partially open, matching the half-opened posture', () => {
    const flat = fixtures.iPhoneDuoInnerPortrait;
    expect(getSafeAreaFold(flat)?.active).toBe(false);
    const halfOpen: GranularSafeAreaMetrics = {
      ...flat,
      hingeStatus: 'partially-open',
    };
    expect(getSafeAreaFold(halfOpen)).toMatchObject({
      orientation: 'horizontal',
      placement: 'interior',
      active: true,
    });
    // An active division stays active whatever the hinge says.
    const activeDivision: GranularSafeAreaMetrics = {
      ...flat,
      hingeStatus: 'fully-open',
      divisions: flat.divisions.map((d) => ({ ...d, active: true })),
    };
    expect(getSafeAreaFold(activeDivision)?.active).toBe(true);
  });
});

describe('getSystemBars', () => {
  it('is a bottom tab bar edge and nothing else without metrics', () => {
    expect(getSystemBars(null)).toEqual({
      tabBar: { edge: 'bottom', frame: null, bottom: null },
      bottomBarInset: null,
      sharedTopBand: null,
      controls: null,
    });
  });

  it('combines the tab bar, bottom bar inset, shared top band and controls strip', () => {
    const closed = getSystemBars(fixtures.iPhoneDuoOuterPortraitWithTabBar);
    expect(closed.tabBar).toEqual({
      edge: getTabBarEdge(fixtures.iPhoneDuoOuterPortraitWithTabBar),
      frame: getTabBarFrame(fixtures.iPhoneDuoOuterPortraitWithTabBar),
      bottom: getTabBarBottom(fixtures.iPhoneDuoOuterPortraitWithTabBar),
    });
    expect(closed.tabBar.edge).toBe('right');
    expect(closed.tabBar.bottom).toBe(654);
    expect(closed.controls).toEqual(
      getSystemControls(fixtures.iPhoneDuoOuterPortraitWithTabBar)
    );
    expect(closed.sharedTopBand).toBeNull();
    expect(closed.bottomBarInset).toBe(24);

    const inner = getSystemBars(fixtures.iPhoneDuoInnerPortrait);
    expect(inner.tabBar).toEqual({ edge: 'bottom', frame: null, bottom: null });
    expect(inner.controls).toBeNull();
    expect(inner.sharedTopBand).toEqual(
      getSharedTopBand(fixtures.iPhoneDuoInnerPortrait)
    );

    const iPhone = getSystemBars(fixtures.iPhone18ProPortrait);
    expect(iPhone).toEqual({
      tabBar: { edge: 'bottom', frame: null, bottom: null },
      bottomBarInset: null,
      sharedTopBand: null,
      controls: null,
    });
  });

  it('adds extra controls of your own to the strip', () => {
    const metrics = fixtures.iPhoneDuoOuterPortrait;
    const without = getSystemBars(metrics).controls!;
    const extra = { x: 394, y: 400, width: 48, height: 48 };
    const withExtra = getSystemBars(metrics, [extra]).controls!;
    expect(withExtra.occupied.length).toBe(without.occupied.length + 1);
    expect(withExtra.availableSlots).toBeLessThan(without.availableSlots);
  });

  it('compares system bars by value', () => {
    const a = getSystemBars(fixtures.iPhoneDuoOuterPortraitWithTabBar);
    const b = getSystemBars(fixtures.iPhoneDuoOuterPortraitWithTabBar);
    expect(a).not.toBe(b);
    expect(systemTabBarEqual(a.tabBar, b.tabBar)).toBe(true);
    expect(systemControlsEqual(a.controls, b.controls)).toBe(true);
    expect(systemControlsEqual(a.controls, null)).toBe(false);
    expect(systemControlsEqual(null, null)).toBe(true);
    expect(bottomBarInsetEqual(21, 21.1)).toBe(true);
    expect(bottomBarInsetEqual(21, 22)).toBe(false);
    expect(bottomBarInsetEqual(null, 21)).toBe(false);
    const c = getSystemBars(fixtures.iPhoneDuoOuterLandscape);
    expect(systemControlsEqual(a.controls, c.controls)).toBe(false);
    expect(systemTabBarEqual(a.tabBar, { ...a.tabBar, frame: null })).toBe(
      a.tabBar.frame === null
    );
    expect(systemTabBarEqual(a.tabBar, { ...a.tabBar, bottom: 654.001 })).toBe(
      true
    );
    expect(systemTabBarEqual(a.tabBar, { ...a.tabBar, bottom: 657 })).toBe(
      false
    );
    expect(systemTabBarEqual(a.tabBar, { ...a.tabBar, bottom: null })).toBe(
      false
    );
  });
});
