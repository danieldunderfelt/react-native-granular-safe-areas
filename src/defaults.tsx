import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  mergeDefaults,
  resolveSafeAreaProps,
  type SafeAreaDefaultsOptions,
} from './resolveProps';
const SafeAreaDefaultsContext = createContext<SafeAreaDefaultsOptions>({});
SafeAreaDefaultsContext.displayName = 'SafeAreaDefaultsContext';

/**
 * Defaults for every `SafeAreaView`, `AnimatedSafeAreaView` and `useSafeAreaStyle` inside it. A
 * view's own props win; nested defaults add to the ones around them. It only sets props: it measures nothing and isn't
 * a provider.
 *
 * ```tsx
 * // Adopting in an app that already handles the top and bottom with useSafeAreaInsets(): only the side columns.
 * <SafeAreaDefaults edges={['left', 'right']} tracking="regions">
 *   <App />
 * </SafeAreaDefaults>
 * ```
 */
export function SafeAreaDefaults({
  children,
  ...defaults
}: SafeAreaDefaultsOptions & { children?: ReactNode }) {
  const parent = useContext(SafeAreaDefaultsContext);
  const key = JSON.stringify(defaults);
  const value = useMemo(
    () => mergeDefaults(parent, defaults),
    // `key` stands for `defaults`, which is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parent, key]
  );
  return (
    <SafeAreaDefaultsContext.Provider value={value}>
      {children}
    </SafeAreaDefaultsContext.Provider>
  );
}

/**
 * The props a view goes by: its own, then the nearest `SafeAreaDefaults`, with `spacing` making listed edges
 * `'maximum'`.
 */
export function useResolvedProps<P extends SafeAreaDefaultsOptions>(
  props: P
): P {
  return resolveSafeAreaProps(props, useContext(SafeAreaDefaultsContext));
}

export type { SafeAreaDefaultsOptions };
