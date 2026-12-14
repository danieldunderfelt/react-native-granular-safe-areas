// The drop-ins from react-native-safe-area-context, so one import covers all safe-area needs. `SafeAreaView` below is
// a granular drop-in for its own.
export {
  initialWindowMetrics,
  SafeAreaProvider,
  useSafeAreaFrame,
  useSafeAreaInsets,
  type Edge,
  type EdgeInsets,
  type EdgeMode,
  type EdgeRecord,
  type Edges,
  type Metrics,
  type Rect,
  type SafeAreaProviderProps,
} from 'react-native-safe-area-context';

// A granular drop-in for react-native-safe-area-context's SafeAreaView (also for app UI other views avoid), defaults
// for the views inside a part of the app, and the insets of the view around a component.
export {
  SafeAreaDefaults,
  SafeAreaView,
  useParentSafeArea,
  useSafeAreaStyle,
  type ParentSafeArea,
  type ParentSafeAreaStyleOptions,
  type SafeAreaDefaultsOptions,
  type SafeAreaRenderContext,
  type SafeAreaStyle,
  type SafeAreaViewProps,
  type UseSafeAreaStyleOptions,
} from './SafeAreaView';

// Optional: a part of the app with its own measurements, a mocked device, or defaults.
export { SafeAreaScope, type SafeAreaScopeProps } from './SafeAreaScope';

// Insets for a position you describe, the regions themselves, the device, and the system chrome around the app.
export {
  useSafeAreaDevice,
  useSafeAreaInsetsFor,
  useSafeAreaRegions,
  useSystemBars,
  type SafeAreaInsetsForOptions,
} from './hooks';
export type {
  SafeAreaDeviceInfo,
  SafeAreaDevicePosture,
  SafeAreaDeviceType,
} from './device';

// Widens a scroll view under the iPhone Duo's vertical bar so scroll-edge blurs and indicators reach the screen edge.
export { ScrollEdgeBleed, type ScrollEdgeBleedProps } from './ScrollEdgeBleed';

// The system's own controls, for screens with a custom header: its back button, and its header items.
export {
  SystemBackButton,
  type SystemBackButtonIcon,
  type SystemBackButtonProps,
} from './SystemBackButton';
export {
  useSystemHeaderItems,
  type HeaderItemOf,
  type HeaderNavigation,
  type NavigationOptionsOf,
  type OverflowMenuOptions,
  type SystemHeaderItem,
  type UseSystemHeaderItemsOptions,
  type UseSystemHeaderItemsResult,
} from './systemHeader';

export { refreshSafeAreas } from './refresh';

export type {
  GranularPlacement,
  SafeAreaFold,
  SharedTopBand,
  SystemBars,
  SystemControls,
  SystemTabBar,
} from './geometry';
export type {
  AndroidInsetSources,
  GranularInsetsOptions,
  GranularSafeAreaMetrics,
  ReservedRegionFrame,
  SafeAreaScrollEdges,
  SafeAreaTracking,
  SafeAreaMode,
  SafeAreaRegion,
  SafeAreaRegionKind,
  ScrollAxes,
  SystemBarFrame,
} from './types';
