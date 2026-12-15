import { resizeAccessory } from './accessory';
import {
  deviceInfoEqual,
  getDeviceInfo,
  UNKNOWN_DEVICE,
  type SafeAreaDeviceInfo,
} from './device';
import {
  bottomBarInsetEqual,
  buildRegions,
  getSystemBars,
  getVerticalBar,
  rectsEqual,
  regionsEqual,
  sharedTopBandEqual,
  systemControlsEqual,
  systemTabBarEqual,
  verticalBarBackButtonFrame,
  verticalBarBackButtonSlot,
  type SystemBars,
  type VerticalBar,
} from './geometry';
import type { HostInstance } from 'react-native';
import { createBackButtonId } from './backButtonId';
import { wholeBand } from './bands';
import { metricsWindowId } from './metrics';
import { scheduleRefresh, storeEligibilityChanged } from './refresh';
import { createOwnerId } from './owners';
import type { GranularSafeAreaMetrics, Rect, SafeAreaRegion } from './types';

/** Which symbol a vertical bar back button shows: a back chevron, or a close cross for modals and sheets. */
export type BackButtonIcon = 'back' | 'close';

/** The SF Symbol the system draws for each back button icon. */
export function backButtonSystemImage(icon: BackButtonIcon): string {
  return icon === 'close' ? 'xmark' : 'chevron.backward';
}

/** The back button the provider shows in the vertical bar. */
export type BackButtonState = Readonly<{
  /** Where it is, in the provider's coordinates. */
  frame: Readonly<Rect>;
  icon: BackButtonIcon;
  accessibilityLabel: string;
  /** The registration it belongs to. */
  owner: number;
}>;

/** Shared by all readers until the next publication. Treat its contents as immutable. */
export type GranularSafeAreaSnapshot = Readonly<{
  /** The regions to avoid, in the provider's coordinate space. Includes the vertical bar back button when shown. */
  regions: readonly SafeAreaRegion[];
  /** The same with every inset band whole, as a regular safe area has them. What views avoid by default. */
  bands: readonly SafeAreaRegion[];
  /** The raw platform metrics the regions were built from. `null` until the provider has been measured. */
  metrics: GranularSafeAreaMetrics | null;
  /**
   * The system chrome: the tab bar, the bottom bar line, the shared top band and the controls strip (including the
   * back button). Each part keeps its reference while it doesn't change, and so does the whole while none does. While
   * falling back to bands, `controls` and `sharedTopBand` are `null`.
   */
  systemBars: SystemBars;
  /** The back button shown in the vertical bar, if any. */
  backButton: BackButtonState | null;
  /** Classified device form factor, posture, fold, and granular safe-area capability. */
  device: SafeAreaDeviceInfo;
  /** `true` while runtime band-avoidance fallback is forced (e.g. after a diagnostic check failure). */
  fallbackToBands: boolean;
  /** Bumped whenever elements need to recompute: new regions, or the provider itself moved or resized. */
  version: number;
}>;

export type BackButtonRegistration = {
  onPress: () => unknown;
  icon: BackButtonIcon;
  accessibilityLabel: string;
  /** Turned off by the app, e.g. while the screen isn't focused. */
  enabled: boolean;
  /**
   * Whether the screen the button belongs to is showing: in the window (off-screen screens of a native stack or tabs
   * aren't), and not hidden or fully transparent through an ancestor.
   */
  inWindow: boolean;
  /**
   * When reported by a native anchor, whether this screen's own navigation bar already occupies the vertical bar's
   * back button slot. Omitted on non-native hosts, which fall back to checking window-wide `systemBars`.
   */
  slotOccupied?: boolean;
};

type Registration = BackButtonRegistration & { order: number };

/** How often safe-area views mounting can make the native side re-read the system UI, in milliseconds. */
export const MOUNT_REFRESH_INTERVAL = 300;

/** The layout of a screen's own back button and header items. */
type HeaderLayout = { metrics: GranularSafeAreaMetrics; bar: VerticalBar };

function headerLayout(
  metrics: GranularSafeAreaMetrics | null,
  previous: HeaderLayout | null
): HeaderLayout | null {
  if (!metrics) return null;
  const bar = getVerticalBar(metrics);
  if (!bar) return null;
  if (bar.acceptsControls) return { metrics, bar };

  // During an interactive pop the incoming screen can have bottom tabs until it reaches the side edge. Report
  // those tabs as measured, but keep the outgoing screen's header and its item budget until the gesture settles.
  if (
    !previous ||
    !metrics.tabBarInTransition ||
    metrics.tabBarEdge !== 'bottom'
  ) {
    return null;
  }
  const last = previous.metrics;
  const sameLayout =
    metricsWindowId(metrics) === metricsWindowId(last) &&
    metrics.width === last.width &&
    metrics.height === last.height &&
    metrics.verticalBarEdge === last.verticalBarEdge &&
    bar.edge === previous.bar.edge &&
    bar.top === previous.bar.top &&
    bar.bottom === previous.bar.bottom &&
    bar.centerX === previous.bar.centerX &&
    metrics.divisions.length === last.divisions.length &&
    metrics.divisions.every((division, index) => {
      const old = last.divisions[index];
      return old && old.active === division.active && rectsEqual(old, division);
    });
  return sameLayout ? previous : null;
}

/** What the store works out from one metrics object. */
type Derived = {
  metrics: GranularSafeAreaMetrics | null;
  fallingBack: boolean;
  header: HeaderLayout | null;
  device: SafeAreaDeviceInfo;
  /** The system bars, for the back button frame they were worked out with. */
  systemBars: { backButton: Rect | null; value: SystemBars } | null;
};

/**
 * A provider's regions, kept outside React state. Consumers subscribe and recompute their own insets, so an element
 * re-renders only when its insets actually change, and a provider update never re-renders the tree below it.
 */
export class GranularSafeAreaStore {
  private snapshot: GranularSafeAreaSnapshot = {
    regions: [],
    bands: [],
    metrics: null,
    systemBars: getSystemBars(null),
    backButton: null,
    device: UNKNOWN_DEVICE,
    fallbackToBands: false,
    version: 0,
  };
  private baseRegions: readonly SafeAreaRegion[] = [];
  private baseBands: readonly SafeAreaRegion[] = [];
  private fallbackToBands = false;
  private mocked = false;
  private readonly accessories = new Map<number, SafeAreaRegion>();
  private readonly accessoryNodes = new Map<number, HostInstance>();
  /** The owner id of the vertical bar back button's region: the button view registers under it natively. */
  readonly backButtonOwnerId = createOwnerId();
  private readonly listeners = new Set<() => unknown>();

  private lastRefresh = -Infinity;
  private readonly backButtons = new Map<number, Registration>();
  private backButtonSlot: Rect | null = null;
  private nextOrder = 1;
  private derived: Derived | null = null;
  private metricsKey: string | undefined;

  constructor(
    private readonly measureProvider: () => Rect | null,
    private readonly refreshNative: () => unknown,
    /** The provider's host view. */
    readonly getProviderNode: () => HostInstance | null = () => null,
    /**
     * The `SafeAreaScope` the regions are in, which native views are told so they measure in the same space: the id
     * its native provider view registers under, or 0 for the window, as the default store's regions are.
     */
    readonly scopeId: number = 0
  ) {}

  getSnapshot = (): GranularSafeAreaSnapshot => this.snapshot;

  /**
   * The vertical bar's back button slot (ignoring window-wide UIKit bars on other screens), or `null` when there is no
   * vertical bar accepting controls or while falling back to bands. Keeps its reference while unchanged.
   */
  getBackButtonSlot = (): Readonly<Rect> | null => this.backButtonSlot;

  /** The metrics used to place the screen's header items, or null when there's no usable vertical bar. */
  getHeaderMetrics = (): GranularSafeAreaMetrics | null =>
    this.derived?.header?.metrics ?? null;

  subscribe = (listener: () => unknown): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The provider's rectangle in the root view. Measured at most once per version, however many elements ask. */
  getProviderRect(): Readonly<Rect> | null {
    let cached = providerRects.get(this);
    if (cached?.version !== this.snapshot.version) {
      cached = {
        version: this.snapshot.version,
        rect: this.measureProvider(),
      };
      providerRects.set(this, cached);
    }
    return cached.rect;
  }

  /**
   * Publishes new regions, and the same with whole bands (the regions themselves when they aren't broken down).
   * Subscribers only run if something they can see actually changed.
   */
  publish(
    regions: readonly SafeAreaRegion[],
    metrics: GranularSafeAreaMetrics | null,
    bands: readonly SafeAreaRegion[] = metrics
      ? buildRegions(metrics, { granular: false })
      : regions
  ) {
    const previous = this.snapshot.metrics;
    if (
      metrics &&
      (previous?.width !== metrics.width || previous.height !== metrics.height)
    ) {
      for (const [owner, region] of this.accessories)
        this.accessories.set(owner, resizeAccessory(region, metrics));
    }
    this.baseRegions = regions;
    this.baseBands = bands;
    this.update(metrics);
  }

  /**
   * Forces every consumer (including views tracking individual regions or movement) to avoid whole inset bands instead of refined
   * regions — e.g. when runtime diagnostics detect missing system controls. Pass `false` to resume granular regions.
   */
  setFallbackToBands(enabled: boolean) {
    if (this.fallbackToBands === enabled) return;
    this.fallbackToBands = enabled;
    this.update(this.snapshot.metrics);
  }

  /** Whether this store is driven by `<SafeAreaScope mock={...}>` rather than live native metrics. */
  get isMocked(): boolean {
    return this.mocked;
  }

  setMocked(mocked: boolean) {
    if (this.mocked === mocked) return;
    this.mocked = mocked;
    storeEligibilityChanged(this);
    this.notify();
  }

  /** The provider moved or resized: elements must measure again even though the regions are the same. */
  invalidateLayout() {
    this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1 };
    this.notify();
  }

  /** Asks the native side to re-read the system UI. Calls in the same tick are coalesced into one. */
  requestRefresh = () => {
    this.scheduleRefresh(Date.now());
  };

  /**
   * A safe-area view mounted, which usually means navigation, and that can change the system bars. Each refresh is a
   * walk of the native view hierarchy, so these are throttled: the first in a while refreshes in the next tick, and
   * any more within {@link MOUNT_REFRESH_INTERVAL} of the last refresh share one at its end, so the bars that come
   * with a transition are still picked up.
   */
  requestMountRefresh = () => {
    const now = Date.now();
    this.scheduleRefresh(
      Math.max(now, this.lastRefresh + MOUNT_REFRESH_INTERVAL)
    );
  };

  /** Refreshes at `at` (a `Date.now()` time), unless a refresh is already coming by then. */
  private scheduleRefresh(at: number) {
    scheduleRefresh(this, at, () => {
      this.lastRefresh = Date.now();
      this.refreshNative();
    });
  }

  /**
   * Adds, moves or (with `null`) removes the region of an accessory: app UI floating over the content, which other
   * views avoid when it's drawn on top of them.
   */
  setAccessory(owner: number, region: SafeAreaRegion | null) {
    const current = this.accessories.get(owner);
    if (region) {
      // Preserve a switch between inferred and explicit edges even if the edge is the same today.
      this.accessories.set(owner, region);
      if (current && regionsEqual([current], [region])) return;
    } else if (!this.accessories.delete(owner)) return;
    this.update(this.snapshot.metrics);
  }

  getAccessory(owner: number): SafeAreaRegion | undefined {
    return this.accessories.get(owner);
  }

  /** The web: an accessory's element, to tell from the document order whether it's drawn on top of another one. */
  setAccessoryNode(owner: number, node: HostInstance | null) {
    if (node) this.accessoryNodes.set(owner, node);
    else this.accessoryNodes.delete(owner);
  }

  getAccessoryNode(owner: number): HostInstance | undefined {
    return this.accessoryNodes.get(owner);
  }

  /**
   * A new id for {@link registerBackButton}. Taken up front so a component knows its id while it first renders. It
   * comes from the same counter as `SystemBackButton`'s, so an id taken here can't collide with one of theirs.
   */
  createBackButtonId(): number {
    return createBackButtonId();
  }

  /** Offers a back button for the vertical bar. The most recently registered one that is enabled and showing wins. */
  registerBackButton(id: number, registration: BackButtonRegistration) {
    this.backButtons.set(id, { ...registration, order: this.nextOrder++ });
    this.update(this.snapshot.metrics);
  }

  updateBackButton(id: number, patch: Partial<BackButtonRegistration>) {
    const current = this.backButtons.get(id);
    if (!current) return;
    if (
      (patch.onPress === undefined || patch.onPress === current.onPress) &&
      (patch.icon === undefined || patch.icon === current.icon) &&
      (patch.accessibilityLabel === undefined ||
        patch.accessibilityLabel === current.accessibilityLabel) &&
      (patch.enabled === undefined || patch.enabled === current.enabled) &&
      (patch.inWindow === undefined || patch.inWindow === current.inWindow) &&
      (patch.slotOccupied === undefined ||
        patch.slotOccupied === current.slotOccupied)
    ) {
      return;
    }
    this.backButtons.set(id, { ...current, ...patch });
    this.update(this.snapshot.metrics);
  }

  unregisterBackButton(id: number) {
    if (this.backButtons.delete(id)) this.update(this.snapshot.metrics);
  }

  /** Runs the press handler of `id` (if given and enabled), or else the back button currently shown. */
  pressBackButton = (id?: unknown) => {
    const target =
      typeof id === 'number' ? id : this.snapshot.backButton?.owner;
    if (target === undefined) return;
    const registration = this.backButtons.get(target);
    if (registration?.enabled) registration.onPress();
  };

  private activeBackButton(): [number, Registration] | null {
    let active: [number, Registration] | null = null;
    for (const entry of this.backButtons) {
      const [, registration] = entry;
      if (
        !registration.enabled ||
        !registration.inWindow ||
        registration.slotOccupied
      ) {
        continue;
      }
      if (!active || registration.order > active[1].order) active = entry;
    }
    return active;
  }

  /**
   * Resolve the layout once per metrics update. Accessory and back button registrations reuse it, including
   * any header held through an interactive pop.
   */
  private derive(
    metrics: GranularSafeAreaMetrics | null,
    fallingBack: boolean
  ): Derived {
    const cached = this.derived;
    if (cached?.metrics === metrics && cached.fallingBack === fallingBack) {
      return cached;
    }
    const derived: Derived = {
      metrics,
      fallingBack,
      header: fallingBack
        ? null
        : headerLayout(metrics, cached?.header ?? null),
      device: getDeviceInfo(metrics, { fallbackToBands: fallingBack }),
      systemBars: null,
    };
    this.derived = derived;
    return derived;
  }

  private update(next: GranularSafeAreaMetrics | null) {
    const previous = this.snapshot;
    const fallingBack = this.fallbackToBands;
    // New metrics from the platform are new objects even when nothing changed: keep the ones the snapshot has, so
    // what's derived from them is reused.
    const windowChanged =
      metricsWindowId(previous.metrics) !== metricsWindowId(next);
    const key =
      previous.metrics === next ? this.metricsKey : JSON.stringify(next);
    const metricsChanged = windowChanged || key !== this.metricsKey;
    this.metricsKey = key;
    const metrics = metricsChanged ? next : previous.metrics;
    const derived = this.derive(metrics, fallingBack);
    const verticalBar = derived.header?.bar;
    const slot = verticalBar ? verticalBarBackButtonSlot(verticalBar) : null;
    const slotChanged = !rectsEqual(this.backButtonSlot, slot);
    if (slotChanged) {
      this.backButtonSlot = slot;
    }
    const active = this.activeBackButton();
    const frame =
      verticalBar && active
        ? active[1].slotOccupied !== undefined
          ? slot
          : verticalBarBackButtonFrame(verticalBar)
        : null;
    const backButton: BackButtonState | null =
      frame && active
        ? {
            frame,
            icon: active[1].icon,
            accessibilityLabel: active[1].accessibilityLabel,
            owner: active[0],
          }
        : null;

    // The button is drawn over the column, so everything else avoids it like the bar items UIKit draws there.
    const backButtonRegions: SafeAreaRegion[] =
      backButton && verticalBar
        ? [
            {
              kind: 'controls',
              edge: verticalBar.edge,
              frame: {
                x: verticalBar.column.x,
                y: backButton.frame.y,
                width: verticalBar.column.width,
                height: backButton.frame.height,
              },
              owner: this.backButtonOwnerId,
            },
          ]
        : [];
    // Accessories float over the content anywhere, never inside a band, so they're in both lists. When a vertical bar
    // has no window inset band on its edge (iPhone Duo left Split View), add a full-height column band to `bands` so
    // non-granular views align with the column while sheets covering the back button still ignore it via `covers`.
    // The column holds only the button, so like the one buildRegions adds for UIKit's bars, `avoid` matches it as
    // `controls` rather than as an inset.
    const bandBackButtons: SafeAreaRegion[] =
      backButton &&
      verticalBar &&
      !this.baseBands.some(
        (band) => band.kind === 'inset' && band.edge === verticalBar.edge
      )
        ? [wholeBand(verticalBar.edge, verticalBar.column, ['controls'])]
        : [];
    const accessories = [...this.accessories.values()];
    const bands =
      bandBackButtons.length + accessories.length > 0
        ? [...this.baseBands, ...bandBackButtons, ...accessories]
        : this.baseBands;
    const regions = fallingBack
      ? bands
      : backButtonRegions.length + accessories.length > 0
        ? [...this.baseRegions, ...backButtonRegions, ...accessories]
        : this.baseRegions;
    const { device } = derived;
    const backButtonFrame = backButton?.frame ?? null;
    if (
      !derived.systemBars ||
      !rectsEqual(derived.systemBars.backButton, backButtonFrame)
    ) {
      const computed = getSystemBars(
        metrics,
        backButtonFrame ? [backButtonFrame] : []
      );
      derived.systemBars = {
        backButton: backButtonFrame,
        value: {
          ...computed,
          sharedTopBand: fallingBack ? null : computed.sharedTopBand,
          controls: fallingBack ? null : computed.controls,
        },
      };
    }
    const systemBars = stableSystemBars(
      previous.systemBars,
      derived.systemBars.value
    );

    const regionsChanged = !regionsEqual(previous.regions, regions);
    const bandsChanged = !regionsEqual(previous.bands, bands);
    const sizeChanged =
      previous.metrics?.width !== metrics?.width ||
      previous.metrics?.height !== metrics?.height;
    const deviceChanged = !deviceInfoEqual(previous.device, device);
    const systemBarsChanged = systemBars !== previous.systemBars;
    const fallbackChanged = previous.fallbackToBands !== fallingBack;
    const backButtonChanged = !backButtonsEqual(
      previous.backButton,
      backButton
    );
    if (
      !regionsChanged &&
      !bandsChanged &&
      !metricsChanged &&
      !deviceChanged &&
      !systemBarsChanged &&
      !fallbackChanged &&
      !backButtonChanged &&
      !slotChanged
    ) {
      return;
    }
    this.snapshot = {
      regions: regionsChanged ? regions : previous.regions,
      bands: bandsChanged ? bands : previous.bands,
      metrics,
      systemBars,
      backButton: backButtonChanged ? backButton : previous.backButton,
      device: deviceChanged ? device : previous.device,
      fallbackToBands: fallingBack,
      // Only what elements measure against: metrics that change nothing else (an inactive camera, a new OS version
      // string) don't make every element measure again.
      version:
        regionsChanged ||
        bandsChanged ||
        sizeChanged ||
        fallbackChanged ||
        windowChanged
          ? previous.version + 1
          : previous.version,
    };
    if (windowChanged) storeEligibilityChanged(this);
    this.notify();
  }

  private notify() {
    for (const listener of [...this.listeners]) listener();
  }
}

function backButtonsEqual(
  a: BackButtonState | null,
  b: BackButtonState | null
) {
  if (!a || !b) return a === b;
  return (
    a.owner === b.owner &&
    a.icon === b.icon &&
    a.accessibilityLabel === b.accessibilityLabel &&
    rectsEqual(a.frame, b.frame)
  );
}

/** `next`, with every part that equals `previous`'s taken from `previous`, and `previous` itself if they all do. */
function stableSystemBars(previous: SystemBars, next: SystemBars): SystemBars {
  const tabBar = systemTabBarEqual(previous.tabBar, next.tabBar)
    ? previous.tabBar
    : next.tabBar;
  const bottomBarInset = bottomBarInsetEqual(
    previous.bottomBarInset,
    next.bottomBarInset
  )
    ? previous.bottomBarInset
    : next.bottomBarInset;
  const sharedTopBand = sharedTopBandEqual(
    previous.sharedTopBand,
    next.sharedTopBand
  )
    ? previous.sharedTopBand
    : next.sharedTopBand;
  const controls = systemControlsEqual(previous.controls, next.controls)
    ? previous.controls
    : next.controls;
  if (
    tabBar === previous.tabBar &&
    bottomBarInset === previous.bottomBarInset &&
    sharedTopBand === previous.sharedTopBand &&
    controls === previous.controls
  ) {
    return previous;
  }
  return { tabBar, bottomBarInset, sharedTopBand, controls };
}

const providerRects = new WeakMap<
  GranularSafeAreaStore,
  { version: number; rect: Rect | null }
>();

/** DOM layout and scroll can move the provider between store updates. */
export function measureProviderNow(store: GranularSafeAreaStore) {
  providerRects.delete(store);
  return store.getProviderRect();
}
