// The system's header controls for Expo Router's `Stack`:
//
//   import { useSystemHeaderItems } from 'react-native-granular-safe-areas/expo-router';
//
// Expo Router has its own copy of React Navigation, so its screens aren't found through React Navigation's hooks.
// This entry goes through Expo Router's `useNavigation`.
import { useNavigation } from 'expo-router';
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from 'expo-router/native-stack';
import {
  useSystemHeaderItemsFor,
  type HeaderNavigation,
  type OverflowMenuOptions,
  type SystemHeaderItemsOptions,
  type SystemHeaderItemsResult,
} from './systemHeader';

export type UseSystemHeaderItemsOptions = SystemHeaderItemsOptions<
  NativeStackHeaderItem,
  NativeStackNavigationOptions
> & {
  /** The screen's navigation object. Defaults to Expo Router's `useNavigation()`. */
  navigation?: HeaderNavigation;
};

export type { OverflowMenuOptions, SystemHeaderItemsResult };

/**
 * Header buttons drawn by the system, for `Stack` screens with a header of their own (`headerShown: false`).
 *
 * Where the system has a place for its controls (the iPhone Duo closed, or open in landscape), the screen gets a native
 * header that is transparent and empty, with your items: UIKit puts its back button and the items in the vertical bar,
 * as Liquid Glass. Touches go through the empty header, and your own header still reaches the top. Everywhere else the
 * screen gets `fallback` (by default `{ headerShown: false }`), and your own header shows its own buttons.
 *
 * ```tsx
 * const { shown } = useSystemHeaderItems({
 *   headerRightItems: [{ type: 'button', label: 'Share', icon: { type: 'sfSymbol', name: 'square.and.arrow.up' }, onPress: share }],
 * });
 * return <MyHeader back={!shown} actions={!shown} />;
 * ```
 *
 * It sets the screen's options, so don't set the same header options with `<Stack.Screen options>` in that screen;
 * put them in `fallback`.
 */
export function useSystemHeaderItems(
  options: UseSystemHeaderItemsOptions = {}
): SystemHeaderItemsResult {
  const fromContext = useNavigation<HeaderNavigation>();
  return useSystemHeaderItemsFor(options.navigation ?? fromContext, options);
}
