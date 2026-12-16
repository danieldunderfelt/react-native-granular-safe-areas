// Tests SystemBackButton on the native-hosted path (iOS / iPhone Duo), where each screen's AnchorView draws its own
// glass button and reports per-screen visibility, native header occupancy, and settled disable release.
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, props);
  return {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      hairlineWidth: 1,
    },
    Platform: { OS: 'ios' },
    Dimensions: {
      get: () => ({ width: 0, height: 0 }),
      addEventListener: () => ({ remove() {} }),
    },
  };
});

jest.mock('../nativeBridge', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AnchorView: (props: Record<string, unknown>) =>
      createElement('NativeAnchor', props),
    nativeHostsBackButton: true,
    isNativeModuleAvailable: true,
    NativeProviderView: (props: Record<string, unknown>) =>
      createElement('View', props),
    NativeSafeAreaView: null,
    NativeScrollEdgeBleedView: (props: Record<string, unknown>) =>
      createElement('View', props),
    BackButtonStandIn: () => null,
    canTrackScrollFromJS: false,
    subscribeToScroll: () => () => {},
    scrollAxesOf: () => null,
    refreshNativeProvider: () => {},
    getInitialWindowMetricsJSON: () => null,
    observeWindowMetrics: () => () => {},
    refreshWindowMetrics: () => {},
    getDiagnosticsJSON: () => Promise.resolve(null),
  };
});

import { StrictMode, type ReactElement } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GranularSafeAreaContext } from '../context';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import { AnchorView } from '../nativeBridge';
import { GranularSafeAreaStore } from '../store';
import { SystemBackButton } from '../SystemBackButton';
import { BackButtonStandIn } from '../BackButtonStandIn';
import type { GranularSafeAreaMetrics } from '../types';

const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const duo = fixtures.iPhoneDuoOuterPortrait;
const duoNativeHeader = fixtures.iPhoneDuoOuterPortraitWithNativeHeader;
const mounted: ReactTestRenderer[] = [];

function storeWith(metrics: GranularSafeAreaMetrics = duo) {
  const store = new GranularSafeAreaStore(
    () => null,
    () => {}
  );
  store.publish(
    buildRegions(metrics),
    metrics,
    buildRegions(metrics, { granular: false })
  );
  return store;
}

function render(element: ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  mounted.push(renderer);
  return renderer;
}

const hostNodes = (tree: ReactTestRenderer, testID: string) =>
  tree.root.findAll(
    (node) => node.props?.testID === testID && typeof node.type === 'string'
  );

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
});

describe('SystemBackButton (native iOS host)', () => {
  it('inherits the child accessibility label unless the caller overrides it', () => {
    const store = storeWith();
    const view = (label?: string) => (
      <GranularSafeAreaContext.Provider value={store}>
        <SystemBackButton accessibilityLabel={label} onPress={() => {}}>
          <View accessibilityLabel="Takaisin" />
        </SystemBackButton>
      </GranularSafeAreaContext.Provider>
    );
    const tree = render(view());
    const anchor = tree.root.findByType('NativeAnchor' as never);
    expect(anchor.props.button.label).toBe('Takaisin');
    act(() => tree.update(view('Sulje')));
    expect(anchor.props.button.label).toBe('Sulje');
  });

  it('mirrors the stand-in chevron for a right-to-left scope', () => {
    const tree = render(
      <BackButtonStandIn
        direction="rtl"
        systemImage="chevron.backward"
        onPress={() => {}}
      />
    );
    expect(tree.root.findByType(View).props.style).toEqual([
      expect.objectContaining({ borderStartWidth: 2.5 }),
      expect.objectContaining({
        direction: 'rtl',
        transform: [{ rotate: '-45deg' }],
      }),
    ]);
  });
  it('keeps the blurred route back button in place when another route or modal mounts its own SystemBackButton', () => {
    const store = storeWith(duo);
    const onMainBack = jest.fn();
    const onModalClose = jest.fn();

    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <SystemBackButton onPress={onMainBack}>
          <View testID="main-fallback" />
        </SystemBackButton>
      </GranularSafeAreaContext.Provider>
    );

    expect(hostNodes(tree, 'main-fallback')).toHaveLength(0);
    expect(tree.root.findAllByType('NativeAnchor' as never)).toHaveLength(1);
    expect(
      tree.root.findByType('NativeAnchor' as never).props.button
    ).toMatchObject({
      shown: true,
      interactive: true,
      systemImage: 'chevron.backward',
      ownerId: store.backButtonOwnerId,
    });

    // Open a modal (or push a second route) that also mounts SystemBackButton.
    act(() =>
      tree.update(
        <GranularSafeAreaContext.Provider value={store}>
          <SystemBackButton onPress={onMainBack}>
            <View testID="main-fallback" />
          </SystemBackButton>
          <SystemBackButton onPress={onModalClose} icon="close">
            <View testID="modal-fallback" />
          </SystemBackButton>
        </GranularSafeAreaContext.Provider>
      )
    );

    // Neither screen jumps to its fallback button!
    expect(hostNodes(tree, 'main-fallback')).toHaveLength(0);
    expect(hostNodes(tree, 'modal-fallback')).toHaveLength(0);

    const [mainAnchor, modalAnchor] = tree.root.findAllByType(
      'NativeAnchor' as never
    );
    expect(mainAnchor!.props.button).toMatchObject({
      shown: true,
      interactive: true,
      systemImage: 'chevron.backward',
      ownerId: 0,
    });
    expect(modalAnchor!.props.button).toMatchObject({
      shown: true,
      interactive: true,
      systemImage: 'xmark',
      ownerId: store.backButtonOwnerId,
    });

    // Each anchor presses its own handler.
    act(() => modalAnchor!.props.onButtonPress());
    expect(onModalClose).toHaveBeenCalledTimes(1);
    expect(onMainBack).not.toHaveBeenCalled();

    act(() => mainAnchor!.props.onButtonPress());
    expect(onMainBack).toHaveBeenCalledTimes(1);
  });

  it('keeps Back under the status cluster when a push hides the inner Duo tabs and a pop restores them', () => {
    const inner = fixtures.iPhoneDuoInnerLandscape;
    const platter = { x: 879, y: 483, width: 48, height: 162 };
    const tabs = {
      ...inner,
      tabBarEdge: 'right',
      tabBarFrame: platter,
      systemBars: [platter],
      barContainersVisible: true,
      barItemsKnown: true,
    } satisfies GranularSafeAreaMetrics;
    const store = storeWith(tabs);
    const slot = store.getBackButtonSlot();
    expect(slot).toEqual({ x: 879, y: 124, width: 48, height: 48 });
    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <SystemBackButton onPress={() => {}}>
          <View testID="fallback" />
        </SystemBackButton>
      </GranularSafeAreaContext.Provider>
    );

    for (const metrics of [inner, tabs]) {
      act(() => store.publish(buildRegions(metrics), metrics));
      expect(store.getBackButtonSlot()).toBe(slot);
      // The tab bar's bottom line stays where the platter ends, with the tabs or without them.
      expect(store.getSnapshot().systemBars.tabBar).toEqual({
        edge: 'right',
        frame: metrics.tabBarFrame ?? null,
        bottom: 645,
      });
      expect(store.getSnapshot().device.verticalBarEdge).toBe('right');
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      expect(tree.root.findByType(AnchorView).props.button).toMatchObject({
        ...slot,
        shown: true,
        interactive: true,
      });
    }
  });

  it('does not jump when another route or underlying screen introduces a UIKit header bar into window metrics', () => {
    const store = storeWith(duo);
    const tree = render(
      <GranularSafeAreaContext.Provider value={store}>
        <SystemBackButton onPress={() => {}}>
          <View testID="fallback" />
        </SystemBackButton>
      </GranularSafeAreaContext.Provider>
    );

    expect(hostNodes(tree, 'fallback')).toHaveLength(0);

    // Another screen (e.g. pushed TripDetailsScreen with useSystemHeaderItems, or an underlying native-header screen
    // returning while a modal closes) puts a UIKit back button in metrics.systemBars.
    act(() =>
      store.publish(
        buildRegions(duoNativeHeader),
        duoNativeHeader,
        buildRegions(duoNativeHeader, { granular: false })
      )
    );

    // This screen's anchor has not reported `slotOccupied: true`, so its button stays below the status cluster.
    expect(hostNodes(tree, 'fallback')).toHaveLength(0);
    const anchor = tree.root.findByType('NativeAnchor' as never);
    expect(anchor.props.button).toMatchObject({
      shown: true,
      x: 394,
      y: 174,
      width: 48,
      height: 48,
    });

    // Only when *this* screen's own anchor reports `slotOccupied: true` does it give way to UIKit.
    act(() =>
      anchor.props.onWindowChange({
        nativeEvent: {
          inWindow: true,
          slotOccupied: true,
          canReleaseDisabled: false,
        },
      })
    );
    expect(hostNodes(tree, 'fallback')).toHaveLength(1);
    // Slot geometry stays passed to the anchor (`shown: false`) so it can detect when its native header leaves.
    expect(anchor.props.button).toMatchObject({
      shown: false,
      x: 394,
      y: 174,
      width: 48,
      height: 48,
    });

    // When the screen hides its native header again, the system back button returns.
    act(() =>
      anchor.props.onWindowChange({
        nativeEvent: {
          inWindow: true,
          slotOccupied: false,
          canReleaseDisabled: false,
        },
      })
    );
    expect(hostNodes(tree, 'fallback')).toHaveLength(0);
    expect(anchor.props.button).toMatchObject({ shown: true });
  });

  it.each([
    ['', false],
    [' under StrictMode', true],
  ])(
    'holds the system button when enabled flips off on blur until native confirms the view is settled and unobstructed%s',
    (_name, strict) => {
      const store = storeWith(duo);
      const onPress = jest.fn();
      const renderButton = (enabled: boolean) => {
        const button = (
          <GranularSafeAreaContext.Provider value={store}>
            <SystemBackButton onPress={onPress} enabled={enabled}>
              <View testID="fallback" />
            </SystemBackButton>
          </GranularSafeAreaContext.Provider>
        );
        return strict ? <StrictMode>{button}</StrictMode> : button;
      };

      // Starting with enabled=false never shows the system button.
      const initiallyDisabled = render(renderButton(false));
      expect(hostNodes(initiallyDisabled, 'fallback')).toHaveLength(1);
      expect(
        initiallyDisabled.root.findByType('NativeAnchor' as never).props.button
      ).toMatchObject({ shown: false, interactive: false });

      // Starting enabled=true shows the system button.
      const tree = render(renderButton(true));
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      const anchor = tree.root.findByType('NativeAnchor' as never);
      expect(anchor.props.button).toMatchObject({
        shown: true,
        interactive: true,
      });

      // Route blurs (`enabled={isFocused}` flips to false): button stays in place (no jump!) and becomes non-interactive.
      act(() => tree.update(renderButton(false)));
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      expect(anchor.props.button).toMatchObject({
        shown: true,
        interactive: false,
      });
      // Presses are ignored while disabled.
      act(() => anchor.props.onButtonPress());
      expect(onPress).not.toHaveBeenCalled();

      // Route leaves the window (under pushed screen / fullScreenModal): still held so swipe-back has zero jump!
      act(() =>
        anchor.props.onWindowChange({
          nativeEvent: {
            inWindow: false,
            slotOccupied: false,
            canReleaseDisabled: false,
          },
        })
      );
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      expect(store.getSnapshot().backButton).toBeNull();

      // Route regains focus (`enabled` flips back to true): stays shown with zero flicker.
      act(() => tree.update(renderButton(true)));
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      expect(anchor.props.button).toMatchObject({
        shown: true,
        interactive: true,
      });

      // Stationary screen toggles enabled off and native confirms `canReleaseDisabled: true`: releases cleanly.
      act(() => tree.update(renderButton(false)));
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      act(() =>
        anchor.props.onWindowChange({
          nativeEvent: {
            inWindow: true,
            slotOccupied: false,
            canReleaseDisabled: true,
          },
        })
      );
      expect(hostNodes(tree, 'fallback')).toHaveLength(1);
      expect(anchor.props.button).toMatchObject({
        shown: false,
        interactive: false,
      });

      // Real device posture change (unfolding the Duo) releases immediately even while held.
      act(() => tree.update(renderButton(true)));
      act(() => tree.update(renderButton(false)));
      expect(hostNodes(tree, 'fallback')).toHaveLength(0);
      act(() =>
        store.publish(
          buildRegions(fixtures.iPhoneDuoInnerPortrait),
          fixtures.iPhoneDuoInnerPortrait,
          buildRegions(fixtures.iPhoneDuoInnerPortrait, { granular: false })
        )
      );
      expect(hostNodes(tree, 'fallback')).toHaveLength(1);
    }
  );

  it("keeps another button's registration when a mounted button moves to its store", () => {
    // A scope inserted above a mounted button, or taken away, gives it another store while it stays mounted.
    const outer = storeWith(duo);
    const scope = storeWith(duo);
    const onMoved = jest.fn();
    const onStaying = jest.fn();
    const screens = (movedStore: GranularSafeAreaStore | null) => (
      <>
        {movedStore ? (
          <GranularSafeAreaContext.Provider key="moved" value={movedStore}>
            <SystemBackButton onPress={onMoved} />
          </GranularSafeAreaContext.Provider>
        ) : null}
        <GranularSafeAreaContext.Provider key="staying" value={scope}>
          <SystemBackButton onPress={onStaying} icon="close" />
        </GranularSafeAreaContext.Provider>
      </>
    );
    const pressStaying = () => {
      const anchor = tree.root
        .findAllByType('NativeAnchor' as never)
        .find((node) => node.props.button?.systemImage === 'xmark')!;
      act(() => anchor.props.onButtonPress());
    };

    const tree = render(screens(outer));
    act(() => tree.update(screens(scope)));
    pressStaying();
    expect(onStaying).toHaveBeenCalledTimes(1);
    expect(onMoved).not.toHaveBeenCalled();

    // Unmounting the button that moved leaves the other one registered.
    act(() => tree.update(screens(null)));
    pressStaying();
    expect(onStaying).toHaveBeenCalledTimes(2);
  });
});
