import { StyleSheet, type ViewProps } from 'react-native';
import { NativeScrollEdgeBleedView } from './nativeBridge';

export type ScrollEdgeBleedProps = ViewProps & {
  /**
   * Whether the nearest child `ScrollView` / `FlatList` should widen under the iPhone Duo's vertical bar safe area
   * while keeping its rows aligned inside the safe area. UIKit's scroll-edge blur and scroll indicator then reach the
   * screen edge under the vertical bar, matching Apple's system apps.
   *
   * No-op on regular iPhones, iPads, Android, and Web. Defaults to `true`.
   */
  enabled?: boolean;
};

/**
 * Wraps a screen's scroll view inside a column padded away from the iPhone Duo's vertical bar. On iOS 27.1+, widens
 * the underlying `UIScrollView` under the vertical bar while keeping its React Native content aligned inside the safe
 * area, so scroll-edge blurs and scroll indicators extend cleanly under the glass bar.
 */
export function ScrollEdgeBleed({
  enabled = true,
  style,
  ...rest
}: ScrollEdgeBleedProps) {
  return (
    <NativeScrollEdgeBleedView
      {...rest}
      enabled={enabled}
      style={[styles.fill, style]}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
