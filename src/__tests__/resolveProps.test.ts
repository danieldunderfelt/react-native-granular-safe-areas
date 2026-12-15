import { fixtures } from '../fixtures';
import {
  buildRegions,
  edgeModes,
  getTabBarEdge,
  safeAreaViewInsets,
  withoutMargins,
  ZERO_INSETS,
} from '../geometry';
import { parseMetrics } from '../metrics';
import {
  mergeDefaults,
  resolveSafeAreaProps,
  type SafeAreaDefaultsOptions,
} from '../resolveProps';
import type { Edges } from '../types';
import { layoutAdjustment } from '../style';

jest.mock('react-native', () => ({
  I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true },
  StyleSheet: {
    flatten: (style: unknown): unknown =>
      Array.isArray(style)
        ? Object.assign(
            {},
            ...style.map((s) =>
              (jest.requireMock('react-native') as any).StyleSheet.flatten(s)
            )
          )
        : (style ?? undefined),
  },
}));

describe('resolveSafeAreaProps', () => {
  it('fills in what the view leaves out from the defaults', () => {
    expect(
      resolveSafeAreaProps(
        { mode: 'offset' as const, testID: 'row' },
        { edges: ['left', 'right'], tracking: 'regions', mode: 'padding' }
      )
    ).toEqual({
      mode: 'offset',
      testID: 'row',
      edges: ['left', 'right'],
      tracking: 'regions',
    });
  });

  it('makes listed edges maximum with spacing, so the view keeps the larger of its own padding and the overlap plus spacing', () => {
    expect(
      resolveSafeAreaProps({ edges: ['top', 'right'], spacing: 16 }, {})
    ).toEqual({
      edges: { top: 'maximum', right: 'maximum', bottom: 'off', left: 'off' },
      spacing: 16,
    });
    // Edges left out: all four.
    expect(resolveSafeAreaProps({ spacing: 8 }, {})).toEqual({
      edges: {
        top: 'maximum',
        right: 'maximum',
        bottom: 'maximum',
        left: 'maximum',
      },
      spacing: 8,
    });
  });

  it('keeps edge modes given explicitly as an object', () => {
    expect(
      resolveSafeAreaProps(
        { edges: { right: 'additive', top: 'off' }, spacing: 12 },
        {}
      )
    ).toEqual({
      edges: { right: 'additive', top: 'off' },
      spacing: 12,
    });
    expect(
      resolveSafeAreaProps({ spacing: 12 }, { edges: { left: 'additive' } })
    ).toEqual({ edges: { left: 'additive' }, spacing: 12 });
  });

  it('leaves edges alone without spacing', () => {
    expect(resolveSafeAreaProps({ edges: ['right'] }, {})).toEqual({
      edges: ['right'],
    });
    expect(resolveSafeAreaProps({ edges: ['right'], spacing: 0 }, {})).toEqual({
      edges: ['right'],
      spacing: 0,
    });
    expect(resolveSafeAreaProps({}, {})).toEqual({});
  });

  it('takes spacing and tracking from the defaults too', () => {
    expect(
      resolveSafeAreaProps(
        { edges: ['right'] },
        { spacing: 16, tracking: 'dynamic' }
      )
    ).toEqual({
      edges: { top: 'off', right: 'maximum', bottom: 'off', left: 'off' },
      spacing: 16,
      tracking: 'dynamic',
    });
    // The view's own props win.
    expect(
      resolveSafeAreaProps(
        { tracking: 'bands', spacing: 4 },
        { tracking: 'dynamic', spacing: 16 }
      )
    ).toMatchObject({ tracking: 'bands', spacing: 4 });
  });

  it('only defaults edges, mode, tracking, scrollEdges, avoid and spacing', () => {
    const defaults = {
      edges: ['left'],
      mode: 'margin',
      tracking: 'regions',
      avoid: ['status'],
      spacing: 0,
      scrollEdges: 'avoid',
      avoidUnderlying: true,
    } as const;
    expect(resolveSafeAreaProps({}, defaults)).toEqual({
      edges: ['left'],
      mode: 'margin',
      tracking: 'regions',
      avoid: ['status'],
      spacing: 0,
      scrollEdges: 'avoid',
    });
  });

  it('nests defaults', () => {
    expect(
      mergeDefaults(
        { edges: ['left', 'right'], tracking: 'regions' },
        { tracking: 'dynamic', spacing: 8 }
      )
    ).toEqual({ edges: ['left', 'right'], tracking: 'dynamic', spacing: 8 });
  });
});

describe('spacing, wherever the padding lives', () => {
  const duo = fixtures.iPhoneDuoOuterPortrait;
  const regions = buildRegions(duo);
  const bands = buildRegions(duo, { granular: false });
  const contentEnd = (
    element: { x: number; width: number },
    ownPadding: number,
    spacing: number
  ) => {
    const props = resolveSafeAreaProps({ edges: ['right'], spacing }, {});
    const inset = safeAreaViewInsets(
      { ...element, y: 50, height: 44 },
      {
        regions,
        bands,
        tracking: 'regions',
        edges: ['right'],
        spacing: props.spacing,
        bounds: duo,
      }
    ).right;
    const padding = layoutAdjustment(
      { paddingRight: ownPadding },
      { top: 0, right: inset, bottom: 0, left: 0 },
      'padding',
      edgeModes(props.edges)
    ).style?.paddingRight as number | undefined;
    return element.x + element.width - (padding ?? ownPadding);
  };

  it('keeps the content the same distance from the status cluster', () => {
    // The view owns its padding: full width, 16 pt of its own.
    expect(contentEnd({ x: 0, width: 466 }, 16, 16)).toBe(382 - 16);
    // The parent owns it: the view starts 16 pt in and has none.
    expect(contentEnd({ x: 16, width: 434 }, 0, 16)).toBe(382 - 16);
    // Clear of everything: the view keeps its own padding.
    expect(contentEnd({ x: 0, width: 300 }, 16, 16)).toBe(300 - 16);
  });

  it("adds spacing on top of the view's own padding on an edge given explicitly as additive", () => {
    const inset = safeAreaViewInsets(
      { x: 0, y: 50, width: 466, height: 44 },
      {
        regions,
        bands,
        tracking: 'regions',
        edges: ['right'],
        spacing: 16,
        bounds: duo,
      }
    ).right;
    expect(inset).toBe(84 + 16);
    const additive = resolveSafeAreaProps<SafeAreaDefaultsOptions>(
      { edges: { right: 'additive' }, spacing: 16 },
      {}
    );
    const maximum = resolveSafeAreaProps<SafeAreaDefaultsOptions>(
      { edges: ['right'], spacing: 16 },
      {}
    );
    const paddingFor = (edges: Edges | undefined) =>
      layoutAdjustment(
        { paddingRight: 16 },
        { top: 0, right: inset, bottom: 0, left: 0 },
        'padding',
        edgeModes(edges)
      ).style?.paddingRight;
    expect(paddingFor(additive.edges)).toBe(16 + 100);
    expect(paddingFor(maximum.edges)).toBe(100);
  });

  it('keeps the view’s box spacing pt away from the column with mode="margin" and settles stably', () => {
    const simulateMargin = ({
      ownMargin,
      parentPadding = 0,
      spacing: clearance,
      edges = ['right'] as const,
    }: {
      ownMargin: number;
      parentPadding?: number;
      spacing?: number;
      edges?:
        | readonly ('top' | 'right' | 'bottom' | 'left')[]
        | { right: 'maximum' | 'additive' };
    }) => {
      const resolved = resolveSafeAreaProps(
        { edges: edges as any, mode: 'margin' as const, spacing: clearance },
        {}
      );
      const modes = edgeModes(resolved.edges);
      const spacing = resolved.spacing ?? 0;
      let added = ZERO_INSETS;
      let boxEnd = duo.width - parentPadding - ownMargin;

      // Two measurement passes: first with ownMargin only, second verifying the withoutMargins fixed point.
      for (let pass = 0; pass < 2; pass++) {
        const laidOut = {
          x: parentPadding + ownMargin,
          y: 50,
          width: boxEnd - (parentPadding + ownMargin),
          height: 44,
        };
        const unadjusted = withoutMargins(laidOut, added);
        const insets = safeAreaViewInsets(unadjusted, {
          regions,
          bands,
          tracking: 'regions',
          edges: ['right'],
          spacing,
          bounds: duo,
        });
        const adj = layoutAdjustment(
          { marginRight: ownMargin },
          insets,
          'margin',
          modes
        );
        const appliedMargin =
          (adj.style?.marginRight as number | undefined) ?? ownMargin;
        added = adj.added;
        boxEnd = duo.width - parentPadding - appliedMargin;
      }
      return { boxEnd, addedRight: added.right };
    };

    // View owns marginRight: 16 with spacing: 16 -> ends at 382 - 16 = 366 (16 pt away from column).
    expect(simulateMargin({ ownMargin: 16, spacing: 16 })).toEqual({
      boxEnd: 382 - 16,
      addedRight: 84,
    });
    // Parent owns paddingRight: 16, view has no margin, spacing: 16 -> same 366.
    expect(
      simulateMargin({ ownMargin: 0, parentPadding: 16, spacing: 16 })
    ).toEqual({
      boxEnd: 382 - 16,
      addedRight: 84,
    });
    // Own margin already clears column slightly (6 pt away), spacing: 16 -> pushed 10 pt further to 366.
    expect(simulateMargin({ ownMargin: 90, spacing: 16 })).toEqual({
      boxEnd: 382 - 16,
      addedRight: 10,
    });
    // Own margin already further than spacing: 16 -> keeps its own 120 pt margin.
    expect(simulateMargin({ ownMargin: 120, spacing: 16 })).toEqual({
      boxEnd: 466 - 120,
      addedRight: 0,
    });
    // Without spacing, even with maximum edge mode, box ends at 382 and never overlaps the column.
    expect(
      simulateMargin({ ownMargin: 16, edges: { right: 'maximum' } })
    ).toEqual({
      boxEnd: 382,
      addedRight: 68,
    });
  });
});

describe('getTabBarEdge', () => {
  it('uses the vertical bar edge on the Duo closed or open in landscape, even without visible tabs', () => {
    expect(getTabBarEdge(fixtures.iPhoneDuoOuterPortrait)).toBe('right');
    expect(getTabBarEdge(fixtures.iPhoneDuoOuterPortraitWithTabBar)).toBe(
      'right'
    );
    expect(getTabBarEdge(fixtures.iPhoneDuoOuterLandscape)).toBe('left');
    expect(getTabBarEdge(fixtures.iPhoneDuoInnerLandscape)).toBe('right');
    expect(getTabBarEdge(fixtures.iPhoneDuoInnerBookFold)).toBe('right');
  });

  it('follows UIKit’s actual tab bar placement when reported', () => {
    expect(
      getTabBarEdge({
        ...fixtures.iPhoneDuoInnerLandscape,
        tabBarEdge: 'bottom',
        systemBars: [{ x: 250, y: 585, width: 451, height: 60 }],
      })
    ).toBe('bottom');
    expect(
      getTabBarEdge({
        ...fixtures.iPhoneDuoInnerLandscape,
        tabBarEdge: 'right',
      })
    ).toBe('right');
    expect(
      getTabBarEdge({
        ...fixtures.iPhoneDuoOuterPortrait,
        tabBarEdge: 'bottom',
      })
    ).toBe('bottom');
    expect(
      getTabBarEdge({
        ...fixtures.iPhoneDuoOuterPortrait,
        systemBars: [{ x: 80, y: 580, width: 300, height: 60 }],
      })
    ).toBe('bottom');
    expect(
      parseMetrics(
        JSON.stringify({
          ...fixtures.iPhoneDuoInnerLandscape,
          tabBarEdge: 'bottom',
        })
      )?.tabBarEdge
    ).toBe('bottom');
  });

  it('is the bottom without a vertical bar', () => {
    expect(getTabBarEdge(fixtures.iPhoneDuoInnerPortrait)).toBe('bottom');
    expect(getTabBarEdge(fixtures.iPhone18ProPortrait)).toBe('bottom');
    expect(getTabBarEdge(fixtures.pixel10Landscape)).toBe('bottom');
    expect(getTabBarEdge(null)).toBe('bottom');
  });

  it('is the top of an iPad window of regular width', () => {
    expect(getTabBarEdge(fixtures.iPadProFullScreen)).toBe('top');
    expect(getTabBarEdge(fixtures.iPadProWindow)).toBe('bottom');
  });

  it('reads the idiom and size class the native side reports', () => {
    const metrics = parseMetrics(
      JSON.stringify({
        width: 834,
        height: 1210,
        insets: { top: 32, right: 0, bottom: 20, left: 0 },
        idiom: 'pad',
        horizontalSizeClass: 'regular',
      })
    );
    expect(metrics).toMatchObject({
      idiom: 'pad',
      horizontalSizeClass: 'regular',
    });
    expect(getTabBarEdge(metrics)).toBe('top');
  });
});
