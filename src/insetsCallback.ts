import { useCallback, useLayoutEffect, useRef } from 'react';
import { insetsEqual } from './geometry';
import type { EdgeInsets } from './types';

/**
 * A stable function that passes a view's insets on to `onInsetsChange`: once measured, then only when they change. The
 * same insets often arrive twice, such as the first measurement from JS and the native side's first report.
 */
export function useInsetsCallback(
  onInsetsChange: ((insets: EdgeInsets) => void) | undefined
): (insets: EdgeInsets) => void {
  const callbackRef = useRef(onInsetsChange);
  useLayoutEffect(() => {
    callbackRef.current = onInsetsChange;
  });
  const lastRef = useRef<EdgeInsets | null>(null);
  return useCallback((next: EdgeInsets) => {
    if (lastRef.current && insetsEqual(lastRef.current, next)) return;
    lastRef.current = next;
    callbackRef.current?.(next);
  }, []);
}
