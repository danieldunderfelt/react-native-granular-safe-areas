import { useMemo, type ReactNode } from 'react';
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from 'react-native-safe-area-context';
import type { GranularSafeAreaMetrics } from './types';

/**
 * With `mock`, gives react-native-safe-area-context's hooks inside (`useSafeAreaInsets()`, `useSafeAreaFrame()`) the
 * mocked device's frame and insets, so they agree with the granular views and hooks. Without it, renders `children`
 * as they are.
 */
export function MockSafeAreaContext({
  mock,
  children,
}: {
  mock: GranularSafeAreaMetrics | null | undefined;
  children?: ReactNode;
}) {
  const width = mock?.width ?? 0;
  const height = mock?.height ?? 0;
  const frame = useMemo(() => ({ x: 0, y: 0, width, height }), [width, height]);
  let content = <>{children}</>;
  if (!mock) return content;
  // Defensive: mocks of react-native-safe-area-context in tests don't always define the contexts.
  if (SafeAreaInsetsContext) {
    content = (
      <SafeAreaInsetsContext.Provider value={mock.insets}>
        {content}
      </SafeAreaInsetsContext.Provider>
    );
  }
  if (SafeAreaFrameContext) {
    content = (
      <SafeAreaFrameContext.Provider value={frame}>
        {content}
      </SafeAreaFrameContext.Provider>
    );
  }
  return content;
}
