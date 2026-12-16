// The real components and hooks (not the Jest stand-in), on the path without a native view: measured from JS, as on
// the web. Host views are measured through `createNodeMock`.
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, props);
  const flatten = (style: unknown): unknown =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatten))
      : (style ?? undefined);
  return {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten,
      hairlineWidth: 1,
      absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0 },
    },
    Platform: { OS: 'web' },
    Dimensions: {
      get: () => ({ width: 0, height: 0 }),
      addEventListener: () => ({ remove() {} }),
    },
    I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true },
    ScrollView: {},
  };
});
jest.mock('react-native-safe-area-context', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const SafeAreaInsetsContext = createContext(null);
  const SafeAreaFrameContext = createContext(null);
  return {
    initialWindowMetrics: null,
    SafeAreaInsetsContext,
    SafeAreaFrameContext,
    useSafeAreaInsets: () => useContext(SafeAreaInsetsContext),
    useSafeAreaFrame: () => useContext(SafeAreaFrameContext),
  };
});

import { useState, type ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import {
  useSafeAreaFrame,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { GranularSafeAreaContext } from '../context';
import { fixtures } from '../fixtures';
import { buildRegions, type SystemBars } from '../geometry';
import { useSafeAreaDevice, useSafeAreaRegions, useSystemBars } from '../hooks';
import { SafeAreaScope } from '../SafeAreaScope';
import {
  SafeAreaView,
  useParentSafeArea,
  useSafeAreaStyle,
} from '../SafeAreaView';
import { shallowEqual } from '../selector';
import { GranularSafeAreaStore } from '../store';
import { SystemBackButton } from '../SystemBackButton';
import type { Rect } from '../types';

const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

const globals = globalThis as {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
  __DEV__?: boolean;
};
globals.IS_REACT_ACT_ENVIRONMENT = true;
globals.__DEV__ = true;

const duo = fixtures.iPhoneDuoOuterPortrait;
const SCREEN: Rect = { x: 0, y: 0, width: duo.width, height: duo.height };

/** Where each view is on screen, by test ID. Anything else fills the screen. */
let rects: Record<string, Rect> = {};
const mounted: ReactTestRenderer[] = [];

function render(element: ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element, {
      createNodeMock: (node) => {
        const testID = (node.props as { testID?: string }).testID;
        const rect = (testID && rects[testID]) || SCREEN;
        return { getBoundingClientRect: () => rect };
      },
    });
  });
  mounted.push(renderer);
  return renderer;
}

const hostByTestId = (tree: ReactTestRenderer, testID: string) =>
  tree.root.find(
    (node) => node.props.testID === testID && typeof node.type === 'string'
  );

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
  rects = {};
});

describe('SafeAreaScope', () => {
  it('gives react-native-safe-area-context the mocked frame and insets without remounting when mock toggles', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const seen = jest.fn();
    let mounts = 0;
    function ContextProbe() {
      const [id] = useState(() => ++mounts);
      seen({ id, insets: useSafeAreaInsets(), frame: useSafeAreaFrame() });
      return null;
    }
    const tree = render(
      <SafeAreaScope mock={duo}>
        <ContextProbe />
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith({
      id: 1,
      insets: duo.insets,
      frame: SCREEN,
    });
    act(() =>
      tree.update(
        <SafeAreaScope mock={null}>
          <ContextProbe />
        </SafeAreaScope>
      )
    );
    expect(seen).toHaveBeenLastCalledWith({
      id: 1,
      insets: null,
      frame: null,
    });
    expect(mounts).toBe(1);
    warn.mockRestore();
  });

  it('reports where the tab bar in the side column ends for its mock, with or without the tabs', () => {
    const seen = jest.fn();
    function TabBarProbe() {
      seen(useSystemBars((bars) => bars.tabBar.bottom));
      return null;
    }
    const scope = (mock: Parameters<typeof SafeAreaScope>[0]['mock']) => (
      <SafeAreaScope mock={mock}>
        <TabBarProbe />
      </SafeAreaScope>
    );
    const tree = render(scope(fixtures.iPhoneDuoOuterPortraitWithTabBar));
    expect(seen).toHaveBeenLastCalledWith(654);
    act(() => tree.update(scope(fixtures.iPhoneDuoOuterPortrait)));
    expect(seen).toHaveBeenLastCalledWith(654);
    act(() =>
      tree.update(scope(fixtures.iPhoneDuoOuterLandscapeCameraAtBottom))
    );
    expect(seen).toHaveBeenLastCalledWith(384);
    act(() => tree.update(scope(fixtures.iPhoneDuoInnerPortrait)));
    expect(seen).toHaveBeenLastCalledWith(null);
  });

  it('sets defaults for the views inside', () => {
    const tree = render(
      <SafeAreaScope mock={duo} defaults={{ edges: ['right'], spacing: 16 }}>
        <SafeAreaView testID="view" style={{ paddingRight: 16 }} />
      </SafeAreaScope>
    );
    expect(hostByTestId(tree, 'view').props.style).toEqual([
      { paddingRight: 16 },
      { paddingRight: 100 },
    ]);
  });

  it('breaks bands down only while refine is on', () => {
    rects = { middle: { x: 0, y: 300, width: duo.width, height: 44 } };
    const scope = (refine: boolean) => (
      <SafeAreaScope mock={duo} refine={refine}>
        <SafeAreaView testID="middle" tracking="regions" edges={['right']} />
      </SafeAreaScope>
    );
    const tree = render(scope(true));
    // Nothing to avoid there: no padding is added.
    expect(hostByTestId(tree, 'middle').props.style).toBeUndefined();
    act(() => tree.update(scope(false)));
    expect(hostByTestId(tree, 'middle').props.style).toEqual([
      undefined,
      { paddingRight: 84 },
    ]);
  });

  it('draws the debug overlay inside itself without a store prop', () => {
    const tree = render(<SafeAreaScope mock={duo} debug />);
    const caption = tree.root.findAll(
      (node) =>
        (node.type as unknown) === 'Text' &&
        typeof node.props.children === 'string' &&
        node.props.children.includes('regions ·')
    );
    expect(caption).toHaveLength(1);
    expect(caption[0]!.props.children).toBe(
      `${buildRegions(duo).length} regions · 466×678`
    );
  });
});

describe('SafeAreaView', () => {
  it('turns listed edges to maximum with spacing, and keeps explicit additive edges', () => {
    const tree = render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView
          testID="maximum"
          edges={['right']}
          spacing={16}
          style={{ paddingRight: 16 }}
        />
        <SafeAreaView
          testID="additive"
          edges={{ right: 'additive' }}
          spacing={16}
          style={{ paddingRight: 16 }}
        />
      </SafeAreaScope>
    );
    expect(hostByTestId(tree, 'maximum').props.style).toEqual([
      { paddingRight: 16 },
      { paddingRight: 100 },
    ]);
    expect(hostByTestId(tree, 'additive').props.style).toEqual([
      { paddingRight: 16 },
      { paddingRight: 116 },
    ]);
  });

  it('avoids only the regions it overlaps with granular, true or dynamic', () => {
    rects = {
      bands: { x: 0, y: 300, width: duo.width, height: 44 },
      granular: { x: 0, y: 300, width: duo.width, height: 44 },
      dynamic: { x: 0, y: 300, width: duo.width, height: 44 },
      top: { x: 0, y: 0, width: duo.width, height: 44 },
    };
    const tree = render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView testID="bands" edges={['right']} />
        <SafeAreaView testID="granular" edges={['right']} tracking="regions" />
        <SafeAreaView testID="dynamic" edges={['right']} tracking="dynamic" />
        <SafeAreaView testID="top" edges={['right']} tracking="dynamic" />
      </SafeAreaScope>
    );
    const right = (testID: string) =>
      (
        hostByTestId(tree, testID).props.style as
          [unknown, { paddingRight?: number }] | undefined
      )?.[1]?.paddingRight ?? 0;
    expect(right('bands')).toBe(84);
    expect(right('granular')).toBe(0);
    expect(right('dynamic')).toBe(0);
    expect(right('top')).toBe(84);
  });

  it('levels a granular header row in the Duo inner portrait top band and keeps views padded below the band full width', () => {
    const inner = fixtures.iPhoneDuoInnerPortrait;
    const innerScreen: Rect = {
      x: 0,
      y: 0,
      width: inner.width,
      height: inner.height,
    };
    rects = {
      scope: innerScreen,
      levelRow: { x: 0, y: 24, width: inner.width, height: 48 },
      levelRowSpaced: { x: 0, y: 24, width: inner.width, height: 48 },
      paddedBelow: { x: 0, y: 0, width: inner.width, height: 138 },
      paddedBelowSpaced: { x: 0, y: 0, width: inner.width, height: 138 },
      offsetPadded: { x: 0, y: 0, width: inner.width, height: 138 },
    };
    const styleProbeSeen = jest.fn();
    function StyledHeader() {
      const safeArea = useSafeAreaStyle({
        tracking: 'regions',
        edges: ['left', 'right'],
        spacing: 16,
        style: { paddingTop: 90, paddingHorizontal: 16 },
      });
      styleProbeSeen(safeArea);
      return (
        <SafeAreaView
          testID="paddedBelow"
          tracking="regions"
          edges={['left', 'right']}
          style={{ paddingTop: 90, paddingHorizontal: 16 }}
        >
          {safeArea.probe}
        </SafeAreaView>
      );
    }

    const tree = render(
      <SafeAreaScope testID="scope" mock={inner}>
        <SafeAreaView
          testID="levelRow"
          tracking="regions"
          edges={['left', 'right']}
          style={{ paddingHorizontal: 16 }}
        />
        <SafeAreaView
          testID="levelRowSpaced"
          tracking="regions"
          edges={['left', 'right']}
          spacing={16}
          style={{ paddingHorizontal: 16 }}
        />
        <StyledHeader />
        <SafeAreaView
          testID="paddedBelowSpaced"
          tracking="regions"
          edges={['left', 'right']}
          spacing={16}
          style={{ paddingTop: 90, paddingHorizontal: 16 }}
        />
        <SafeAreaView
          testID="offsetPadded"
          tracking="regions"
          mode="offset"
          edges={['left', 'right']}
          style={{ paddingTop: 90 }}
        />
      </SafeAreaScope>
    );

    // Header row leveled at `sharedTopBand.center - 24` stops at `sharedTopBand.right + 16 = 160`, and starts 16 pt
    // past the rounded corner UIKit's top bar region keeps clear of on the left.
    expect(hostByTestId(tree, 'levelRow').props.style).toEqual([
      { paddingHorizontal: 16 },
      { paddingRight: 160, paddingLeft: 32 },
    ]);
    expect(hostByTestId(tree, 'levelRowSpaced').props.style).toEqual([
      { paddingHorizontal: 16 },
      { paddingRight: 160, paddingLeft: 32 },
    ]);
    // Views padded below the 82 pt band keep their full width (both additive and with spacing).
    expect(hostByTestId(tree, 'paddedBelow').props.style).toEqual({
      paddingTop: 90,
      paddingHorizontal: 16,
    });
    expect(hostByTestId(tree, 'paddedBelowSpaced').props.style).toEqual({
      paddingTop: 90,
      paddingHorizontal: 16,
    });
    // `useSafeAreaStyle` in padding mode passes its own padding to the probe and keeps full width too.
    expect(styleProbeSeen).toHaveBeenLastCalledWith(
      expect.objectContaining({
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
        style: null,
      })
    );
    // In offset mode, the box itself sits at y = 0..138 and still shifts sideways: by the 144 pt cluster, less the
    // 16 pt it moves in from the corner on the other side, which a full-width box can't clear both of.
    expect(hostByTestId(tree, 'offsetPadded').props.style).toEqual([
      { paddingTop: 90 },
      { transform: [{ translateX: -128 }, { translateY: 0 }] },
    ]);
  });

  it('recomputes corner avoidance when a SafeAreaView changes its own top padding', () => {
    const inner = fixtures.iPhoneDuoInnerPortrait;
    rects = {
      scope: { x: 0, y: 0, width: inner.width, height: inner.height },
      row: { x: 0, y: 0, width: inner.width, height: 138 },
    };
    const renderRow = (paddingTop: number) => (
      <SafeAreaScope testID="scope" mock={inner}>
        <SafeAreaView
          testID="row"
          tracking="regions"
          edges={['left', 'right']}
          style={{ paddingTop, paddingHorizontal: 16 }}
        />
      </SafeAreaScope>
    );
    const tree = render(renderRow(24));
    expect(hostByTestId(tree, 'row').props.style).toEqual([
      { paddingTop: 24, paddingHorizontal: 16 },
      { paddingRight: 160, paddingLeft: 32 },
    ]);
    act(() => tree.update(renderRow(90)));
    expect(hostByTestId(tree, 'row').props.style).toEqual({
      paddingTop: 90,
      paddingHorizontal: 16,
    });
  });

  it('gives function children its insets and a style helper, and useParentSafeArea the same', () => {
    const seen = jest.fn();
    function Child() {
      const parent = useParentSafeArea({ paddingHorizontal: 16 });
      seen({ hook: parent });
      return null;
    }
    render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView mode="none" edges={['right', 'bottom']} spacing={16}>
          {({ insets, style }) => {
            seen({
              render: {
                insets,
                content: style({ paddingHorizontal: 16 }),
                margin: style({ marginBottom: 8 }, { mode: 'margin' }),
                bottomOnly: style(undefined, { edges: ['bottom'] }),
              },
            });
            return <Child />;
          }}
        </SafeAreaView>
      </SafeAreaScope>
    );
    const insets = { top: 0, right: 100, bottom: 50, left: 0 };
    expect(seen).toHaveBeenCalledWith({
      render: {
        insets,
        content: { paddingRight: 100, paddingBottom: 50 },
        margin: { marginRight: 100, marginBottom: 50 },
        bottomOnly: { paddingBottom: 50 },
      },
    });
    expect(seen).toHaveBeenLastCalledWith({
      hook: { insets, style: { paddingRight: 100, paddingBottom: 50 } },
    });
  });

  it('leaves nothing for the content to apply when the view applied its insets itself', () => {
    const seen = jest.fn();
    function Content({ name }: { name: string }) {
      seen(name, useParentSafeArea({ paddingHorizontal: 16 }));
      return null;
    }
    const insets = { top: 0, right: 84, bottom: 0, left: 0 };
    render(
      <SafeAreaScope mock={duo}>
        <SafeAreaView edges={['right']}>
          {({ insets: given, style }) => {
            seen('padding child', { insets: given, style: style() });
            return <Content name="padding" />;
          }}
        </SafeAreaView>
        <SafeAreaView edges={['right']} mode="margin">
          <Content name="margin" />
        </SafeAreaView>
        <SafeAreaView edges={['right']} mode="none">
          <Content name="none" />
        </SafeAreaView>
      </SafeAreaScope>
    );
    const last = (name: string) =>
      seen.mock.calls.filter((call) => call[0] === name).at(-1)![1];
    // The insets say what the view applied, and there's no style to apply them again.
    expect(last('padding child')).toEqual({ insets, style: null });
    expect(last('padding')).toEqual({ insets, style: null });
    expect(last('margin')).toEqual({ insets, style: null });
    // A view that leaves them to its content.
    expect(last('none')).toEqual({ insets, style: { paddingRight: 100 } });
  });

  it('gives no insets outside a SafeAreaView and keeps stable references across re-renders', () => {
    const seen = jest.fn();
    function Child({ tick: _tick }: { tick: number }) {
      seen(useParentSafeArea({ paddingTop: 4 }));
      return null;
    }
    const tree = render(<Child tick={0} />);
    act(() => tree.update(<Child tick={1} />));
    expect(seen).toHaveBeenCalledTimes(2);
    expect(seen.mock.calls[0]![0]).toBe(seen.mock.calls[1]![0]);
    expect(seen).toHaveBeenLastCalledWith({
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      style: null,
    });
  });

  it('takes a region other views avoid with accessory, and gives it back when turned off or unmounted', () => {
    rects = {
      accessory: { x: 12, y: 600, width: 442, height: 78 },
      content: { x: 0, y: 0, width: duo.width, height: duo.height },
    };
    const kinds = jest.fn();
    function Regions() {
      const regions = useSafeAreaRegions();
      kinds(regions.filter((region) => region.kind === 'accessory'));
      return null;
    }
    const scope = (accessory: boolean | 'top' | undefined, show = true) => (
      <SafeAreaScope mock={duo}>
        <Regions />
        {show ? (
          <SafeAreaView
            testID="accessory"
            accessory={accessory}
            mode="none"
            edges={[]}
          />
        ) : null}
      </SafeAreaScope>
    );
    const tree = render(scope(true));
    expect(kinds).toHaveBeenLastCalledWith([
      expect.objectContaining({
        kind: 'accessory',
        edge: 'bottom',
        frame: rects.accessory,
      }),
    ]);
    // An edge of its own.
    act(() => tree.update(scope('top')));
    expect(kinds).toHaveBeenLastCalledWith([
      expect.objectContaining({ kind: 'accessory', edge: 'top' }),
    ]);
    act(() => tree.update(scope(false)));
    expect(kinds).toHaveBeenLastCalledWith([]);
    act(() => tree.update(scope(true)));
    expect(kinds.mock.lastCall![0]).toHaveLength(1);
    act(() => tree.update(scope(true, false)));
    expect(kinds).toHaveBeenLastCalledWith([]);
    // The prop isn't passed on to the view.
    act(() => tree.update(scope(true)));
    expect(hostByTestId(tree, 'accessory').props.accessory).toBeUndefined();
  });

  it('measures again when the regions change, not when only the rest of the metrics do', () => {
    const store = new GranularSafeAreaStore(
      () => SCREEN,
      () => {}
    );
    store.publish(buildRegions(duo), duo);
    let reads = 0;
    rects = {};
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <GranularSafeAreaContext.Provider value={store}>
          <SafeAreaView testID="view" edges={['right']} />
        </GranularSafeAreaContext.Provider>,
        {
          createNodeMock: () => ({
            getBoundingClientRect: () => {
              reads++;
              return SCREEN;
            },
          }),
        }
      );
    });
    mounted.push(renderer);
    const before = reads;
    const updated = { ...duo, systemVersion: '27.3' };
    act(() => store.publish(buildRegions(updated), updated));
    expect(store.getSnapshot().device.systemVersion).toBe('27.3');
    expect(reads).toBe(before);
    const pro = fixtures.iPhone18ProPortrait;
    act(() => store.publish(buildRegions(pro), pro));
    expect(reads).toBeGreaterThan(before);
  });

  it('passes its host view to every kind of ref, and calls a ref callback cleanup instead of the ref with null', () => {
    const events: string[] = [];
    const withCleanup = (node: unknown) => {
      events.push(node ? 'attach' : 'null');
      return () => {
        events.push('cleanup');
      };
    };
    const plain = jest.fn();
    const object: { current: unknown } = { current: null };
    const tree = render(
      <>
        <SafeAreaView testID="cleanup" ref={withCleanup} />
        <SafeAreaView testID="plain" ref={plain} />
        <SafeAreaView testID="object" ref={object as never} />
      </>
    );
    expect(events).toEqual(['attach']);
    expect(plain).toHaveBeenCalledWith(
      expect.objectContaining({ getBoundingClientRect: expect.any(Function) })
    );
    expect(object.current).toEqual(
      expect.objectContaining({ getBoundingClientRect: expect.any(Function) })
    );
    act(() => tree.unmount());
    expect(events).toEqual(['attach', 'cleanup']);
    expect(plain).toHaveBeenLastCalledWith(null);
    expect(object.current).toBeNull();
  });

  it('keeps the padding of a view sized by its content instead of chasing it, and warns', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let renderer: ReactTestRenderer | undefined;
    const paddingRight = () => {
      const style = renderer?.root.find(
        (node) => node.props.testID === 'pill' && typeof node.type === 'string'
      ).props.style;
      const last = Array.isArray(style) ? style[style.length - 1] : undefined;
      return (last as { paddingRight?: number } | undefined)?.paddingRight ?? 0;
    };
    act(() => {
      renderer = create(
        <SafeAreaScope mock={duo}>
          <SafeAreaView testID="pill" tracking="regions" edges={['right']} />
        </SafeAreaScope>,
        {
          createNodeMock: (node) => ({
            getBoundingClientRect: () =>
              (node.props as { testID?: string }).testID === 'pill'
                ? { x: 330, y: 40, width: 60 + paddingRight(), height: 30 }
                : SCREEN,
          }),
        }
      );
    });
    mounted.push(renderer!);
    expect(paddingRight()).toBe(8);
    // Grown by its padding, it overlaps the cluster by 16 now.
    const pill = hostByTestId(renderer!, 'pill');
    act(() => pill.props.onLayout({ nativeEvent: { layout: {} } }));
    expect(paddingRight()).toBe(8);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('sized by its content');
    warn.mockRestore();
  });

  it('keeps the padding of a useSafeAreaStyle root sized by its content instead of chasing it', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let padding = 0;
    function Pill() {
      const safeArea = useSafeAreaStyle({
        tracking: 'regions',
        edges: ['right'],
      });
      padding =
        (safeArea.style as { paddingRight?: number } | null)?.paddingRight ?? 0;
      return safeArea.probe;
    }
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(
        <SafeAreaScope mock={duo}>
          <Pill />
        </SafeAreaScope>,
        {
          createNodeMock: (node) => ({
            getBoundingClientRect: () =>
              (node.props as { importantForAccessibility?: string })
                .importantForAccessibility === 'no-hide-descendants'
                ? { x: 330, y: 40, width: 60 + padding, height: 30 }
                : SCREEN,
          }),
        }
      );
    });
    mounted.push(renderer!);
    expect(padding).toBe(8);
    const probe = renderer!.root.find(
      (node) =>
        typeof node.type === 'string' &&
        node.props.importantForAccessibility === 'no-hide-descendants'
    );
    act(() => probe.props.onLayout({ nativeEvent: { layout: {} } }));
    expect(padding).toBe(8);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('only holds the insets of a view that applies them as padding: one that leaves them to its content follows', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    // Something else grows the view by exactly what it reported, as a content-sized one would grow by its padding.
    let reported = 0;
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(
        <SafeAreaScope mock={duo}>
          <SafeAreaView
            testID="pill"
            tracking="regions"
            mode="none"
            edges={['right']}
            onInsetsChange={(insets) => {
              reported = insets.right;
            }}
          />
        </SafeAreaScope>,
        {
          createNodeMock: (node) => ({
            getBoundingClientRect: () =>
              (node.props as { testID?: string }).testID === 'pill'
                ? { x: 330, y: 40, width: 60 + reported, height: 30 }
                : SCREEN,
          }),
        }
      );
    });
    mounted.push(renderer!);
    expect(reported).toBe(8);
    const pill = hostByTestId(renderer!, 'pill');
    act(() => pill.props.onLayout({ nativeEvent: { layout: {} } }));
    expect(reported).toBe(16);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('measures useSafeAreaStyle with granular dynamic like a SafeAreaView', () => {
    rects = {};
    let result!: ReturnType<typeof useSafeAreaStyle>;
    function Button() {
      result = useSafeAreaStyle({
        edges: ['right'],
        tracking: 'dynamic',
        spacing: 16,
        style: { paddingRight: 16 },
      });
      return result.probe;
    }
    render(
      <SafeAreaScope mock={duo}>
        <Button />
      </SafeAreaScope>
    );
    // A full-screen probe overlaps the status cluster in the column.
    expect(result.insets.right).toBe(100);
    expect(result.style).toEqual({ paddingRight: 100 });
  });
});

describe('SystemBackButton', () => {
  it('calls function children with whether the system shows its button', () => {
    const children = jest.fn((shown: boolean) => <mine-header back={!shown} />);
    const tree = render(
      <SafeAreaScope mock={duo}>
        <SystemBackButton onPress={() => {}} keepSpace>
          {children}
        </SystemBackButton>
      </SafeAreaScope>
    );
    expect(children).toHaveBeenLastCalledWith(true);
    expect(tree.root.findByType('mine-header' as never).props.back).toBe(false);

    const outside = render(
      <SafeAreaScope mock={fixtures.iPhone18ProPortrait}>
        <SystemBackButton onPress={() => {}}>{children}</SystemBackButton>
      </SafeAreaScope>
    );
    expect(children).toHaveBeenLastCalledWith(false);
    expect(outside.root.findByType('mine-header' as never).props.back).toBe(
      true
    );
  });
});

describe('useSafeAreaDevice and useSystemBars', () => {
  function storeWith(metrics = fixtures.iPhoneDuoOuterPortraitWithTabBar) {
    const store = new GranularSafeAreaStore(
      () => null,
      () => {}
    );
    store.publish(buildRegions(metrics), metrics);
    return store;
  }

  it('re-renders only when what an inline selector picks changes', () => {
    const store = storeWith();
    const renders = jest.fn();
    function Probe() {
      const picked = useSystemBars((bars) => ({
        edge: bars.tabBar.edge,
        inset: bars.bottomBarInset,
      }));
      const posture = useSafeAreaDevice((device) => device.posture);
      renders({ ...picked, posture });
      return null;
    }
    render(
      <GranularSafeAreaContext.Provider value={store}>
        <Probe />
      </GranularSafeAreaContext.Provider>
    );
    expect(renders).toHaveBeenCalledTimes(1);
    expect(renders).toHaveBeenLastCalledWith({
      edge: 'right',
      inset: 24,
      posture: 'folded',
    });

    // A back button changes the controls strip, which neither selector picks.
    act(() => {
      const id = store.createBackButtonId();
      store.registerBackButton(id, {
        onPress: () => {},
        icon: 'back',
        accessibilityLabel: 'Back',
        enabled: true,
        inWindow: true,
      });
    });
    expect(renders).toHaveBeenCalledTimes(1);

    const withInset = {
      ...fixtures.iPhoneDuoOuterPortraitWithTabBar,
      bottomBarInset: 21,
    };
    act(() => store.publish(buildRegions(withInset), withInset));
    expect(renders).toHaveBeenCalledTimes(2);
    expect(renders).toHaveBeenLastCalledWith({
      edge: 'right',
      inset: 21,
      posture: 'folded',
    });
  });

  it('keeps the tab bar bottom line through a push and a swipe back, without re-rendering', () => {
    const layout = fixtures.iPhoneDuoInnerLandscape;
    const platter = { x: 879, y: 483, width: 48, height: 162 };
    const tabs = {
      ...layout,
      systemBars: [platter],
      barContainersVisible: true,
      barItemsKnown: true,
      tabBarEdge: 'right' as const,
      tabBarFrame: platter,
    };
    const store = storeWith(tabs);
    const renders = jest.fn();
    function Probe() {
      renders(useSystemBars((bars) => bars.tabBar.bottom));
      return null;
    }
    render(
      <GranularSafeAreaContext.Provider value={store}>
        <Probe />
      </GranularSafeAreaContext.Provider>
    );
    expect(renders).toHaveBeenLastCalledWith(645);

    const steps = [
      // The tabs slide out with their screen, the pushed screen has none, and a swipe back lays the incoming tabs
      // out along the bottom until their screen reaches the column.
      { ...tabs, tabBarFrame: { ...platter, x: 594 } },
      { ...layout, tabBarFrame: null },
      {
        ...layout,
        systemBars: [{ x: 0, y: 586, width: 666, height: 83 }],
        barContainersVisible: true,
        tabBarEdge: 'bottom' as const,
        tabBarFrame: { x: -285, y: 586, width: 951, height: 83 },
        tabBarInTransition: true,
      },
      tabs,
    ];
    for (const metrics of steps) {
      act(() => store.publish(buildRegions(metrics), metrics));
      expect(store.getSnapshot().systemBars.tabBar.bottom).toBe(645);
    }
    expect(renders).toHaveBeenCalledTimes(1);
  });

  it('gives the same objects without a selector while nothing changes', () => {
    const store = storeWith();
    const bars = jest.fn();
    const devices = jest.fn();
    function Probe() {
      bars(useSystemBars());
      devices(useSafeAreaDevice());
      return null;
    }
    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <Probe />
      </GranularSafeAreaContext.Provider>
    );
    act(() =>
      tree.update(
        <GranularSafeAreaContext.Provider value={store}>
          <Probe />
        </GranularSafeAreaContext.Provider>
      )
    );
    expect(bars.mock.calls[0]![0]).toBe(bars.mock.lastCall![0]);
    expect(devices.mock.calls[0]![0]).toBe(devices.mock.lastCall![0]);
    expect(bars.mock.lastCall![0]).toBe(store.getSnapshot().systemBars);
    expect((bars.mock.lastCall![0] as SystemBars).controls).not.toHaveProperty(
      'bottomBarInset'
    );
    expect(devices.mock.lastCall![0]).toBe(store.getSnapshot().device);
  });

  it('takes a custom isEqual, and a selector that changes between renders', () => {
    const store = storeWith(fixtures.iPhoneDuoInnerPortrait);
    const seen = jest.fn();
    let setField!: (field: 'type' | 'posture') => void;
    function Probe() {
      const [field, set] = useState<'type' | 'posture'>('type');
      setField = set;
      seen(
        useSafeAreaDevice(
          (device) => ({ value: device[field] }),
          (a, b) => a.value === b.value
        )
      );
      return null;
    }
    render(
      <GranularSafeAreaContext.Provider value={store}>
        <Probe />
      </GranularSafeAreaContext.Provider>
    );
    expect(seen).toHaveBeenLastCalledWith({ value: 'foldable' });
    act(() => setField('posture'));
    expect(seen).toHaveBeenLastCalledWith({ value: 'unfolded' });
    const calls = seen.mock.calls.length;
    act(() =>
      store.publish(
        buildRegions(fixtures.iPhoneDuoInnerLandscape),
        fixtures.iPhoneDuoInnerLandscape
      )
    );
    expect(seen.mock.calls.length).toBe(calls);
    act(() =>
      store.publish(
        buildRegions(fixtures.iPhoneDuoInnerBookFold),
        fixtures.iPhoneDuoInnerBookFold
      )
    );
    expect(seen).toHaveBeenLastCalledWith({ value: 'half-opened' });
  });
});

describe('shallowEqual', () => {
  it('compares plain objects and arrays one level deep', () => {
    const shared = { x: 1 };
    expect(shallowEqual(1, 1)).toBe(true);
    expect(shallowEqual(NaN, NaN)).toBe(true);
    expect(shallowEqual(null, null)).toBe(true);
    expect(shallowEqual(null, {})).toBe(false);
    expect(shallowEqual('a', 'b')).toBe(false);
    expect(shallowEqual({ a: 1, b: shared }, { a: 1, b: shared })).toBe(true);
    expect(shallowEqual({ a: 1, b: { x: 1 } }, { a: 1, b: { x: 1 } })).toBe(
      false
    );
    expect(shallowEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(shallowEqual({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(
      false
    );
    expect(shallowEqual([1, shared], [1, shared])).toBe(true);
    expect(shallowEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(shallowEqual([1], { 0: 1 } as unknown)).toBe(false);
    expect(shallowEqual(new Date(0), new Date(0))).toBe(false);
  });
});

declare global {
  namespace React.JSX {
    interface IntrinsicElements {
      'mine-header': { back: boolean };
    }
  }
}

test('scope adding defaults should preserve child state', () => {
  let mounts = 0;
  function Child() {
    useState(() => ++mounts);
    return null;
  }
  const el = (set: boolean) => (
    <SafeAreaScope
      mock={duo}
      defaults={set ? { tracking: 'regions' } : undefined}
    >
      <Child />
    </SafeAreaScope>
  );
  const tree = render(el(false));
  act(() => tree.update(el(true)));
  expect(mounts).toBe(1);
});
test('web avoidUnderlying does not collide with self', () => {
  const store = new GranularSafeAreaStore(
    () => SCREEN,
    () => {}
  );
  store.publish(buildRegions(duo), duo);
  const cb = jest.fn();
  let tree!: ReactTestRenderer;
  const node = {
    getBoundingClientRect: () => ({ x: 100, y: 300, width: 44, height: 44 }),
    compareDocumentPosition: () => 0,
  };
  act(() => {
    tree = create(
      <GranularSafeAreaContext.Provider value={store}>
        <SafeAreaView
          accessory="bottom"
          avoidUnderlying
          mode="none"
          onInsetsChange={cb}
        />
      </GranularSafeAreaContext.Provider>,
      { createNodeMock: () => node }
    );
  });
  mounted.push(tree);
  act(() => store.invalidateLayout());
  expect(cb.mock.lastCall[0].bottom).toBe(0);
});
test('moving a scope and a dynamic element together leaves relative position unchanged', () => {
  const provider = { x: 0, y: 0, width: 466, height: 678 };
  const store = new GranularSafeAreaStore(
    () => ({ ...provider }),
    () => {}
  );
  store.publish(buildRegions(duo), duo);
  const cb = jest.fn();
  rects.row = { x: 380, y: 240, width: 60, height: 40 };
  const tree = render(
    <GranularSafeAreaContext.Provider value={store}>
      <SafeAreaView
        testID="row"
        tracking="dynamic"
        edges={['right']}
        onInsetsChange={cb}
      />
    </GranularSafeAreaContext.Provider>
  );
  provider.y -= 150;
  rects.row.y -= 150;
  act(() => hostByTestId(tree, 'row').props.onLayout({}));
  expect(cb.mock.lastCall[0].right).toBe(0);
});
test('accessory reports final web offset without extraneous layout', () => {
  const store = new GranularSafeAreaStore(
    () => SCREEN,
    () => {}
  );
  store.publish(buildRegions(duo), duo);
  rects.pill = { x: 390, y: 20, width: 60, height: 40 };
  const tree = render(
    <GranularSafeAreaContext.Provider value={store}>
      <SafeAreaView
        testID="pill"
        mode="offset"
        accessory="right"
        tracking="regions"
      />
    </GranularSafeAreaContext.Provider>
  );
  expect(
    hostByTestId(tree, 'pill').props.style[1].transform[0].translateX
  ).toBe(-68);
  expect(
    store.getSnapshot().regions.find((r) => r.kind === 'accessory')?.frame.x
  ).toBe(322);
});

test('logical padding follows the direction inherited from safe-area scopes and views', () => {
  const tree = render(
    <SafeAreaScope mock={duo} style={{ direction: 'rtl' }}>
      <SafeAreaView
        testID="outer"
        style={{ paddingStart: 16 }}
        edges={['right']}
      />
      <SafeAreaView mode="none" style={{ direction: 'ltr' }}>
        <SafeAreaView
          testID="inner"
          style={{ paddingEnd: 12 }}
          edges={['right']}
        />
      </SafeAreaView>
    </SafeAreaScope>
  );
  expect(hostByTestId(tree, 'outer').props.style[1]).toEqual({
    paddingStart: 100,
  });
  expect(hostByTestId(tree, 'inner').props.style[1]).toEqual({
    paddingEnd: 96,
  });
});

test('a web scope without a safe-area-context provider projects the live browser insets', () => {
  const browser = globalThis as { window?: unknown; document?: unknown };
  const previous = { window: browser.window, document: browser.document };
  let resize!: () => void;
  let top = 40;
  const remove = jest.fn();
  browser.window = {
    innerWidth: 466,
    innerHeight: 678,
    addEventListener: (_: string, cb: () => void) => {
      resize = cb;
    },
    removeEventListener: jest.fn(),
    getComputedStyle: () => ({ paddingTop: top + 'px' }),
  };
  browser.document = {
    body: { appendChild: jest.fn(), removeChild: remove },
    createElement: () => ({ style: {} }),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  };
  try {
    rects.scope = { x: 0, y: 10, width: 466, height: 640 };
    rects.row = { x: 0, y: 10, width: 466, height: 640 };
    const tree = render(
      <SafeAreaScope testID="scope">
        <SafeAreaView testID="row" edges={['top']} />
      </SafeAreaScope>
    );
    const padding = () => hostByTestId(tree, 'row').props.style[1].paddingTop;
    expect(padding()).toBe(30);
    top = 24;
    act(() => resize());
    expect(padding()).toBe(14);
    act(() => tree.unmount());
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    Object.assign(browser, previous);
  }
});
