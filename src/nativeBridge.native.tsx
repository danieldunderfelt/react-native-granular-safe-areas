import type { Ref } from 'react';
import { Dimensions, Platform, View, type HostInstance } from 'react-native';
import {
  SafeAreaInsetsContext,
  initialWindowMetrics,
} from 'react-native-safe-area-context';
import { metricsFromInsets, ZERO_INSETS } from './geometry';
import { parseMetrics } from './metrics';
import NativeAnchor, {
  type NativeProps as AnchorProps,
} from './specs/GranularSafeAreaAnchorNativeComponent';
import ProviderView, {
  Commands,
  type NativeProps as ProviderProps,
} from './specs/GranularSafeAreaProviderViewNativeComponent';
import NativeView from './specs/GranularSafeAreaViewNativeComponent';
import ScrollEdgeBleedView, {
  type NativeProps as ScrollEdgeBleedProps,
} from './specs/GranularScrollEdgeBleedNativeComponent';
import NativeGranularSafeAreas from './specs/NativeGranularSafeAreas';
import type { GranularSafeAreaMetrics, ScrollAxes } from './types';

// iOS and Android: the same native components on both. The provider reports the window's insets broken down by what
// the system draws there, and `SafeAreaView` measures itself natively, following itself as it moves when it's dynamic.
// Only the scroll-edge bleed and the system back button are iOS's alone.

/** `true` when the native GranularSafeAreas module is linked and available at runtime. */
export const isNativeModuleAvailable = NativeGranularSafeAreas != null;

const isIOS = Platform.OS === 'ios';
export const fallbackInsetsContext = !isNativeModuleAvailable
  ? SafeAreaInsetsContext
  : null;

function FallbackProviderView({
  onMetricsChange: _onMetricsChange,
  paused: _paused,
  scopeId: _scopeId,
  ...props
}: ProviderProps & { ref?: Ref<HostInstance> }) {
  return <View {...props} />;
}

function FallbackAnchorView({
  onWindowChange: _onWindowChange,
  onButtonPress: _onButtonPress,
  button: _button,
  scopeId: _scopeId,
  ...props
}: AnchorProps) {
  return <View {...props} />;
}

function FallbackScrollEdgeBleedView({
  enabled: _enabled,
  ...props
}: ScrollEdgeBleedProps) {
  return <View {...props} />;
}

export const NativeProviderView = isNativeModuleAvailable
  ? ProviderView
  : FallbackProviderView;
/**
 * Reports whether its screen is showing, and on iOS draws the system back button there. Android has no place for a
 * system back button, so it never shows one.
 */
export const AnchorView = isNativeModuleAvailable
  ? NativeAnchor
  : FallbackAnchorView;
/** Measures itself natively, and follows its own position when it's dynamic. */
export const NativeSafeAreaView: typeof NativeView | null =
  isNativeModuleAvailable ? NativeView : null;
/**
 * iOS: widens a child `UIScrollView` under the iPhone Duo's vertical bar while keeping its content inside the safe
 * area. Android has no such bar, and no native view for it: a plain `View`.
 */
export const NativeScrollEdgeBleedView =
  isIOS && isNativeModuleAvailable
    ? ScrollEdgeBleedView
    : FallbackScrollEdgeBleedView;

/**
 * Whether the system back button is drawn natively, by its anchor, in its own screen: on iOS. Android has no place for
 * one; for mocked layouts, the provider draws a stand-in.
 */
export const nativeHostsBackButton = isIOS && isNativeModuleAvailable;

export { BackButtonStandIn } from './BackButtonStandIn';

/** Scrolling is followed natively. */
export const canTrackScrollFromJS = false;

export function subscribeToScroll(_listener: () => unknown): () => void {
  return () => {};
}

export function scrollAxesOf(
  _node: HostInstance | null,
  _provider: HostInstance | null
): ScrollAxes | null {
  return null;
}

export function refreshNativeProvider(view: HostInstance | null) {
  if (isNativeModuleAvailable && view) Commands.refresh(view);
}

export function getInitialWindowMetricsJSON(): string | null {
  return NativeGranularSafeAreas?.getConstants().initialWindowMetrics || null;
}

/**
 * Follows the app's window, for apps without a provider: on iOS an empty view behind everything in the window reports
 * its metrics, the way a provider reports its own; on Android the activity's window does. Falls back to window
 * dimensions and `initialWindowMetrics` bands when the native module isn't linked, and on out-of-tree platforms
 * (`react-native-macos`, `react-native-windows`), which Metro resolves this file for too but which have no native side.
 */
export function observeWindowMetrics(
  listener: (metrics: GranularSafeAreaMetrics) => void
): () => void {
  if (!NativeGranularSafeAreas) {
    // Labelled as `nativeBridge.tsx` labels any other platform without a native side: as the web's, which only has
    // bands.
    const platform: GranularSafeAreaMetrics['platform'] =
      Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';
    const report = () => {
      const { width, height } = Dimensions.get('window');
      listener(
        metricsFromInsets(
          width,
          height,
          initialWindowMetrics?.insets ?? ZERO_INSETS,
          platform
        )
      );
    };
    report();
    const subscription = Dimensions.addEventListener('change', report);
    return () => subscription.remove();
  }
  const subscription = NativeGranularSafeAreas.onWindowMetricsChange((json) => {
    const metrics = parseMetrics(json);
    if (metrics) listener(metrics);
  });
  try {
    NativeGranularSafeAreas.observeWindow();
  } catch (error) {
    subscription.remove();
    throw error;
  }
  return () => {
    subscription.remove();
    NativeGranularSafeAreas?.stopObservingWindow?.();
  };
}

export function refreshWindowMetrics() {
  NativeGranularSafeAreas?.refreshWindow();
}

export function getDiagnosticsJSON(): Promise<string | null> {
  return NativeGranularSafeAreas
    ? NativeGranularSafeAreas.getDiagnostics()
    : Promise.resolve(null);
}
