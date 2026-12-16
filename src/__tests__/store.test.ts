import { registerStore } from '../refresh';
import { createBackButtonId } from '../backButtonId';
import { fixtures } from '../fixtures';
import { buildRegions, safeAreaViewInsets } from '../geometry';
import { parseMetricsObject } from '../metrics';
import {
  GranularSafeAreaStore,
  MOUNT_REFRESH_INTERVAL,
  type BackButtonRegistration,
} from '../store';
import type { SafeAreaRegionKind } from '../types';

const duo = fixtures.iPhoneDuoOuterPortraitWithTabBar;

function makeStore() {
  const measure = jest.fn(() => ({ x: 0, y: 0, width: 466, height: 678 }));
  const refresh = jest.fn();
  const store = new GranularSafeAreaStore(measure, refresh);
  const listener = jest.fn();
  store.subscribe(listener);
  return { store, measure, refresh, listener };
}

describe('GranularSafeAreaStore', () => {
  describe('accessories', () => {
    const boardingPass = {
      kind: 'accessory' as const,
      edge: 'bottom' as const,
      frame: { x: 12, y: 560, width: 442, height: 70 },
      owner: -42,
    };

    it('adds an accessory to the regions and to the bands, where views avoiding whole bands find it', () => {
      const { store, listener } = makeStore();
      store.publish(
        buildRegions(duo),
        duo,
        buildRegions(duo, { granular: false })
      );
      listener.mockClear();
      store.setAccessory(boardingPass.owner, boardingPass);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().regions).toContainEqual(boardingPass);
      expect(store.getSnapshot().bands).toContainEqual(boardingPass);
    });

    it('ignores an accessory reported again where it already is, and removes it', () => {
      const { store, listener } = makeStore();
      store.publish(buildRegions(duo), duo);
      store.setAccessory(boardingPass.owner, boardingPass);
      listener.mockClear();
      store.setAccessory(boardingPass.owner, { ...boardingPass });
      expect(listener).not.toHaveBeenCalled();
      store.setAccessory(boardingPass.owner, null);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().regions).not.toContainEqual(boardingPass);
    });
  });

  it('notifies when the regions change, and not when equal regions are published again', () => {
    const { store, listener } = makeStore();
    store.publish(buildRegions(duo), duo);
    expect(listener).toHaveBeenCalledTimes(1);
    // A fresh native event with the same values, e.g. after a refresh that found nothing new.
    const again = JSON.parse(JSON.stringify(duo));
    store.publish(buildRegions(again), again);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('shares unchanged snapshot data without freezing caller-owned inputs', () => {
    const { store } = makeStore();
    const metrics = { ...duo, insets: { ...duo.insets } };
    const regions = buildRegions(metrics);
    store.publish(regions, metrics);
    const first = store.getSnapshot();
    expect(first.metrics).toBe(metrics);
    expect(first.regions).toBe(regions);
    expect(Object.isFrozen(metrics)).toBe(false);
    expect(Object.isFrozen(metrics.insets)).toBe(false);
    expect(Object.isFrozen(regions)).toBe(false);
    expect(Object.isFrozen(regions[0]?.frame)).toBe(false);

    store.publish(buildRegions(metrics), { ...metrics });
    expect(store.getSnapshot()).toBe(first);
    store.invalidateLayout();
    const next = store.getSnapshot();
    expect(next).not.toBe(first);
    expect(next.version).toBe(first.version + 1);
    expect(next.regions).toBe(first.regions);
    expect(next.bands).toBe(first.bands);
    expect(next.metrics).toBe(first.metrics);
    expect(next.device).toBe(first.device);
    expect(next.systemBars).toBe(first.systemBars);
  });

  it('notifies when the system UI changes, such as the Dynamic Island growing', () => {
    const { store, listener } = makeStore();
    store.publish(buildRegions(duo), duo);
    const liveActivity = {
      ...duo,
      occlusions: [{ x: 396, y: 20, width: 46, height: 260, active: true }],
    };
    store.publish(buildRegions(liveActivity), liveActivity);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().regions[0]?.frame.height).toBe(280);
  });

  it('measures the provider once per change, however many elements ask', () => {
    const { store, measure } = makeStore();
    store.publish(buildRegions(duo), duo);
    store.getProviderRect();
    store.getProviderRect();
    expect(measure).toHaveBeenCalledTimes(1);
    store.invalidateLayout();
    store.getProviderRect();
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it('asks elements to measure again only when what they measure against changes', () => {
    const { store, measure } = makeStore();
    store.publish(buildRegions(duo), duo);
    store.getProviderRect();
    const { version } = store.getSnapshot();
    // A camera turning off that no region comes from: new metrics, the same regions and size.
    const inactive = {
      ...duo,
      occlusions: [
        ...duo.occlusions,
        { x: 200, y: 300, width: 10, height: 10, active: false },
      ],
    };
    store.publish(buildRegions(inactive), inactive);
    expect(store.getSnapshot().metrics).toBe(inactive);
    expect(store.getSnapshot().version).toBe(version);
    store.getProviderRect();
    expect(measure).toHaveBeenCalledTimes(1);
    // The provider resized.
    const wider = { ...inactive, width: 500 };
    store.publish(buildRegions(inactive), wider);
    expect(store.getSnapshot().version).toBe(version + 1);
  });

  it('works out the device and the system bars once per metrics, not on every accessory frame', () => {
    const device = jest.requireActual(
      '../device'
    ) as typeof import('../device');
    const geometry = jest.requireActual(
      '../geometry'
    ) as typeof import('../geometry');
    const deviceInfo = jest.spyOn(device, 'getDeviceInfo');
    const systemBars = jest.spyOn(geometry, 'getSystemBars');
    const { store } = makeStore();
    store.publish(buildRegions(duo), duo);
    const before = {
      device: deviceInfo.mock.calls.length,
      bars: systemBars.mock.calls.length,
    };
    for (let y = 500; y < 510; y++) {
      store.setAccessory(-7, {
        kind: 'accessory',
        edge: 'bottom',
        frame: { x: 12, y, width: 200, height: 60 },
        owner: -7,
      });
    }
    // The same metrics again, as a new object from the platform.
    const again = JSON.parse(JSON.stringify(duo));
    store.publish(buildRegions(again), again);
    expect(deviceInfo.mock.calls.length).toBe(before.device);
    expect(systemBars.mock.calls.length).toBe(before.bars);
    deviceInfo.mockRestore();
    systemBars.mockRestore();
  });

  it('notifies on a layout change even when the regions are the same', () => {
    const { store, listener } = makeStore();
    store.publish(buildRegions(duo), duo);
    store.invalidateLayout();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('coalesces refresh requests in the same tick', () => {
    jest.useFakeTimers();
    const { store, refresh } = makeStore();
    store.requestRefresh();
    store.requestRefresh();
    store.requestRefresh();
    jest.runAllTimers();
    expect(refresh).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('refreshes for views mounting at most once per interval, the first right away and the rest at its end', () => {
    jest.useFakeTimers();
    const { store, refresh } = makeStore();
    // A screen mounting.
    store.requestMountRefresh();
    store.requestMountRefresh();
    jest.advanceTimersByTime(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    // List rows mounting in batches as it scrolls, or the rest of a transition.
    for (let i = 0; i < 5; i++) {
      jest.advanceTimersByTime(50);
      store.requestMountRefresh();
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(MOUNT_REFRESH_INTERVAL);
    expect(refresh).toHaveBeenCalledTimes(2);
    // Nothing more was asked for.
    jest.advanceTimersByTime(MOUNT_REFRESH_INTERVAL * 3);
    expect(refresh).toHaveBeenCalledTimes(2);
    // After a quiet while, right away again.
    store.requestMountRefresh();
    jest.advanceTimersByTime(0);
    expect(refresh).toHaveBeenCalledTimes(3);
    // An explicit refresh doesn't wait for the interval.
    store.requestMountRefresh();
    store.requestRefresh();
    jest.advanceTimersByTime(0);
    expect(refresh).toHaveBeenCalledTimes(4);
    jest.advanceTimersByTime(MOUNT_REFRESH_INTERVAL);
    expect(refresh).toHaveBeenCalledTimes(4);
    jest.useRealTimers();
  });

  describe('vertical bar back button', () => {
    const plainDuo = fixtures.iPhoneDuoOuterPortrait;
    const register = (
      store: GranularSafeAreaStore,
      overrides: Partial<BackButtonRegistration> = {}
    ) => {
      const id = store.createBackButtonId();
      const onPress = jest.fn();
      store.registerBackButton(id, {
        onPress,
        icon: 'back',
        accessibilityLabel: 'Back',
        enabled: true,
        inWindow: true,
        ...overrides,
      });
      return { id, onPress };
    };

    it('hands out ids no other store or SystemBackButton has', () => {
      // A button whose store changes keeps its id, so an id taken from one store must be free in every other one.
      const ids = [
        makeStore().store.createBackButtonId(),
        makeStore().store.createBackButtonId(),
        createBackButtonId(),
      ];
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('shows the button below the status cluster, and adds it as a region', () => {
      const { store } = makeStore();
      store.publish(buildRegions(plainDuo), plainDuo);
      const { id } = register(store);
      const { backButton, regions } = store.getSnapshot();
      expect(backButton).toMatchObject({
        owner: id,
        frame: { x: 394, y: 174, width: 48, height: 48 },
      });
      expect(regions).toContainEqual({
        kind: 'controls',
        edge: 'right',
        frame: { x: 382, y: 174, width: 84, height: 48 },
        // Drawn by the button, so a sheet over it ignores it.
        owner: store.backButtonOwnerId,
      });
    });

    it('shows nothing without a vertical bar', () => {
      const { store } = makeStore();
      const phone = fixtures.iPhone18ProPortrait;
      store.publish(buildRegions(phone), phone);
      register(store);
      expect(store.getSnapshot().backButton).toBeNull();
    });

    it('goes to the most recent screen that is showing, and presses its handler', () => {
      const { store } = makeStore();
      store.publish(buildRegions(plainDuo), plainDuo);
      const first = register(store);
      const second = register(store);
      expect(store.getSnapshot().backButton?.owner).toBe(second.id);

      // The second screen's tab is no longer selected.
      store.updateBackButton(second.id, { inWindow: false });
      expect(store.getSnapshot().backButton?.owner).toBe(first.id);
      store.pressBackButton();
      expect(first.onPress).toHaveBeenCalledTimes(1);
      expect(second.onPress).not.toHaveBeenCalled();

      store.unregisterBackButton(first.id);
      expect(store.getSnapshot().backButton).toBeNull();
    });

    it('skips disabled buttons', () => {
      const { store } = makeStore();
      store.publish(buildRegions(plainDuo), plainDuo);
      register(store, { enabled: false });
      expect(store.getSnapshot().backButton).toBeNull();
    });

    it('follows the status cluster as it grows', () => {
      const { store } = makeStore();
      store.publish(buildRegions(plainDuo), plainDuo);
      register(store);
      const liveActivity = {
        ...plainDuo,
        occlusions: [{ x: 382, y: 0, width: 84, height: 290, active: true }],
      };
      store.publish(buildRegions(liveActivity), liveActivity);
      expect(store.getSnapshot().backButton?.frame.y).toBe(290);
    });

    it('holds a swipe-back slot only in the same store, window and layout', () => {
      const { store } = makeStore();
      const inner = { ...fixtures.iPhoneDuoInnerLandscape, windowId: 'A' };
      const swipe = {
        ...inner,
        tabBarEdge: 'bottom',
        tabBarFrame: { x: -285, y: 586, width: 951, height: 83 },
        tabBarInTransition: true,
        systemBars: [{ x: 0, y: 586, width: 666, height: 83 }],
      };
      const publish = (data: object) => {
        const metrics = parseMetricsObject(data);
        if (!metrics) throw new Error('Invalid test metrics');
        store.publish(buildRegions(metrics), metrics);
      };
      register(store, { slotOccupied: false });
      publish(swipe);
      expect(store.getBackButtonSlot()).toBeNull();
      for (const change of [
        { windowId: 'B' },
        { width: 950 },
        { height: 668 },
        { divisions: [] },
        { divisions: fixtures.iPhoneDuoInnerBookFold.divisions },
        { verticalBarEdge: 'leading' },
        { verticalBarEdge: null },
        { tabBarInTransition: 'true' },
      ]) {
        publish(inner);
        const button = store.getSnapshot().backButton;
        expect(button).not.toBeNull();
        publish(swipe);
        expect(store.getSnapshot().backButton).toBe(button);
        const other = makeStore().store;
        other.publish([], store.getSnapshot().metrics);
        expect(other.getBackButtonSlot()).toBeNull();
        publish({ ...swipe, ...change });
        expect(store.getBackButtonSlot()).toBeNull();
        publish(swipe);
        expect(store.getBackButtonSlot()).toBeNull();
      }
    });

    it('tracks the vertical bar back button slot independently of other screens UIKit bars and respects per-screen slotOccupied', () => {
      const { store } = makeStore();
      const withNativeHeader = fixtures.iPhoneDuoOuterPortraitWithNativeHeader;
      store.publish(buildRegions(withNativeHeader), withNativeHeader);

      // Slot geometry stays available even when another screen in the window has a UIKit back button.
      expect(store.getBackButtonSlot()).toEqual({
        x: 394,
        y: 174,
        width: 48,
        height: 48,
      });

      // Without native per-screen reporting, the store falls back to window-wide UIKit bar checks.
      const fallback = register(store);
      expect(store.getSnapshot().backButton).toBeNull();
      store.unregisterBackButton(fallback.id);

      // With native per-screen reporting (`slotOccupied: false`), a modal or sibling screen keeps its back button
      // even while an underlying screen has a UIKit header bar in `metrics.systemBars`.
      const modal = register(store, { icon: 'close', slotOccupied: false });
      expect(store.getSnapshot().backButton).toMatchObject({
        owner: modal.id,
        icon: 'close',
        frame: { x: 394, y: 174, width: 48, height: 48 },
      });

      // A screen whose *own* native header occupies the slot (`slotOccupied: true`) gives way.
      const nativeHeaderScreen = register(store, { slotOccupied: true });
      expect(store.getSnapshot().backButton?.owner).toBe(modal.id);
      store.unregisterBackButton(nativeHeaderScreen.id);

      // `pressBackButton(id)` presses the targeted button only while enabled, and ignoring non-number press events
      // preserves the default active-owner behavior.
      store.pressBackButton(modal.id);
      expect(modal.onPress).toHaveBeenCalledTimes(1);
      store.pressBackButton({ nativeEvent: {} });
      expect(modal.onPress).toHaveBeenCalledTimes(2);
      store.updateBackButton(modal.id, { enabled: false });
      store.pressBackButton(modal.id);
      expect(modal.onPress).toHaveBeenCalledTimes(2);
    });

    it('adds a full-height left column band in bands on left Split View when back button is active, while sheets still ignore it', () => {
      const { store } = makeStore();
      const leftSplit = fixtures.iPhoneDuoInnerSplitLeft;
      store.publish(buildRegions(leftSplit), leftSplit);
      const id = store.createBackButtonId();
      store.registerBackButton(id, {
        onPress: jest.fn(),
        icon: 'back',
        accessibilityLabel: 'Back',
        enabled: true,
        inWindow: true,
      });

      const snapshot = store.getSnapshot();
      expect(snapshot.backButton?.frame).toEqual({
        x: 24,
        y: 24,
        width: 48,
        height: 48,
      });
      expect(snapshot.regions).toContainEqual({
        kind: 'controls',
        edge: 'left',
        frame: { x: 0, y: 24, width: 84, height: 48 },
        owner: store.backButtonOwnerId,
      });
      expect(snapshot.bands).toContainEqual({
        kind: 'inset',
        edge: 'left',
        frame: { x: 0, y: 0, width: 84, height: 669 },
        kinds: ['controls'],
      });

      // Non-granular views anywhere in the screen align to the 84 pt column, while a sheet above the back button gets 0.
      const splitBounds = { width: leftSplit.width, height: leftSplit.height };
      expect(
        safeAreaViewInsets(
          { x: 0, y: 200, width: 469, height: 100 },
          {
            regions: snapshot.regions,
            bands: snapshot.bands,
            bounds: splitBounds,
            edges: ['left'],
          }
        ).left
      ).toBe(84);
      expect(
        safeAreaViewInsets(
          { x: 0, y: 200, width: 469, height: 100 },
          {
            regions: snapshot.regions,
            bands: snapshot.bands,
            bounds: splitBounds,
            edges: ['left'],
            covers: () => false,
          }
        ).left
      ).toBe(0);

      // The column holds only the button: like the one buildRegions adds for UIKit's bars, `avoid` matches it as
      // controls, not as an inset.
      const avoiding = (avoid: SafeAreaRegionKind[]) =>
        safeAreaViewInsets(
          { x: 0, y: 200, width: 469, height: 100 },
          {
            regions: snapshot.regions,
            bands: snapshot.bands,
            bounds: splitBounds,
            edges: ['left'],
            avoid,
          }
        ).left;
      expect(avoiding(['controls'])).toBe(84);
      expect(avoiding(['inset'])).toBe(0);
    });
  });

  it('publishes system bars and the device fold', () => {
    const { store } = makeStore();
    expect(store.getSnapshot().systemBars).toEqual({
      tabBar: { edge: 'bottom', frame: null, bottom: null },
      bottomBarInset: null,
      sharedTopBand: null,
      controls: null,
    });
    const portrait = { ...fixtures.iPhoneDuoInnerPortrait, bottomBarInset: 20 };
    store.publish(buildRegions(portrait), portrait);
    const { systemBars, device } = store.getSnapshot();
    expect(systemBars.bottomBarInset).toBe(20);
    expect(systemBars.sharedTopBand).toEqual({
      height: 82,
      left: 0,
      right: 144,
      center: 48,
    });
    // Shifting only the top bar vertical center updates `sharedTopBand` cleanly.
    const movedCenter = {
      ...portrait,
      topBarRegionInsets: { top: 20, right: 144, bottom: 883, left: 16 },
    };
    store.publish(buildRegions(movedCenter), movedCenter);
    expect(store.getSnapshot().systemBars.sharedTopBand).toEqual({
      height: 82,
      left: 0,
      right: 144,
      center: 44,
    });
    store.publish(buildRegions(portrait), portrait);
    expect(systemBars.tabBar).toEqual({
      edge: 'bottom',
      frame: null,
      bottom: null,
    });
    expect(systemBars.controls).toBeNull();
    expect(device.fold).toEqual({
      frame: { x: 0, y: 455.5, width: 669, height: 40 },
      orientation: 'horizontal',
      active: false,
      placement: 'interior',
    });
    expect(store.getSnapshot()).not.toHaveProperty('fold');
    expect(store.getSnapshot()).not.toHaveProperty('systemControls');
  });

  it('keeps system bars and each of their parts the same objects while they do not change', () => {
    const { store } = makeStore();
    const withTabBar = fixtures.iPhoneDuoOuterPortraitWithTabBar;
    store.publish(buildRegions(withTabBar), withTabBar);
    const first = store.getSnapshot().systemBars;
    expect(first.controls).not.toBeNull();
    expect(first.tabBar.edge).toBe('right');

    // Same metrics, new objects: nothing changes.
    const copy = JSON.parse(JSON.stringify(withTabBar));
    store.publish(buildRegions(copy), copy);
    expect(store.getSnapshot().systemBars).toBe(first);

    // Only the bottom bar inset changes: the tab bar's bottom line follows it, the other parts stay the same objects.
    const inset = { ...withTabBar, bottomBarInset: 21 };
    store.publish(buildRegions(inset), inset);
    const second = store.getSnapshot().systemBars;
    expect(second).not.toBe(first);
    expect(second.bottomBarInset).toBe(21);
    expect(second.tabBar).toEqual({ ...first.tabBar, bottom: 657 });
    expect(second.controls).toBe(first.controls);
    expect(second.sharedTopBand).toBe(first.sharedTopBand);

    // A change below the epsilon is no change.
    const nudged = { ...withTabBar, bottomBarInset: 21.1 };
    store.publish(buildRegions(nudged), nudged);
    expect(store.getSnapshot().systemBars).toBe(second);

    // A back button joins the controls strip, but leaves the tab bar alone.
    const id = store.createBackButtonId();
    store.registerBackButton(id, {
      onPress: jest.fn(),
      icon: 'back',
      accessibilityLabel: 'Back',
      enabled: true,
      inWindow: true,
    });
    const third = store.getSnapshot().systemBars;
    expect(third.controls).not.toBe(second.controls);
    expect(third.controls!.occupied.length).toBeGreaterThan(
      second.controls!.occupied.length
    );
    expect(third.tabBar).toBe(second.tabBar);
  });

  it('keeps the tab bar and bottom bar inset but drops controls and the shared top band while falling back to bands', () => {
    const { store } = makeStore();
    const withTabBar = {
      ...fixtures.iPhoneDuoOuterPortraitWithTabBar,
      bottomBarInset: 21,
    };
    store.publish(buildRegions(withTabBar), withTabBar);
    const before = store.getSnapshot().systemBars;
    store.setFallbackToBands(true);
    const during = store.getSnapshot().systemBars;
    expect(during.controls).toBeNull();
    expect(during.sharedTopBand).toBeNull();
    expect(during.tabBar).toBe(before.tabBar);
    expect(during.bottomBarInset).toBe(21);

    const inner = fixtures.iPhoneDuoInnerPortrait;
    store.publish(buildRegions(inner), inner);
    expect(store.getSnapshot().systemBars.sharedTopBand).toBeNull();
    store.setFallbackToBands(false);
    expect(store.getSnapshot().systemBars.sharedTopBand).not.toBeNull();
  });

  it('stops notifying after unsubscribing', () => {
    const { store } = makeStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.publish(buildRegions(duo), duo);
    expect(listener).not.toHaveBeenCalled();
  });

  describe('band fallback mode', () => {
    it('switches regions to whole bands while preserving accessories, and restores granular regions when cleared', () => {
      const { store, listener } = makeStore();
      const plainDuo = fixtures.iPhoneDuoOuterPortrait;
      const accessory = {
        kind: 'accessory' as const,
        edge: 'bottom' as const,
        frame: { x: 12, y: 560, width: 442, height: 70 },
        owner: -10,
      };
      store.publish(
        buildRegions(plainDuo),
        plainDuo,
        buildRegions(plainDuo, { granular: false })
      );
      store.setAccessory(accessory.owner, accessory);
      const id = store.createBackButtonId();
      store.registerBackButton(id, {
        onPress: jest.fn(),
        icon: 'back',
        accessibilityLabel: 'Back',
        enabled: true,
        inWindow: true,
      });

      expect(store.getSnapshot().device).toMatchObject({
        type: 'foldable',
        posture: 'folded',
        granularSupported: true,
      });
      expect(store.getSnapshot().backButton).not.toBeNull();
      expect(store.getSnapshot().systemBars.controls).not.toBeNull();

      listener.mockClear();
      store.setFallbackToBands(true);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().fallbackToBands).toBe(true);
      expect(store.getSnapshot().regions.map((r) => r.kind)).toEqual([
        'inset',
        'inset',
        'accessory',
      ]);
      expect(store.getSnapshot().backButton).toBeNull();
      expect(store.getSnapshot().systemBars.controls).toBeNull();
      expect(store.getSnapshot().device.granularSupported).toBe(false);

      // Re-setting the same value is a no-op.
      store.setFallbackToBands(true);
      expect(listener).toHaveBeenCalledTimes(1);

      // Clearing restores granular regions, back button, system controls, and granularSupported.
      store.setFallbackToBands(false);
      expect(listener).toHaveBeenCalledTimes(2);
      expect(store.getSnapshot().fallbackToBands).toBe(false);
      expect(store.getSnapshot().regions.map((r) => r.kind)).toEqual([
        'status',
        'inset',
        'controls',
        'accessory',
      ]);
      expect(store.getSnapshot().backButton?.owner).toBe(id);
      expect(store.getSnapshot().systemBars.controls).not.toBeNull();
      expect(store.getSnapshot().device.granularSupported).toBe(true);
    });
  });
});

test('unregistering a provider cancels its pending mount refresh and allows a later remount', () => {
  jest.useFakeTimers();
  try {
    const { store, refresh } = makeStore();
    const stop = registerStore(store);
    store.requestMountRefresh();
    stop();
    jest.runOnlyPendingTimers();
    expect(refresh).not.toHaveBeenCalled();
    const again = registerStore(store);
    store.requestMountRefresh();
    jest.runOnlyPendingTimers();
    expect(refresh).toHaveBeenCalledTimes(1);
    again();
  } finally {
    jest.useRealTimers();
  }
});
