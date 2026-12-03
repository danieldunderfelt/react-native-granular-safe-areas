import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  type EdgeInsets,
  type Rect,
} from 'react-native-safe-area-context';
import type { GranularSafeAreaMetrics } from './types';

const FALLBACK_INSETS_CONTEXT = createContext<EdgeInsets | null>(null);
const FALLBACK_FRAME_CONTEXT = createContext<Rect | null>(null);

/**
 * With `mock`, gives react-native-safe-area-context's hooks inside (`useSafeAreaInsets()`, `useSafeAreaFrame()`) the
 * mocked device's frame and insets, so they agree with the granular views and hooks. Without it, passes through the
 * enclosing safe-area-context values without remounting `children`.
 */
export function MockSafeAreaContext({
  mock,
  children,
}: {
  mock: GranularSafeAreaMetrics | null | undefined;
  children?: ReactNode;
}) {
  const outerInsets = useContext(
    SafeAreaInsetsContext ?? FALLBACK_INSETS_CONTEXT
  );
  const outerFrame = useContext(SafeAreaFrameContext ?? FALLBACK_FRAME_CONTEXT);
  const width = mock?.width ?? 0;
  const height = mock?.height ?? 0;
  const mockFrame = useMemo(
    () => ({ x: 0, y: 0, width, height }),
    [width, height]
  );
  let content = <>{children}</>;
  // Defensive: mocks of react-native-safe-area-context in tests don't always define the contexts.
  if (SafeAreaInsetsContext) {
    content = (
      <SafeAreaInsetsContext.Provider value={mock ? mock.insets : outerInsets}>
        {content}
      </SafeAreaInsetsContext.Provider>
    );
  }
  if (SafeAreaFrameContext) {
    content = (
      <SafeAreaFrameContext.Provider value={mock ? mockFrame : outerFrame}>
        {content}
      </SafeAreaFrameContext.Provider>
    );
  }
  return content;
}
