import { StyleSheet, Text, View } from 'react-native';
import {
  SafeAreaView,
  useSafeAreaDevice,
} from 'react-native-granular-safe-areas';
import { useGranularSafeAreaMetrics } from 'react-native-granular-safe-areas/testing';
import { useAvoid } from '../settings';

const SPACING = 40;

/**
 * A marker every 40 pt down the vertical bar's edge (or the right edge without one), each a granular `SafeAreaView` in
 * offset mode. A marker moves in only while something is beside it, so as the system UI changes (a Live Activity, bars
 * appearing or resizing, rotating, folding, Split View) you can watch exactly which ones move.
 */
export function EdgeMarkers() {
  const metrics = useGranularSafeAreaMetrics();
  const device = useSafeAreaDevice();
  const avoid = useAvoid();
  const edge = device.verticalBarEdge === 'left' ? 'left' : 'right';
  const count = Math.floor((metrics?.height ?? 0) / SPACING);
  return (
    <View style={styles.overlay}>
      {Array.from({ length: count }, (_, row) => (
        <SafeAreaView
          key={row}
          tracking="regions"
          mode="offset"
          edges={[edge]}
          spacing={4}
          avoid={avoid}
          style={[
            styles.marker,
            edge === 'left' ? styles.leftEdge : styles.rightEdge,
            { top: row * SPACING + 6 },
          ]}
        >
          <Text style={styles.markerText}>{edge === 'left' ? '▶' : '◀'}</Text>
        </SafeAreaView>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, pointerEvents: 'box-none' },
  marker: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ff2d55',
  },
  leftEdge: { left: 0 },
  rightEdge: { right: 0 },
  markerText: { color: '#fff', fontSize: 12 },
});
