jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, props);
  return { View: host('View'), Pressable: host('Pressable') };
});
jest.mock('react-native-safe-area-context', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const SafeAreaInsetsContext = createContext(null);
  const SafeAreaFrameContext = createContext(null);
  return {
    SafeAreaInsetsContext,
    SafeAreaFrameContext,
    useSafeAreaInsets: () => useContext(SafeAreaInsetsContext),
    useSafeAreaFrame: () => useContext(SafeAreaFrameContext),
  };
});

import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as jestEntry from '../jest';
import {
  AnimatedSafeAreaView,
  checkDiagnostics,
  fixtures,
  getDiagnostics,
  getSystemHeaderItems,
  mockSafeAreaMetrics,
  SafeAreaDebugOverlay,
  SafeAreaDefaults,
  SafeAreaScope,
  SafeAreaView,
  ScrollEdgeBleed,
  SystemBackButton,
  useParentSafeArea,
  useSafeAreaDevice,
  useSafeAreaDiagnostics,
  useSafeAreaFrame,
  useSafeAreaInsets,
  useSafeAreaInsetsFor,
  useSafeAreaRegions,
  useSafeAreaStyle,
  useSystemBars,
  useSystemHeaderItems,
  type EdgeInsets,
  type SafeAreaDeviceInfo,
  type SystemBars,
} from '../jest';

// react-test-renderer is deprecated, but it's the lightest way to run hooks in Jest here.
const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    // React DOM's server renderer, about the host views this file mocks React Native's with.
    if (String(args[0]).includes('is using incorrect casing')) return;
    consoleError(...args);
  });
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: ReactTestRenderer[] = [];

function render(element: React.ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  mounted.push(renderer);
  return renderer;
}

const hostByTestId = (tree: ReactTestRenderer, testID: string) =>
  tree.root.find(
    (node) => node.props.testID === testID && typeof node.type === 'string'
  );

function Probe({ onRender }: { onRender: (value: unknown) => void }) {
  const { edge, controls } = useSystemBars((bars) => ({
    edge: bars.tabBar.edge,
    controls: bars.controls?.edge ?? null,
  }));
  const { type, posture } = useSafeAreaDevice((device) => ({
    type: device.type,
    posture: device.posture,
  }));
  onRender({
    edge,
    controls,
    header: useSafeAreaInsetsFor(
      { top: 0, height: 56 },
      { tracking: 'regions' }
    ).right,
    deviceType: type,
    devicePosture: posture,
  });
  return null;
}

const navigation = { setOptions: jest.fn() };

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
  mockSafeAreaMetrics(null);
  navigation.setOptions.mockClear();
});

describe('the Jest mock', () => {
  it('has nothing to avoid by default', () => {
    const seen = jest.fn();
    render(<Probe onRender={seen} />);
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'bottom',
      controls: null,
      header: 0,
      deviceType: 'unknown',
      devicePosture: 'standard',
    });
  });

  it('lays out for a fixture in a scope', () => {
    const seen = jest.fn();
    render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
        <Probe onRender={seen} />
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'right',
      controls: 'right',
      header: 84,
      deviceType: 'foldable',
      devicePosture: 'folded',
    });
  });

  it('lays out for a fixture everywhere with mockSafeAreaMetrics', () => {
    mockSafeAreaMetrics(fixtures.iPadProFullScreen);
    const seen = jest.fn();
    render(<Probe onRender={seen} />);
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({
        edge: 'top',
        deviceType: 'tablet',
        devicePosture: 'standard',
      })
    );
  });

  it('provides a useSafeAreaDiagnostics stand-in with the same report shape', async () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoInnerBookFold);
    const onCheck = jest.fn();
    let diag!: ReturnType<typeof useSafeAreaDiagnostics>;
    function DiagProbe() {
      diag = useSafeAreaDiagnostics({ onCheck });
      return null;
    }
    render(<DiagProbe />);
    const initialCheckNow = diag.checkNow;
    expect(diag.report).toBeNull();
    expect(diag.fallbackActive).toBe(false);
    let result!: Awaited<ReturnType<typeof diag.checkNow>>;
    await act(async () => {
      result = await diag.checkNow();
    });
    expect(diag.report).toBe(result);
    expect(diag.checkNow).toBe(initialCheckNow);
    expect(result).toMatchObject({
      ok: true,
      reason: null,
      fallbackToBands: false,
      checks: [],
      failedChecks: [],
    });
    expect(result.device).toMatchObject({
      type: 'foldable',
      posture: 'half-opened',
      fold: { active: true },
    });
    expect(result.regions.length).toBeGreaterThan(0);
    expect(typeof result.summary).toBe('string');
    expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    expect(onCheck).toHaveBeenCalledWith(result);

    // The same report type as checkDiagnostics.
    const checked = checkDiagnostics(null);
    expect(Object.keys(checked).sort()).toEqual(
      Object.keys(result)
        .filter((key) => key !== 'diagnostics')
        .sort()
    );
    await expect(getDiagnostics()).resolves.toBeNull();
  });

  it('says views avoid whole bands where the mocked OS only has them, as the real hook does', async () => {
    mockSafeAreaMetrics({
      ...fixtures.iPhone18ProPortrait,
      systemVersion: '18.5',
      reservedRegionsSupported: false,
    });
    let diag!: ReturnType<typeof useSafeAreaDiagnostics>;
    function DiagProbe() {
      diag = useSafeAreaDiagnostics();
      return null;
    }
    render(<DiagProbe />);
    expect(diag.fallbackActive).toBe(true);
    let result!: Awaited<ReturnType<typeof diag.checkNow>>;
    await act(async () => {
      result = await diag.checkNow();
    });
    expect(result).toMatchObject({ ok: true, fallbackToBands: true });
  });

  it('shows your own back button where the system has no place for one', () => {
    const tree = render(
      <SystemBackButton onPress={() => {}}>
        <mine-back-button />
      </SystemBackButton>
    );
    expect(tree.root.findAllByType('mine-back-button' as never)).toHaveLength(
      1
    );
    expect(
      tree.root.findAllByProps({ testID: 'SystemBackButton' })
    ).toHaveLength(0);
  });

  it('shows the system back button on the iPhone Duo, pressing the latest screen', () => {
    const first = jest.fn();
    const second = jest.fn();
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
        <SystemBackButton onPress={first}>
          <mine-back-button />
        </SystemBackButton>
        <SystemBackButton onPress={second} keepSpace>
          <mine-back-button />
        </SystemBackButton>
      </SafeAreaScope>
    );
    const buttons = tree.root.findAll(
      (node) =>
        node.props.testID === 'SystemBackButton' &&
        typeof node.type === 'string'
    );
    expect(buttons).toHaveLength(1);
    act(() => buttons[0]!.props.onPress());
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    // The first screen's own button stays; the second's keeps its space, hidden.
    const own = tree.root.findAllByType('mine-back-button' as never);
    expect(own).toHaveLength(2);
    expect(own[1]!.parent!.props).toMatchObject({
      style: { opacity: 0 },
      pointerEvents: 'none',
    });
  });

  it('calls function children of SystemBackButton with whether the system shows its button', () => {
    const children = jest.fn((shown: boolean) => <mine-header back={!shown} />);
    const plain = render(
      <SystemBackButton onPress={() => {}} keepSpace>
        {children}
      </SystemBackButton>
    );
    expect(children).toHaveBeenLastCalledWith(false);
    expect(plain.root.findByType('mine-header' as never).props.back).toBe(true);
    // keepSpace doesn't wrap a function child.
    expect(plain.root.findByType('mine-header' as never).parent?.type).not.toBe(
      'View'
    );
    act(() => plain.unmount());

    const duo = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
        <SystemBackButton onPress={() => {}}>{children}</SystemBackButton>
      </SafeAreaScope>
    );
    expect(children).toHaveBeenLastCalledWith(true);
    // Always rendered, so the function decides what to show either way.
    expect(duo.root.findByType('mine-header' as never).props.back).toBe(false);
    expect(duo.root.findAllByProps({ testID: 'SystemBackButton' })).not.toEqual(
      []
    );
  });

  it('tells which icon the system would draw', () => {
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
        <SystemBackButton onPress={() => {}} icon="close" />
      </SafeAreaScope>
    );
    const [button] = tree.root.findAll(
      (node) =>
        node.props.testID === 'SystemBackButton' &&
        typeof node.type === 'string'
    );
    expect(button!.props).toMatchObject({
      icon: 'close',
      systemImage: 'xmark',
      accessibilityLabel: 'Close',
    });
  });

  it('puts tabs, the system back button and header items in the right column on the open Duo in landscape', () => {
    const seen = jest.fn();
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoInnerLandscape}>
        <Probe onRender={seen} />
        <SystemBackButton onPress={() => {}}>
          <mine-back-button />
        </SystemBackButton>
        <HeaderScreen onShare={() => {}} />
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({
        edge: 'right',
        controls: 'right',
        deviceType: 'foldable',
        devicePosture: 'unfolded',
      })
    );
    expect(tree.root.findAllByType('mine-back-button')).toHaveLength(0);
    expect(hostByTestId(tree, 'SystemBackButton').props.systemImage).toBe(
      'chevron.backward'
    );
    expect(getSystemHeaderItems()).toMatchObject({
      headerBackVisible: true,
      headerRightItems: [{ label: 'Share' }],
    });
  });

  it('gives way when disabled', () => {
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
        <SystemBackButton onPress={() => {}} enabled={false}>
          <mine-back-button />
        </SystemBackButton>
      </SafeAreaScope>
    );
    expect(tree.root.findAllByType('mine-back-button' as never)).toHaveLength(
      1
    );
  });

  it('applies band insets in SafeAreaView, accessories, SafeAreaDefaults and hooks when metrics are mocked', () => {
    const onInsets = jest.fn();
    // Without mocked metrics: untouched plain View, no onInsetsChange.
    const plain = render(
      <SafeAreaView
        testID="plain"
        edges={['right']}
        spacing={16}
        style={{ paddingRight: 16 }}
        onInsetsChange={onInsets}
      />
    );
    expect(hostByTestId(plain, 'plain').props.style).toEqual({
      paddingRight: 16,
    });
    expect(onInsets).not.toHaveBeenCalled();
    act(() => plain.unmount());

    // With Duo metrics: band padding, margin (with spacing), offset, mode="none", SafeAreaDefaults, and hooks.
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const seen = jest.fn();
    function ChildReader() {
      const content = useParentSafeArea({
        paddingHorizontal: 16,
        paddingBottom: 24,
      });
      seen({
        insets: content.insets,
        contentStyle: content.style,
        largeContentStyle: useParentSafeArea({ paddingRight: 120 }).style,
        marginStyle: useParentSafeArea({ marginRight: 16 }, { mode: 'margin' })
          .style,
        rightOnly: useParentSafeArea(undefined, { edges: ['right'] }).style,
      });
      return null;
    }
    let hookStyle!: ReturnType<typeof useSafeAreaStyle>;
    const onStyleInsets = jest.fn();
    function StyleHookProbe() {
      hookStyle = useSafeAreaStyle({
        edges: ['right'],
        spacing: 16,
        style: { paddingRight: 16 },
        onInsetsChange: onStyleInsets,
      });
      return hookStyle.probe;
    }

    const onNoneInsets = jest.fn();
    const tree = render(
      <SafeAreaDefaults edges={['left', 'right']} spacing={16}>
        <SafeAreaView testID="pad" style={{ paddingHorizontal: 16 }} />
        <SafeAreaView
          testID="margin"
          mode="margin"
          style={{ marginRight: 16 }}
        />
        <SafeAreaView
          testID="margin-clear"
          mode="margin"
          style={{ marginRight: 120 }}
        />
        <SafeAreaView
          testID="margin-additive"
          mode="margin"
          edges={{ right: 'additive' }}
          style={{ marginRight: 16 }}
        />
        <SafeAreaView testID="offset" mode="offset" spacing={0} />
        <SafeAreaView
          testID="additive"
          edges={{ right: 'additive' }}
          style={{ paddingRight: 16 }}
        />
        <SafeAreaView
          testID="none"
          mode="none"
          edges={['right', 'bottom']}
          onInsetsChange={onNoneInsets}
        >
          <ChildReader />
        </SafeAreaView>
        <SafeAreaView
          testID="accessory"
          accessory="bottom"
          style={{ paddingRight: 8 }}
        />
        <StyleHookProbe />
      </SafeAreaDefaults>
    );

    expect(hostByTestId(tree, 'pad').props.style).toEqual([
      { paddingHorizontal: 16 },
      { paddingRight: 100 },
    ]);
    expect(hostByTestId(tree, 'margin').props.style).toEqual([
      { marginRight: 16 },
      { marginRight: 100 },
    ]);
    expect(hostByTestId(tree, 'margin-clear').props.style).toEqual({
      marginRight: 120,
    });
    expect(hostByTestId(tree, 'margin-additive').props.style).toEqual([
      { marginRight: 16 },
      { marginRight: 116 },
    ]);
    expect(hostByTestId(tree, 'offset').props.style).toEqual([
      undefined,
      { transform: [{ translateX: -84 }, { translateY: 0 }] },
    ]);
    // An edge given explicitly as additive keeps adding the overlap plus spacing to its own padding.
    expect(hostByTestId(tree, 'additive').props.style).toEqual([
      { paddingRight: 16 },
      { paddingRight: 116 },
    ]);
    expect(hostByTestId(tree, 'none').props.style).toBeUndefined();
    expect(onNoneInsets).toHaveBeenLastCalledWith({
      top: 0,
      right: 100,
      bottom: 50,
      left: 0,
    });
    expect(seen).toHaveBeenLastCalledWith({
      insets: { top: 0, right: 100, bottom: 50, left: 0 },
      contentStyle: { paddingRight: 100, paddingBottom: 50 },
      largeContentStyle: { paddingBottom: 50 },
      marginStyle: { marginRight: 100, marginBottom: 50 },
      rightOnly: { paddingRight: 100 },
    });
    expect(hostByTestId(tree, 'accessory').props.style).toEqual([
      { paddingRight: 8 },
      { paddingRight: 100 },
    ]);
    // `accessory` is the library's, not passed on to the view.
    expect(hostByTestId(tree, 'accessory').props.accessory).toBeUndefined();
    expect(hookStyle.style).toEqual({ paddingRight: 100 });
    expect(hookStyle.insets).toEqual({
      top: 0,
      right: 100,
      bottom: 0,
      left: 0,
    });
    expect(onStyleInsets).toHaveBeenLastCalledWith({
      top: 0,
      right: 100,
      bottom: 0,
      left: 0,
    });
  });

  it('gives function children of SafeAreaView its insets and a style helper', () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const seen = jest.fn();
    render(
      <SafeAreaView
        mode="none"
        edges={['right', 'bottom']}
        spacing={16}
        tracking="dynamic"
      >
        {({ insets, style }) => {
          seen({
            insets,
            content: style({ paddingHorizontal: 16 }),
            margin: style({ marginBottom: 8 }, { mode: 'margin' }),
            bottomOnly: style(undefined, { edges: ['bottom'] }),
          });
          return <mine-list />;
        }}
      </SafeAreaView>
    );
    expect(seen).toHaveBeenLastCalledWith({
      insets: { top: 0, right: 100, bottom: 50, left: 0 },
      content: { paddingRight: 100, paddingBottom: 50 },
      margin: { marginRight: 100, marginBottom: 50 },
      bottomOnly: { paddingBottom: 50 },
    });

    // Views in padding or margin mode applied the insets themselves: their content reads them, but gets no style that
    // would apply them again.
    for (const mode of ['padding', 'margin'] as const) {
      const applied = jest.fn();
      function AppliedReader() {
        const parent = useParentSafeArea({ paddingHorizontal: 16 });
        applied({ insets: parent.insets, style: parent.style });
        return null;
      }
      render(
        <SafeAreaView mode={mode} edges={['right', 'bottom']}>
          {({ insets, style }) => {
            applied({ insets, style: style({ paddingHorizontal: 16 }) });
            return <AppliedReader />;
          }}
        </SafeAreaView>
      );
      expect(applied.mock.calls.map(([call]) => call)).toEqual([
        { insets: { top: 0, right: 84, bottom: 34, left: 0 }, style: null },
        { insets: { top: 0, right: 84, bottom: 34, left: 0 }, style: null },
      ]);
    }

    // Offset views move as a whole: their children get no insets.
    const offset = jest.fn(() => null);
    render(
      <SafeAreaView mode="offset" edges={['right']}>
        {offset}
      </SafeAreaView>
    );
    expect(offset).toHaveBeenLastCalledWith(
      expect.objectContaining({
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      })
    );
  });

  it('reports verticalBarEdge and controls.hasBars accurately for sheets', () => {
    const seen = jest.fn();
    function SheetProbe() {
      const verticalBarEdge = useSafeAreaDevice(
        (device) => device.verticalBarEdge
      );
      const controls = useSystemBars((bars) => bars.controls);
      seen({
        verticalBarEdge,
        hasBars: controls?.hasBars ?? false,
        controlsHaveBottomBarInset:
          controls !== null && 'bottomBarInset' in controls,
      });
      return null;
    }

    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    render(<SheetProbe />);
    expect(seen).toHaveBeenLastCalledWith({
      verticalBarEdge: 'right',
      hasBars: true,
      controlsHaveBottomBarInset: false,
    });

    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerLandscape));
    expect(seen).toHaveBeenLastCalledWith({
      verticalBarEdge: 'right',
      hasBars: true,
      controlsHaveBottomBarInset: false,
    });

    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerPortrait));
    expect(seen).toHaveBeenLastCalledWith({
      verticalBarEdge: null,
      hasBars: false,
      controlsHaveBottomBarInset: false,
    });
  });

  it('exposes the visible UIKit tab bar through useSystemBars', () => {
    const seen = jest.fn();
    function TabBarProbe() {
      seen(useSystemBars((bars) => bars.tabBar));
      return null;
    }

    render(<TabBarProbe />);
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'bottom',
      frame: null,
      bottom: null,
    });

    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortraitWithTabBar));
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'right',
      frame: { x: 394, y: 492, width: 48, height: 162 },
      bottom: 654,
    });

    act(() =>
      mockSafeAreaMetrics({
        ...fixtures.iPhoneDuoOuterLandscape,
        tabBarEdge: 'bottom',
        tabBarFrame: { x: 190, y: 396, width: 380, height: 50 },
      })
    );
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'bottom',
      frame: { x: 190, y: 396, width: 380, height: 50 },
      bottom: null,
    });

    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerSplitLeftWithTabBar));
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'left',
      frame: { x: 24, y: 483, width: 48, height: 162 },
      bottom: 645,
    });

    // A screen without the tabs: the line stays where they end.
    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerSplitLeft));
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'left',
      frame: null,
      bottom: 645,
    });
  });

  it('reports where the tab bar in the side column ends inside a mocked SafeAreaScope', () => {
    const seen = jest.fn();
    function BottomProbe() {
      seen(useSystemBars((bars) => bars.tabBar.bottom));
      return null;
    }
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterLandscapeCameraAtBottom}>
        <BottomProbe />
      </SafeAreaScope>
    );
    // Above the camera at the bottom of the column, not on the bottom bar line 24 pt above the edge.
    expect(seen).toHaveBeenLastCalledWith(384);
    act(() =>
      tree.update(
        <SafeAreaScope mock={fixtures.iPhone18ProPortrait}>
          <BottomProbe />
        </SafeAreaScope>
      )
    );
    expect(seen).toHaveBeenLastCalledWith(null);
  });

  it('supports Duo Split View left and right halves for SafeAreaView, SystemBackButton and header items', () => {
    const onBack = jest.fn();
    const onAdd = jest.fn();
    const seen = jest.fn();
    function SplitScreen() {
      const device = useSafeAreaDevice();
      const { shown } = useSystemHeaderItems(navigation, {
        headerRightItems: [{ type: 'button', label: 'Add', onPress: onAdd }],
      });
      seen({
        edge: device.verticalBarEdge,
        splitView: device.isSplitView,
        headerShown: shown,
      });
      return (
        <SafeAreaView testID="split-root" edges={['left', 'right', 'bottom']}>
          <SystemBackButton onPress={onBack}>
            <mine-back-button />
          </SystemBackButton>
        </SafeAreaView>
      );
    }

    mockSafeAreaMetrics(fixtures.iPhoneDuoInnerSplitLeftWithTabBar);
    const tree = render(<SplitScreen />);
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'left',
      splitView: true,
      headerShown: true,
    });
    const rootView = () =>
      tree.root.find(
        (node) =>
          typeof node.type === 'string' && node.props.testID === 'split-root'
      );
    expect(rootView().props.style).toEqual([
      undefined,
      { paddingBottom: 34, paddingLeft: 84 },
    ]);
    expect(tree.root.findAllByType('mine-back-button')).toHaveLength(0);
    act(() => {
      tree.root.findByProps({ testID: 'SystemBackButton' }).props.onPress();
      getSystemHeaderItems()!.headerRightItems[0]!.onPress!();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledTimes(1);

    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerSplitRight));
    expect(seen).toHaveBeenLastCalledWith({
      edge: 'right',
      splitView: true,
      headerShown: true,
    });
    expect(rootView().props.style).toEqual([
      undefined,
      { paddingRight: 84, paddingBottom: 34 },
    ]);
    // The mock leaves the screen's options alone.
    expect(navigation.setOptions).not.toHaveBeenCalled();
  });
});

describe('selectors in the Jest mock', () => {
  it('re-renders only when what a selector picks changes, and is safe with inline object selectors', () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortraitWithTabBar);
    const renders = jest.fn();
    const all = jest.fn();
    function BarsProbe() {
      const picked = useSystemBars((bars) => ({
        edge: bars.tabBar.edge,
        hasControls: bars.controls !== null,
      }));
      renders(picked);
      return null;
    }
    function AllProbe() {
      all(useSystemBars());
      return null;
    }
    render(
      <>
        <BarsProbe />
        <AllProbe />
      </>
    );
    expect(renders).toHaveBeenCalledTimes(1);
    expect(renders).toHaveBeenLastCalledWith({
      edge: 'right',
      hasControls: true,
    });
    const firstBars = all.mock.lastCall![0] as SystemBars;

    // The bottom bar inset changes: the whole bars change, the picked parts don't.
    act(() =>
      mockSafeAreaMetrics({
        ...fixtures.iPhoneDuoOuterPortraitWithTabBar,
        bottomBarInset: 21,
      })
    );
    expect(renders).toHaveBeenCalledTimes(1);
    const secondBars = all.mock.lastCall![0] as SystemBars;
    expect(secondBars).not.toBe(firstBars);
    expect(secondBars.bottomBarInset).toBe(21);
    expect(secondBars.controls).toBe(firstBars.controls);

    // Opening the Duo changes the picked parts.
    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerPortrait));
    expect(renders).toHaveBeenCalledTimes(2);
    expect(renders).toHaveBeenLastCalledWith({
      edge: 'bottom',
      hasControls: false,
    });
  });

  it('takes a custom isEqual, and re-renders with a new selector', () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoInnerPortrait);
    const seen = jest.fn();
    function DeviceProbe({ field }: { field: keyof SafeAreaDeviceInfo }) {
      seen(
        useSafeAreaDevice(
          (device) => [field, device[field]] as const,
          (a, b) => a[0] === b[0] && a[1] === b[1]
        )
      );
      return null;
    }
    const tree = render(<DeviceProbe field="type" />);
    expect(seen).toHaveBeenLastCalledWith(['type', 'foldable']);
    act(() => tree.update(<DeviceProbe field="posture" />));
    expect(seen).toHaveBeenLastCalledWith(['posture', 'unfolded']);
    const calls = seen.mock.calls.length;
    // Still unfolded after another inner fixture: no re-render.
    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerLandscape));
    expect(seen.mock.calls.length).toBe(calls);
    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoInnerBookFold));
    expect(seen).toHaveBeenLastCalledWith(['posture', 'half-opened']);
  });

  it('gives the whole device, with its fold, without a selector', () => {
    const seen = jest.fn();
    function DeviceProbe() {
      seen(useSafeAreaDevice());
      return null;
    }
    render(
      <SafeAreaScope mock={fixtures.iPhoneDuoInnerBookFold}>
        <DeviceProbe />
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith({
      type: 'foldable',
      posture: 'half-opened',
      platform: 'ios',
      granularSupported: true,
      verticalBarEdge: 'right',
      fold: {
        frame: { x: 455.5, y: 0, width: 40, height: 669 },
        orientation: 'vertical',
        active: true,
        placement: 'interior',
      },
      isSplitView: false,
      model: null,
      systemVersion: null,
    });
  });
});

describe('SafeAreaScope in the Jest mock', () => {
  it('keeps state mounted when adding and removing defaults', () => {
    const initialize = jest.fn(() => 'draft');
    function Editor() {
      useState(initialize);
      return <SafeAreaView testID="editor" />;
    }
    const screen = (defaults?: { spacing: number }) => (
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait} defaults={defaults}>
        <Editor />
      </SafeAreaScope>
    );
    const tree = render(screen());
    act(() => tree.update(screen({ spacing: 8 })));
    expect(hostByTestId(tree, 'editor').props.style[1].paddingRight).toBe(92);
    act(() => tree.update(screen()));
    expect(hostByTestId(tree, 'editor').props.style[1].paddingRight).toBe(84);
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it('is a view that fills its parent and takes the view props, like the real one', () => {
    const onLayout = jest.fn();
    const tree = render(
      <SafeAreaScope
        mock={fixtures.iPhoneDuoOuterPortrait}
        testID="scope"
        style={{ backgroundColor: 'red' }}
        onLayout={onLayout}
        accessibilityLabel="Scope"
      >
        <mine-child right={0} />
      </SafeAreaScope>
    );
    const scope = hostByTestId(tree, 'scope');
    expect(scope.type).toBe('View');
    expect(scope.props.style).toEqual([
      { flex: 1 },
      { backgroundColor: 'red' },
    ]);
    expect(scope.props.accessibilityLabel).toBe('Scope');
    expect(scope.props).not.toHaveProperty('mock');
    expect(scope.findByType('mine-child' as never)).toBeTruthy();
    scope.props.onLayout({ nativeEvent: { layout: {} } });
    expect(onLayout).toHaveBeenCalledTimes(1);
  });

  it('gives react-native-safe-area-context the mocked frame and insets', () => {
    const seen = jest.fn();
    function ContextProbe() {
      seen({ insets: useSafeAreaInsets(), frame: useSafeAreaFrame() });
      return null;
    }
    render(<ContextProbe />);
    expect(seen).toHaveBeenLastCalledWith({ insets: null, frame: null });

    const duo = fixtures.iPhoneDuoOuterPortrait;
    const tree = render(
      <SafeAreaScope mock={duo}>
        <ContextProbe />
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith({
      insets: duo.insets,
      frame: { x: 0, y: 0, width: duo.width, height: duo.height },
    });

    // Without a mock, the contexts around it stay.
    act(() =>
      tree.update(
        <SafeAreaScope>
          <ContextProbe />
        </SafeAreaScope>
      )
    );
    expect(seen).toHaveBeenLastCalledWith({ insets: null, frame: null });
  });

  it('compares with regular safe areas with refine={false}', () => {
    const seen = jest.fn();
    function RegionsProbe() {
      seen(useSafeAreaRegions().map((region) => region.kind));
      return null;
    }
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
        <RegionsProbe />
      </SafeAreaScope>
    );
    expect(seen.mock.lastCall![0]).toContain('status');
    act(() =>
      tree.update(
        <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait} refine={false}>
          <RegionsProbe />
        </SafeAreaScope>
      )
    );
    expect(seen.mock.lastCall![0]).toEqual(['inset', 'inset']);
  });

  it('sets defaults for the views inside', () => {
    const tree = render(
      <SafeAreaScope
        mock={fixtures.iPhoneDuoOuterPortrait}
        defaults={{ edges: ['right'], spacing: 16 }}
      >
        <SafeAreaView testID="scoped" style={{ paddingRight: 16 }} />
        <SafeAreaView testID="own" spacing={0} edges={['bottom']} />
      </SafeAreaScope>
    );
    expect(hostByTestId(tree, 'scoped').props.style).toEqual([
      { paddingRight: 16 },
      { paddingRight: 100 },
    ]);
    expect(hostByTestId(tree, 'own').props.style).toEqual([
      undefined,
      { paddingBottom: 34 },
    ]);
  });

  it('freezes its metrics while inactive, and catches up when active again', () => {
    const seen = jest.fn();
    function ExtraProbe() {
      const { bottomBarInset, sharedTopBand } = useSystemBars();
      seen({
        bottomBarInset,
        sharedTopBand,
        fold: useSafeAreaDevice((device) => device.fold),
      });
      return null;
    }

    const portrait = { ...fixtures.iPhoneDuoInnerPortrait, bottomBarInset: 19 };
    const tree = render(
      <SafeAreaScope mock={portrait} active>
        <ScrollEdgeBleed testID="bleed">
          <ExtraProbe />
        </ScrollEdgeBleed>
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith({
      bottomBarInset: 19,
      sharedTopBand: { height: 82, left: 0, right: 144, center: 48 },
      fold: {
        frame: { x: 0, y: 455.5, width: 669, height: 40 },
        orientation: 'horizontal',
        active: false,
        placement: 'interior',
      },
    });
    expect(tree.root.findByProps({ testID: 'bleed' })).toBeTruthy();

    act(() =>
      tree.update(
        <SafeAreaScope mock={fixtures.iPhoneDuoInnerBookFold} active={false}>
          <ScrollEdgeBleed testID="bleed">
            <ExtraProbe />
          </ScrollEdgeBleed>
        </SafeAreaScope>
      )
    );
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ bottomBarInset: 19 })
    );

    act(() =>
      tree.update(
        <SafeAreaScope mock={fixtures.iPhoneDuoInnerBookFold} active>
          <ScrollEdgeBleed testID="bleed">
            <ExtraProbe />
          </ScrollEdgeBleed>
        </SafeAreaScope>
      )
    );
    expect(seen).toHaveBeenLastCalledWith({
      bottomBarInset: 24,
      sharedTopBand: null,
      fold: {
        frame: { x: 455.5, y: 0, width: 40, height: 669 },
        orientation: 'vertical',
        active: true,
        placement: 'interior',
      },
    });
  });

  it('draws no debug overlay', () => {
    const tree = render(
      <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait} debug>
        <SafeAreaDebugOverlay />
      </SafeAreaScope>
    );
    expect(tree.toJSON()).toMatchObject({ type: 'View', children: null });
  });
});

describe('AnimatedSafeAreaView in the Jest mock', () => {
  it('immediately seeds a replacement shared value without repeating onInsetsChange', () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const onInsetsChange = jest.fn();
    const first = { value: { left: 0, top: 0, right: 0, bottom: 0 } };
    const second = { value: first.value };
    const view = (insets: typeof first) => (
      <AnimatedSafeAreaView
        edges={['right']}
        insets={insets as import('../jest').AnimatedSafeAreaViewProps['insets']}
        onInsetsChange={onInsetsChange}
      />
    );
    const tree = render(view(first));
    act(() => tree.update(view(second)));
    expect(second.value).toEqual({ left: 0, top: 0, right: 84, bottom: 0 });
    expect(onInsetsChange).toHaveBeenCalledTimes(1);
  });

  it('applies the insets like SafeAreaView and writes them to the insets shared value', () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const insets = { value: { top: 0, right: 0, bottom: 0, left: 0 } };
    const onInsetsChange = jest.fn();
    const transition = jest.fn((to: number) => to);
    const tree = render(
      <AnimatedSafeAreaView
        testID="animated"
        edges={['right']}
        tracking="dynamic"
        accessory
        insets={insets as import('../jest').AnimatedSafeAreaViewProps['insets']}
        transition={transition}
        onInsetsChange={onInsetsChange}
      >
        {({ insets: childInsets }) => <mine-child right={childInsets.right} />}
      </AnimatedSafeAreaView>
    );
    const expected: EdgeInsets = { top: 0, right: 84, bottom: 0, left: 0 };
    expect(insets.value).toEqual(expected);
    expect(onInsetsChange).toHaveBeenLastCalledWith(expected);
    expect(hostByTestId(tree, 'animated').props.style).toEqual([
      undefined,
      { paddingRight: 84 },
    ]);
    expect(hostByTestId(tree, 'animated').props.transition).toBeUndefined();
    expect(tree.root.findByType('mine-child' as never).props.right).toBe(84);
  });
});

function HeaderScreen({
  onShare,
  enabled,
}: {
  onShare: () => unknown;
  enabled?: boolean;
}) {
  const { shown } = useSystemHeaderItems(navigation, {
    enabled,
    headerRightItems: [{ type: 'button', label: 'Share', onPress: onShare }],
  });
  return shown ? null : <mine-back-button />;
}

describe('useSystemHeaderItems in the Jest mock', () => {
  it("doesn't keep the items of a render that threw", () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    function Broken(): null {
      useSystemHeaderItems(navigation, {
        headerRightItems: [{ type: 'button', label: 'Share', onPress() {} }],
      });
      throw new Error('Broken screen');
    }
    // Silenced for the error React logs, then back to the file's filter: restoring the spy would drop that too.
    const error = jest.spyOn(console, 'error');
    const filter = error.getMockImplementation();
    error.mockImplementation(() => {});
    expect(() =>
      act(() => {
        create(<Broken />);
      })
    ).toThrow('Broken screen');
    error.mockImplementation(filter);
    expect(getSystemHeaderItems()).toBeNull();
  });

  it('forgets the items of every screen on mockSafeAreaMetrics(null), in a scope too', () => {
    // A tree the test never unmounts, as when a test forgets to.
    let leaked!: ReactTestRenderer;
    act(() => {
      leaked = create(
        <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
          <HeaderScreen onShare={() => {}} />
        </SafeAreaScope>
      );
    });
    expect(getSystemHeaderItems()).not.toBeNull();
    mockSafeAreaMetrics(null);
    expect(getSystemHeaderItems()).toBeNull();
    act(() => leaked.unmount());
  });

  it('has no items where the system has no place for them', () => {
    render(<HeaderScreen onShare={() => {}} />);
    expect(getSystemHeaderItems()).toBeNull();
  });

  it('gives the items to check and press on the iPhone Duo, with the latest handlers', () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const first = jest.fn();
    const second = jest.fn();
    const tree = render(<HeaderScreen onShare={first} />);
    const items = getSystemHeaderItems();
    act(() => tree.update(<HeaderScreen onShare={second} />));
    expect(items).toMatchObject({
      headerRightItems: [{ type: 'button', label: 'Share' }],
      headerLeftItems: [],
      headerBackVisible: true,
    });
    act(() => {
      items!.headerRightItems[0]!.onPress!();
    });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    act(() => tree.update(<HeaderScreen onShare={second} enabled={false} />));
    expect(getSystemHeaderItems()).toBeNull();
    act(() => tree.update(<HeaderScreen onShare={second} />));
    expect(getSystemHeaderItems()).not.toBeNull();
    act(() => tree.unmount());
    expect(getSystemHeaderItems()).toBeNull();
    expect(navigation.setOptions).not.toHaveBeenCalled();
  });

  it('returns the promise of an async handler, so a test can await it', async () => {
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    let shared = false;
    const asyncShare = jest.fn(async () => {
      await Promise.resolve();
      shared = true;
      return 'shared';
    });
    const first = render(<HeaderScreen onShare={asyncShare} />);
    const items = getSystemHeaderItems();
    expect(items).not.toBeNull();
    let result: unknown;
    await act(async () => {
      result = await items!.headerRightItems[0]!.onPress!();
    });
    expect(asyncShare).toHaveBeenCalledTimes(1);
    expect(shared).toBe(true);
    expect(result).toBe('shared');

    act(() => first.unmount());
    mockSafeAreaMetrics(null);
    expect(getSystemHeaderItems()).toBeNull();

    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const nextShare = jest.fn();
    render(<HeaderScreen onShare={nextShare} />);
    const nextItems = getSystemHeaderItems();
    expect(nextItems).not.toBeNull();
    act(() => {
      nextItems!.headerRightItems[0]!.onPress!();
    });
    expect(nextShare).toHaveBeenCalledTimes(1);
  });

  it('supports maxVerticalItems overflow collapsing in Jest mock', () => {
    const a = jest.fn();
    const b = jest.fn();
    const c = jest.fn();
    function OverflowScreen() {
      useSystemHeaderItems(navigation, {
        maxVerticalItems: 2,
        headerRightItems: [
          { type: 'button', label: 'A', onPress: a },
          { type: 'button', label: 'B', onPress: b },
          { type: 'button', label: 'C', onPress: c },
        ],
      });
      return null;
    }
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    render(<OverflowScreen />);
    const items = getSystemHeaderItems()!.headerRightItems;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ type: 'button', label: 'A' });
    expect(items[1]).toMatchObject({ type: 'menu', label: 'More' });
    act(() => {
      items[1]!.menu.items[0].onPress();
    });
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("gives the right side no overflow menu under 'auto' when the left side took the column's only slot", () => {
    function Badge() {
      return null;
    }
    const badge = { type: 'custom' as const, element: <Badge /> };
    const actions = [
      { type: 'button' as const, label: 'A', onPress: () => {} },
      { type: 'button' as const, label: 'B', onPress: () => {} },
    ];
    let result!: jestEntry.UseSystemHeaderItemsResult;
    function CrowdedScreen() {
      result = useSystemHeaderItems(navigation, {
        maxVerticalItems: 'auto',
        headerLeftItems: [badge],
        headerRightItems: actions,
      });
      return null;
    }
    // One slot below the back button, above a tall vertical tab bar.
    const platter = { x: 24, y: 232, width: 48, height: 200 };
    mockSafeAreaMetrics({
      ...fixtures.iPhoneDuoOuterLandscape,
      tabBarEdge: 'left',
      tabBarFrame: platter,
      systemBars: [platter],
    });
    render(<CrowdedScreen />);
    const items = getSystemHeaderItems()!;
    expect(items.headerLeftItems).toEqual([badge]);
    expect(items.headerRightItems).toEqual([]);
    expect(result.omittedLeftItems).toEqual([]);
    expect(result.omittedRightItems).toEqual(actions);
    expect(result.omittedRightItems[0]).toBe(actions[0]);
    const empty = result.omittedLeftItems;
    act(() => mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait));
    expect(result.omittedRightItems).toBe(empty);
    expect(getSystemHeaderItems()?.headerRightItems).toHaveLength(2);
  });
});

describe('the Jest entry', () => {
  it('renders on a server, as the real hooks do', () => {
    // react-dom has no types installed: it's only here through the example's web build.
    const { renderToString } = jest.requireActual<{
      renderToString(element: React.ReactElement): string;
    }>('react-dom/server');
    mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
    const seen = jest.fn();
    function Reader() {
      seen({
        metrics: jestEntry.useGranularSafeAreaMetrics(),
        regions: useSafeAreaRegions().length > 0,
      });
      return null;
    }
    expect(() =>
      renderToString(
        <>
          <Reader />
          <SystemBackButton onPress={() => {}} />
        </>
      )
    ).not.toThrow();
    expect(seen).toHaveBeenCalledWith({
      metrics: fixtures.iPhoneDuoOuterPortrait,
      regions: true,
    });
  });

  it("stands in for /testing, with hooks that read the mock's store", () => {
    const seen = jest.fn();
    function StoreProbe() {
      const store = jestEntry.useGranularSafeAreaStore();
      seen({
        metrics: jestEntry.useGranularSafeAreaMetrics(),
        regions: store.getSnapshot().regions,
      });
      return null;
    }
    render(<StoreProbe />);
    expect(seen).toHaveBeenLastCalledWith({ metrics: null, regions: [] });

    const duo = fixtures.iPhoneDuoOuterPortrait;
    render(
      <SafeAreaScope mock={duo}>
        <StoreProbe />
      </SafeAreaScope>
    );
    expect(seen).toHaveBeenLastCalledWith({
      metrics: duo,
      regions: jestEntry.buildRegions(duo),
    });
    expect(jestEntry.parseMetrics(JSON.stringify(duo))).toEqual(duo);
  });

  // No Node types in this project: just what the test needs.
  const { readFileSync } = jest.requireActual<{
    readFileSync(path: string, encoding: 'utf8'): string;
  }>('fs');
  const { join } = jest.requireActual<{
    join(...parts: string[]): string;
  }>('path');

  /** The runtime (non-type) names an entry file exports. */
  function runtimeExports(file: string): string[] {
    const source = readFileSync(join(__dirname, '..', file), 'utf8');
    const names: string[] = [];
    for (const [, body] of source.matchAll(
      /export\s*\{([^}]*)\}\s*from\s*'[^']+'/g
    )) {
      for (const raw of body!.split(',')) {
        const name = raw.trim();
        if (!name || name.startsWith('type ')) continue;
        names.push(name.split(/\s+as\s+/).pop()!);
      }
    }
    for (const [, name] of source.matchAll(
      /export\s+(?:async\s+)?function\s+(\w+)/g
    )) {
      names.push(name!);
    }
    return names;
  }

  it('mirrors the runtime exports of the main, reanimated, diagnostics and testing entries', () => {
    const expected = [
      ...runtimeExports('index.tsx'),
      'AnimatedSafeAreaView',
      ...runtimeExports('diagnostics.ts'),
      ...runtimeExports('testing.ts'),
    ];
    expect(expected).toEqual(
      expect.arrayContaining([
        'SafeAreaView',
        'SafeAreaDefaults',
        'SafeAreaScope',
        'ScrollEdgeBleed',
        'SystemBackButton',
        'useSafeAreaStyle',
        'useParentSafeArea',
        'useSafeAreaInsetsFor',
        'useSafeAreaRegions',
        'useSafeAreaDevice',
        'useSystemBars',
        'useSystemHeaderItems',
        'refreshSafeAreas',
        'SafeAreaProvider',
        'useSafeAreaInsets',
        'useSafeAreaFrame',
        'initialWindowMetrics',
        'SafeAreaDebugOverlay',
        'useSafeAreaDiagnostics',
        'getDiagnostics',
        'checkDiagnostics',
        'buildRegions',
        'parseMetrics',
        'useGranularSafeAreaStore',
        'useGranularSafeAreaMetrics',
      ])
    );
    for (const name of expected) {
      expect(Object.keys(jestEntry)).toContain(name);
    }
    for (const name of [
      'fixtures',
      'mockSafeAreaMetrics',
      'getSystemHeaderItems',
    ]) {
      expect(Object.keys(jestEntry)).toContain(name);
    }
    for (const removed of [
      'GranularSafeAreaProvider',
      'GranularSafeAreaDebugOverlay',
      'SafeAreaAccessory',
      'useSafeAreaViewInsets',
      'useSafeAreaViewStyle',
      'useSystemControls',
      'useTabBarEdge',
      'useTabBarFrame',
      'useBottomBarInset',
      'useSharedTopBand',
      'useSafeAreaFold',
      'useSystemBackButton',
    ]) {
      expect(Object.keys(jestEntry)).not.toContain(removed);
      expect(expected).not.toContain(removed);
    }
    // The main entry keeps tools and diagnostics out.
    const main = runtimeExports('index.tsx');
    for (const name of [
      'fixtures',
      'SafeAreaDebugOverlay',
      'getDiagnostics',
      'checkDiagnostics',
      'useSafeAreaDiagnostics',
    ]) {
      expect(main).not.toContain(name);
    }
  });
});

declare const __dirname: string;

declare global {
  namespace React.JSX {
    interface IntrinsicElements {
      'mine-back-button': {};
      'mine-header': { back: boolean };
      'mine-list': {};
      'mine-child': { right: number };
    }
  }
}
