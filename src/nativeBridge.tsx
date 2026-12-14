import type { Ref } from 'react';
import { Dimensions, Platform, View, type HostInstance } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { metricsFromInsets, ZERO_INSETS } from './geometry';
import type { NativeProps as AnchorProps } from './specs/GranularSafeAreaAnchorNativeComponent';
import type NativeView from './specs/GranularSafeAreaViewNativeComponent';
import type { NativeProps as ScrollEdgeBleedProps } from './specs/GranularScrollEdgeBleedNativeComponent';
import type { EdgeInsets, GranularSafeAreaMetrics, ScrollAxes } from './types';
import type { NativeProps } from './specs/GranularSafeAreaProviderViewNativeComponent';

// Platforms without a native side: the web, and any other platform React Native runs on. The provider falls back to
// the regular insets from react-native-safe-area-context, so everything behaves like a regular safe area.

/** `false` on web and platforms without a native GranularSafeAreas implementation. */
export const isNativeModuleAvailable = false;
export const fallbackInsetsContext = null;

export function NativeProviderView({
  onMetricsChange: _onMetricsChange,
  paused: _paused,
  scopeId: _scopeId,
  ...props
}: NativeProps & { ref?: Ref<HostInstance> }) {
  return <View {...props} />;
}

/**
 * Always "in a window": without native support, the most recently registered back button wins. It doesn't draw the
 * button: the provider draws {@link BackButtonStandIn} instead.
 */
export function AnchorView({
  onWindowChange: _onWindowChange,
  onButtonPress: _onButtonPress,
  button: _button,
  scopeId: _scopeId,
  ...props
}: AnchorProps) {
  return <View {...props} />;
}

/** Whether the system back button is drawn natively, in its own screen. Elsewhere the provider draws a stand-in. */
export const nativeHostsBackButton = false;

export { BackButtonStandIn } from './BackButtonStandIn';

/** No native view yet: `SafeAreaView` measures itself from JS. */
export const NativeSafeAreaView: typeof NativeView | null = null;

/** iOS-only vertical-bar scroll-edge bleed; plain `<View>` on web and other platforms. */
export function NativeScrollEdgeBleedView({
  enabled: _enabled,
  ...props
}: ScrollEdgeBleedProps) {
  return <View {...props} />;
}

/** Whether {@link subscribeToScroll} reports anything: on the web, not on other platforms without a native side. */
export const canTrackScrollFromJS = Platform.OS === 'web';

type ScrollTarget = {
  addEventListener(
    type: 'scroll',
    listener: () => void,
    options: { capture: boolean; passive: boolean }
  ): void;
  removeEventListener(
    type: 'scroll',
    listener: () => void,
    options: { capture: boolean }
  ): void;
};

const scrollListeners = new Set<() => unknown>();
let scrollFrame: number | null = null;

function handleScroll() {
  if (scrollFrame !== null) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = null;
    for (const listener of [...scrollListeners]) listener();
  });
}

/**
 * Web: calls `listener` once per frame while anything on the page scrolls. One capturing listener on the document
 * serves every subscriber. Elsewhere, scrolling can't be observed from JS, so it never calls it.
 */
export function subscribeToScroll(listener: () => unknown): () => void {
  const target = (globalThis as { document?: ScrollTarget }).document;
  if (!target) return () => {};
  if (scrollListeners.size === 0) {
    target.addEventListener('scroll', handleScroll, {
      capture: true,
      passive: true,
    });
  }
  scrollListeners.add(listener);
  return () => {
    scrollListeners.delete(listener);
    if (scrollListeners.size === 0) {
      target.removeEventListener('scroll', handleScroll, { capture: true });
      if (scrollFrame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollFrame);
        scrollFrame = null;
      }
    }
  };
}

type DomElement = {
  parentElement: DomElement | null;
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
};
type DomWindow = {
  getComputedStyle(element: DomElement): {
    overflowX: string;
    overflowY: string;
  };
};

const SCROLLING = new Set(['auto', 'scroll']);

/**
 * Web: which way the elements between `node` and the provider scroll, read from the DOM (React Native Web's `ScrollView` doesn't
 * provide `ScrollView.Context`). `null` elsewhere.
 */
export function scrollAxesOf(
  node: HostInstance | null,
  provider: HostInstance | null
): ScrollAxes | null {
  const view = (globalThis as { window?: DomWindow }).window;
  if (Platform.OS !== 'web' || !view || !node) return null;
  // Computed styles are live, and a list may begin to overflow without its rows receiving onLayout.
  const ancestors: {
    element: DomElement;
    style: ReturnType<DomWindow['getComputedStyle']>;
  }[] = [];
  // Scrolling above the provider moves it along with the element, so it changes nothing.
  const stop = provider as unknown as DomElement | null;
  let element = (node as unknown as DomElement).parentElement;
  while (element && element !== stop) {
    ancestors.push({ element, style: view.getComputedStyle(element) });
    element = element.parentElement;
  }
  return {
    get vertical() {
      return ancestors.some(
        ({ element: e, style }) =>
          SCROLLING.has(style.overflowY) && e.scrollHeight > e.clientHeight
      );
    },
    get horizontal() {
      return ancestors.some(
        ({ element: e, style }) =>
          SCROLLING.has(style.overflowX) && e.scrollWidth > e.clientWidth
      );
    },
  };
}

export function refreshNativeProvider(_view: HostInstance | null) {}

type WebProbe = {
  style: { cssText: string };
  addEventListener?(type: 'transitionend', callback: () => void): void;
  removeEventListener?(type: 'transitionend', callback: () => void): void;
};
type WebDocument = {
  body: { appendChild(node: unknown): void; removeChild(node: unknown): void };
  createElement(tag: 'div'): WebProbe;
};
type WebWindow = {
  innerWidth: number;
  innerHeight: number;
  getComputedStyle(node: unknown): Record<string, string>;
  addEventListener(type: 'resize', listener: () => void): void;
  removeEventListener(type: 'resize', listener: () => void): void;
};

/** The web: the browser's safe-area insets, read from `env(safe-area-inset-*)`. */
function webInsets(probe: WebProbe, view: WebWindow): EdgeInsets {
  // Computed styles are live. Detached elements lose their values in WebKit.
  const style = view.getComputedStyle(probe);
  const read = (value: string | undefined) => parseFloat(value ?? '') || 0;
  return {
    top: read(style.paddingTop),
    right: read(style.paddingRight),
    bottom: read(style.paddingBottom),
    left: read(style.paddingLeft),
  };
}

/**
 * Follows the app's window, for apps without a provider: its size and regular insets. The web reads the browser's;
 * other platforms without a native side, react-native-safe-area-context's.
 */
export function observeWindowMetrics(
  listener: (metrics: GranularSafeAreaMetrics) => void
): () => void {
  const globals = globalThis as { document?: WebDocument; window?: WebWindow };
  if (Platform.OS === 'web' && globals.document?.body && globals.window) {
    const document = globals.document;
    const view = globals.window;
    const probe = document.createElement('div');
    // Listen for changes to env() even if the browser viewport keeps its size.
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'transition:padding 0.01s;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(probe);
    const report = () =>
      listener(
        metricsFromInsets(
          view.innerWidth,
          view.innerHeight,
          webInsets(probe, view),
          'web'
        )
      );
    const stop = () => {
      view.removeEventListener('resize', report);
      probe.removeEventListener?.('transitionend', report);
      document.body.removeChild(probe);
    };
    try {
      report();
      probe.addEventListener?.('transitionend', report);
      view.addEventListener('resize', report);
      return stop;
    } catch (error) {
      stop();
      throw error;
    }
  }
  const report = () => {
    const { width, height } = Dimensions.get('window');
    listener(
      metricsFromInsets(
        width,
        height,
        initialWindowMetrics?.insets ?? ZERO_INSETS,
        Platform.OS === 'android' ? 'android' : 'web'
      )
    );
  };
  report();
  const subscription = Dimensions.addEventListener('change', report);
  return () => subscription.remove();
}

export function refreshWindowMetrics() {}

export function getInitialWindowMetricsJSON(): string | null {
  return null;
}

export function getDiagnosticsJSON(): Promise<string | null> {
  return Promise.resolve(null);
}
